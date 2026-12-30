'use strict';
// D: logs are public. A refusal names file, rule and location, never the matched text.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('../testlib/helpers');

test.after(h.cleanup);

const SECRET = 'ghp_' + '0'.repeat(36);
const EMAIL = 'jane.doe@example.com';
const HOST = 'printer.local';
const IP = '10.20.30.40';
const LOCALPATH = '/Users/example/private-notes.txt';
const LEAKS = [SECRET, EMAIL, HOST, IP, LOCALPATH, 'private-notes'];

test('a refusal prints file, rule and location on one line, and none of the matched text', () => {
  const w = h.baseWorkflow();
  w.description = `contact ${EMAIL}`;
  w.nodes[0].params.path = LOCALPATH;
  w.nodes.push({ id: 'fetch', primitive: 'media/fetch', params: { url: `https://${HOST}/a?k=${SECRET}` } });
  w.nodes.push({ id: 'fetch2', primitive: 'media/fetch', params: { url: `http://${IP}/a` } });
  const { root } = h.good({ 'workflow.json': w });
  const r = h.cli(root);
  assert.equal(r.status, 1);
  const file = `workflows/${h.AUTHOR}/${h.NAME}/workflow.json`;
  for (const [rule, loc] of [['personal-data', 'description'], ['local-path', 'nodes[0].params.path'], ['secret', 'nodes[2].params.url'], ['ip-literal', 'nodes[3].params.url']]) {
    assert.ok(r.out.split('\n').some((l) => l.includes(file) && l.includes(rule) && l.includes(loc)), `line for ${rule}`);
  }
  for (const leak of LEAKS) assert.ok(!r.out.includes(leak), `the log must not contain ${leak.slice(0, 4)}...`);
});

test('formatRefusals prints no text beyond file, rule and location', () => {
  const text = h.check.formatRefusals([{ file: 'workflows/a/b/workflow.json', rule: 'secret', location: 'nodes[0].params.path', matched: SECRET, value: SECRET }]);
  assert.match(text, /workflows\/a\/b\/workflow\.json/);
  assert.match(text, /secret/);
  assert.ok(!text.includes(SECRET));
});

test('a contributor-controlled key or id holding a secret is not echoed in a location', () => {
  const w = h.baseWorkflow();
  w.nodes[0].params[SECRET] = 1; // unknown param name
  w.nodes[1].id = SECRET; // invalid node id
  const r = h.cli(h.good({ 'workflow.json': w }).root);
  assert.equal(r.status, 1);
  assert.match(r.out, /unknown-param/);
  assert.ok(!r.out.includes(SECRET));
});

test('a file name with control characters or a workflow command cannot forge log lines', () => {
  const { root, dir } = h.good();
  fs.writeFileSync(path.join(dir, '\u001b[31m\n::error::forged'), 'x');
  const r = h.cli(root);
  assert.equal(r.status, 1);
  assert.match(r.out, /extra-file/);
  assert.doesNotMatch(r.out, /[\u0000-\u0009\u000b-\u001f\u007f]/);
  for (const line of r.out.split('\n')) assert.ok(!line.startsWith('::'), `line starts a workflow command: ${JSON.stringify(line)}`);
});

test('the success and the failure text both say the checker does not replace workflow install on the installer host', () => {
  for (const root of [h.good().root, h.good({ 'entry.json': null }).root]) {
    const r = h.cli(root);
    assert.match(r.out, /does not replace/i);
    assert.match(r.out, /workflow install/);
    assert.match(r.out, /installer'?s? host|host of the installer|on the installer/i);
  }
});

test('the CLI exits 0 on an accepted tree and 1 on a refused one, 64 on a usage error', () => {
  assert.equal(h.cli(h.good().root).status, 0);
  assert.equal(h.cli(h.good({ 'entry.json': null }).root).status, 1);
  const r = require('node:child_process').spawnSync(process.execPath, [h.CHECKER], { encoding: 'utf8', timeout: 10000 });
  assert.equal(r.status, 64);
});

test('the CLI accepts --author and a --changed JSON file (the CI interface)', () => {
  const { root } = h.good();
  const f = path.join(h.tmp(), 'changed.json');
  fs.writeFileSync(f, JSON.stringify([{ path: 'README.md', status: 'M', mode: '100644' }]));
  const r = h.cli(root, ['--author', h.AUTHOR, '--changed', f]);
  assert.equal(r.status, 1);
  assert.match(r.out, /path-not-allowed/);
});
