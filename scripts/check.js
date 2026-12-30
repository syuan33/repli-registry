#!/usr/bin/env node
'use strict';
// Registry contribution checker (Issue #258). One dependency-free Node script.
//
// It reads contributed files as DATA ONLY: it never executes, requires, imports or evaluates anything a
// contributor wrote. It does not replace `repli-lite workflow install` on the installer's host: the installer
// still validates, derives and pins the workflow there, and a maintainer still reads the files.
//
// Logs are public. A refusal names the file, the rule and the location, never the matched text and never a
// parser message. Anything unexpected fails closed.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const WORKFLOW_MAX_BYTES = 65536; // the installer's limit
const ENTRY_MAX_BYTES = 16384;
const SNAPSHOT_MAX_BYTES = 8 * 1024 * 1024;
const CHANGED_MAX_BYTES = 4 * 1024 * 1024;
const MAX_NODES = 16;
const MAX_DEPTH = 8;
const MAX_MODEL_NODES = 2;
const MAX_INPUTS = 8;
const AUTHOR_RE = /^[a-z0-9][a-z0-9-]{0,38}$/;
const NAME_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const NODE_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const MODEL_EGRESS = 'model-egress'; // the explicit side-effect entry.json must show for any model step
const NOTICE = "This check does not replace 'repli-lite workflow install' on the installer's host: the installer still validates the workflow there, and a maintainer still reads the files.";

const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const posix = (...p) => p.join('/');

// ---------------------------------------------------------------- strict JSON (data only)
class JsonError extends Error {}
function parseJson(text) {
  let i = 0;
  const fail = () => { throw new JsonError('x'); };
  const ws = () => { while (i < text.length && ' \t\n\r'.includes(text[i])) i++; };
  function value(depth) {
    if (depth > 64) fail();
    ws();
    const c = text[i];
    if (c === '{') {
      i++;
      const o = Object.create(null);
      ws();
      if (text[i] === '}') { i++; return o; }
      for (;;) {
        ws();
        if (text[i] !== '"') fail();
        const k = string();
        if (k in o) fail(); // duplicate key
        ws();
        if (text[i++] !== ':') fail();
        o[k] = value(depth + 1);
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === '}') { i++; return o; }
        fail();
      }
    }
    if (c === '[') {
      i++;
      const a = [];
      ws();
      if (text[i] === ']') { i++; return a; }
      for (;;) {
        a.push(value(depth + 1));
        ws();
        if (text[i] === ',') { i++; continue; }
        if (text[i] === ']') { i++; return a; }
        fail();
      }
    }
    if (c === '"') return string();
    if (text.startsWith('true', i)) { i += 4; return true; }
    if (text.startsWith('false', i)) { i += 5; return false; }
    if (text.startsWith('null', i)) { i += 4; return null; }
    const m = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?([eE][+-]?[0-9]+)?/.exec(text.slice(i, i + 400));
    if (!m) fail();
    i += m[0].length;
    const n = Number(m[0]);
    if (!Number.isFinite(n)) fail();
    return n;
  }
  function string() {
    i++; // opening quote
    let out = '';
    for (;;) {
      if (i >= text.length) fail();
      const c = text[i++];
      if (c === '"') return out;
      if (c.charCodeAt(0) < 0x20) fail();
      if (c !== '\\') { out += c; continue; }
      const e = text[i++];
      if (e === 'u') {
        const h = text.slice(i, i + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(h)) fail();
        out += String.fromCharCode(parseInt(h, 16));
        i += 4;
      } else if (e !== undefined && '"\\/bfnrt'.includes(e)) {
        out += { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' }[e];
      } else fail();
    }
  }
  const v = value(0);
  ws();
  if (i !== text.length) fail();
  return v;
}

// ---------------------------------------------------------------- reading regular files only
// -> { text } or { rule }. lstat first; the size is judged before anything is read.
function readRegular(abs, maxBytes) {
  const st = fs.lstatSync(abs);
  if (st.isSymbolicLink()) return { rule: 'symlink' };
  if (!st.isFile()) return { rule: 'not-regular-file' };
  if ((st.mode & 0o7111) !== 0) return { rule: 'file-mode' };
  if (st.size > maxBytes) return { rule: 'file-too-large' };
  const fd = fs.openSync(abs, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const fst = fs.fstatSync(fd);
    if (!fst.isFile() || fst.ino !== st.ino || fst.size > maxBytes) return { rule: 'not-regular-file' };
    const buf = Buffer.alloc(fst.size);
    let off = 0;
    while (off < buf.length) {
      const n = fs.readSync(fd, buf, off, buf.length - off, off);
      if (n <= 0) break;
      off += n;
    }
    return { buf: buf.subarray(0, off) };
  } finally {
    fs.closeSync(fd);
  }
}
function decode(buf) {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buf);
  } catch (_e) {
    return null;
  }
}

