# Repli Registry

A planned shared place for REPLI workflows. It is not built yet.

## Current status

- No workflows are published here yet.
- No primitives are published here yet.
- There is no automated check on contributions yet, so contributions are not accepted yet.

This repository currently holds only this README and the license.

## Planned contribution path

This is a plan, not a shipped feature, and it may change.

1. **Local workflow.** Private to you. Nothing is submitted.
2. **Shared workflow.** A pull request to this repository. Automated checks would verify the schema, that the workflow uses only known official primitives, and that its permissions and side effects are declared. No contributed code is executed. Publishing a workflow here does not enable it: whoever installs it still has to install and enable it themselves.
3. **Primitive proposal.** A written proposal: a spec, permissions, side effects, test vectors, and the workflows that need it. A reference implementation in any language may be attached; it is read, never run. A primitive is considered only when enough workflows use it (for example, by two distinct authors); meeting that bar never publishes it automatically.
4. **Official review.** The maintainers review a proposal, then reimplement or audit it, and publish it with attribution to the proposer.

Shared workflows are public. Their contents must carry no secrets, personal data, private hosts or paths, and review rejects those. A shared workflow does not ship local bridge or shortcut registrations, socket paths or shortcut files.

Sandboxed community primitives (for example WASM) are a possible later idea, not a commitment.

## License

Apache 2.0. Contributions are expected to be under the same license, with attribution.
