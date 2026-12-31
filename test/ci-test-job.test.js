'use strict';
// Pins the properties of the "test" job (.github/workflows/test.yml): it runs `node --test` on the pull
// request's own code, so it is safe only because it has a read-only token, no secrets and no pull_request_target.
// A green test job is not approval (CONTRIBUTING). The check workflow stays pull_request only.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('../testlib/helpers');

const FILE = path.join(h.REPO, '.github', 'workflows', 'test.yml');
const text = () => {
  assert.ok(fs.existsSync(FILE), '.github/workflows/test.yml exists');
  return fs.readFileSync(FILE, 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
};

test('triggers on pull_request and on push to main only', () => {
  const t = text();
  assert.match(t, /^on:\s*\n\s+pull_request:\s*\n\s+push:\s*\n\s+branches:\s*\[\s*main\s*\]\s*$/m);
  assert.doesNotMatch(t, /pull_request_target|workflow_run|workflow_dispatch|schedule:|issue_comment/);
});

test('has one job named test, which runs node --test', () => {
  const t = text();
  assert.deepEqual([...t.slice(t.search(/^jobs:/m)).matchAll(/^  ([\w-]+):\s*$/gm)].map((m) => m[1]), ['test']);
  assert.match(t, /^\s*(-\s+)?run:\s*node --test\s*$/m);
});

test('GitHub-hosted runner, with a job timeout', () => {
  const t = text();
  assert.match(t, /^\s*runs-on:\s*ubuntu-(latest|\d\d\.\d\d)\s*$/m);
  assert.doesNotMatch(t, /self-hosted/i);
  assert.match(t, /^\s*timeout-minutes:\s*\d+\s*$/m);
});

test('token is read-only, no secrets, no write', () => {
  const t = text();
  assert.match(t, /^permissions:\s*\n\s+contents:\s*read\s*$/m);
  assert.doesNotMatch(t, /:\s*write\b|write-all/);
  assert.doesNotMatch(t, /secrets\.|GITHUB_TOKEN/);
});

test('every action is pinned by a full commit SHA and checkout does not persist credentials', () => {
  const t = text();
  const all = [...t.matchAll(/\buses\s*:\s*(\S+)/g)].map((m) => m[1]);
  assert.ok(all.length >= 1);
  for (const u of all) assert.match(u, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/, `unpinned: ${u}`);
  assert.equal((t.match(/\buses\s*:/g) || []).length, all.length);
  assert.match(t, /^\s*persist-credentials:\s*false\s*$/m);
});

test('nothing masks the exit status of node --test', () => {
  const t = text();
  assert.doesNotMatch(t, /continue-on-error|^\s*(-\s+)?if\s*:|\|\|\s*(true|:)|\bexit\s+0\b|\bset\s+\+e\b/m);
});

test('CONTRIBUTING says a green test job is not approval', () => {
  const t = fs.readFileSync(path.join(h.REPO, 'CONTRIBUTING.md'), 'utf8');
  assert.match(t, /test job[^.\n]*(runs|run)[^.\n]*pull request's own code[^.\n]*not approval/i);
});

test('the check workflow does not run on push', () => {
  const t = fs.readFileSync(path.join(h.REPO, '.github', 'workflows', 'check.yml'), 'utf8')
    .split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
  assert.doesNotMatch(t, /\bpush:/);
});
