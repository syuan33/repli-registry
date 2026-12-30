'use strict';
// PR-level rules: who may touch what (M2 A, B, C). `changed` is the PR file list the CI builds from the
// diff of the PR head against the base: [{ path, status, mode }], mode being the new git mode
// ("000000" for a deletion). The PR author comes from the event, never from a PR file.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../testlib/helpers');

test.after(h.cleanup);

const ch = (p, status = 'M', mode = '100644') => ({ path: p, status, mode });
const own = (a = h.AUTHOR, n = h.NAME) => [ch(`workflows/${a}/${n}/workflow.json`, 'A'), ch(`workflows/${a}/${n}/entry.json`, 'A')];

function expect(rule, changed, author = h.AUTHOR, root = h.good().root) {
  const res = h.run(root, { author, changed });
  assert.equal(res.ok, false);
  assert.ok(h.rulesOf(res).includes(rule), `${rule}: got ${JSON.stringify(h.rulesOf(res))}`);
  return res;
}

test('a contribution touching only its own two files passes', () => {
  const res = h.run(h.good().root, { author: h.AUTHOR, changed: own() });
  assert.deepEqual(res.refusals, []);
  assert.equal(res.ok, true);
});
test('the PR author login is compared lower-cased (event login may be mixed case)', () => {
  const res = h.run(h.good().root, { author: 'Example-User', changed: own() });
  assert.deepEqual(res.refusals, []);
});
test('a PR that changes a file in an existing folder of the same author passes', () => {
  const res = h.run(h.good().root, { author: h.AUTHOR, changed: [ch(`workflows/${h.AUTHOR}/${h.NAME}/workflow.json`)] });
  assert.equal(res.ok, true);
});
test('a PR that deletes its own workflow passes', () => {
  const res = h.run(h.good({ 'workflow.json': null, 'entry.json': null }).root, {
    author: h.AUTHOR,
    changed: [ch(`workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, 'D', '000000'), ch(`workflows/${h.AUTHOR}/${h.NAME}/entry.json`, 'D', '000000')],
  });
  assert.deepEqual(h.rulesOf(res), []);
});

// A: <author> must equal the PR author
test('author-mismatch: adding under another author folder', () => {
  expect('author-mismatch', own('someone-else'), h.AUTHOR);
});
test('author-mismatch: changing another author file', () => {
  expect('author-mismatch', [ch('workflows/syuan33/summarize-note/workflow.json')], 'mallory-example', h.REPO);
});
test('author-mismatch: deleting another author file', () => {
  expect('author-mismatch', [ch('workflows/syuan33/summarize-note/entry.json', 'D', '000000')], 'mallory-example', h.REPO);
});
test('author-mismatch: renaming a file out of another author folder', () => {
  expect('author-mismatch', [ch('workflows/syuan33/summarize-note/workflow.json', 'D', '000000'), ch(`workflows/mallory-example/x/workflow.json`, 'A')], 'mallory-example', h.REPO);
});
test('author-mismatch: the author is the event login, not entry.json', () => {
  // entry.json and the folder both say example-user, but the PR author is someone else
  expect('author-mismatch', own(), 'mallory-example');
});
test('author-mismatch: a missing author refuses any workflows/ change (fails closed)', () => {
  const res = h.run(h.good().root, { changed: own() });
  assert.ok(h.rulesOf(res).includes('author-mismatch'));
});

// B: only workflows/<login>/<name>/{workflow.json,entry.json}
for (const p of ['README.md', 'CONTRIBUTING.md', `workflows/${h.AUTHOR}/${h.NAME}/extra.txt`, `workflows/${h.AUTHOR}/${h.NAME}/sub/workflow.json`, `workflows/${h.AUTHOR}/workflow.json`, 'package.json', 'test/x.js']) {
  test(`path-not-allowed: ${p}`, () => {
    expect('path-not-allowed', [...own(), ch(p)]);
  });
}
for (const p of ['.github/workflows/check.yml', '.github/CODEOWNERS', 'scripts/check.js', 'snapshot/registry.json', 'snapshot/SOURCE.json']) {
  test(`maintainer-review-required: ${p}`, () => {
    const res = expect('maintainer-review-required', [ch(p)]);
    assert.ok(res.refusals.some((r) => r.rule === 'maintainer-review-required' && r.file === p));
  });
}
test('a contribution plus a protected path reports both, so the check never reads as clean', () => {
  const res = expect('maintainer-review-required', [...own(), ch('scripts/check.js')]);
  assert.equal(res.ok, false);
});

// C: regular files only
test('symlink: a PR file with mode 120000', () => {
  expect('symlink', [ch(`workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, 'A', '120000')]);
});
test('submodule: a PR path with mode 160000', () => {
  expect('submodule', [ch(`workflows/${h.AUTHOR}/${h.NAME}`, 'A', '160000')]);
});
test('file-mode: an executable PR file (mode 100755)', () => {
  expect('file-mode', [ch(`workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, 'A', '100755')]);
});
test('file-mode: any other mode value', () => {
  expect('file-mode', [ch(`workflows/${h.AUTHOR}/${h.NAME}/entry.json`, 'A', '040000')]);
});
