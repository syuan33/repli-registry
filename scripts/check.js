'use strict';
// RED stub for Issue #258: loads, exports the final names, implements nothing.
// Every function answers "not implemented" so the tests fail on behaviour, not on a missing module.

const NOT_IMPLEMENTED = { file: '', rule: 'not-implemented', location: '' };

// -> { commit, sha256, primitives: Map<id, row> } or null when unreadable
function loadSnapshot(_snapshotPath) {
  return null;
}

// opts: { root, snapshot, author?, changed? } -> { ok, refusals: [{ file, rule, location }] }
function checkTree(_opts) {
  return { ok: false, refusals: [NOT_IMPLEMENTED] };
}

// refusals -> text for a public log: file, rule and location only, never the matched text
function formatRefusals(_refusals) {
  return 'not implemented\n';
}

function main(_argv, io) {
  io.stderr.write('not implemented\n');
  return 1;
}

module.exports = { loadSnapshot, checkTree, formatRefusals, main };

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2), { stdout: process.stdout, stderr: process.stderr });
}
