'use strict';
// Checks on the CI definition as text (no YAML dependency). Honest limit, stated in CONTRIBUTING: with
// on: pull_request the workflow file comes from the PR, so a PR can rewrite this job and still show green.
// These tests describe the file on main; they cannot make the check trustworthy against a PR that edits it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('../testlib/helpers');

const FILE = path.join(h.REPO, '.github', 'workflows', 'check.yml');
const read = () => {
  assert.ok(fs.existsSync(FILE), '.github/workflows/check.yml exists');
  return fs.readFileSync(FILE, 'utf8');
};
const noComments = (t) => t.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
const text = () => noComments(read());
// steps: split at list items that start a step ("- name:", "- uses:", "- run:")
const steps = () => text().split(/\n(?=\s*-\s+(?:name|uses|run|id|\{))/).slice(1);
const joined = (t) => t.replace(/\\\n\s*/g, ' ');
const stepWith = (re) => steps().filter((s) => re.test(s));
const pathOf = (s) => (s.match(/^\s*path:\s*["']?([\w./-]+)["']?\s*$/m) || [])[1];

test('the check workflow triggers on pull_request only (a second file, test.yml, holds the test job)', () => {
  const dir = path.join(h.REPO, '.github', 'workflows');
  assert.ok(fs.existsSync(dir));
  assert.deepEqual(fs.readdirSync(dir).sort(), ['check.yml', 'test.yml']);
  const t = text();
  assert.match(t, /^on:\s*\n\s+pull_request:/m);
  assert.doesNotMatch(t, /pull_request_target|workflow_run|workflow_dispatch|\bpush:|schedule:|issue_comment/);
});

test('token is read-only: top-level permissions are contents: read and nothing is write', () => {
  const t = text();
  assert.match(t, /^permissions:\s*\n\s+contents:\s*read\s*$/m);
  assert.doesNotMatch(t, /:\s*write\b|write-all/);
});

test('runs on a GitHub-hosted runner, never self-hosted, with a timeout', () => {
  const t = text();
  const runners = [...t.matchAll(/^\s*runs-on:\s*(.+)$/gm)].map((m) => m[1].trim());
  assert.ok(runners.length >= 1);
  for (const r of runners) assert.match(r, /^ubuntu-(latest|\d\d\.\d\d)$/);
  assert.doesNotMatch(t, /self-hosted/i);
  assert.match(t, /timeout-minutes:\s*\d+/);
});

test('every action is pinned by a full commit SHA, in block, flow or quoted style', () => {
  const t = text();
  const all = [...t.matchAll(/["']?\buses["']?\s*:\s*["']?([^\s"',}#]+)/g)].map((m) => m[1]);
  assert.ok(all.length >= 2, `found uses: ${all}`);
  for (const u of all) {
    assert.doesNotMatch(u, /^(docker:|\.\/|\.\.\/)/, `no docker or local action: ${u}`);
    assert.match(u, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `unpinned action: ${u}`);
  }
  // the count of "uses" tokens equals the count of pinned ones: nothing slips through a different spelling
  assert.equal((t.match(/(^|[\s{,"'-])uses["']?\s*:/gm) || []).length, all.length);
});

test('two checkouts with distinct path: values, each persist-credentials: false', () => {
  const checkouts = stepWith(/uses:\s*actions\/checkout@/);
  assert.equal(checkouts.length, 2);
  const paths = checkouts.map(pathOf);
  assert.ok(paths.every(Boolean), `each checkout has a path: ${paths}`);
  assert.notEqual(paths[0], paths[1]);
  for (const c of checkouts) assert.match(c, /persist-credentials:\s*false/);
});

test('the base checkout is by base.sha, the data checkout by head.sha, with full history', () => {
  const base = stepWith(/uses:\s*actions\/checkout@/).filter((s) => /^\s*ref:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}/m.test(s));
  const head = stepWith(/uses:\s*actions\/checkout@/).filter((s) => /^\s*ref:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/m.test(s));
  assert.equal(base.length, 1, 'exactly one checkout of base.sha');
  assert.equal(head.length, 1, 'exactly one checkout of head.sha');
  assert.match(head[0], /fetch-depth:\s*0/, 'full history, so the base commit is reachable for the diff');
});

test('the checker script and --snapshot are under the base path, --root is the head path', () => {
  const t = text();
  const base = stepWith(/uses:\s*actions\/checkout@/).find((s) => /pull_request\.base\.sha/.test(s));
  const head = stepWith(/uses:\s*actions\/checkout@/).find((s) => /pull_request\.head\.sha/.test(s));
  assert.ok(base && head, 'both checkouts exist');
  const pb = pathOf(base);
  const ph = pathOf(head);
  assert.ok(pb && ph && pb !== ph);
  const cmds = joined(t).split('\n').filter((l) => /\bnode\b[^\n]*check\.js/.test(l));
  assert.equal(cmds.length, 1, 'exactly one checker invocation');
  const cmd = cmds[0];
  const esc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(cmd, new RegExp(`\\bnode\\s+"?(\\./)?${esc(pb)}/scripts/check\\.js\\b`), 'the script is the base copy');
  assert.match(cmd, new RegExp(`--snapshot\\s+"?(\\./)?${esc(pb)}/snapshot/registry\\.json`), 'the snapshot is the base copy');
  assert.match(cmd, new RegExp(`--root\\s+"?(\\./)?${esc(ph)}/?(\\s|"|$)`), 'the tree to check is the head checkout');
  assert.doesNotMatch(cmd, new RegExp(`${esc(ph)}/scripts/check\\.js`), 'never the PR copy of the checker');
  assert.doesNotMatch(cmd, new RegExp(`--snapshot\\s+"?(\\./)?${esc(ph)}/`), 'never the PR copy of the snapshot');
  assert.match(cmd, /--changed-raw\s+\S+/);
  assert.match(cmd, /--author\s+"?\$\{?PR_AUTHOR\}?"?/);
});

test('the PR author, base and head SHAs come from the event through env; no ${{ }} is spliced into a run script', () => {
  const t = text();
  assert.match(t, /PR_AUTHOR:\s*\$\{\{\s*github\.event\.pull_request\.user\.login\s*\}\}/);
  assert.match(t, /BASE_SHA:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}/);
  assert.match(t, /HEAD_SHA:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/);
  let inRun = false;
  let indent = 0;
  for (const l of t.split('\n')) {
    const m = l.match(/^(\s*)(-\s+)?run:\s*(\|.*|>.*)?(.*)$/);
    if (m) {
      inRun = !!m[3];
      indent = m[1].length;
      assert.doesNotMatch(m[4] || '', /\$\{\{/, l);
      continue;
    }
    if (inRun) {
      if (l.trim() && l.search(/\S/) <= indent) inRun = false;
      else assert.doesNotMatch(l, /\$\{\{/, `expression in run script: ${l}`);
    }
  }
});

test('the PR file list is `git diff --raw -z --no-renames` of base against head, by SHA', () => {
  const diff = joined(text()).split('\n').filter((l) => /\bgit\b[^\n]*\bdiff\b/.test(l));
  assert.equal(diff.length, 1, 'one diff command');
  const d = diff[0];
  assert.match(d, /--raw/);
  assert.match(d, /(^|\s)-z(\s|$)/);
  assert.match(d, /--no-renames/);
  assert.match(d, /--no-abbrev/, 'full 40-character ids: the checker reads only those');
  assert.match(d, /\$\{?BASE_SHA\}?/);
  assert.match(d, /\$\{?HEAD_SHA\}?/);
  assert.doesNotMatch(d, /\.\.\./, 'two-dot form: no merge-base guessing');
  assert.doesNotMatch(d, /origin\/|HEAD~|main\b/, 'no branch names, only the event SHAs');
});

// --- the job must be able to fail: nothing masks the checker's or the diff's exit status ---
test('no continue-on-error anywhere, in any spelling', () => {
  assert.doesNotMatch(text(), /continue-on-error/i);
});
test('no `|| true`, `|| :`, `exit 0`, `set +e` or pipe that swallows the status on the checker or diff lines', () => {
  const t = joined(text());
  const lines = t.split('\n').filter((l) => /check\.js|\bgit\b[^\n]*\bdiff\b/.test(l));
  assert.equal(lines.length, 2, 'the diff line and the checker line');
  for (const l of lines) {
    assert.doesNotMatch(l, /\|\|\s*(true|:|exit\s+0|echo)\b/, l);
    assert.doesNotMatch(l, /\bexit\s+0\b/, l);
    assert.doesNotMatch(l, /;\s*(true|:)\s*$/, l);
    assert.doesNotMatch(l, /\|\s*(tee|cat|grep|head|tail|sed|awk|true)\b/, `a pipe can hide the exit status: ${l}`);
  }
  assert.doesNotMatch(t, /\bset\s+\+e\b/);
  assert.doesNotMatch(t, /\bexit\s+0\b/);
});
test('no `if:` anywhere: neither the job nor the checker step can be skipped', () => {
  assert.doesNotMatch(text(), /^\s*(-\s+)?if\s*:/m);
});
test('the checker step comes after both checkouts and after the diff step; one step each', () => {
  const all = steps();
  const idx = (re) => all.map((s, i) => (re.test(s) ? i : -1)).filter((i) => i >= 0);
  const base = idx(/pull_request\.base\.sha\s*\}\}[\s\S]*?(?=$)/).filter((i) => /actions\/checkout/.test(all[i]));
  const head = idx(/pull_request\.head\.sha\s*\}\}/).filter((i) => /actions\/checkout/.test(all[i]));
  const diff = idx(/\bgit\b[^\n]*\bdiff\b/);
  const checker = idx(/\bnode\b[^\n]*check\.js/);
  assert.equal(base.length, 1);
  assert.equal(head.length, 1);
  assert.equal(diff.length, 1);
  assert.equal(checker.length, 1);
  assert.ok(checker[0] > base[0] && checker[0] > head[0], 'after both checkouts');
  assert.ok(checker[0] > diff[0], 'after the diff step');
  assert.ok(diff[0] > head[0] && diff[0] > base[0], 'the diff needs both commits, so it follows both checkouts');
});
test('the file the diff writes is the file passed to --changed-raw', () => {
  const t = joined(text());
  const diff = t.split('\n').find((l) => /\bgit\b[^\n]*\bdiff\b/.test(l));
  const cmd = t.split('\n').find((l) => /\bnode\b[^\n]*check\.js/.test(l));
  assert.ok(diff && cmd);
  const out = (diff.match(/>\s*"?([\w./$\{\}-]+)"?\s*$/) || diff.match(/--output[= ]"?([\w./$\{\}-]+)"?/) || [])[1];
  assert.ok(out, `the diff line redirects to a file: ${diff}`);
  const arg = (cmd.match(/--changed-raw\s+"?([\w./$\{\}-]+)"?/) || [])[1];
  assert.equal(arg, out);
  assert.doesNotMatch(out, /^pr\/|^\.\/pr\//, 'the list is written outside the PR checkout');
});

test('no secrets are referenced', () => {
  const t = text();
  assert.doesNotMatch(t, /secrets\./);
  assert.doesNotMatch(t, /GITHUB_TOKEN/);
});

test('CODEOWNERS covers the checker, snapshot and CI config and says a green check is not approval', () => {
  const f = path.join(h.REPO, '.github', 'CODEOWNERS');
  assert.ok(fs.existsSync(f), '.github/CODEOWNERS exists');
  const t = fs.readFileSync(f, 'utf8');
  for (const p of ['/.github/', '/scripts/', '/snapshot/']) assert.ok(new RegExp(`^${p}\\s+@\\S+`, 'm').test(t), `owner for ${p}`);
  assert.match(t, /green check is not approval/i);
  assert.match(t, /changed file list/i);
});
