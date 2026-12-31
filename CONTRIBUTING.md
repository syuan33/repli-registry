# Contributing a workflow

A shared workflow is a pull request that adds data: two JSON files. Nothing you contribute is ever run by this
repository, by its CI, or by REPLI at review time. Publishing a workflow here does not enable it: whoever
installs it still has to install and enable it on their own host.

## Layout

```
workflows/<login>/<name>/workflow.json
workflows/<login>/<name>/entry.json
```

- `<login>` is your GitHub login, lower case. A PR may only add, change or delete files under its own
  `workflows/<login>/`. Exceptions are handled by a maintainer by hand.
- `<name>` is the workflow's own `name` (lower case letters, digits and hyphens).
- `workflow.json` is the workflow format that `repli-lite workflow install` reads, installable as is.
- `entry.json` has `author`, `description`, `license` (`Apache-2.0`), `primitives` (id and version), `permissions`
  and `side-effects`. They must equal what the workflow derives from the known primitives.
- Only those two files may exist in the folder, and they must be regular files (no links, no submodules, no
  executable bit). A contribution PR may touch only those two files; anything else is refused.

Known primitives are listed in `snapshot/registry.json`, a copy of REPLI's `docs/registry.json` from a named
commit (`snapshot/SOURCE.json`), updated by maintainers by hand. An unknown primitive, an unknown version or a
primitive that is not runnable is refused.

## What is refused in this version

- Workflows that use `bridge/call` or `shortcut/request` are refused. Names used with them resolve only
  against the installer's own registrations.
- Records query primitives (`records/...`) are refused: they are not allowed in workflows.
- Any literal (text, parameters, names, descriptions) that holds a secret, personal data, a private host, an IP
  literal or a local path. Public host names are allowed; the reserved placeholder names `example.com`,
  `example.org` and `.invalid` are always allowed. The host scan is by name only: it does not resolve DNS, so a public-looking name can still point somewhere private. The maintainer and the installer still read the URLs. IP literals in any form, `localhost`, single-label names and the names ending in `.local`, `.internal`,
  `.lan`, `.home.arpa`, `.ts.net` and `.localhost` are refused.

The scan is deliberately blunt, so it still refuses some harmless text: a comment-like `//TODO` (read as a scheme-relative host), a four-part number such as the version `1.2.3.4`, and a name that ends in a private suffix, such as a file called `notes.local`. Rewrite the text, for example `version 1.2.3`, if you meet one of these.

## What the check does, and does not do

`scripts/check.js` is one script with no dependencies. It reads your files as data and executes nothing. It
validates the shape, the size limits and the node, edge, parameter and input rules that the registry snapshot
states, that `entry.json` equals what the workflow derives, that names match the folder, and it scans every
literal. A refusal names the file, the rule and the location. A refusal never prints the matched text, because
the logs are public.

The check does not replace `repli-lite workflow install` on the installer's host. The installer decides there, and it still derives and pins the workflow.

## Model steps

A workflow may use at most two model steps. A model step may send data to a model, and the registry's own permission and side-effect values for it ("network", "none") do not show that. So the checker derives an explicit side effect, `model-egress`, for any workflow with a model step, and `entry.json` must list it in `side-effects` (with the `network` permission). A host whose model is remote will refuse such a workflow at install when the workflow feeds the model sensitive data (a remote model is outside the host). A model step does not make any other egress acceptable: every other step that sends data out is still refused when it receives sensitive data.

## A green check is not approval

CI runs on a GitHub-hosted runner with a read-only token and no secrets, on `pull_request`. The checker and the
snapshot are taken from the base branch and your PR supplies only data. We do not use `pull_request_target`.
But with `pull_request` the workflow file comes from the PR, so a pull request can rewrite the job that checks
it and still show a green check. A green check is not approval.

A maintainer must look at the changed file list of every PR, and must review any PR that touches `.github`, the
checker `scripts/check.js` or `snapshot/` before anything else. CODEOWNERS lists those paths. Required-check
branch protection is the owner's setting.

The separate test job runs `node --test` on the pull request's own code with a read-only token and no secrets, so a green test job is not approval either.

## Keep your branch up to date

The list of changed files is the difference between the base commit of the pull request and its head. A branch that is behind main shows main's newer changes as if it had made them, and the check then refuses it. Update the branch (rebase it or merge main into it) and push again.

## Primitive proposals

A primitive proposal is a document, not code that is run: the spec, permissions, side effects, test vectors and the workflows that need it. A usage threshold applies before the project takes a proposal up: two distinct authors among public workflows that need it. There is no automation for the threshold or for proposals; it is counted by hand. Meeting it publishes nothing and never publishes a primitive automatically; the maintainers review it, then reimplement or audit it.

## License

Apache 2.0, with attribution to the author.
