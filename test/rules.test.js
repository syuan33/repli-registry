'use strict';
// One refused fixture per rule. A row passes once the checker refuses with that rule; today the stub
// answers only "not-implemented", so each row fails on the missing rule, not on a crash.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../testlib/helpers');

test.after(h.cleanup);

function expectRule(rule, root, extra) {
  const res = h.run(root, extra);
  assert.equal(res.ok, false, `${rule}: must be refused`);
  assert.ok(h.rulesOf(res).includes(rule), `${rule}: got ${JSON.stringify(h.rulesOf(res))}`);
  const r = res.refusals.find((x) => x.rule === rule);
  assert.match(r.file, /^workflows\/[^/]+\/[^/]+\/[^/]+$|^workflows\//, `${rule}: names a file under workflows/`);
  assert.equal(typeof r.location, 'string');
  return res;
}

const wf = (mutate) => {
  const w = h.baseWorkflow();
  const out = mutate(w);
  return out === undefined ? w : out;
};

// --- workflow.json shape, node, edge, param and input rules (same codes as the installer) ---
const chain = (n) => {
  const nodes = [{ id: 'read', primitive: 'work-fs/read', params: { path: 'notes.txt' } }];
  const edges = [];
  for (let i = 0; i < n; i++) {
    nodes.push({ id: `s${i}`, primitive: 'text/summary', params: {} });
    edges.push({ from: i === 0 ? 'read.content' : `s${i - 1}.summary`, to: `s${i}.text` });
  }
  return { name: h.NAME, nodes, edges };
};
const withInputs = (inputs, params) => ({
  name: h.NAME,
  inputs,
  nodes: [{ id: 'read', primitive: 'work-fs/read', params }],
  edges: [],
});

const WORKFLOW_RULES = [
  ['invalid-json', () => '{not json'],
  ['invalid-shape', (w) => { w.extra = 1; }],
  ['invalid-shape', (w) => { w.edges[0].extra = 1; }],
  ['invalid-name', (w) => { w.name = 'Demo_Note'; }],
  ['name-mismatch', (w) => { w.name = 'other-name'; }],
  ['invalid-description', (w) => { w.description = 'bad\u0007text'; }],
  ['too-many-nodes', () => ({
    name: h.NAME,
    nodes: Array.from({ length: 17 }, (_, i) => ({ id: `n${i}`, primitive: 'work-fs/list' })),
    edges: [],
  })],
  ['invalid-node-id', (w) => { w.nodes[0].id = 'Read'; }],
  ['duplicate-node-id', (w) => { w.nodes[1].id = 'read'; }],
  ['unknown-primitive', (w) => { w.nodes[0].primitive = 'nope/none'; }],
  ['unknown-param', (w) => { w.nodes[0].params.bogus = 1; }],
  ['missing-param', (w) => { w.nodes[0].params = {}; }],
  ['invalid-param', (w) => { w.nodes[1].params['max-lines'] = 101; }],
  ['invalid-edge', (w) => { w.edges[0].from = 'readcontent'; }],
  ['unknown-port', (w) => { w.edges[0].to = 'sum.nope'; }],
  ['type-mismatch', (w) => {
    w.nodes.push({ id: 'store', primitive: 'media/store' });
    w.edges[0].to = 'store.media';
  }],
  ['duplicate-input', (w) => {
    w.nodes.push({ id: 'r2', primitive: 'work-fs/read', params: { path: 'b.txt' } });
    w.edges.push({ from: 'r2.content', to: 'sum.text' });
  }],
  ['unconnected-input', (w) => { w.edges = []; }],
  ['cycle', () => ({
    name: h.NAME,
    nodes: [{ id: 'a', primitive: 'text/summary', params: {} }, { id: 'b', primitive: 'text/summary', params: {} }],
    edges: [{ from: 'a.summary', to: 'b.text' }, { from: 'b.summary', to: 'a.text' }],
  })],
  ['too-deep', () => chain(8)],
  ['invalid-inputs', () => withInputs({}, { path: 'notes.txt' })],
  ['unknown-input', () => withInputs({ f: { type: 'file-name' } }, { path: { input: 'nope' } })],
  ['input-not-allowed', () => withInputs({ f: { type: 'string', max: 10 } }, { path: { input: 'f' } })],
  ['unused-input', () => withInputs({ f: { type: 'file-name' } }, { path: 'notes.txt' })],
];

for (const [rule, mutate] of WORKFLOW_RULES) {
  test(`workflow.json refused: ${rule}${rule === 'invalid-shape' ? ' (variant)' : ''}`, () => {
    const { root } = h.good({ 'workflow.json': wf(mutate) });
    expectRule(rule, root);
  });
}

// --- primitive policy: snapshot, versions, open items ---
test('refused: unknown-version (entry names a version the snapshot does not have)', () => {
  const e = h.baseEntry();
  e.primitives[0].version = '9.9.9';
  expectRule('unknown-version', h.good({ 'entry.json': e }).root);
});

test('refused: primitive-not-runnable (runnable:false in the snapshot)', () => {
  const w = {
    name: h.NAME,
    nodes: [{ id: 't', primitive: 'table/transform', params: { column: 'a', operator: 'eq', value: 1 } }],
    edges: [],
  };
  expectRule('primitive-not-runnable', h.good({ 'workflow.json': w }).root);
});

for (const [rule, prim, params] of [
  ['bridge-shortcut-refused', 'bridge/call', { function: 'fake-function' }],
  ['bridge-shortcut-refused', 'shortcut/request', { shortcut: 'fake-shortcut' }],
  ['records-primitive-refused', 'records/query-request', {}],
  ['records-primitive-refused', 'records/query-fetch', { 'request-id': 'fake' }],
]) {
  test(`refused: ${rule} (${prim})`, () => {
    const w = { name: h.NAME, nodes: [{ id: 'x', primitive: prim, params }], edges: [] };
    expectRule(rule, h.good({ 'workflow.json': w }).root);
  });
}

// --- entry.json ---
const ENTRY_RULES = [
  ['entry-invalid-json', () => '{nope'],
  ['entry-shape', (e) => { e.extra = 1; }],
  ['entry-shape', (e) => { delete e.author; }],
  ['entry-shape', (e) => { e.description = ''; }],
  ['entry-license', (e) => { e.license = 'MIT'; }],
  ['entry-author-mismatch', (e) => { e.author = 'someone-else'; }],
  ['entry-primitives-mismatch', (e) => { e.primitives = e.primitives.slice(1); }],
  ['entry-primitives-mismatch', (e) => { e.primitives.push({ id: 'media/store', version: '1.0.0' }); }],
  ['entry-permissions-mismatch', (e) => { e.permissions = ['network']; }],
  ['entry-side-effects-mismatch', (e) => { e['side-effects'] = ['local-artifact']; }],
];
for (const [rule, mutate] of ENTRY_RULES) {
  test(`entry.json refused: ${rule}`, () => {
    const e = h.baseEntry();
    const out = mutate(e);
    expectRule(rule, h.good({ 'entry.json': out === undefined ? e : out }).root);
  });
}

test('entry.json compares as sets: order of primitives, permissions and side effects does not matter', () => {
  const e = h.baseEntry();
  e.primitives.reverse();
  const res = h.run(h.good({ 'entry.json': e }).root);
  assert.deepEqual(res.refusals, []);
});

// --- layout, file kinds, sizes ---
test('refused: extra-file (anything beyond workflow.json and entry.json)', () => {
  expectRule('extra-file', h.good({ 'README.md': 'x' }).root);
});
test('refused: extra-file for a script', () => {
  expectRule('extra-file', h.good({ 'index.js': 'x' }).root);
});
test('refused: missing-file (entry.json absent)', () => {
  expectRule('missing-file', h.good({ 'entry.json': null }).root);
});
test('refused: missing-file (workflow.json absent)', () => {
  expectRule('missing-file', h.good({ 'workflow.json': null }).root);
});
test('refused: bad-layout (upper-case author folder)', () => {
  const { root } = h.tree({ 'workflow.json': h.baseWorkflow(), 'entry.json': h.baseEntry() }, { author: 'Example-User' });
  expectRule('bad-layout', root);
});
test('refused: bad-layout (file directly under workflows/<author>/)', () => {
  const { root, dir } = h.good();
  require('node:fs').writeFileSync(require('node:path').join(dir, '..', 'stray.json'), '{}');
  expectRule('bad-layout', root);
});
test('refused: bad-layout (extra nesting under the workflow folder)', () => {
  const { root, dir } = h.good();
  require('node:fs').mkdirSync(require('node:path').join(dir, 'sub'));
  expectRule('bad-layout', root);
});
test('refused: bad-layout (workflow folder name is not a valid workflow name)', () => {
  const { root } = h.tree({ 'workflow.json': h.baseWorkflow(), 'entry.json': h.baseEntry() }, { name: 'Bad_Name' });
  expectRule('bad-layout', root);
});

test('refused: symlink (workflow.json is a link; nothing is read through it)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { root, dir } = h.good({ 'workflow.json': null });
  const target = path.join(h.tmp(), 'target.json');
  fs.writeFileSync(target, JSON.stringify(h.baseWorkflow()));
  fs.symlinkSync(target, path.join(dir, 'workflow.json'));
  expectRule('symlink', root);
});
test('refused: symlink (the workflow folder is a link)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { root, dir } = h.good();
  const moved = path.join(h.tmp(), 'real');
  fs.renameSync(dir, moved);
  fs.symlinkSync(moved, dir);
  expectRule('symlink', root);
});
test('refused: file-mode (executable bit)', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const { root, dir } = h.good();
  fs.chmodSync(path.join(dir, 'workflow.json'), 0o755);
  expectRule('file-mode', root);
});
test('refused: not-regular-file (a fifo is never opened)', () => {
  const { execFileSync } = require('node:child_process');
  const path = require('node:path');
  const { root, dir } = h.good({ 'workflow.json': null });
  execFileSync('mkfifo', [path.join(dir, 'workflow.json')]);
  const out = h.cli(root, [], 10000);
  assert.notEqual(out.status, null, 'the checker must not hang on a fifo');
  assert.match(out.out, /not-regular-file/);
});
test('refused: file-too-large for workflow.json, before parsing', () => {
  const { root } = h.good({ 'workflow.json': Buffer.alloc(65537, 'x') });
  const res = expectRule('file-too-large', root);
  assert.ok(!h.rulesOf(res).includes('invalid-json'), 'an oversized file is never parsed');
});
test('refused: file-too-large for entry.json, before parsing', () => {
  const { root } = h.good({ 'entry.json': Buffer.alloc(16385, 'x') });
  const res = expectRule('file-too-large', root);
  assert.ok(!h.rulesOf(res).includes('entry-invalid-json'));
});
test('workflow.json at exactly the installer limit (65536 bytes) is not refused for size', () => {
  const w = h.baseWorkflow();
  const text = JSON.stringify(w);
  const pad = ' '.repeat(65536 - Buffer.byteLength(text));
  const res = h.run(h.good({ 'workflow.json': text + pad }).root);
  assert.ok(!h.rulesOf(res).includes('file-too-large'));
  assert.equal(res.ok, true);
});

