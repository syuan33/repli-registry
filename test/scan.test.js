'use strict';
// The literal scan. Every value is an obviously fake placeholder; token shapes are assembled at run time.
// The scan is by name only: it never resolves DNS. Public host names are allowed, private ones are not.
const test = require('node:test');
const assert = require('node:assert/strict');
const h = require('../testlib/helpers');

test.after(h.cleanup);

const rep = (c, n) => c.repeat(n);
const SECRET = 'ghp_' + rep('0', 36);
const SECRETS = {
  'github-token-shape': SECRET,
  'api-key-shape': 'sk-' + rep('F', 40),
  'cloud-key-shape': 'AKIA' + rep('X', 16),
  'private-key-block': '-----BEGIN ' + 'PRIVATE KEY-----',
  'bearer-header': 'Bearer ' + rep('f', 32),
  'password-assignment': 'password=' + 'not-a-real-one',
  'jwt-shape': 'eyJ' + rep('a', 20) + '.' + 'eyJ' + rep('b', 20) + '.' + rep('c', 20),
  'percent-encoded-token': 'gh%70_' + rep('0', 36),
};
const EMAIL = 'jane.doe@example.com';
const PERSONAL = { email: EMAIL, phone: '+1-555-010-0199', 'percent-encoded-email': 'jane.doe%40example.com' };

