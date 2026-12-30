'use strict';
// The literal scan. Every value is an obviously fake placeholder; token shapes are assembled at run time.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../testlib/helpers');

test.after(h.cleanup);

const rep = (c, n) => c.repeat(n);
const SECRETS = {
  'github-token-shape': 'ghp_' + rep('0', 36),
  'api-key-shape': 'sk-' + rep('F', 40),
  'cloud-key-shape': 'AKIA' + rep('X', 16),
  'private-key-block': '-----BEGIN ' + 'PRIVATE KEY-----',
  'bearer-header': 'Bearer ' + rep('f', 32),
  'password-assignment': 'password=' + 'not-a-real-one',
  'jwt-shape': 'eyJ' + rep('a', 20) + '.' + 'eyJ' + rep('b', 20) + '.' + rep('c', 20),
};
const PERSONAL = {
  'email': 'jane.doe@example.com',
  'phone': '+1-555-010-0199',
};
const HOSTS = {
  'mdns-name': 'http://printer.local/a',
  'lan-name': 'nas.lan',
  'tailnet-name': 'box.tailnet.ts.net',
  'localhost': 'localhost:8080',
  'internal-name': 'svc.internal',
  'single-label-url': 'http://intranet/a',
  'lookalike-suffix': 'https://notexample.com/a',
  'placeholder-as-prefix-label': 'https://example.com.example.net/a',
};
const IPS = {
  'ipv4': '10.0.0.5',
  'ipv4-doc-range': '203.0.113.7',
  'ipv4-in-url': 'http://192.0.2.1/a',
  'ipv6-loopback': '::1',
  'ipv6-doc-range': '2001:db8::1',
  'ipv6-bracketed': '[2001:db8::1]',
};
const PATHS = {
  'mac-home': '/Users/example/notes.txt',
  'windows-profile': 'C:\\Users\\example\\n.txt',
  'tilde-home': '~/notes.txt',
  'linux-home': '/home/example/x',
  'parent-traversal': '../notes.txt',
  'file-url': 'file:///etc/hosts',
  'tmp-path': '/tmp/x',
};

const inParam = (v) => {
  const w = h.baseWorkflow();
  w.nodes[0].params.path = v;
  return h.good({ 'workflow.json': w }).root;
};
const inUrl = (v) => h.good({ 'workflow.json': h.fetchWorkflow(v), 'entry.json': h.fetchEntry() }).root;

function expectScan(rule, root, where) {
  const res = h.run(root);
  assert.equal(res.ok, false);
  const hit = res.refusals.find((r) => r.rule === rule);
  assert.ok(hit, `${rule}: got ${JSON.stringify(h.rulesOf(res))}`);
  if (where) assert.equal(hit.location, where);
  return res;
}

for (const [kind, table] of [['secret', SECRETS], ['personal-data', PERSONAL], ['private-host', HOSTS], ['ip-literal', IPS], ['local-path', PATHS]]) {
  for (const [label, value] of Object.entries(table)) {
    test(`scan refuses ${kind}: ${label}`, () => {
      const url = kind === 'private-host' || kind === 'ip-literal' ? inUrl(value.includes('://') || value.startsWith('[') ? value : `https://${value}/a`) : null;
      expectScan(kind, url || inParam(value));
    });
  }
}

test('scan also covers a bare host or address in a plain parameter value', () => {
  expectScan('ip-literal', inParam('10.0.0.5'), 'nodes[0].params.path');
  expectScan('private-host', inParam('nas.lan'), 'nodes[0].params.path');
});

test('scan covers the workflow description', () => {
  const w = h.baseWorkflow();
  w.description = 'token ' + SECRETS['github-token-shape'];
  expectScan('secret', h.good({ 'workflow.json': w }).root, 'description');
});
test('scan covers the entry description', () => {
  const e = h.baseEntry();
  e.description = 'mail ' + PERSONAL.email;
  const res = expectScan('personal-data', h.good({ 'entry.json': e }).root, 'description');
  assert.ok(res.refusals.some((r) => r.file.endsWith('/entry.json')));
});
// E: reserved placeholder names pass, nothing else is exempt
for (const url of ['https://example.com/a.mp3', 'https://www.example.org/a.mp3', 'https://media.example.org/example.mp3', 'http://host.invalid/a', 'https://EXAMPLE.COM/a']) {
  test(`reserved placeholder host is allowed: ${url}`, () => {
    const res = h.run(inUrl(url));
    assert.deepEqual(res.refusals, []);
    assert.equal(res.ok, true);
  });
}
test('the placeholder exemption is for hosts only: an IP literal is still refused', () => {
  expectScan('ip-literal', inUrl('https://192.0.2.1/example.com'));
});
test('the placeholder exemption does not cover a private name that merely contains it', () => {
  expectScan('private-host', inUrl('https://example.com.lan/a'));
});
test('file names, versions and abbreviations in literals are not hosts', () => {
  const w = h.baseWorkflow();
  w.description = 'Summarise notes.txt, version 1.0.0, e.g. a.b';
  const e = h.baseEntry();
  e.description = w.description;
  assert.deepEqual(h.run(h.good({ 'workflow.json': w, 'entry.json': e }).root).refusals, []);
});