// --- nothing contributed is executed ---
test('the checker reads files as data and runs nothing contributed', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const marker = path.join(h.tmp(), 'ran');
  const script = `require('node:fs').writeFileSync(${JSON.stringify(marker)}, 'x');`;
  const { root, dir } = h.good({ 'index.js': script });
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ main: 'index.js', scripts: { postinstall: 'node index.js' } }));
  expectRule('extra-file', root);
  assert.equal(fs.existsSync(marker), false);
  const src = fs.readFileSync(h.CHECKER, 'utf8');
  assert.doesNotMatch(src, /child_process|\beval\s*\(|new Function|node:vm/);
  assert.doesNotMatch(src, /require\(\s*[^'"\s]/, 'only literal requires');
  const requires = [...src.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  assert.ok(requires.length > 0 && requires.every((m) => m.startsWith('node:')), `builtin-only requires: ${requires}`);
  assert.equal(h.run(root).ok, false);
});

// --- installer rules, second set (item 7) ---
const fs = require('node:fs');
const path = require('node:path');
const modelNodes = (n) => ({
  name: h.NAME,
  nodes: [
    { id: 'read', primitive: 'work-fs/read', params: { path: 'notes.txt' } },
    ...Array.from({ length: n }, (_, i) => ({ id: `m${i}`, primitive: 'model/summarize', params: { 'max-words': 50 } })),
  ],
  edges: Array.from({ length: n }, (_, i) => ({ from: 'read.content', to: `m${i}.text` })),
});
const modelEntry = () => ({
  ...h.baseEntry(),
  primitives: [{ id: 'model/summarize', version: '1.0.0' }, { id: 'work-fs/read', version: '1.0.0' }],
  permissions: ['network', 'storage'],
  'side-effects': ['model-egress', 'none'],
});
// M2: shared workflows with model steps are accepted (cap of 2 kept). The snapshot gives model/summarize the
// permission "network" and the side-effect "none", so by itself an entry would not show that data may go to a
// model. The checker therefore derives one explicit side-effect value, "model-egress", for any model step, and
// entry.json must list it. On a host whose model is remote the installer still refuses such a workflow when it
// feeds the model sensitive data; this checker does not replace 'workflow install'.
test('two model steps fed by a sensitive read are accepted', () => {
  const res = h.run(h.good({ 'workflow.json': modelNodes(2), 'entry.json': modelEntry() }).root);
  assert.deepEqual(res.refusals, []);
  assert.equal(res.ok, true);
});
test('one model step fed by a sensitive read is accepted (the old sensitive-egress refusal is gone for model steps)', () => {
  const res = h.run(h.good({ 'workflow.json': modelNodes(1), 'entry.json': modelEntry() }).root);
  assert.deepEqual(res.refusals, []);
});
test('workflow.json refused: too-many-model-nodes (3 model steps)', () => {
  expectRule('too-many-model-nodes', h.good({ 'workflow.json': modelNodes(3), 'entry.json': modelEntry() }).root);
});
test('entry refused: a model step without "model-egress" in side-effects (the model permission alone hides the egress)', () => {
  const e = modelEntry();
  e['side-effects'] = ['none'];
  expectRule('entry-side-effects-mismatch', h.good({ 'workflow.json': modelNodes(1), 'entry.json': e }).root);
});
test('entry refused: a model step without the network permission', () => {
  const e = modelEntry();
  e.permissions = ['storage'];
  expectRule('entry-permissions-mismatch', h.good({ 'workflow.json': modelNodes(1), 'entry.json': e }).root);
});
test('entry refused: "model-egress" claimed for a workflow with no model step', () => {
  const e = h.baseEntry();
  e['side-effects'] = ['model-egress', 'none'];
  expectRule('entry-side-effects-mismatch', h.good({ 'entry.json': e }).root);
});
test('model-egress is a single explicit value: it appears once, next to the primitive side effects', () => {
  const e = modelEntry();
  e['side-effects'] = ['model-egress', 'model-egress', 'none'];
  expectRule('entry-side-effects-mismatch', h.good({ 'workflow.json': modelNodes(1), 'entry.json': e }).root);
});
// every other egress refusal stays: a non-model egress step that receives sensitive data is refused
test('guard: a non-model egress primitive fed by a sensitive read is still refused as sensitive-egress', () => {
  const f = altSnapshot((sn) => { prim(sn, 'media/fetch').inputs = { text: 'text' }; });
  const w = {
    name: h.NAME,
    nodes: [{ id: 'read', primitive: 'work-fs/read', params: { path: 'notes.txt' } }, { id: 'fetch', primitive: 'media/fetch', params: { url: 'https://example.com/a' } }],
    edges: [{ from: 'read.content', to: 'fetch.text' }],
  };
  const e = { ...h.baseEntry(), primitives: [{ id: 'media/fetch', version: '1.0.0' }, { id: 'work-fs/read', version: '1.0.0' }], permissions: ['network', 'storage'], 'side-effects': ['local-artifact', 'none'] };
  expectRule('sensitive-egress', h.good({ 'workflow.json': w, 'entry.json': e }).root, { snapshot: f });
});
test('guard: a non-model egress primitive fed from a run input is still refused as sensitive-egress', () => {
  const f = altSnapshot((sn) => { prim(sn, 'media/fetch').inputs = { text: 'text' }; });
  const w = {
    name: h.NAME,
    inputs: { t: { type: 'string', max: 100 } },
    nodes: [{ id: 'fetch', primitive: 'media/fetch', params: { url: 'https://example.com/a' } }],
    edges: [{ from: 'input.t', to: 'fetch.text' }],
  };
  expectRule('sensitive-egress', h.good({ 'workflow.json': w }).root, { snapshot: f });
});
test('guard: only model steps are exempt, decided by the snapshot host-requirement, not by a name', () => {
  const f = altSnapshot((sn) => { prim(sn, 'model/summarize')['host-requirement'] = 'none'; });
  expectRule('sensitive-egress', h.good({ 'workflow.json': modelNodes(1), 'entry.json': modelEntry() }).root, { snapshot: f });
});
test('the media egress primitives have no input port and no runtime param, so sensitive-egress cannot be reached with the current snapshot', () => {
  const snap = h.check.loadSnapshot(h.SNAPSHOT);
  assert.ok(snap, 'snapshot loads');
  const reachable = [...snap.primitives.values()].filter((p) => p.egress && p.runnable && !/^(bridge|shortcut|records)\//.test(p.id) && p['host-requirement'] !== 'model');
  assert.ok(reachable.length >= 3);
  for (const p of reachable) {
    assert.equal(Object.keys(p.inputs).length, 0, `${p.id} inputs`);
    assert.equal(Object.keys(p['runtime-params']).length, 0, `${p.id} runtime-params`);
  }
});

const PARAM_CASES = [
  ['string too long', () => ({ path: 'a'.repeat(1025) })],
  ['string empty', () => ({ path: '' })],
  ['string given a number', () => ({ path: 5 })],
  ['string given null', () => ({ path: null })],
  ['string given an object that is not a binding', () => ({ path: { input: 'f', extra: 1 } })],
];
for (const [label, params] of PARAM_CASES) {
  test(`workflow.json refused: invalid-param (${label})`, () => {
    const w = wf((x) => { x.nodes[0].params = params(); });
    expectRule('invalid-param', h.good({ 'workflow.json': w }).root);
  });
}
const INT_CASES = [['above max', 101], ['below min', 0], ['non-integer', 1.5], ['string', '5'], ['boolean', true], ['null', null]];
for (const [label, v] of INT_CASES) {
  test(`workflow.json refused: invalid-param (int ${label})`, () => {
    expectRule('invalid-param', h.good({ 'workflow.json': wf((x) => { x.nodes[1].params['max-lines'] = v; }) }).root);
  });
}
for (const [label, v] of [['not in the list', 'bogus'], ['wrong case', 'Audio'], ['a number', 1]]) {
  test(`workflow.json refused: invalid-param (enum ${label})`, () => {
    const w = { name: h.NAME, nodes: [{ id: 'r', primitive: 'media/resolve', params: { url: 'https://example.com/a', format: v } }], edges: [] };
    const e = { ...h.baseEntry(), primitives: [{ id: 'media/resolve', version: '1.0.0' }], permissions: ['network'], 'side-effects': ['none'] };
    expectRule('invalid-param', h.good({ 'workflow.json': w, 'entry.json': e }).root);
  });
}
test('workflow.json refused: invalid-param (field-list with a duplicate name)', () => {
  const w = {
    name: h.NAME,
    nodes: [{ id: 'read', primitive: 'work-fs/read', params: { path: 'notes.txt' } }, { id: 'x', primitive: 'model/extract', params: { fields: 'a,a' } }],
    edges: [{ from: 'read.content', to: 'x.text' }],
  };
  expectRule('invalid-param', h.good({ 'workflow.json': w }).root);
});
test('workflow.json refused: invalid-node-id (a node called "input")', () => {
  expectRule('invalid-node-id', h.good({ 'workflow.json': wf((x) => { x.nodes[0].id = 'input'; x.edges[0].from = 'input.content'; }) }).root);
});
test('workflow.json refused: invalid-shape (node with an unknown key)', () => {
  expectRule('invalid-shape', h.good({ 'workflow.json': wf((x) => { x.nodes[0].version = '1.0.0'; }) }).root);
});
test('workflow.json refused: invalid-shape (no nodes)', () => {
  expectRule('invalid-shape', h.good({ 'workflow.json': wf((x) => { x.nodes = []; x.edges = []; }) }).root);
});

// input binding rules
const bound = (inputs, sumParam, readParam = 'notes.txt') => ({
  name: h.NAME,
  inputs,
  nodes: [
    { id: 'read', primitive: 'work-fs/read', params: { path: readParam } },
    { id: 'sum', primitive: 'text/summary', params: { 'max-lines': sumParam } },
  ],
  edges: [{ from: 'read.content', to: 'sum.text' }],
});
test('a workflow with a file-name input and an in-range int input is accepted', () => {
  const w = bound({ f: { type: 'file-name' }, n: { type: 'int', min: 1, max: 100 } }, { input: 'n' }, { input: 'f' });
  const res = h.run(h.good({ 'workflow.json': w }).root);
  assert.deepEqual(res.refusals, []);
});
const BINDING_CASES = [
  ['input-not-allowed', 'int input wider than the parameter', bound({ n: { type: 'int', min: 1, max: 200 } }, { input: 'n' })],
  ['input-not-allowed', 'int input lower than the parameter', bound({ n: { type: 'int', min: 0, max: 5 } }, { input: 'n' })],
  ['input-not-allowed', 'string input for an int parameter', bound({ n: { type: 'string', max: 5 } }, { input: 'n' })],
  ['input-not-allowed', 'int input for a file-name parameter', bound({ n: { type: 'int', min: 1, max: 5 } }, 5, { input: 'n' })],
  ['input-not-allowed', 'binding on a parameter that is not runtime-settable', null],
  ['invalid-inputs', 'more than 8 inputs', bound(Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`i${i}`, { type: 'file-name' }])), 5)],
  ['invalid-inputs', 'string input without max', bound({ s: { type: 'string' } }, 5)],
  ['invalid-inputs', 'int input with min above max', bound({ n: { type: 'int', min: 9, max: 1 } }, { input: 'n' })],
  ['invalid-inputs', 'unknown declaration type', bound({ s: { type: 'blob' } }, 5)],
  ['invalid-inputs', 'bad input name', bound({ 'Bad Name': { type: 'file-name' } }, 5)],
  ['invalid-inputs', 'enum with no values', bound({ e: { type: 'enum', values: [] } }, 5)],
];
for (const [rule, label, w] of BINDING_CASES) {
  if (w === null) {
    test(`workflow.json refused: ${rule} (${label})`, () => {
      const x = { name: h.NAME, inputs: { u: { type: 'string', max: 5 } }, nodes: [{ id: 'f', primitive: 'media/fetch', params: { url: { input: 'u' } } }], edges: [] };
      const e = { ...h.baseEntry(), primitives: [{ id: 'media/fetch', version: '1.0.0' }], permissions: ['network'], 'side-effects': ['local-artifact'] };
      expectRule(rule, h.good({ 'workflow.json': x, 'entry.json': e }).root);
    });
  } else {
    test(`workflow.json refused: ${rule} (${label})`, () => expectRule(rule, h.good({ 'workflow.json': w }).root));
  }
}

// --- the snapshot is really used (item 4) ---
function altSnapshot(edit) {
  const snap = JSON.parse(fs.readFileSync(h.SNAPSHOT, 'utf8'));
  edit(snap);
  const f = path.join(h.tmp(), 'registry.json');
  fs.writeFileSync(f, JSON.stringify(snap));
  return f;
}
const prim = (snap, id) => snap.primitives.find((p) => p.id === id);
test('an alternate snapshot that adds a primitive makes a workflow using it accepted', () => {
  const f = altSnapshot((s) => s.primitives.push({ ...prim(s, 'text/summary'), id: 'demo/echo' }));
  const w = wf((x) => { x.nodes[1].primitive = 'demo/echo'; });
  const e = { ...h.baseEntry(), primitives: [{ id: 'demo/echo', version: '1.0.0' }, { id: 'work-fs/read', version: '1.0.0' }] };
  const { root } = h.good({ 'workflow.json': w, 'entry.json': e });
  assert.deepEqual(h.run(root, { snapshot: f }).refusals, []);
  expectRule('unknown-primitive', root); // the committed snapshot does not know it
});
test('an alternate snapshot that removes a primitive refuses a workflow using it', () => {
  const f = altSnapshot((s) => { s.primitives = s.primitives.filter((p) => p.id !== 'text/summary'); });
  expectRule('unknown-primitive', h.good().root, { snapshot: f });
});
test('an alternate snapshot with runnable:false refuses a workflow using it', () => {
  const f = altSnapshot((s) => { prim(s, 'text/summary').runnable = false; });
  expectRule('primitive-not-runnable', h.good().root, { snapshot: f });
});
test('an alternate snapshot with another version refuses the entry version', () => {
  const f = altSnapshot((s) => { prim(s, 'text/summary').version = '2.0.0'; });
  expectRule('unknown-version', h.good().root, { snapshot: f });
});
test('an alternate snapshot changing a permission makes the old entry a mismatch', () => {
  const f = altSnapshot((s) => { prim(s, 'text/summary').permissions = ['network']; });
  expectRule('entry-permissions-mismatch', h.good().root, { snapshot: f });
});
const BAD_SNAPSHOTS = {
  missing: () => path.join(h.tmp(), 'nope.json'),
  'not json': () => { const f = path.join(h.tmp(), 's.json'); fs.writeFileSync(f, '{nope'); return f; },
  'empty file': () => { const f = path.join(h.tmp(), 's.json'); fs.writeFileSync(f, ''); return f; },
  'json without primitives': () => { const f = path.join(h.tmp(), 's.json'); fs.writeFileSync(f, '{}'); return f; },
  'empty primitives list': () => { const f = path.join(h.tmp(), 's.json'); fs.writeFileSync(f, '{"primitives":[]}'); return f; },
  'a directory': () => h.tmp(),
  ...(typeof process.getuid === 'function' && process.getuid() === 0 ? {} : { unreadable: () => { const f = path.join(h.tmp(), 's.json'); fs.copyFileSync(h.SNAPSHOT, f); fs.chmodSync(f, 0); return f; } }),
};
for (const [label, make] of Object.entries(BAD_SNAPSHOTS)) {
  test(`a ${label} snapshot fails closed (rule snapshot-unusable), even for the seeds`, () => {
    const f = make();
    const res = h.run(h.REPO, { snapshot: f });
    assert.equal(res.ok, false);
    assert.ok(h.rulesOf(res).includes('snapshot-unusable'), JSON.stringify(h.rulesOf(res)));
    const r = h.cli(h.REPO, []);
    assert.equal(r.status, 0, 'control: the real snapshot passes through the CLI');
  });
}

// --- symlinks and strays at every level (item 8) ---
test('refused: symlink (workflows/ itself is a link)', () => {
  const { root } = h.good();
  const moved = path.join(h.tmp(), 'real-workflows');
  fs.renameSync(path.join(root, 'workflows'), moved);
  fs.symlinkSync(moved, path.join(root, 'workflows'));
  expectRule('symlink', root);
});
test('refused: symlink (the author folder is a link)', () => {
  const { root, dir } = h.good();
  const authorDir = path.dirname(dir);
  const moved = path.join(h.tmp(), 'real-author');
  fs.renameSync(authorDir, moved);
  fs.symlinkSync(moved, authorDir);
  expectRule('symlink', root);
});
test('refused: symlink (entry.json is a link)', () => {
  const { root, dir } = h.good({ 'entry.json': null });
  const target = path.join(h.tmp(), 'entry.json');
  fs.writeFileSync(target, JSON.stringify(h.baseEntry()));
  fs.symlinkSync(target, path.join(dir, 'entry.json'));
  expectRule('symlink', root);
});
test('refused: symlink (dangling link; the target is never needed)', () => {
  const { root, dir } = h.good({ 'workflow.json': null });
  fs.symlinkSync(path.join(h.tmp(), 'does-not-exist'), path.join(dir, 'workflow.json'));
  expectRule('symlink', root);
});
test('refused: symlink (a link to a directory outside the tree, with a legal name)', () => {
  const { root, dir } = h.good();
  fs.symlinkSync(h.tmp(), path.join(path.dirname(dir), 'other-name'));
  expectRule('symlink', root);
});
test('refused: bad-layout (a stray file directly under workflows/)', () => {
  const { root } = h.good();
  fs.writeFileSync(path.join(root, 'workflows', 'README.md'), 'x');
  expectRule('bad-layout', root);
});
test('an empty workflows/ folder or a missing one is not an error', () => {
  const a = h.tmp();
  fs.mkdirSync(path.join(a, 'workflows'));
  assert.deepEqual(h.run(a).refusals, []);
  assert.deepEqual(h.run(h.tmp()).refusals, []);
});
test('refused: file-too-large counts bytes, not characters (multi-byte padding)', () => {
  const w = h.baseWorkflow();
  w.pad = '€'.repeat(21846); // 21846 characters, 65538 bytes
  const text = JSON.stringify(w);
  assert.ok(text.length < 65536 && Buffer.byteLength(text) > 65536);
  const res = expectRule('file-too-large', h.good({ 'workflow.json': text }).root);
  assert.ok(!h.rulesOf(res).includes('invalid-shape'), 'not parsed');
});
test('refused: file-too-large for a huge sparse file, without reading it', () => {
  const { root, dir } = h.good();
  fs.truncateSync(path.join(dir, 'workflow.json'), 3 * 2 ** 30);
  const r = h.cli(root, [], 15000);
  assert.notEqual(r.status, null, 'no hang and no kill');
  assert.match(r.out, /file-too-large/);
});
test('refused: extra-file also for a dot file and an empty file', () => {
  expectRule('extra-file', h.good({ '.hidden': '' }).root);
});

// --- sensitivity follows data flow, not declaration order (P1c) ---
const fetchTextSnapshot = () => altSnapshot((sn) => { prim(sn, 'media/fetch').inputs = { text: 'text' }; });
const fetchEntryFor = (extra = []) => ({
  ...h.baseEntry(),
  primitives: [{ id: 'media/fetch', version: '1.0.0' }, ...extra, { id: 'work-fs/read', version: '1.0.0' }].sort((a, b) => a.id.localeCompare(b.id)),
  permissions: ['network', 'storage'],
  'side-effects': ['local-artifact', 'none'],
});
test('guard: egress step declared BEFORE its sensitive source is still refused as sensitive-egress', () => {
  const w = {
    name: h.NAME,
    nodes: [{ id: 'fetch', primitive: 'media/fetch', params: { url: 'https://example.com/a' } }, { id: 'read', primitive: 'work-fs/read', params: { path: 'notes.txt' } }],
    edges: [{ from: 'read.content', to: 'fetch.text' }],
  };
  expectRule('sensitive-egress', h.good({ 'workflow.json': w, 'entry.json': fetchEntryFor() }).root, { snapshot: fetchTextSnapshot() });
});
test('guard: egress step and an intermediate step both declared before the sensitive source are still refused', () => {
  const w = {
    name: h.NAME,
    nodes: [
      { id: 'fetch', primitive: 'media/fetch', params: { url: 'https://example.com/a' } },
      { id: 'sum', primitive: 'text/summary', params: {} },
      { id: 'read', primitive: 'work-fs/read', params: { path: 'notes.txt' } },
    ],
    edges: [{ from: 'read.content', to: 'sum.text' }, { from: 'sum.summary', to: 'fetch.text' }],
  };
  expectRule('sensitive-egress', h.good({ 'workflow.json': w, 'entry.json': fetchEntryFor([{ id: 'text/summary', version: '1.0.0' }]) }).root, { snapshot: fetchTextSnapshot() });
});
test('guard: a reversed declaration through a run input is still refused', () => {
  const w = {
    name: h.NAME,
    inputs: { t: { type: 'string', max: 100 } },
    nodes: [{ id: 'fetch', primitive: 'media/fetch', params: { url: 'https://example.com/a' } }, { id: 'sum', primitive: 'text/summary', params: {} }],
    edges: [{ from: 'input.t', to: 'sum.text' }, { from: 'sum.summary', to: 'fetch.text' }],
  };
  expectRule('sensitive-egress', h.good({ 'workflow.json': w }).root, { snapshot: fetchTextSnapshot() });
});
test('a model step declared before its sensitive source is still accepted (M2 model rule)', () => {
  const w = {
    name: h.NAME,
    nodes: [{ id: 'm0', primitive: 'model/summarize', params: { 'max-words': 50 } }, { id: 'read', primitive: 'work-fs/read', params: { path: 'notes.txt' } }],
    edges: [{ from: 'read.content', to: 'm0.text' }],
  };
  assert.deepEqual(h.run(h.good({ 'workflow.json': w, 'entry.json': modelEntry() }).root).refusals, []);
});
test('a valid workflow may declare steps in reverse order', () => {
  const w = wf((x) => { x.nodes.reverse(); });
  assert.deepEqual(h.run(h.good({ 'workflow.json': w }).root).refusals, []);
});

// --- an input binding names its input by a string (P3) ---
for (const [label, v] of [['an array', ['f']], ['a number', 5], ['null', null], ['an object', { f: 1 }]]) {
  test(`workflow.json refused: unknown-input (binding names its input as ${label})`, () => {
    const w = withInputs({ f: { type: 'file-name' } }, { path: { input: v } });
    expectRule('unknown-input', h.good({ 'workflow.json': w }).root);
  });
}
test('an array binding does not count as a use of the input', () => {
  const w = withInputs({ f: { type: 'file-name' } }, { path: { input: ['f'] } });
  const res = h.run(h.good({ 'workflow.json': w }).root);
  assert.ok(h.rulesOf(res).includes('unknown-input'));
});
