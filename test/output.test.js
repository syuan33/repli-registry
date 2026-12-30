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

// --- no leak on parse errors, wrong shapes and oversized files (workflow.json and entry.json) ---
const LEAK_CASES = {
  'workflow.json: invalid JSON holding a secret': [{ 'workflow.json': `{"name": "${SECRET}", "nodes": [` }, 'invalid-json'],
  'workflow.json: invalid JSON, secret after the error point': [{ 'workflow.json': `{nope ${SECRET}` }, 'invalid-json'],
  'workflow.json: a JSON array (wrong shape) holding a secret': [{ 'workflow.json': JSON.stringify([SECRET]) }, 'invalid-shape'],
  'workflow.json: a JSON string (wrong shape)': [{ 'workflow.json': JSON.stringify(SECRET) }, 'invalid-shape'],
  'workflow.json: oversized file starting with a secret': [{ 'workflow.json': SECRET + ' '.repeat(65600) }, 'file-too-large'],
  'workflow.json: duplicate keys': [{ 'workflow.json': `{"name":"${SECRET}","name":"x"}` }, 'ANY'],
  'entry.json: invalid JSON holding a secret': [{ 'entry.json': `{"author": "${SECRET}", ` }, 'entry-invalid-json'],
  'entry.json: wrong shape holding a secret': [{ 'entry.json': JSON.stringify([SECRET, EMAIL]) }, 'entry-shape'],
  'entry.json: oversized file starting with a secret': [{ 'entry.json': SECRET + ' '.repeat(16400) }, 'file-too-large'],
  'entry.json: invalid UTF-8 and a secret': [{ 'entry.json': Buffer.concat([Buffer.from(`{"a":"${SECRET}`), Buffer.from([0xff, 0xfe]), Buffer.from('"}')]) }, 'ANY'],
  'workflow.json: byte order mark and a secret': [{ 'workflow.json': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(`{"name":"${SECRET}"`)]) }, 'ANY'],
};
for (const [label, [files, rule]] of Object.entries(LEAK_CASES)) {
  test(`no leak: ${label}`, () => {
    const r = h.cli(h.good(files).root);
    assert.equal(r.status, 1);
    const want = rule === 'ANY' ? '(invalid-json|invalid-shape|invalid-encoding|entry-invalid-json|entry-shape)' : rule;
    assert.match(r.out, new RegExp(want));
    for (const leak of [SECRET, EMAIL, 'jane.doe']) assert.ok(!r.out.includes(leak), `leaked ${leak.slice(0, 4)}`);
    const res = h.run(h.good(files).root);
    assert.ok(!JSON.stringify(res).includes(SECRET), 'the result object holds no matched text either');
    assert.doesNotMatch(r.out, /SyntaxError|Unexpected token|at JSON\.parse|node:internal/, 'no raw JSON.parse message or stack');
  });
}
test('no leak: an unterminated workflow.json prints a plain rule line, no stack and no content', () => {
  const { root, dir } = h.good();
  fs.writeFileSync(path.join(dir, 'workflow.json'), `{"name":"${SECRET}"`);
  const r = h.cli(root);
  assert.match(r.out, /invalid-json/);
  assert.doesNotMatch(r.out, /\n\s+at\s/);
  assert.ok(!r.out.includes(SECRET));
});

// --- the CI list interface: git diff --raw -z --no-renames output ---
const raw = (...entries) => entries.map(([mode, status, p]) => `:100644 ${mode} ${'0'.repeat(40)} ${'1'.repeat(40)} ${status}\0${p}\0`).join('');
function cliRaw(root, text, extra = []) {
  const f = path.join(h.tmp(), 'changed.raw');
  fs.writeFileSync(f, text);
  return h.cli(root, ['--author', h.AUTHOR, '--changed-raw', f, ...extra]);
}
const OWN = `workflows/${h.AUTHOR}/${h.NAME}`;
test('--changed-raw accepts the NUL-separated raw diff of an own contribution', () => {
  const r = cliRaw(h.good().root, raw(['100644', 'M', `${OWN}/workflow.json`], ['100644', 'M', `${OWN}/entry.json`]));
  assert.equal(r.status, 0, r.out);
});
test('--changed-raw: a path with a newline or quote is read as is (-z does not quote)', () => {
  const r = cliRaw(h.good().root, raw(['100644', 'M', `${OWN}/workflow.json`], ['100644', 'A', 'a"b\nc.txt']));
  assert.equal(r.status, 1);
  assert.match(r.out, /path-not-allowed/);
  assert.doesNotMatch(r.out, /\nc\.txt/);
});
test('--changed-raw: a symlink (120000) and a submodule (160000) are refused', () => {
  assert.match(cliRaw(h.good().root, raw(['120000', 'A', `${OWN}/workflow.json`])).out, /symlink/);
  assert.match(cliRaw(h.good().root, raw(['160000', 'A', `${OWN}`])).out, /submodule/);
});
test('--changed-raw: a deletion has mode 000000 and passes for the own folder', () => {
  const root = h.good().root;
  fs.rmSync(path.join(root, 'workflows'), { recursive: true });
  const r = cliRaw(root, raw(['000000', 'D', `${OWN}/workflow.json`], ['000000', 'D', `${OWN}/entry.json`]));
  assert.equal(r.status, 0, r.out);
});
test('--changed-raw: a rename status from a diff taken without --no-renames is refused', () => {
  const text = `:100644 100644 ${'0'.repeat(40)} ${'1'.repeat(40)} R100\0workflows/a/b/workflow.json\0${OWN}/workflow.json\0`;
  const r = cliRaw(h.good().root, text);
  assert.equal(r.status, 1);
  assert.match(r.out, /bad-change-list/);
});
for (const [label, text] of Object.entries({ truncated: `:100644 100644 ${'0'.repeat(40)} ${'1'.repeat(40)} M\0`, garbage: 'hello', 'no trailing NUL': `:100644 100644 ${'0'.repeat(40)} ${'1'.repeat(40)} M\0${OWN}/workflow.json`, empty: '' })) {
  test(`--changed-raw: ${label} input fails closed`, () => {
    const r = cliRaw(h.good().root, text);
    assert.equal(r.status, 1);
    assert.match(r.out, /bad-change-list/);
  });
}
test('--changed and --changed-raw together, or --changed-raw without --author, is a usage error', () => {
  const f = path.join(h.tmp(), 'c');
  fs.writeFileSync(f, '[]');
  const root = h.good().root;
  assert.equal(h.cli(root, ['--author', h.AUTHOR, '--changed', f, '--changed-raw', f]).status, 64);
  assert.equal(h.cli(root, ['--changed-raw', f]).status, 64);
  assert.equal(h.cli(root, ['--changed', f]).status, 64);
});

test('--changed-raw: abbreviated object ids (a diff without --no-abbrev) are refused, not guessed', () => {
  const text = `:100644 100644 abc1234 def5678 M\0${OWN}/workflow.json\0`;
  const r = cliRaw(h.good().root, text);
  assert.equal(r.status, 1);
  assert.match(r.out, /bad-change-list/);
});
