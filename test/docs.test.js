'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const h = require('../testlib/helpers');

const read = (f) => {
  const p = path.join(h.REPO, f);
  assert.ok(fs.existsSync(p), `${f} exists`);
  return fs.readFileSync(p, 'utf8');
};

test('CONTRIBUTING states the layout, the PR-scope rule and that a green check is not approval', () => {
  const t = read('CONTRIBUTING.md');
  assert.match(t, /workflows\/<login>\/<name>\/workflow\.json/);
  assert.match(t, /entry\.json/);
  assert.match(t, /lower.?case/i);
  assert.match(t, /green check is not approval/i);
  assert.match(t, /changed file list/i);
  assert.match(t, /\.github/);
  assert.match(t, /snapshot/i);
  // the checker is named as a path a maintainer must review
  assert.match(t, /maintainer[^]{0,300}review[^]{0,300}scripts\/check\.js|scripts\/check\.js[^]{0,300}maintainer[^]{0,300}review/i);
});

test('CONTRIBUTING says the host scan is by name only, resolves no DNS, and people still read the URLs', () => {
  const t = read('CONTRIBUTING.md');
  assert.match(t, /by name only/i);
  assert.match(t, /(does not|never|no) (resolve|look ?up)[^.\n]*DNS|no DNS/i);
  assert.match(t, /(maintainer|installer)[^.\n]*read[^.\n]*URLs?/i);
  assert.match(t, /public host names? (are|is) allowed|allows? public host names?/i);
  assert.match(t, /localhost/i);
  assert.match(t, /IP (literal|address)/i);
});

test('CONTRIBUTING is honest about the limits of the check', () => {
  const t = read('CONTRIBUTING.md');
  assert.match(t, /does not replace/i);
  assert.match(t, /workflow install/);
  assert.match(t, /(PR|pull request)[^.\n]*(can|may)[^.\n]*(rewrite|change|edit)[^.\n]*(job|workflow file|check)/i, 'a PR can rewrite the job and show green');
  assert.match(t, /executes? nothing|never executes?|does not execute/i);
  // pull_request_target may be mentioned only to say it is not used
  for (const sentence of t.split(/(?<=[.!?])\s+|\n{2,}/).filter((x) => /pull_request_target/.test(x))) {
    assert.match(sentence, /\b(not|never|no)\b/i, sentence);
  }
});

test('CONTRIBUTING: the usage threshold has no automation and meeting it publishes nothing', () => {
  const t = read('CONTRIBUTING.md');
  assert.match(t, /two distinct authors/i);
  assert.match(t, /publishes nothing|does not publish|never publishes/i);
  assert.match(t, /no automation|not automated|by hand|manually/i);
});

test('CONTRIBUTING: model steps are accepted, must show model-egress, and a remote-model host refuses them when fed sensitive data', () => {
  const t = read('CONTRIBUTING.md');
  assert.match(t, /model step/i);
  assert.match(t, /model-egress/);
  assert.match(t, /remote model/i);
  assert.match(t, /sensitive data/i);
  assert.match(t, /at most two model steps|two model steps/i);
  assert.match(t, /does not replace[^.\n]*workflow install/i);
  assert.match(t, /host whose model is remote[^.\n]*refuse[^.\n]*install|remote model[^.\n]*refuse[^.\n]*install/i);
});

test('CONTRIBUTING: bridge/call, shortcut/request and records query primitives are refused in this version', () => {
  const t = read('CONTRIBUTING.md');
  assert.match(t, /bridge\/call/);
  assert.match(t, /shortcut\/request/);
  assert.match(t, /records/i);
  assert.match(t, /refused/i);
});

test('CONTRIBUTING names the reserved placeholder hosts, and says a refusal never prints the matched text', () => {
  const t = read('CONTRIBUTING.md');
  assert.match(t, /example\.com/);
  assert.match(t, /example\.org/);
  assert.match(t, /\.invalid/);
  assert.match(t, /never (prints|shows|echoes)[^.\n]*(matched|text)/i);
});

test('README no longer says nothing is built, and lists the two seed workflows', () => {
  const t = read('README.md');
  assert.doesNotMatch(t, /not built yet/i);
  assert.doesNotMatch(t, /No workflows are published here yet/i);
  assert.doesNotMatch(t, /contributions are not accepted yet/i);
  assert.match(t, /summarize-note/);
  assert.match(t, /fetch-and-store/);
  assert.match(t, /CONTRIBUTING\.md/);
  assert.match(t, /no primitive/i, 'still says no primitives are published');
  assert.match(t, /does not (enable|install)|still has to install and enable/i);
});

test('README does not claim the check proves a workflow safe or approved', () => {
  const t = read('README.md');
  assert.doesNotMatch(t, /(verified|certified|approved|guaranteed) (safe|secure)/i);
  assert.match(t, /green check is not approval|not an approval/i);
});

test('the seeds carry author, license and are listed with their derived permissions', () => {
  for (const [name, perms] of [['summarize-note', 'storage'], ['fetch-and-store', 'network']]) {
    const e = JSON.parse(fs.readFileSync(path.join(h.REPO, 'workflows', 'syuan33', name, 'entry.json'), 'utf8'));
    assert.equal(e.license, 'Apache-2.0');
    assert.ok(e.permissions.includes(perms));
  }
  // the checker itself must agree the folder is accepted; today it answers not-implemented
  assert.equal(h.run(h.REPO).ok, true);
});

test('CONTRIBUTING states that the PR diff is taken against the base commit, so a branch behind main must be updated', () => {
  const t = read('CONTRIBUTING.md');
  assert.match(t, /(up to date|rebase|merge main|merge the base)[^.\n]*/i);
  assert.match(t, /behind[^.\n]*(main|base)[^.\n]*(refused|fails?|shows?)|(refused|fails?|shows?)[^.\n]*behind[^.\n]*(main|base)/i);
  assert.match(t, /base commit/i);
});

test('CONTRIBUTING says which harmless text the host scan still refuses', () => {
  const t = read('CONTRIBUTING.md');
  assert.match(t, /still refuse[sd]?/i);
  assert.match(t, /\/\/TODO/);
  assert.match(t, /1\.2\.3\.4/);
  assert.match(t, /\.local/);
});
