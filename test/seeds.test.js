'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const h = require('../testlib/helpers');

test.after(h.cleanup);

const SEEDS = ['summarize-note', 'fetch-and-store'];

test('the snapshot is a byte copy of repli docs/registry.json at the named commit', () => {
  const snap = h.check.loadSnapshot(h.SNAPSHOT);
  assert.ok(snap, 'loadSnapshot returns the parsed snapshot');
  assert.equal(snap.commit, 'd8f49bde1b5fe43a116f19fab3953d628c2b06d5');
  const bytes = fs.readFileSync(h.SNAPSHOT);
  assert.equal(snap.sha256, crypto.createHash('sha256').update(bytes).digest('hex'));
  assert.equal(snap.sha256, '4a59c5920e83af5c7389c345d7c52948cd9b94bc56f8711bfb67c043ec5a72df');
  assert.equal(snap.primitives.get('text/summary').version, '1.0.0');
  assert.equal(snap.primitives.get('table/transform').runnable, false);
});

test('the registry as committed passes the checker (both seeds)', () => {
  const res = h.run(h.REPO);
  assert.deepEqual(res.refusals, []);
  assert.equal(res.ok, true);
});

for (const seed of SEEDS) {
  test(`seed ${seed} is accepted on its own`, () => {
    const src = path.join(h.REPO, 'workflows', 'syuan33', seed);
    const files = Object.fromEntries(['workflow.json', 'entry.json'].map((f) => [f, fs.readFileSync(path.join(src, f))]));
    const { root } = h.tree(files, { author: 'syuan33', name: seed });
    const res = h.run(root);
    assert.deepEqual(res.refusals, []);
    assert.equal(res.ok, true);
  });
}

test('the checker reports that it examined exactly the two seeds', () => {
  const res = h.run(h.REPO);
  assert.equal(res.ok, true);
  assert.equal(res.checked, 2);
});

test('a plain accepted workflow (control)', () => {
  const { root } = h.good();
  const res = h.run(root);
  assert.deepEqual(res.refusals, []);
  assert.equal(res.ok, true);
});

test('author is read from the folder and entry is case-sensitive lower case', () => {
  const { root } = h.good({ 'entry.json': { ...h.baseEntry(), author: 'Example-User' } });
  assert.ok(h.rulesOf(h.run(root)).includes('entry-author-mismatch'));
});
