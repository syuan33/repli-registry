'use strict';
// One refused fixture per rule. A row passes once the checker refuses with that rule; today the stub
// answers only "not-implemented", so each row fails on the missing rule, not on a crash.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../testlib/helpers');

test.after(h.cleanup);

function expectRule(rule, root, extra) {
  const res = h.run(root, extra);
  assert.equal(res.ok, false, `${rule}: must be refused`);
  assert.ok(h.rulesOf(res).includes(rule), `${rule}: got ${JSON.stringify(h.rulesOf(res))}`);
  const r = res.refusals.find((x) => x.rule === rule);
  assert.match(r.file, /^workflows\/[^/]+\/[^/]+\/[^/]+$|^workflows\//, `${rule}: names a file under workflows/`);
  assert.equal(typeof r.location, 'string');
  return res;
}

const wf = (mutate) => {
  const w = h.baseWorkflow();
  const out = mutate(w);
  return out === undefined ? w : out;
};

// --- workflow.json shape, node, edge, param and input rules (same codes as the installer) ---
const chain = (n) => {
  const nodes = [{ id: 'read', primitive: 'work-fs/read', params: { path: 'notes.txt' } }];
  const edges = [];
  for (let i = 0; i < n; i++) {
    nodes.push({ id: `s${i}`, primitive: 'text/summary', params: {} });
    edges.push({ from: i === 0 ? 'read.content' : `s${i - 1}.summary`, to: `s${i}.text` });
  }
  return { name: h.NAME, nodes, edges };
};
const withInputs = (inputs, params) => ({
  name: h.NAME,
  inputs,
  nodes: [{ id: 'read', primitive: 'work-fs/read', params }],
  edges: [],
});

const WORKFLOW_RULES = [
  ['invalid-json', () => '{not json'],
  ['invalid-shape', (w) => { w.extra = 1; }],
  ['invalid-shape', (w) => { w.edges[0].extra = 1; }],
  ['invalid-name', (w) => { w.name = 'Demo_Note'; }],
  ['name-mismatch', (w) => { w.name = 'other-name'; }],
  ['invalid-description', (w) => { w.description = 'bad\u0007text'; }],
  ['too-many-nodes', () => ({
    name: h.NAME,
    nodes: Array.from({ length: 17 }, (_, i) => ({ id: `n${i}`, primitive: 'work-fs/list' })),
    edges: [],
  })],
  ['invalid-node-id', (w) => { w.nodes[0].id = 'Read'; }],
  ['duplicate-node-id', (w) => { w.nodes[1].id = 'read'; }],
  ['unknown-primitive', (w) => { w.nodes[0].primitive = 'nope/none'; }],
  ['unknown-param', (w) => { w.nodes[0].params.bogus = 1; }],
  ['missing-param', (w) => { w.nodes[0].params = {}; }],
  ['invalid-param', (w) => { w.nodes[1].params['max-lines'] = 101; }],
  ['invalid-edge', (w) => { w.edges[0].from = 'readcontent'; }],
  ['unknown-port', (w) => { w.edges[0].to = 'sum.nope'; }],
  ['type-mismatch', (w) => {
    w.nodes.push({ id: 'store', primitive: 'media/store' });
    w.edges[0].to = 'store.media';
  }],
  ['duplicate-input', (w) => {
    w.nodes.push({ id: 'r2', primitive: 'work-fs/read', params: { path: 'b.txt' } });
    w.edges.push({ from: 'r2.content', to: 'sum.text' });
  }],
  ['unconnected-input', (w) => { w.edges = []; }],
  ['cycle', () => ({
    name: h.NAME,
    nodes: [{ id: 'a', primitive: 'text/summary', params: {} }, { id: 'b', primitive: 'text/summary', params: {} }],
    edges: [{ from: 'a.summary', to: 'b.text' }, { from: 'b.summary', to: 'a.text' }],
  })],
  ['too-deep', () => chain(8)],
  ['invalid-inputs', () => withInputs({}, { path: 'notes.txt' })],
  ['unknown-input', () => withInputs({ f: { type: 'file-name' } }, { path: { input: 'nope' } })],
  ['input-not-allowed', () => withInputs({ f: { type: 'string', max: 10 } }, { path: { input: 'f' } })],
  ['unused-input', () => withInputs({ f: { type: 'file-name' } }, { path: 'notes.txt' })],
];

for (const [rule, mutate] of WORKFLOW_RULES) {
  test(`workflow.json refused: ${rule}${rule === 'invalid-shape' ? ' (variant)' : ''}`, () => {
    const { root } = h.good({ 'workflow.json': wf(mutate) });
    expectRule(rule, root);
  });
}

// --- primitive policy: snapshot, versions, open items ---
test('refused: unknown-version (entry names a version the snapshot does not have)', () => {
  const e = h.baseEntry();
  e.primitives[0].version = '9.9.9';
  expectRule('unknown-version', h.good({ 'entry.json': e }).root);
});

test('refused: primitive-not-runnable (runnable:false in the snapshot)', () => {
  const w = {
    name: h.NAME,
    nodes: [{ id: 't', primitive: 'table/transform', params: { column: 'a', operator: 'eq', value: 1 } }],
    edges: [],
  };
  expectRule('primitive-not-runnable', h.good({ 'workflow.json': w }).root);
});

for (const [rule, prim, params] of [
  ['bridge-shortcut-refused', 'bridge/call', { function: 'fake-function' }],
  ['bridge-shortcut-refused', 'shortcut/request', { shortcut: 'fake-shortcut' }],
  ['records-primitive-refused', 'records/query-request', {}],
  ['records-primitive-refused', 'records/query-fetch', { 'request-id': 'fake' }],
]) {
  test(`refused: ${rule} (${prim})`, () => {
    const w = { name: h.NAME, nodes: [{ id: 'x', primitive: prim, params }], edges: [] };
    expectRule(rule, h.good({ 'workflow.json': w }).root);
  });
}

// --- entry.json ---
const ENTRY_RULES = [
  ['entry-invalid-json', () => '{nope'],
  ['entry-shape', (e) => { e.extra = 1; }],
  ['entry-shape', (e) => { delete e.author; }],
  ['entry-shape', (e) => { e.description = ''; }],
  ['entry-license', (e) => { e.license = 'MIT'; }],
  ['entry-author-mismatch', (e) => { e.author = 'someone-else'; }],
  ['entry-primitives-mismatch', (e) => { e.primitives = e.primitives.slice(1); }],
  ['entry-primitives-mismatch', (e) => { e.primitives.push({ id: 'media/store', version: '1.0.0' }); }],
  ['entry-permissions-mismatch', (e) => { e.permissions = ['network']; }],
  ['entry-side-effects-mismatch', (e) => { e['side-effects'] = ['local-artifact']; }],
];
for (const [rule, mutate] of ENTRY_RULES) {
  test(`entry.json refused: ${rule}`, () => {
    const e = h.baseEntry();
    const out = mutate(e);
    expectRule(rule, h.good({ 'entry.json': out === undefined ? e : out }).root);
  });
}

test('entry.json compares as sets: order of primitives, permissions and side effects does not matter', () => {
  const e = h.baseEntry();
  e.primitives.reverse();
  const res = h.run(h.good({ 'entry.json': e }).root);
  assert.deepEqual(res.refusals, []);
});

// --- layout, file kinds, sizes ---
test('refused: extra-file (anything beyond workflow.json and entry.json)', () => {
  expectRule('extra-file', h.good({ 'README.md': 'x' }).root);
});
test('refused: extra-file for a script', () => {
  expectRule('extra-file', h.good({ 'index.js': 'x' }).root);
});
test('refused: missing-file (entry.json absent)', () => {
  expectRule('missing-file', h.good({ 'entry.json': null }).root);
});
test('refused: missing-file (workflow.json absent)', () => {
  expectRule('missing-file', h.good({ 'workflow.json': null }).root);
});
test('refused: bad-layout (upper-case author folder)', () => {
  const { root } = h.tree({ 'workflow.json': h.baseWorkflow(), 'entry.json': h.baseEntry() }, { author: 'Example-User' });
  expectRule('bad-layout', root);
});
test('refused: bad-layout (file directly under workflows/<author>/)', () => {
  const { root, dir } = h.good();
  require('node:fs').writeFileSync(require('node:path').join(dir, '..', 'stray.json'), '{}');
  expectRule('bad-layout', root);
});
test('refused: bad-layout (extra nesting under the workflow folder)', () => {
  const { root, dir } = h.good();
  require('node:fs').mkdirSync(require('node:path').join(dir, 'sub'));
  expectRule('bad-layout', root);
});
test('refused: bad-layout (workflow folder name is not a valid workflow name)', () => {
  const { root } = h.tree({ 'workflow.json': h.baseWorkflow(), 'entry.json': h.baseEntry() }, { name: 'Bad_Name' });
  expectRule('bad-layout', root);
});

test('refused: symlink (workflow.json is a link; nothing is read through it)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { root, dir } = h.good({ 'workflow.json': null });
  const target = path.join(h.tmp(), 'target.json');
  fs.writeFileSync(target, JSON.stringify(h.baseWorkflow()));
  fs.symlinkSync(target, path.join(dir, 'workflow.json'));
  expectRule('symlink', root);
});
test('refused: symlink (the workflow folder is a link)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { root, dir } = h.good();
  const moved = path.join(h.tmp(), 'real');
  fs.renameSync(dir, moved);
  fs.symlinkSync(moved, dir);
  expectRule('symlink', root);
});
test('refused: file-mode (executable bit)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { root, dir } = h.good();
  fs.chmodSync(path.join(dir, 'workflow.json'), 0o755);
  expectRule('file-mode', root);
});
test('refused: not-regular-file (a fifo is never opened)', () => {
  const { execFileSync } = require('node:child_process');
  const path = require('node:path');
  const { root, dir } = h.good({ 'workflow.json': null });
  execFileSync('mkfifo', [path.join(dir, 'workflow.json')]);
  const out = h.cli(root, [], 10000);
  assert.notEqual(out.status, null, 'the checker must not hang on a fifo');
  assert.match(out.out, /not-regular-file/);
});
test('refused: file-too-large for workflow.json, before parsing', () => {
  const { root } = h.good({ 'workflow.json': Buffer.alloc(65537, 'x') });
  const res = expectRule('file-too-large', root);
  assert.ok(!h.rulesOf(res).includes('invalid-json'), 'an oversized file is never parsed');
});
test('refused: file-too-large for entry.json, before parsing', () => {
  const { root } = h.good({ 'entry.json': Buffer.alloc(16385, 'x') });
  const res = expectRule('file-too-large', root);
  assert.ok(!h.rulesOf(res).includes('entry-invalid-json'));
});
test('workflow.json at exactly the installer limit (65536 bytes) is not refused for size', () => {
  const w = h.baseWorkflow();
  const text = JSON.stringify(w);
  const pad = ' '.repeat(65536 - Buffer.byteLength(text));
  const res = h.run(h.good({ 'workflow.json': text + pad }).root);
  assert.ok(!h.rulesOf(res).includes('file-too-large'));
  assert.equal(res.ok, true);
});

// --- nothing contributed is executed ---
test('the checker reads files as data and runs nothing contributed', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const marker = path.join(h.tmp(), 'ran');
  const script = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x');`;
  const { root, dir } = h.good({ 'index.js': script });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ main: 'index.js', scripts: { postinstall: 'node index.js' } }));
  expectRule('extra-file', root);
  assert.equal(fs.existsSync(marker), false);
  const src = fs.readFileSync(h.CHECKER, 'utf8');
  assert.doesNotMatch(src, /child_process|\beval\s*\(|new Function|node:vm/);
  assert.doesNotMatch(src, /require\(\s*[^'"\s]/, 'only literal requires');
  const requires = [...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  assert.ok(requires.length > 0 && requires.every((m) => m.startsWith('node:')), `builtin-only requires: ${requires}`);
  assert.equal(h.run(root).ok, false);
});
