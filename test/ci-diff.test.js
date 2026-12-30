'use strict';
// Runs the workflow's own diff and checker commands, as written in check.yml, on a temporary git repository.
// This is the end-to-end row for the CI path: git's raw output must be what the checker reads.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const h = require('../testlib/helpers');

test.after(h.cleanup);

const YML = path.join(h.REPO, '.github', 'workflows', 'check.yml');
function commands() {
  assert.ok(fs.existsSync(YML), 'check.yml exists');
  const t = fs.readFileSync(YML, 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  const runs = [...t.matchAll(/^\s*run:\s*(.+)$/gm)].map((m) => m[1]);
  const diff = runs.find((r) => /git -C pr diff/.test(r));
  const check = runs.find((r) => /check\.js/.test(r));
  assert.ok(diff, 'a one-line diff command in the workflow');
  assert.ok(check, 'a one-line checker command in the workflow');
  return { diff, check };
}
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false', '-C', cwd, ...args], { encoding: 'utf8' }).trim();

// base: a repo with a README and (optionally) another author's workflow; head: built by `change`
function scenario({ baseFiles = {}, change, author = 'Example-User' }) {
  const dir = h.tmp();
  const pr = path.join(dir, 'pr');
  fs.mkdirSync(pr);
  fs.symlinkSync(h.REPO, path.join(dir, 'base'));
  git(pr, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(pr, 'README.md'), 'x');
  for (const [f, v] of Object.entries(baseFiles)) {
    fs.mkdirSync(path.dirname(path.join(pr, f)), { recursive: true });
    fs.writeFileSync(path.join(pr, f), v);
  }
  git(pr, 'add', '-A');
  git(pr, 'commit', '-q', '-m', 'base');
  const baseSha = git(pr, 'rev-parse', 'HEAD');
  change(pr);
  git(pr, 'add', '-A');
  git(pr, 'commit', '-q', '-m', 'head');
  const headSha = git(pr, 'rev-parse', 'HEAD');
  const env = { ...process.env, BASE_SHA: baseSha, HEAD_SHA: headSha, RUNNER_TEMP: dir, PR_AUTHOR: author };
  const { diff, check } = commands();
  const d = spawnSync('sh', ['-c', diff], { cwd: dir, env, encoding: 'utf8', timeout: 30000 });
  assert.equal(d.status, 0, `the workflow's diff command succeeds: ${d.stderr}`);
  const c = spawnSync('sh', ['-c', check], { cwd: dir, env, encoding: 'utf8', timeout: 30000 });
  return { status: c.status, out: `${c.stdout}${c.stderr}`, dir };
}
const own = (pr) => {
  const d = path.join(pr, 'workflows', 'example-user', 'demo-note');
  fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(d, 'workflow.json'), JSON.stringify(h.baseWorkflow()));
  fs.writeFileSync(path.join(d, 'entry.json'), JSON.stringify(h.baseEntry()));
};

test('CI path: an own contribution (diff command, then checker command) is accepted', () => {
  const r = scenario({ change: own });
  assert.equal(r.status, 0, r.out);
});
test('CI path: a PR that changes only a file of its own folder is accepted', () => {
  const r = scenario({
    baseFiles: {
      'workflows/example-user/demo-note/workflow.json': JSON.stringify(h.baseWorkflow()),
      'workflows/example-user/demo-note/entry.json': JSON.stringify(h.baseEntry()),
    },
    change: (pr) => {
      const w = h.baseWorkflow();
      w.description = 'Summarise notes.txt again';
      const e = h.baseEntry();
      e.description = w.description;
      fs.writeFileSync(path.join(pr, 'workflows/example-user/demo-note/workflow.json'), JSON.stringify(w));
      fs.writeFileSync(path.join(pr, 'workflows/example-user/demo-note/entry.json'), JSON.stringify(e));
    },
  });
  assert.equal(r.status, 0, r.out);
});
test('CI path: a symlink added in the own folder is refused (git mode 120000)', () => {
  const r = scenario({
    change: (pr) => {
      own(pr);
      const f = path.join(pr, 'workflows/example-user/demo-note/workflow.json');
      fs.rmSync(f);
      fs.symlinkSync('../../../README.md', f);
    },
  });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.out, /bad-change-list/, 'refused for its own rule, not because the list was unreadable');
  assert.match(r.out, /symlink/);
});
test('CI path: a rename out of another author folder is refused (shown as delete plus add)', () => {
  const other = { name: 'demo-note', nodes: h.baseWorkflow().nodes, edges: h.baseWorkflow().edges };
  const r = scenario({
    baseFiles: {
      'workflows/other-user/demo-note/workflow.json': JSON.stringify(other),
      'workflows/other-user/demo-note/entry.json': JSON.stringify({ ...h.baseEntry(), author: 'other-user' }),
    },
    change: (pr) => {
      fs.mkdirSync(path.join(pr, 'workflows/example-user'), { recursive: true });
      git(pr, 'mv', 'workflows/other-user/demo-note', 'workflows/example-user/demo-note');
    },
  });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.out, /bad-change-list/, 'refused for its own rule, not because the list was unreadable');
  assert.match(r.out, /author-mismatch/);
});
test('CI path: a rename inside the own folder to a stray name is refused', () => {
  const r = scenario({
    baseFiles: {
      'workflows/example-user/demo-note/workflow.json': JSON.stringify(h.baseWorkflow()),
      'workflows/example-user/demo-note/entry.json': JSON.stringify(h.baseEntry()),
    },
    change: (pr) => git(pr, 'mv', 'workflows/example-user/demo-note/entry.json', 'workflows/example-user/demo-note/extra.json'),
  });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.out, /bad-change-list/, 'refused for its own rule, not because the list was unreadable');
  assert.match(r.out, /path-not-allowed|extra-file|missing-file/);
});
test('CI path: a PR that also edits the checker is flagged for maintainer review', () => {
  const r = scenario({ change: (pr) => { own(pr); fs.mkdirSync(path.join(pr, 'scripts')); fs.writeFileSync(path.join(pr, 'scripts/check.js'), '//'); } });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.out, /bad-change-list/, 'refused for its own rule, not because the list was unreadable');
  assert.match(r.out, /maintainer-review-required/);
});
test('CI path: an executable file is refused (git mode 100755)', () => {
  const r = scenario({ change: (pr) => { own(pr); fs.chmodSync(path.join(pr, 'workflows/example-user/demo-note/entry.json'), 0o755); } });
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.out, /bad-change-list/, 'refused for its own rule, not because the list was unreadable');
  assert.match(r.out, /file-mode/);
});