// private host names, as full URLs
const PRIVATE_HOSTS = {
  'mdns-name': 'http://printer.local/a',
  'lan-name': 'http://nas.lan/a',
  'tailnet-name': 'http://box.tailnet.ts.net/a',
  localhost: 'http://localhost:8080/a',
  'localhost-subdomain': 'http://a.localhost/a',
  'internal-name': 'http://svc.internal/a',
  'home-arpa': 'http://x.home.arpa/a',
  'single-label': 'http://intranet/a',
  'single-label-port': 'http://intranet:8080/a',
  'upper-case': 'http://NAS.LAN/a',
  'upper-case-localhost': 'http://LOCALHOST/a',
  'trailing-dot': 'http://nas.lan./a',
  'trailing-dot-localhost': 'http://localhost./a',
  'trailing-dot-single-label': 'http://intranet./a',
  'placeholder-prefix-but-private': 'https://example.com.lan/a',
  'userinfo-spoof': 'https://example.com@nas.lan/a',
  'userinfo-spoof-with-password-label': 'https://example.com:80@nas.lan/a',
  'percent-encoded-dot': 'http://printer%2elocal/a',
  'percent-encoded-letters': 'http://%6c%6f%63%61%6c%68%6f%73%74/a',
  'fullwidth-dot': 'http://nas\uFF0Elan/a',
  'ideographic-dot': 'http://nas\u3002lan/a',
  'halfwidth-ideographic-dot': 'http://nas\uFF61lan/a',
  'fullwidth-letters': 'http://\uFF2C\uFF2F\uFF23\uFF21\uFF2C\uFF28\uFF2F\uFF33\uFF34/a',
  'bare-host-in-param': 'nas.lan',
  'special-scheme-no-slashes': 'https:nas.lan/a',
  'special-scheme-no-slashes-bare-host': 'http:nas.lan',
  'in-parentheses': '(http://nas.lan)',
  'in-square-brackets': '[http://nas.lan]',
  'in-braces': '{http://nas.lan}',
  'semicolon-after': 'http://nas.lan;',
  'exclamation-after': 'http://nas.lan!',
  'upper-case-then-paren': 'HTTP://NAS.LAN)',
  'bare-with-exclamation': 'nas.lan!',
  'bare-with-path': 'nas.lan/share',
  'bare-in-a-sentence': 'see nas.lan, then',
  'bare-after-equals': 'host=nas.lan',
  'bare-with-port-and-comma': 'nas.lan:8080,',
  'bare-comment-slashes': '//TODO',
  'backslash-after-host': 'https://nas.lan\\example.com/a',
  'percent-5c-after-host': 'https://nas.lan%5cexample.com/a',
  'percent-5C-upper-after-host': 'https://nas.lan%5Cexample.com/a',
  'backslash-scheme-separator': 'http:\\\\nas.lan\\a',
  'tab-inside-host': 'http://nas.l\tan/a',
  'one-slash': 'http:/nas.lan/a',
  'scheme-relative': '//nas.lan/a',
  'scheme-relative-in-text': 'see //nas.lan/a now',
  'zero-width-inside-host': 'http://nas\u200b.lan/a',
  'soft-hyphen-inside-host': 'http://nas\u00ad.lan/a',
  'variation-selector-after-host': 'http://nas.lan\uFE0F/a',
  'control-char-inside-host': 'http://nas.l\u0001an/a',
  'percent-utf8-fullwidth-dot': 'http://nas%EF%BC%8Elan/a',
  'percent-utf8-ideographic-dot': 'http://nas%E3%80%82lan/a',
};
// every IP form, as full URLs (a URL host may be written in many ways)
const IPS = {
  dotted: 'http://10.0.0.5/a',
  'doc-range': 'http://203.0.113.7/a',
  'doc-range-with-placeholder-path': 'https://192.0.2.1/example.com',
  decimal: 'http://2130706433/a',
  hex: 'http://0x7f000001/a',
  'hex-dotted': 'http://0x7f.0.0.1/a',
  octal: 'http://017700000001/a',
  'octal-dotted': 'http://0177.0.0.1/a',
  short: 'http://127.1/a',
  'short-3': 'http://10.1.2/a',
  'trailing-dot': 'http://10.0.0.5./a',
  'userinfo-spoof': 'https://example.com@10.0.0.5/a',
  'percent-encoded': 'http://%31%30.0.0.5/a',
  'fullwidth-digits-and-dots': 'http://\uFF11\uFF10\uFF0E\uFF10\uFF0E\uFF10\uFF0E\uFF15/a',
  'ideographic-dots': 'http://10\u30020\u30020\u30025/a',
  'ipv6-loopback': 'http://[::1]/a',
  'ipv6-doc-range': 'http://[2001:db8::1]:8080/a',
  'ipv6-upper-case': 'http://[2001:DB8::A]/a',
  'ipv4-mapped-dotted': 'http://[::ffff:192.0.2.1]/a',
  'ipv4-mapped-hex': 'http://[::ffff:c000:201]/a',
  'ipv6-zone': 'http://[fe80::1%25eth0]/a',
  'bare-ipv4': '10.0.0.5',
  'bare-ipv6': '2001:db8::1',
  'bare-ipv6-bracketed': '[2001:db8::1]',
  'special-scheme-no-slashes': 'http:10.0.0.5',
  'in-parentheses': '(http://10.0.0.5)',
  'in-a-sentence': 'see http://10.0.0.5, then',
  'after-server-equals': 'server=10.0.0.5',
  'after-ip-equals': 'ip=10.0.0.5',
  'bare-exclamation': '10.0.0.5!',
  'bare-question': '10.0.0.5?',
  'bare-cidr': '10.0.0.5/24',
  'bare-in-parentheses': '(10.0.0.5)',
  'bare-with-port': '10.0.0.5:8080',
  'ipv6-in-a-sentence': 'at [2001:db8::1].',
  'ipv6-with-exclamation': '2001:db8::1!',
  'four-part-number-is-refused-by-design': 'version 1.2.3.4',
  'backslash-after-host': 'https://10.0.0.5\\example.com/a',
  'percent-5c-after-host': 'https://10.0.0.5%5cexample.com/a',
  'scheme-relative': '//10.0.0.5/a',
  'one-slash': 'http:/10.0.0.5/a',
  'tab-inside': 'http://10.0.\t0.5/a',
  'zero-width-inside': 'http://10\u200b.0.0.5/a',
  'percent-utf8-fullwidth-digits': 'http://%EF%BC%91%EF%BC%90.0.0.5/a',
};
const PATHS = {
  'mac-home': '/Users/example/notes.txt',
  'windows-profile': 'C:\\Users\\example\\n.txt',
  'tilde-home': '~/notes.txt',
  'linux-home': '/home/example/x',
  'parent-traversal': '../notes.txt',
  'file-url': 'file:///etc/hosts',
  'tmp-path': '/tmp/x',
  'percent-encoded-slashes': '%2FUsers%2Fexample%2Fx',
  'percent-encoded-traversal': '%2e%2e%2fnotes.txt',
  'fullwidth-solidus': '\uFF0FUsers\uFF0Fexample\uFF0Fx',
  'file-one-slash': 'file:/etc/hosts',
  'file-one-slash-upper': 'FILE:/etc/hosts',
  'file-zero-width': 'fi\u200ble:///etc/hosts',
};

