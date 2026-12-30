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
const lines = () => noComments(read()).split('\n');

test('exactly one workflow file exists, and it triggers on pull_request only', () => {
  const dir = path.join(h.REPO, '.github', 'workflows');
  assert.ok(fs.existsSync(dir));
  assert.deepEqual(fs.readdirSync(dir), ['check.yml']);
  const t = noComments(read());
  assert.match(t, /^on:\s*\n\s+pull_request:/m);
  assert.doesNotMatch(t, /pull_request_target|workflow_run|workflow_dispatch|\bpush:|schedule:|issue_comment/);
});

test('token is read-only: top-level permissions are contents: read and nothing is write', () => {
  const t = noComments(read());
  assert.match(t, /^permissions:\s*\n\s+contents:\s*read\s*$/m);
  assert.doesNotMatch(t, /:\s*write\b|write-all/);
});

test('runs on a GitHub-hosted runner, never self-hosted, with a timeout', () => {
  const t = noComments(read());
  const runners = [...t.matchAll(/^\s*runs-on:\s*(.+)$/gm)].map((m) => m[1].trim());
  assert.ok(runners.length >= 1);
  for (const r of runners) assert.match(r, /^ubuntu-(latest|\d\d\.\d\d)$/);
  assert.doesNotMatch(t, /self-hosted/i);
  assert.match(t, /timeout-minutes:\s*\d+/);
});

test('every action is pinned by a full commit SHA', () => {
  const uses = lines().filter((l) => /^\s*-?\s*uses:/.test(l));
  assert.ok(uses.length >= 1);
  for (const l of uses) assert.match(l, /uses:\s*[\w.-]+\/[\w./-]+@[0-9a-f]{40}(\s+#.*)?\s*$/, l);
});

test('every checkout sets persist-credentials: false', () => {
  const t = noComments(read());
  const checkouts = t.split(/\n(?=\s*-\s)/).filter((s) => /uses:\s*actions\/checkout@/.test(s));
  assert.ok(checkouts.length >= 2, 'one checkout for the base (checker), one for the PR (data)');
  for (const c of checkouts) assert.match(c, /persist-credentials:\s*false/);
});

test('no secrets are referenced', () => {
  const t = noComments(read());
  assert.doesNotMatch(t, /secrets\./);
  assert.doesNotMatch(t, /GITHUB_TOKEN/);
});

test('the checker and snapshot come from the base commit; the PR checkout is data only', () => {
  const t = noComments(read());
  assert.match(t, /ref:\s*\$\{\{\s*github\.event\.pull_request\.base\.sha\s*\}\}/, 'base checkout by base sha');
  assert.match(t, /ref:\s*\$\{\{\s*github\.event\.pull_request\.head\.sha\s*\}\}/, 'PR head checkout by head sha');
  const run = t.replace(/\\\n\s*/g, ' ').split('\n').filter((l) => /node\s+\S*check\.js/.test(l));
  assert.equal(run.length, 1, 'one checker invocation');
  const cmd = run[0];
  assert.doesNotMatch(cmd, /node\s+(\.\/)?scripts\/check\.js/, 'not the PR checkout copy');
  assert.match(cmd, /--snapshot\s+\S*base\S*\/snapshot\/registry\.json|--snapshot\s+"?\$\{?BASE/i, 'snapshot from the base checkout');
  assert.match(cmd, /--root\s+\S*(pr|head)/i, 'tree to check is the PR checkout');
  assert.match(cmd, /--changed/);
  assert.match(cmd, /--author\s+"?\$\{?PR_AUTHOR/);
});

test('the PR author comes from the event through env, and no ${{ }} expression is spliced into a run script', () => {
  const t = noComments(read());
  assert.match(t, /PR_AUTHOR:\s*\$\{\{\s*github\.event\.pull_request\.user\.login\s*\}\}/);
  const blocks = t.split('\n');
  let inRun = false;
  let indent = 0;
  for (const l of blocks) {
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

test('the PR file list is built from the diff of head against base with modes, not from PR content', () => {
  const t = noComments(read());
  assert.match(t, /git\s+diff\b[^\n]*--raw/);
  assert.match(t, /base\.sha/);
});

test('CODEOWNERS covers the checker, snapshot and CI config and says a green check is not approval', () => {
  const f = path.join(h.REPO, '.github', 'CODEOWNERS');
  assert.ok(fs.existsSync(f), '.github/CODEOWNERS exists');
  const t = fs.readFileSync(f, 'utf8');
  for (const p of ['/.github/', '/scripts/', '/snapshot/']) assert.ok(new RegExp(`^${p}\\s+@\\S+`, 'm').test(t), `owner for ${p}`);
  assert.match(t, /green check is not approval/i);
  assert.match(t, /changed file list/i);
});
