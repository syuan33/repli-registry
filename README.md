# Repli Registry

A shared place for REPLI workflows, as data. Contributions are checked by a script that reads them and runs nothing.

## Current status

- Two workflows are published: `workflows/syuan33/summarize-note` and `workflows/syuan33/fetch-and-store`
  (its host is a placeholder name).
- No primitives are published here. A workflow uses only the official primitives listed in `snapshot/registry.json`.
- Pull requests are checked by `scripts/check.js`, which reads files as data and runs nothing. The check does not
  replace `repli-lite workflow install` on the installer's host, and a green check is not approval: a maintainer
  reviews every PR. See `CONTRIBUTING.md`.
- Publishing a workflow here does not enable it: whoever installs it still has to install and enable it themselves.

## Planned contribution path

Steps 1 and 2 exist as described above; steps 3 and 4 are a plan, with no automation, and may change.

1. **Local workflow.** Private to you. Nothing is submitted.
2. **Shared workflow.** A pull request to this repository. Automated checks verify the schema, that the workflow uses only known official primitives, and that its permissions and side effects match. No contributed code is executed. Publishing a workflow here does not enable it: whoever installs it still has to install and enable it themselves.
3. **Primitive proposal.** A written proposal: a spec, permissions, side effects, test vectors, and the workflows that need it. A reference implementation in any language may be attached; it is read, never run. A primitive is considered only when enough workflows use it (for example, by two distinct authors); meeting that bar never publishes it automatically.
4. **Official review.** The maintainers review a proposal, then reimplement or audit it, and publish it with attribution to the proposer.

Shared workflows are public. Their contents must carry no secrets, personal data, private hosts or paths, and review rejects those. A shared workflow does not ship local bridge or shortcut registrations, socket paths or shortcut files.

Sandboxed community primitives (for example WASM) are a possible later idea, not a commitment.

## License

Apache 2.0. Contributions are expected to be under the same license, with attribution.
