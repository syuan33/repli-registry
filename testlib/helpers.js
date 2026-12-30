'use strict';
// Test support. Every secret, host, address and path below is an obviously fake placeholder.
// Token-shaped strings are assembled at run time so this source holds no contiguous token.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const REPO = path.join(__dirname, '..');
const CHECKER = path.join(REPO, 'scripts', 'check.js');
const SNAPSHOT = path.join(REPO, 'snapshot', 'registry.json');
const check = require(CHECKER);

const AUTHOR = 'example-user';
const NAME = 'demo-note';

const baseWorkflow = () => ({
  name: NAME,
  description: 'Summarise notes.txt',
  nodes: [
    { id: 'read', primitive: 'work-fs/read', params: { path: 'notes.txt' } },
    { id: 'sum', primitive: 'text/summary', params: { 'max-lines': 5 } },
  ],
  edges: [{ from: 'read.content', to: 'sum.text' }],
});

const baseEntry = () => ({
  author: AUTHOR,
  description: 'Summarise notes.txt',
  license: 'Apache-2.0',
  primitives: [
    { id: 'text/summary', version: '1.0.0' },
    { id: 'work-fs/read', version: '1.0.0' },
  ],
  permissions: ['storage'],
  'side-effects': ['none'],
});

const fetchWorkflow = (url) => ({
  name: NAME,
  description: 'Fetch a file and store it',
  nodes: [
    { id: 'fetch', primitive: 'media/fetch', params: { url } },
    { id: 'store', primitive: 'media/store' },
  ],
  edges: [{ from: 'fetch.media', to: 'store.media' }],
});

const fetchEntry = () => ({
  author: AUTHOR,
  description: 'Fetch a file and store it',
  license: 'Apache-2.0',
  primitives: [
    { id: 'media/fetch', version: '1.0.0' },
    { id: 'media/store', version: '1.0.0' },
  ],
  permissions: ['network', 'storage'],
  'side-effects': ['local-artifact'],
});

const clone = (x) => JSON.parse(JSON.stringify(x));
const tmpDirs = [];
function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'registry-check-'));
  tmpDirs.push(d);
  return d;
}
function cleanup() {
  for (const d of tmpDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
}

const asText = (v) => (typeof v === 'string' || Buffer.isBuffer(v) ? v : JSON.stringify(v));

// Builds <root>/workflows/<author>/<name>/ from { 'workflow.json': obj|string|Buffer, ... }.
// A value of null skips the file. Returns { root, dir }.
function tree(files, { author = AUTHOR, name = NAME } = {}) {
  const root = tmp();
  const dir = path.join(root, 'workflows', author, name);
  fs.mkdirSync(dir, { recursive: true });
  for (const [f, v] of Object.entries(files)) {
    if (v !== null) fs.writeFileSync(path.join(dir, f), asText(v));
  }
  return { root, dir };
}

const good = (over = {}) => tree({ 'workflow.json': baseWorkflow(), 'entry.json': baseEntry(), ...over });

const run = (root, extra = {}) => check.checkTree({ root, snapshot: SNAPSHOT, ...extra });
const rulesOf = (res) => res.refusals.map((r) => r.rule);

// CLI run through a real process; a timeout turns a hang into a failure.
function cli(root, args = [], timeout = 15000) {
  const r = spawnSync(process.execPath, [CHECKER, '--root', root, '--snapshot', SNAPSHOT, ...args], {
    encoding: 'utf8',
    timeout,
  });
  return { status: r.status, out: `${r.stdout || ''}${r.stderr || ''}`, stdout: r.stdout || '', stderr: r.stderr || '' };
}

module.exports = {
  REPO, CHECKER, SNAPSHOT, check, AUTHOR, NAME,
  baseWorkflow, baseEntry, fetchWorkflow, fetchEntry, clone, tmp, cleanup, tree, good, run, rulesOf, cli,
};