const inParam = (v) => {
  const w = h.baseWorkflow();
  w.nodes[0].params.path = v;
  return h.good({ 'workflow.json': w }).root;
};
const inUrl = (v) => h.good({ 'workflow.json': h.fetchWorkflow(v), 'entry.json': h.fetchEntry() }).root;
const place = (v) => (v.includes('://') ? inUrl(v) : inParam(v));

function expectScan(rule, root, where) {
  const res = h.run(root);
  assert.equal(res.ok, false);
  const hit = res.refusals.find((r) => r.rule === rule);
  assert.ok(hit, `${rule}: got ${JSON.stringify(h.rulesOf(res))}`);
  if (where) assert.equal(hit.location, where);
  return res;
}

for (const [kind, table] of [['secret', SECRETS], ['personal-data', PERSONAL], ['private-host', PRIVATE_HOSTS], ['ip-literal', IPS], ['local-path', PATHS]]) {
  for (const [label, value] of Object.entries(table)) {
    test(`scan refuses ${kind}: ${label}`, () => {
      expectScan(kind, place(value));
    });
  }
}

test('scan locations: a bare host or address in a plain parameter value', () => {
  expectScan('ip-literal', inParam('10.0.0.5'), 'nodes[0].params.path');
  expectScan('private-host', inParam('nas.lan'), 'nodes[0].params.path');
});

// userinfo is a credential channel even when the host is public
test('a URL with credentials in its userinfo is refused even for a placeholder host', () => {
  const res = h.run(inUrl('https://user:pass@example.com/a'));
  assert.equal(res.ok, false);
  assert.ok(h.rulesOf(res).some((r) => ['secret', 'personal-data'].includes(r)), JSON.stringify(h.rulesOf(res)));
});