// ---------------------------------------------------------------- snapshot
function loadSnapshot(snapshotPath) {
  try {
    const r = readRegular(snapshotPath, SNAPSHOT_MAX_BYTES);
    if (!r.buf) return null;
    const text = decode(r.buf);
    if (text === null) return null;
    const data = parseJson(text);
    if (!isObj(data) || !Array.isArray(data.primitives) || data.primitives.length === 0) return null;
    const primitives = new Map();
    for (const p of data.primitives) {
      if (!isObj(p) || !isStr(p.id) || !isStr(p.version) || !isObj(p.params) || !Array.isArray(p.permissions) || !isStr(p['side-effect'])) return null;
      if (primitives.has(p.id)) return null;
      primitives.set(p.id, p);
    }
    let commit = null;
    try {
      const sr = readRegular(path.join(path.dirname(snapshotPath), 'SOURCE.json'), 4096);
      if (sr.buf) {
        const src = parseJson(decode(sr.buf) || '');
        if (isObj(src) && isStr(src.commit)) commit = src.commit;
      }
    } catch (_e) { /* no source note */ }
    return { commit, sha256: crypto.createHash('sha256').update(r.buf).digest('hex'), primitives };
  } catch (_e) {
    return null;
  }
}

// ---------------------------------------------------------------- literal scan
const MAX_LITERAL = 4096; // longer literals are refused unscanned, so no pattern ever runs on a large input
const INVISIBLE_RE = /[\p{Cf}\u00AD\uFE00-\uFE0F\u0000-\u001F\u007F-\u009F]/gu;
const strip = (s) => s.replace(INVISIBLE_RE, '');
function pctDecode(s) {
  for (let n = 0; n < 3; n++) {
    const d = s.replace(/(?:%[0-9a-fA-F]{2}){1,64}/g, (m) => {
      try { return decodeURIComponent(m); } catch (_e) { return m.replace(/%([0-7][0-9a-fA-F])/g, (_x, h) => String.fromCharCode(parseInt(h, 16))); }
    });
    if (d === s) break;
    s = d;
  }
  return s;
}
// what a URL parser would see: invisible and control characters gone, compatibility forms folded, full UTF-8
// percent sequences decoded, every dot-like character a dot
function norm(s) {
  return strip(pctDecode(strip(s).normalize('NFKC'))).normalize('NFKC').replace(/[\u3002\uFF0E\uFF61\u2024\uFE52]/g, '.');
}

