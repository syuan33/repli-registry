'use strict';
// PR-level rules: who may touch what (M2 A, B, C). `changed` is the PR file list the CI builds from the
// diff of the PR head against the base: [{ path, status, mode }], mode being the new git mode
// ("000000" for a deletion). The PR author comes from the event, never from a PR file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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
test('a PR that deletes its own workflow passes (the folders vanish, as in git)', () => {
  const { root } = h.good();
  fs.rmSync(path.join(root, 'workflows'), { recursive: true, force: true });
  const res = h.run(root, {
    author: h.AUTHOR,
    changed: [ch(`workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, 'D', '000000'), ch(`workflows/${h.AUTHOR}/${h.NAME}/entry.json`, 'D', '000000')],
  });
  assert.deepEqual(res.refusals, []);
  assert.equal(res.ok, true);
});
test('a PR that deletes only entry.json leaves a workflow folder the tree check refuses', () => {
  const { root, dir } = h.good();
  fs.rmSync(path.join(dir, 'entry.json'));
  const res = h.run(root, { author: h.AUTHOR, changed: [ch(`workflows/${h.AUTHOR}/${h.NAME}/entry.json`, 'D', '000000')] });
  assert.ok(h.rulesOf(res).includes('missing-file'));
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
test('two real faults in one PR are both reported, so the check never reads as clean', () => {
  const res = expect('maintainer-review-required', [...own(), ch('scripts/check.js'), ch('README.md')]);
  assert.ok(h.rulesOf(res).includes('path-not-allowed'));
  assert.ok(res.refusals.some((r) => r.rule === 'maintainer-review-required' && r.file === 'scripts/check.js'));
  assert.ok(res.refusals.some((r) => r.rule === 'path-not-allowed' && r.file === 'README.md'));
});
test('an author fault and a protected-path fault are both reported', () => {
  const res = expect('author-mismatch', [...own('someone-else'), ch('.github/workflows/check.yml')]);
  assert.ok(h.rulesOf(res).includes('maintainer-review-required'));
});

// paths that try to look like an allowed path (fail closed; the exact rule may be any of these)
const W = `workflows/${h.AUTHOR}/${h.NAME}`;
const PATH_TRICKS = {
  'quoted path (git quotes odd names)': `"${W}/workflow.json"`,
  'unicode file name': `${W}/workéflow.json`,
  'unicode author folder': `workflows/éxample/${h.NAME}/workflow.json`,
  'octal-escaped unicode as git prints it': `"${W}/work\\303\\251flow.json"`,
  'traversal inside the path': `workflows/${h.AUTHOR}/../other/x/workflow.json`,
  'traversal out of workflows': `${W}/../../../scripts/check.js`,
  'leading dot-slash': `./${W}/workflow.json`,
  'leading slash': `/${W}/workflow.json`,
  'double slash': `workflows//${h.AUTHOR}/${h.NAME}/workflow.json`,
  'trailing slash': `${W}/workflow.json/`,
  backslashes: `workflows\\${h.AUTHOR}\\${h.NAME}\\workflow.json`,
  'mixed-case author folder': `workflows/Example-User/${h.NAME}/workflow.json`,
  'upper-case workflows root': `Workflows/${h.AUTHOR}/${h.NAME}/workflow.json`,
  'upper-case file name': `${W}/Workflow.json`,
  'NUL in the path': `${W}/workflow.json\u0000.txt`,
  'newline in the path': `${W}/workflow.json\n`,
  'empty path': '',
  'a bare folder': `workflows/${h.AUTHOR}`,
};
for (const [label, p] of Object.entries(PATH_TRICKS)) {
  test(`fails closed: ${label}`, () => {
    const res = h.run(h.good().root, { author: h.AUTHOR, changed: [ch(p)] });
    assert.equal(res.ok, false);
    const hits = h.rulesOf(res).filter((r) => ['path-not-allowed', 'author-mismatch', 'bad-layout', 'maintainer-review-required', 'bad-change-list'].includes(r));
    assert.ok(hits.length > 0, JSON.stringify(h.rulesOf(res)));
  });
}

// status values and malformed list entries fail closed with bad-change-list
for (const status of ['R', 'C', 'T', 'U', 'X', 'R100', '', 'added']) {
  test(`bad-change-list: status ${JSON.stringify(status)}`, () => {
    expect('bad-change-list', [ch(`workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, status)]);
  });
}
test('a rename entry carrying an old path is refused (CI diffs with --no-renames, so R never appears)', () => {
  expect('bad-change-list', [{ path: `workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, oldPath: 'workflows/syuan33/summarize-note/workflow.json', status: 'R', mode: '100644' }]);
});
const MALFORMED = {
  'not an array': { path: 'x' },
  'a string': 'workflows/x',
  'null entry': [null],
  'entry is a string': ['workflows/a/b/workflow.json'],
  'entry is an array': [['workflows/a/b/workflow.json', 'A', '100644']],
  'missing path': [{ status: 'A', mode: '100644' }],
  'path is a number': [{ path: 5, status: 'A', mode: '100644' }],
  'path is null': [{ path: null, status: 'A', mode: '100644' }],
  'missing status': [{ path: `workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, mode: '100644' }],
  'missing mode': [{ path: `workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, status: 'A' }],
  'mode is a number': [{ path: `workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, status: 'A', mode: 100644 }],
  'mode is not octal': [{ path: `workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, status: 'A', mode: 'rw-r--r--' }],
  'extra field': [{ path: `workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, status: 'A', mode: '100644', note: 'x' }],
};
for (const [label, list] of Object.entries(MALFORMED)) {
  test(`bad-change-list: ${label}`, () => {
    const res = h.run(h.good().root, { author: h.AUTHOR, changed: list });
    assert.equal(res.ok, false);
    assert.ok(h.rulesOf(res).includes('bad-change-list'), JSON.stringify(h.rulesOf(res)));
  });
}
test('an empty change list is a PR with no files: refused, not a pass', () => {
  const res = h.run(h.good().root, { author: h.AUTHOR, changed: [] });
  assert.equal(res.ok, false);
  assert.ok(h.rulesOf(res).includes('bad-change-list'));
});
test('a deletion carries mode 000000; any other mode on a deletion is refused', () => {
  expect('bad-change-list', [ch(`workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, 'D', '100644')]);
});
test('a non-deletion with mode 000000 is refused', () => {
  expect('bad-change-list', [ch(`workflows/${h.AUTHOR}/${h.NAME}/workflow.json`, 'A', '000000')]);
});
test('a malformed author fails closed (empty, not a string)', () => {
  for (const author of ['', null, 5, 'a b', 'A/B']) {
    const res = h.run(h.good().root, { author, changed: own() });
    assert.equal(res.ok, false, JSON.stringify(author));
    assert.ok(h.rulesOf(res).some((r) => ['author-mismatch', 'bad-author'].includes(r)), JSON.stringify(h.rulesOf(res)));
  }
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