// where the literal sits
const escapeAll = (s) => [...s].map((c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).join('');
function rawWithEscaped(w, literal) {
  const enc = JSON.stringify(literal).slice(1, -1);
  const text = JSON.stringify(w);
  assert.ok(text.includes(enc));
  return text.replace(enc, escapeAll(literal));
}
test('scan sees a secret written as JSON \\u escapes (it scans parsed values, not raw text)', () => {
  const w = h.baseWorkflow();
  w.nodes[0].params.path = SECRET;
  expectScan('secret', h.good({ 'workflow.json': rawWithEscaped(w, SECRET) }).root, 'nodes[0].params.path');
});
test('scan sees an email written as JSON \\u escapes in the description', () => {
  const w = h.baseWorkflow();
  w.description = EMAIL;
  expectScan('personal-data', h.good({ 'workflow.json': rawWithEscaped(w, EMAIL) }).root, 'description');
});
test('scan sees a private host written as JSON \\u escapes', () => {
  const u = 'http://nas.lan/a';
  expectScan('private-host', h.good({ 'workflow.json': rawWithEscaped(h.fetchWorkflow(u), u), 'entry.json': h.fetchEntry() }).root);
});

test('scan covers a value nested in a list under an unknown parameter', () => {
  const w = h.baseWorkflow();
  w.nodes[0].params.bogus = [SECRET];
  expectScan('secret', h.good({ 'workflow.json': w }).root, 'nodes[0].params.bogus[0]');
});
test('scan covers a value nested in an object under an unknown parameter', () => {
  const w = h.baseWorkflow();
  w.nodes[0].params.bogus = { a: { b: 'http://10.0.0.5/a' } };
  expectScan('ip-literal', h.good({ 'workflow.json': w }).root);
});
test('scan covers an unknown top-level field of the workflow', () => {
  const w = h.baseWorkflow();
  w.note = ['ok', { more: '/Users/example/x' }];
  expectScan('local-path', h.good({ 'workflow.json': w }).root);
});
test('scan covers the edge endpoints', () => {
  const w = h.baseWorkflow();
  w.edges[0].from = SECRET;
  expectScan('secret', h.good({ 'workflow.json': w }).root, 'edges[0].from');
});
test('scan covers the workflow name and a node id', () => {
  const w = h.baseWorkflow();
  w.name = SECRET;
  expectScan('secret', h.good({ 'workflow.json': w }).root, 'name');
  const w2 = h.baseWorkflow();
  w2.nodes[0].id = SECRET;
  expectScan('secret', h.good({ 'workflow.json': w2 }).root, 'nodes[0].id');
});
test('scan covers input declarations: the enum values', () => {
  const w = {
    name: h.NAME,
    inputs: { mode: { type: 'enum', values: ['/Users/example/x', 'ok'] } },
    nodes: [{ id: 'read', primitive: 'work-fs/read', params: { path: 'notes.txt' } }],
    edges: [],
  };
  expectScan('local-path', h.good({ 'workflow.json': w }).root, 'inputs.mode.values[0]');
});
test('scan covers input declarations: an unknown field of a declaration', () => {
  const w = {
    name: h.NAME,
    inputs: { f: { type: 'file-name', hint: SECRET } },
    nodes: [{ id: 'read', primitive: 'work-fs/read', params: { path: { input: 'f' } } }],
    edges: [],
  };
  expectScan('secret', h.good({ 'workflow.json': w }).root, 'inputs.f.hint');
});
test('scan covers the workflow description', () => {
  const w = h.baseWorkflow();
  w.description = 'token ' + SECRET;
  expectScan('secret', h.good({ 'workflow.json': w }).root, 'description');
});

// every entry.json field
const ENTRY_PLACES = [
  ['author', (e, v) => { e.author = v; }, 'author'],
  ['description', (e, v) => { e.description = v; }, 'description'],
  ['license', (e, v) => { e.license = v; }, 'license'],
  ['primitive id', (e, v) => { e.primitives[0].id = v; }, 'primitives[0].id'],
  ['primitive version', (e, v) => { e.primitives[0].version = v; }, 'primitives[0].version'],
  ['permission', (e, v) => { e.permissions[0] = v; }, 'permissions[0]'],
  ['side effect', (e, v) => { e['side-effects'][0] = v; }, 'side-effects[0]'],
  ['unknown field', (e, v) => { e.note = v; }, 'note'],
  ['unknown nested field', (e, v) => { e.note = { deep: [v] }; }, 'note.deep[0]'],
];
for (const [label, put, where] of ENTRY_PLACES) {
  test(`scan covers entry.json ${label}`, () => {
    const e = h.baseEntry();
    put(e, SECRET);
    const res = expectScan('secret', h.good({ 'entry.json': e }).root, where);
    assert.ok(res.refusals.some((r) => r.rule === 'secret' && r.file.endsWith('/entry.json') && r.location === where));
  });
}
test('scan covers entry.json description for personal data', () => {
  const e = h.baseEntry();
  e.description = 'mail ' + EMAIL;
  expectScan('personal-data', h.good({ 'entry.json': e }).root, 'description');
});

// public hosts and the reserved placeholders are allowed
const ALLOWED = [
  'https://example.com/a.mp3', 'https://www.example.org/a.mp3', 'https://media.example.org/example.mp3', 'http://host.invalid/a',
  'https://EXAMPLE.COM/a', 'https://example.com./a', 'https://example.com:8443/a', 'https://a.b.INVALID./a',
  'https://media.example.net/a', 'https://example.com.example.net/a', 'https://notexample.com/a', 'https://xn--bcher-kva.example/a',
  'https://localhost.example.com/a', 'https://lan.example.com/a',
];
for (const url of ALLOWED) {
  test(`public or placeholder host is allowed: ${url}`, () => {
    const res = h.run(inUrl(url));
    assert.deepEqual(res.refusals, []);
    assert.equal(res.ok, true);
  });
}
test('the placeholder allowance is for host names only: an IP literal is still refused', () => {
  expectScan('ip-literal', inUrl('https://192.0.2.1/example.com'));
});
test('file names, versions and abbreviations in literals are not hosts', () => {
  const w = h.baseWorkflow();
  w.description = 'Summarise notes.txt, version 1.0.0, e.g. a.b';
  const e = h.baseEntry();
  e.description = w.description;
  assert.deepEqual(h.run(h.good({ 'workflow.json': w, 'entry.json': e }).root).refusals, []);
});

test('ordinary text with slashes, backslashes and percent signs stays accepted', () => {
  const d = 'Use and/or, a/b, 1/2, x//y, see https://example.com/a/b and http://example.org//x, // is a comment, 50% off, a\\b';
  const w = h.baseWorkflow();
  w.description = d;
  const e = h.baseEntry();
  e.description = d;
  const res = h.run(h.good({ 'workflow.json': w, 'entry.json': e }).root);
  assert.deepEqual(res.refusals, []);
});

// size cap on a scanned literal, and timing
const noteIn = (v) => {
  const w = h.baseWorkflow();
  w.note = v;
  return h.good({ 'workflow.json': w }).root;
};
test('a literal over 4096 characters is refused as literal-too-long (and not echoed)', () => {
  const res = expectScan('literal-too-long', noteIn('x'.repeat(5000)), 'note');
  assert.ok(!JSON.stringify(res).includes('xxxxxxxx'));
});
test('a literal of exactly 4096 characters is not refused for length', () => {
  assert.ok(!h.rulesOf(h.run(noteIn('x'.repeat(4096)))).includes('literal-too-long'));
});
test('a long literal inside a list is refused as well', () => {
  expectScan('literal-too-long', noteIn(['ok', 'y'.repeat(5000)]), 'note[1]');
});
const ADVERSARIAL = {
  'scheme and colons': () => 'a://' + ':'.repeat(30000),
  'repeated scheme': () => 'a://'.repeat(10000),
  'password and spaces': () => 'password' + ' '.repeat(30000) + 'x',
  'slashes': () => '/'.repeat(40000),
  'at signs': () => 'a@'.repeat(15000),
  'dots': () => 'a.'.repeat(20000),
  'percent runs': () => '%41'.repeat(15000),
  'digits and spaces': () => '1 '.repeat(20000),
  'bearer': () => 'Bearer ' + 'a'.repeat(30000),
  'userinfo': () => 'http://' + 'a:'.repeat(15000),
  'dashes': () => '-'.repeat(30000),
};
for (const [label, make] of Object.entries(ADVERSARIAL)) {
  test(`a 60 KB adversarial literal is handled in bounded time: ${label}`, () => {
    const root = noteIn(make());
    const t0 = Date.now();
    const r = h.cli(root, [], 20000);
    const ms = Date.now() - t0;
    assert.notEqual(r.status, null, 'no timeout');
    assert.equal(r.status, 1);
    assert.match(r.out, /literal-too-long/);
    assert.ok(ms < 4000, `took ${ms} ms`);
  });
}
test('adversarial literals just under the cap are scanned in bounded time', () => {
  const t0 = Date.now();
  for (const make of Object.values(ADVERSARIAL)) h.run(noteIn(make().slice(0, 4000)));
  const ms = Date.now() - t0;
  assert.ok(ms < 3000, `took ${ms} ms`);
  assert.ok(h.run(noteIn('a://' + ':'.repeat(4000))).refusals.length > 0, 'and the scan really ran (not-implemented does not count)');
  assert.ok(h.rulesOf(h.run(noteIn('x'.repeat(4000)))).includes('invalid-shape'));
});

// P2-1: ordinary text with colons is not a host or an address
const ORDINARY = [
  'Note: x', 'Summary: notes', 'Input: text', 'Docs: https://docs.python.org/3/', 'Step 1: read the file',
  'ratio 3:2:1', 'Runs at 12:30:45 daily', 'abc:def:123', 'C: drive', 'std::vector and Foo::bar',
  'a: b, c: d', 'Time 9:05', 'Note: see the .local suffix', 'Result: 192 files', 'key: value: other',
];
for (const text of ORDINARY) {
  test(`ordinary text with colons is accepted: ${text}`, () => {
    const w = h.baseWorkflow();
    w.description = text;
    const e = h.baseEntry();
    e.description = text;
    const res = h.run(h.good({ 'workflow.json': w, 'entry.json': e }).root);
    assert.deepEqual(res.refusals, []);
  });
}
// public URLs in brackets or before punctuation stay accepted
const PUBLIC_WRAPPED = [
  '(https://example.com/a)', 'see https://media.example.net/a, then', '[https://example.org/x]', '{https://example.com}',
  'https://example.com/a!', 'http://example.org;', 'HTTPS://EXAMPLE.COM)', 'https:example.com/a', 'see example.com/a, then',
  'https://example.com/file.local', 'example.com/dir.internal/x',
];
for (const text of PUBLIC_WRAPPED) {
  test(`public host in brackets or before punctuation is accepted: ${text}`, () => {
    assert.deepEqual(h.run(inParam(text)).refusals, []);
  });
}
test('a name that only contains a private suffix inside a longer public host is accepted', () => {
  assert.deepEqual(h.run(inParam('nas.lan.example.com')).refusals, []);
  assert.deepEqual(h.run(inParam('see x.local.example.org now')).refusals, []);
});