const SECRET_RES = [
  /\bgh[pousr]_[A-Za-z0-9]{20,255}/,
  /\bgithub_pat_[A-Za-z0-9_]{20,255}/,
  /\bsk-[A-Za-z0-9_-]{16,255}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,255}/,
  /-----BEGIN [A-Z ]{0,20}PRIVATE KEY-----/,
  /\bBearer\s{1,8}[A-Za-z0-9._~+/=-]{16,512}/i,
  /\beyJ[A-Za-z0-9_-]{10,512}\.[A-Za-z0-9_-]{10,512}\.[A-Za-z0-9_-]{10,512}/,
  /\b(?:password|passwd|pwd|secret|api[_-]?key|token)\s{0,8}[=:]\s{0,8}\S{3,200}/i,
  /[a-z][a-z0-9+.-]{0,31}:\/\/[^/?#\s@:]{0,128}:[^/?#\s@]{0,128}@/i, // user:password@ in a URL
];
const EMAIL_RE = /[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\.[A-Za-z0-9-]{1,63}){1,8}/;
const USERINFO_RE = /[a-z][a-z0-9+.-]{0,31}:\/\/[^/?#\s@]{1,128}@/i;
const PHONE_RE = /(?<![\w.:])(?:\+\d{1,3}[\s.-]?)?\(?\d{2,4}\)?[\s-]\d{3,4}[\s-]\d{3,4}(?![\w.:])/;
const PATH_RES = [
  /(^|[\s"'=(,;])\/[A-Za-z0-9._~-]/,
  /\bfile:\//i,
  /(^|[^A-Za-z0-9])[A-Za-z]:\\/,
  /(^|[^A-Za-z0-9])[A-Za-z]:\/(?!\/)/,
  /(^|[\s"'=])~[/\\]/,
  /(^|[/\\\s"'=])\.\.([/\\]|$)/,
  /(^|\s)\\\\[A-Za-z0-9]/,
];
const PRIVATE_SUFFIXES = ['.local', '.internal', '.lan', '.home.arpa', '.ts.net', '.localhost'];
const SPECIAL_SCHEMES = ['http', 'https', 'ftp', 'ws', 'wss'];

const stripDots = (h) => h.toLowerCase().replace(/\.+$/, '');
const isPlaceholder = (h) => h === 'example.com' || h.endsWith('.example.com') || h === 'example.org' || h.endsWith('.example.org') || h === 'invalid' || h.endsWith('.invalid');
const numericLabel = /^(0x[0-9a-f]*|[0-9]+)$/i;

// A host name, as written in a URL, ends at the first character outside the host alphabet.
const cutHost = (h) => /^[A-Za-z0-9._-]*/.exec(h)[0];

// host (already cut) of a URL -> rule id or null
function classifyUrlHost(raw) {
  const h = stripDots(raw);
  if (!h) return null;
  const labels = h.split('.');
  if (labels.length <= 4 && labels.every((l) => numericLabel.test(l))) return 'ip-literal';
  if (isPlaceholder(h)) return null;
  if (h === 'localhost' || PRIVATE_SUFFIXES.some((x) => h.endsWith(x))) return 'private-host';
  if (!h.includes('.')) return 'private-host';
  return null;
}

// URL-looking pieces: scheme:// (any scheme), scheme:/ and scheme: for the special schemes, and scheme-relative //host
function urlCandidates(v) {
  const out = [];
  for (const m of v.matchAll(/\b([a-z][a-z0-9+.-]{0,31}):(\/{1,8})[^\s"'<>]{0,2048}/gi)) {
    if (m[2].length === 1 && !SPECIAL_SCHEMES.includes(m[1].toLowerCase())) continue;
    out.push(m[0]);
  }
  for (const m of v.matchAll(/\b(?:https?|ftp|wss?):(?![\s/\\])[^\s"'<>]{1,2048}/gi)) out.push(m[0]);
  for (const m of v.matchAll(/(?:^|[\s"'(=,;<>[])(\/\/[^\s"'<>]{1,2048})/g)) out.push(`https:${m[1]}`);
  return out;
}
// the host of a candidate as a URL reads it: after the scheme and slashes, after any userinfo, up to the first
// character outside the host alphabet; a bracketed or colon-led host is an IP literal
function candidateHosts(c, add) {
  const m = /^[a-z][a-z0-9+.-]*:\/*([^\s]*)$/i.exec(c);
  if (m) {
    let auth = m[1].split(/[/\\?#]/)[0];
    const at = auth.lastIndexOf('@');
    if (at >= 0) auth = auth.slice(at + 1);
    if (auth.startsWith('[') || auth.startsWith(':')) add('ip-literal');
    else add(classifyUrlHost(cutHost(auth)));
  }
  try {
    const host = new URL(c).hostname;
    if (host.startsWith('[')) add('ip-literal');
    else add(classifyUrlHost(cutHost(host)));
  } catch (_e) { /* the manual reading stands */ }
}

// a real IPv6 shape: hex groups with at most one "::" and 8 groups, or fewer with "::"; never a time or a ratio
function realIpv6(tok) {
  if (!/^[0-9a-f:.]+$/i.test(tok) || (tok.match(/:/g) || []).length < 2 || tok.includes(':::')) return false;
  let t = tok;
  let extra = 0;
  const lastColon = t.lastIndexOf(':');
  const tail = t.slice(lastColon + 1);
  if (tail.includes('.')) {
    const o = tail.split('.');
    if (o.length !== 4 || !o.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255)) return false;
    t = t.slice(0, lastColon + 1) + '0';
    extra = 1;
  }
  const parts = t.split('::');
  if (parts.length > 2) return false;
  const groups = (x) => (x === '' ? [] : x.split(':'));
  const all = parts.flatMap(groups);
  if (!all.every((g) => /^[0-9a-f]{1,4}$/i.test(g))) return false;
  const n = all.length + extra;
  return parts.length === 2 ? n >= 1 && n <= 7 : n === 8;
}
const IPV4_RE = /(?<![A-Za-z0-9_.-])((?:\d{1,3}\.){3}\d{1,3})(?![A-Za-z0-9_-]|\.\d)/g;
const PRIVATE_NAME_RE = new RegExp(`(?<![A-Za-z0-9_./-])(?:[A-Za-z0-9_-]{1,63}\\.){1,8}(?:${PRIVATE_SUFFIXES.map((x) => x.slice(1).replace(/\./g, '\\.')).join('|')})(?!\\.?[A-Za-z0-9_-])`, 'gi');

function hostRules(v, out) {
  const add = (r) => { if (r) out.add(r); };
  let rest = v;
  for (const c of urlCandidates(v)) {
    candidateHosts(c, add);
    rest = rest.split(c).join(' ');
  }
  for (const m of rest.matchAll(IPV4_RE)) if (m[1].split('.').every((x) => Number(x) <= 255)) out.add('ip-literal');
  if (PRIVATE_NAME_RE.test(rest)) out.add('private-host');
  PRIVATE_NAME_RE.lastIndex = 0;
  for (let tok of rest.split(/[\s,;"'<>(){}]+/)) {
    if (!tok || tok.includes('/')) continue;
    tok = tok.replace(/^\[+|[\].,;:!?]+$/g, '');
    if (realIpv6(tok)) out.add('ip-literal');
  }
}

// -> Set of rule ids found in one string literal (at most MAX_LITERAL characters)
function scanString(s) {
  const out = new Set();
  const n = norm(s);
  for (const v of new Set([s, n, n.replace(/\\/g, '/')])) {
    if (SECRET_RES.some((re) => re.test(v))) out.add('secret');
    if (EMAIL_RE.test(v) || USERINFO_RE.test(v) || PHONE_RE.test(v)) out.add('personal-data');
    if (PATH_RES.some((re) => re.test(v))) out.add('local-path');
    hostRules(v, out);
  }
  return out;
}

// A key is shown in a location only when it is short, plain and clean itself; otherwise "*".
function safeKey(k) {
  return /^[a-z][a-z0-9-]{0,15}$/.test(k) && scanString(k).size === 0 ? k : '*';
}
function scanValue(v, loc, emit) {
  if (isStr(v)) {
    if (v.length > MAX_LITERAL) emit('literal-too-long', loc);
    else for (const rule of scanString(v)) emit(rule, loc);
  } else if (Array.isArray(v)) {
    v.forEach((x, i) => scanValue(x, `${loc}[${i}]`, emit));
  } else if (isObj(v)) {
    for (const k of Object.keys(v)) scanValue(v[k], loc ? `${loc}.${safeKey(k)}` : safeKey(k), emit);
  }
}

// ---------------------------------------------------------------- workflow.json (the installer's rules)
class Refuse extends Error {
  constructor(rule, loc) { super('x'); this.rule = rule; this.loc = loc || ''; }
}
const need = (ok, rule, loc) => { if (!ok) throw new Refuse(rule, loc); };

const DESC_BAD = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const validDescription = (d) => isStr(d) && d.length >= 1 && d.length <= 200 && !DESC_BAD.test(d);

function validValue(decl, v) {
  const lo = has(decl, 'min') ? decl.min : -Infinity;
  const hi = has(decl, 'max') ? decl.max : Infinity;
  switch (decl.type) {
    case 'string': return isStr(v) && v.length > 0 && v.length <= hi;
    case 'enum': return isStr(v) && Array.isArray(decl.values) && decl.values.includes(v);
    case 'int': return typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
    case 'number': return typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi;
    case 'field-list': {
      if (!isStr(v)) return false;
      const names = v.split(',');
      return names.length >= 1 && names.length <= 8 && names.every((n) => /^[a-z0-9-]{1,32}$/.test(n)) && new Set(names).size === names.length;
    }
    default: return false;
  }
}

const DECL_KEYS = { string: ['type', 'max'], int: ['type', 'min', 'max'], number: ['type', 'min', 'max'], enum: ['type', 'values'], 'file-name': ['type'] };
const int = (v) => typeof v === 'number' && Number.isInteger(v);
function validDecl(d) {
  if (!isObj(d) || !isStr(d.type) || !has(DECL_KEYS, d.type)) return false;
  const keys = Object.keys(d).sort();
  if (keys.join() !== [...DECL_KEYS[d.type]].sort().join()) return false;
  switch (d.type) {
    case 'string': return int(d.max) && d.max >= 1 && d.max <= 16384;
    case 'int': return int(d.min) && int(d.max) && d.min <= d.max;
    case 'number': return Number.isFinite(d.min) && Number.isFinite(d.max) && d.min <= d.max;
    case 'enum': return Array.isArray(d.values) && d.values.length >= 1 && d.values.length <= 32 && d.values.every((x) => isStr(x) && x.length >= 1 && x.length <= 128);
    default: return true;
  }
}
const isModelSpec = (spec) => spec['host-requirement'] === 'model';
const isBinding = (v) => isObj(v) && Object.keys(v).length === 1 && has(v, 'input');

function endpoint(s, loc) {
  need(isStr(s), 'invalid-edge', loc);
  const parts = s.split('.');
  need(parts.length === 2 && parts.every((p) => p.length > 0), 'invalid-edge', loc);
  return parts;
}

// Throws Refuse on the first installer rule broken; returns the parsed workflow.
function validateWorkflow(data, prims) {
  need(isObj(data), 'invalid-shape', '');
  const keys = Object.keys(data);
  need(keys.every((k) => ['name', 'nodes', 'edges', 'description', 'inputs'].includes(k)), 'invalid-shape', '');
  need(['name', 'nodes', 'edges'].every((k) => has(data, k)), 'invalid-shape', '');
  need(Array.isArray(data.nodes) && data.nodes.length > 0 && Array.isArray(data.edges), 'invalid-shape', 'nodes');
  need(isStr(data.name) && NAME_RE.test(data.name), 'invalid-name', 'name');
  need(!has(data, 'description') || validDescription(data.description), 'invalid-description', 'description');
  need(data.nodes.length <= MAX_NODES, 'too-many-nodes', 'nodes');

  let inputs = null;
  if (has(data, 'inputs')) {
    const raw = data.inputs;
    need(isObj(raw) && Object.keys(raw).length >= 1 && Object.keys(raw).length <= MAX_INPUTS
      && Object.keys(raw).every((k) => NODE_ID_RE.test(k) && validDecl(raw[k])), 'invalid-inputs', 'inputs');
    inputs = raw;
  }

  const seen = new Set();
  const nodes = [];
  data.nodes.forEach((node, i) => {
    const loc = `nodes[${i}]`;
    need(isObj(node) && Object.keys(node).every((k) => ['id', 'primitive', 'params'].includes(k)) && has(node, 'id') && has(node, 'primitive')
      && (!has(node, 'params') || isObj(node.params)), 'invalid-shape', loc);
    const params = has(node, 'params') ? node.params : Object.create(null);
    need(isStr(node.id) && NODE_ID_RE.test(node.id) && node.id !== 'input', 'invalid-node-id', `${loc}.id`);
    need(!seen.has(node.id), 'duplicate-node-id', `${loc}.id`);
    seen.add(node.id);
    const spec = isStr(node.primitive) ? prims.get(node.primitive) : undefined;
    need(spec !== undefined, 'unknown-primitive', `${loc}.primitive`);
    const declared = spec.params;
    need(Object.keys(params).every((k) => has(declared, k)), 'unknown-param', `${loc}.params`);
    need(Object.keys(declared).every((k) => !declared[k].required || has(params, k)), 'missing-param', `${loc}.params`);
    for (const k of Object.keys(params)) {
      const v = params[k];
      need(isBinding(v) || validValue(declared[k], v), 'invalid-param', `${loc}.params.${safeKey(k)}`);
    }
    for (const k of Object.keys(params).sort()) {
      if (!isBinding(params[k])) continue;
      const input = inputs && isStr(params[k].input) && has(inputs, params[k].input) ? inputs[params[k].input] : undefined;
      need(input !== undefined, 'unknown-input', `${loc}.params.${safeKey(k)}`);
      const rt = spec['runtime-params'] && has(spec['runtime-params'], k) ? spec['runtime-params'][k] : undefined;
      need(input.type === rt, 'input-not-allowed', `${loc}.params.${safeKey(k)}`);
      if (input.type === 'int' || input.type === 'number') {
        const d = declared[k];
        need((!has(d, 'min') || input.min >= d.min) && (!has(d, 'max') || input.max <= d.max), 'input-not-allowed', `${loc}.params.${safeKey(k)}`);
      }
    }
    nodes.push({ id: node.id, primitive: node.primitive, params });
  });
  need(nodes.filter((n) => isModelSpec(prims.get(n.primitive))).length <= MAX_MODEL_NODES, 'too-many-model-nodes', 'nodes');

  const byId = new Map(nodes.map((n) => [n.id, n]));
  const fed = new Set();
  const edges = data.edges.map((e, i) => {
    const loc = `edges[${i}]`;
    need(isObj(e) && Object.keys(e).length === 2 && has(e, 'from') && has(e, 'to'), 'invalid-shape', loc);
    const from = endpoint(e.from, `${loc}.from`);
    const to = endpoint(e.to, `${loc}.to`);
    const fromInput = from[0] === 'input';
    let outType;
    if (fromInput) {
      need(inputs && has(inputs, from[1]), 'unknown-input', `${loc}.from`);
      outType = inputs[from[1]].type === 'string' ? 'text' : 'not-text';
    } else {
      const n = byId.get(from[0]);
      const o = n ? prims.get(n.primitive).outputs : undefined;
      outType = o && has(o, from[1]) ? o[from[1]] : undefined;
    }
    const tn = byId.get(to[0]);
    const ti = tn ? prims.get(tn.primitive).inputs : undefined;
    const inType = ti && has(ti, to[1]) ? ti[to[1]] : undefined;
    need(outType !== undefined, 'unknown-port', `${loc}.from`);
    need(inType !== undefined, 'unknown-port', `${loc}.to`);
    need(outType === inType, 'type-mismatch', loc);
    const key = `${to[0]}.${to[1]}`;
    need(!fed.has(key), 'duplicate-input', `${loc}.to`);
    fed.add(key);
    return { from, to };
  });
  need(nodes.every((n) => Object.keys(prims.get(n.primitive).inputs).every((p) => fed.has(`${n.id}.${p}`))), 'unconnected-input', 'edges');
  if (inputs) {
    const used = new Set(edges.filter((e) => e.from[0] === 'input').map((e) => e.from[1]));
    for (const n of nodes) for (const v of Object.values(n.params)) if (isBinding(v) && isStr(v.input)) used.add(v.input);
    need(Object.keys(inputs).every((k) => used.has(k)), 'unused-input', 'inputs');
  }
  // topological order (earliest declared ready node first); a cycle is refused
  const placed = new Set();
  const order = [];
  const depth = new Map();
  let waiting = nodes.slice();
  while (waiting.length) {
    const ready = waiting.find((n) => edges.every((e) => e.to[0] !== n.id || e.from[0] === 'input' || placed.has(e.from[0])));
    need(ready !== undefined, 'cycle', 'edges');
    depth.set(ready.id, 1 + Math.max(0, ...edges.filter((e) => e.to[0] === ready.id && e.from[0] !== 'input').map((e) => depth.get(e.from[0]))));
    placed.add(ready.id);
    order.push(ready);
    waiting = waiting.filter((n) => n !== ready);
  }
  need(Math.max(0, ...depth.values()) <= MAX_DEPTH, 'too-deep', 'nodes');
  // sensitive data may not flow into a step that sends data out
  const sensitive = new Map();
  for (const n of order) {
    const into = edges.filter((e) => e.to[0] === n.id);
    sensitive.set(n.id, prims.get(n.primitive)['data-class'] === 'sensitive' || Object.values(n.params).some(isBinding)
      || into.some((e) => e.from[0] === 'input' || sensitive.get(e.from[0])));
  }
  // model steps are the one accepted egress (M2): entry.json must show model-egress, and an installer host whose
  // model is remote still refuses a workflow that feeds it sensitive data
  need(edges.every((e) => {
    const spec = prims.get(byId.get(e.to[0]).primitive);
    return !(spec.egress && !isModelSpec(spec) && (e.from[0] === 'input' || sensitive.get(e.from[0])));
  }), 'sensitive-egress', 'edges');
  need(nodes.every((n) => !(prims.get(n.primitive).egress && Object.values(n.params).some(isBinding))), 'sensitive-egress', 'nodes');
  return nodes;
}

// ---------------------------------------------------------------- entry.json
function validEntryShape(e) {
  if (!isObj(e)) return false;
  if (Object.keys(e).sort().join() !== ['author', 'description', 'license', 'permissions', 'primitives', 'side-effects'].join()) return false;
  return isStr(e.author) && validDescription(e.description) && isStr(e.license)
    && Array.isArray(e.primitives) && e.primitives.every((p) => isObj(p) && Object.keys(p).sort().join() === 'id,version' && isStr(p.id) && isStr(p.version))
    && Array.isArray(e.permissions) && e.permissions.every(isStr)
    && Array.isArray(e['side-effects']) && e['side-effects'].every(isStr);
}
const sameSet = (a, b) => a.length === b.length && new Set(a).size === a.length && b.every((x) => a.includes(x));

// ---------------------------------------------------------------- one workflow folder
function checkWorkflowDir(root, author, name, prims, add) {
  const rel = posix('workflows', author, name);
  const abs = path.join(root, 'workflows', author, name);
  let names;
  try { names = fs.readdirSync(abs).sort(); } catch (_e) { add(rel + '/', 'check-error', ''); return; }
  const wanted = ['workflow.json', 'entry.json'];
  const texts = {};
  for (const n of names) {
    const file = posix(rel, n);
    let st;
    try { st = fs.lstatSync(path.join(abs, n)); } catch (_e) { add(file, 'check-error', ''); continue; }
    if (st.isSymbolicLink()) { add(file, 'symlink', ''); continue; }
    if (st.isDirectory()) { add(file, 'bad-layout', ''); continue; }
    if (!wanted.includes(n)) { add(file, st.isFile() ? 'extra-file' : 'not-regular-file', ''); continue; }
    try {
      const r = readRegular(path.join(abs, n), n === 'workflow.json' ? WORKFLOW_MAX_BYTES : ENTRY_MAX_BYTES);
      if (r.rule) { add(file, r.rule, ''); continue; }
      const text = decode(r.buf);
      if (text === null) { add(file, n === 'workflow.json' ? 'invalid-json' : 'entry-invalid-json', ''); continue; }
      texts[n] = text;
    } catch (_e) { add(file, 'check-error', ''); }
  }
  for (const n of wanted) if (!names.includes(n)) add(posix(rel, n), 'missing-file', '');

  const wfFile = posix(rel, 'workflow.json');
  const enFile = posix(rel, 'entry.json');
  let wf = null;
  let en = null;
  if (has(texts, 'workflow.json')) {
    try { wf = parseJson(texts['workflow.json']); } catch (_e) { add(wfFile, 'invalid-json', ''); }
  }
  if (has(texts, 'entry.json')) {
    try { en = parseJson(texts['entry.json']); } catch (_e) { add(enFile, 'entry-invalid-json', ''); }
  }
  let nodes = null;
  if (wf !== null) {
    scanValue(wf, '', (rule, loc) => add(wfFile, rule, loc));
    // policy refusals read the raw node list, so they apply whatever else is wrong with the file
    if (isObj(wf) && Array.isArray(wf.nodes)) {
      wf.nodes.forEach((n, i) => {
        if (!isObj(n) || !isStr(n.primitive)) return;
        const loc = `nodes[${i}].primitive`;
        if (n.primitive === 'bridge/call' || n.primitive === 'shortcut/request') add(wfFile, 'bridge-shortcut-refused', loc);
        else if (n.primitive.startsWith('records/')) add(wfFile, 'records-primitive-refused', loc);
        else if (prims.has(n.primitive) && prims.get(n.primitive).runnable === false) add(wfFile, 'primitive-not-runnable', loc);
      });
    }
    try { nodes = validateWorkflow(wf, prims); } catch (e) {
      if (e instanceof Refuse) add(wfFile, e.rule, e.loc); else add(wfFile, 'check-error', '');
    }
    if (isObj(wf) && isStr(wf.name) && NAME_RE.test(wf.name) && wf.name !== name) add(wfFile, 'name-mismatch', 'name');
  }
  if (en !== null) {
    scanValue(en, '', (rule, loc) => add(enFile, rule, loc));
    if (!validEntryShape(en)) {
      add(enFile, 'entry-shape', '');
    } else {
      if (en.license !== 'Apache-2.0') add(enFile, 'entry-license', 'license');
      if (en.author !== author) add(enFile, 'entry-author-mismatch', 'author');
      en.primitives.forEach((p, i) => {
        const row = prims.get(p.id);
        if (!row) add(enFile, 'unknown-primitive', `primitives[${i}].id`);
        else if (row.version !== p.version) add(enFile, 'unknown-version', `primitives[${i}].version`);
      });
      if (nodes !== null) {
        const ids = [...new Set(nodes.map((n) => n.primitive))];
        const specs = ids.map((id) => prims.get(id));
        const derivedP = ids.map((id) => `${id}@${prims.get(id).version}`);
        const derivedPerm = [...new Set(specs.flatMap((s) => s.permissions))];
        const derivedSide = [...new Set([...specs.map((s) => s['side-effect']), ...(specs.some(isModelSpec) ? [MODEL_EGRESS] : [])])];
        if (!sameSet(en.primitives.map((p) => `${p.id}@${p.version}`), derivedP)) add(enFile, 'entry-primitives-mismatch', 'primitives');
        if (!sameSet(en.permissions, derivedPerm)) add(enFile, 'entry-permissions-mismatch', 'permissions');
        if (!sameSet(en['side-effects'], derivedSide)) add(enFile, 'entry-side-effects-mismatch', 'side-effects');
      }
    }
  }
}

// ---------------------------------------------------------------- the tree
function walkTree(root, prims, add) {
  const wfAbs = path.join(root, 'workflows');
  let st;
  try { st = fs.lstatSync(wfAbs); } catch (e) { return e && e.code === 'ENOENT' ? 0 : (add('workflows/', 'check-error', ''), 0); }
  if (st.isSymbolicLink()) { add('workflows/', 'symlink', ''); return 0; }
  if (!st.isDirectory()) { add('workflows/', 'bad-layout', ''); return 0; }
  let checked = 0;
  for (const a of fs.readdirSync(wfAbs).sort()) {
    const aRel = posix('workflows', a);
    const aAbs = path.join(wfAbs, a);
    const ast = fs.lstatSync(aAbs);
    if (ast.isSymbolicLink()) { add(aRel, 'symlink', ''); continue; }
    if (!ast.isDirectory() || !AUTHOR_RE.test(a)) { add(aRel, 'bad-layout', ''); continue; }
    for (const n of fs.readdirSync(aAbs).sort()) {
      const nRel = posix(aRel, n);
      const nst = fs.lstatSync(path.join(aAbs, n));
      if (nst.isSymbolicLink()) { add(nRel, 'symlink', ''); continue; }
      if (!nst.isDirectory() || !NAME_RE.test(n)) { add(nRel, 'bad-layout', ''); continue; }
      checked++;
      checkWorkflowDir(root, a, n, prims, add);
    }
  }
  return checked;
}

// ---------------------------------------------------------------- the PR file list
const PROTECTED = [/^\.github\//, /^scripts\//, /^snapshot\//];
const CONTRIB_RE = /^workflows\/([a-z0-9][a-z0-9-]{0,38})\/([a-z0-9][a-z0-9-]{0,63})\/(?:workflow|entry)\.json$/;
const normalPath = (p) => isStr(p) && p.length > 0 && /^[\x21-\x7e]+$/.test(p) && !p.includes('\\') && !p.startsWith('/') && !p.endsWith('/')
  && !p.startsWith('"') && p.split('/').every((s) => s !== '' && s !== '.' && s !== '..');

function checkChanged(changed, author, add) {
  const LIST = 'change-list';
  if (!Array.isArray(changed) || changed.length === 0) { add(LIST, 'bad-change-list', ''); return; }
  const login = isStr(author) && /^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(author) ? author.toLowerCase() : null;
  for (let i = 0; i < changed.length; i++) {
    const c = changed[i];
    const ok = isObj(c) && Object.keys(c).sort().join() === 'mode,path,status' && isStr(c.path) && isStr(c.status) && isStr(c.mode)
      && ['A', 'M', 'D'].includes(c.status) && /^[0-7]{6}$/.test(c.mode) && (c.status === 'D') === (c.mode === '000000');
    if (!ok) { add(LIST, 'bad-change-list', `[${i}]`); continue; }
    const p = c.path;
    if (!normalPath(p)) { add(`change-list[${i}]`, 'path-not-allowed', ''); continue; }
    if (c.mode === '120000') add(p, 'symlink', '');
    else if (c.mode === '160000') add(p, 'submodule', '');
    else if (c.status !== 'D' && c.mode !== '100644') add(p, 'file-mode', '');
    const parts = p.split('/');
    if (PROTECTED.some((re) => re.test(p))) { add(p, 'maintainer-review-required', ''); continue; }
    if (parts[0] === 'workflows') {
      if (parts.length < 2 || parts[1] !== login) add(p, 'author-mismatch', '');
      if (!CONTRIB_RE.test(p)) add(p, 'path-not-allowed', '');
    } else {
      add(p, 'path-not-allowed', '');
    }
  }
}

// ---------------------------------------------------------------- public API
// opts: { root, snapshot, author?, changed? } -> { ok, refusals: [{ file, rule, location }], checked }
function checkTree(opts) {
  const refusals = [];
  const seen = new Set();
  const add = (file, rule, location) => {
    const key = `${file}\0${rule}\0${location}`;
    if (!seen.has(key)) { seen.add(key); refusals.push({ file, rule, location }); }
  };
  let checked = 0;
  try {
    const snap = loadSnapshot(opts.snapshot);
    if (!snap) {
      add('snapshot', 'snapshot-unusable', '');
    } else {
      checked = walkTree(opts.root, snap.primitives, add);
    }
    if (opts.changed !== undefined) checkChanged(opts.changed, opts.author, add);
  } catch (_e) {
    add('check', 'check-error', '');
  }
  return { ok: refusals.length === 0, refusals, checked };
}

const printable = (s) => String(s).replace(/[^\x20-\x7e]/g, '?');
// refusals -> text for a public log: file, rule and location only, never the matched text
function formatRefusals(refusals) {
  return refusals.map((r) => `refused ${printable(r.file)} ${printable(r.rule)} ${printable(r.location || '-')}\n`).join('');
}

// ---------------------------------------------------------------- CLI
function readChangedJson(file) {
  const r = readRegular(file, CHANGED_MAX_BYTES);
  if (!r.buf) throw new Error('x');
  return parseJson(decode(r.buf) || '\u0000');
}
function parseRaw(file) {
  const r = readRegular(file, CHANGED_MAX_BYTES);
  if (!r.buf || r.buf.length === 0 || r.buf[r.buf.length - 1] !== 0) throw new Error('x');
  const parts = r.buf.toString('utf8').split('\0');
  parts.pop();
  if (parts.length % 2 !== 0) throw new Error('x');
  const list = [];
  for (let i = 0; i < parts.length; i += 2) {
    const m = /^:([0-7]{6}) ([0-7]{6}) [0-9a-f]{40} [0-9a-f]{40} ([A-Z][0-9]*)$/.exec(parts[i]);
    if (!m) throw new Error('x');
    list.push({ path: parts[i + 1], status: m[3], mode: m[2] });
  }
  return list;
}

function main(argv, io) {
  const out = (s) => io.stdout.write(s);
  const err = (s) => io.stderr.write(s);
  try {
    const o = {};
    for (let i = 0; i < argv.length; i += 2) {
      const k = argv[i];
      if (!['--root', '--snapshot', '--author', '--changed', '--changed-raw'].includes(k) || i + 1 >= argv.length || has(o, k)) { err('usage: check.js --root DIR --snapshot FILE [--author LOGIN (--changed FILE | --changed-raw FILE)]\n'); return 64; }
      o[k] = argv[i + 1];
    }
    const both = has(o, '--changed') && has(o, '--changed-raw');
    const list = has(o, '--changed') || has(o, '--changed-raw');
    if (!has(o, '--root') || !has(o, '--snapshot') || both || (list && !has(o, '--author'))) {
      err('usage: check.js --root DIR --snapshot FILE [--author LOGIN (--changed FILE | --changed-raw FILE)]\n');
      return 64;
    }
    const opts = { root: o['--root'], snapshot: o['--snapshot'] };
    if (has(o, '--author')) opts.author = o['--author'];
    let listFault = false;
    if (list) {
      try { opts.changed = has(o, '--changed') ? readChangedJson(o['--changed']) : parseRaw(o['--changed-raw']); } catch (_e) { opts.changed = null; listFault = true; }
    }
    const res = checkTree(opts);
    if (listFault && !res.refusals.some((r) => r.rule === 'bad-change-list')) res.refusals.push({ file: 'change-list', rule: 'bad-change-list', location: '' });
    if (res.refusals.length === 0) {
      out(`ok: ${res.checked} workflow(s) checked\n${NOTICE}\n`);
      return 0;
    }
    err(`${formatRefusals(res.refusals)}${NOTICE}\n`);
    return 1;
  } catch (_e) {
    err(`refused check check-error -\n${NOTICE}\n`);
    return 1;
  }
}

module.exports = { loadSnapshot, checkTree, formatRefusals, main };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2), { stdout: process.stdout, stderr: process.stderr });
}
