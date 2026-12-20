# wfguard

A security linter for GitHub Actions workflows, and a set of hardened reusable workflows that pass it.

Most CI compromises do not need a bug in your code. They need a workflow that trusts too much: an action tag that someone moves to new code, a pull request title pasted into a shell script, a `pull_request_target` job that checks out the contributor's branch with a write token. wfguard finds those patterns, points at the exact line, explains the fix, and can pin every action to a commit SHA for you.

```text
$ wfguard tests/fixtures/insecure.yml
tests/fixtures/insecure.yml:8:18   error    Job "build" grants write-all permissions  excessive-permissions
tests/fixtures/insecure.yml:10:9   error    Job "build" checks out pull request code in a privileged workflow  dangerous-checkout
tests/fixtures/insecure.yml:10:15  error    actions/checkout@v4 is not pinned to a commit SHA  unpinned-action
tests/fixtures/insecure.yml:13:29  error    Job "build" interpolates ${{ github.event.pull_request.title }} into a script; pass it through env instead  script-injection
...
1 file, 7 errors, 4 warnings, 1 note
```

(Abridged; the full output for that fixture has 12 findings.)

## What it checks

| Rule                           | Severity | Finds                                                                                                                                                 |
| ------------------------------ | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unpinned-action`              | error    | `uses:` on a tag or branch instead of a 40-character SHA; `docker://` images without a digest                                                         |
| `excessive-permissions`        | error    | `permissions: write-all`                                                                                                                              |
| `script-injection`             | error    | Attacker-controlled `${{ }}` expressions (any notation: `.title`, `['title']`, `toJSON(github.event.issue)`) inside `run:` or `actions/github-script` |
| `dangerous-checkout`           | error    | `pull_request_target`, `workflow_run` and `issue_comment` jobs that check out the pull request head (warning in a `workflow_call` workflow)           |
| `missing-permissions`          | warning  | Jobs that fall back to the repository's default token permissions                                                                                     |
| `secrets-inherit`              | warning  | `secrets: inherit` into a reusable workflow                                                                                                           |
| `checkout-persist-credentials` | warning  | `actions/checkout` without `persist-credentials: false`, which leaves the token in `.git/config`                                                      |
| `self-hosted-on-pull-request`  | warning  | Self-hosted runners reachable from pull requests                                                                                                      |
| `missing-timeout`              | note     | Jobs without `timeout-minutes` (default is six hours)                                                                                                 |

`wfguard rules` prints the list. Each finding in SARIF carries the rule's full explanation and fix.

## Usage

Requires Node.js 22.18 or newer.

```bash
pnpm install && pnpm build
node dist/cli.js                          # lint .github/workflows
node dist/cli.js path/to/workflows --format sarif --output wfguard.sarif
node dist/cli.js pin                      # show which references would be pinned
GITHUB_TOKEN=... node dist/cli.js pin --write
```

| Option                                  | Default   |                                             |
| --------------------------------------- | --------- | ------------------------------------------- |
| `--format text\|json\|sarif`            | `text`    | SARIF 2.1.0 works with GitHub code scanning |
| `--output <file>`                       | stdout    |                                             |
| `--fail-on error\|warning\|note\|never` | `warning` | Exit code 1 at or above this severity       |
| `--disable <rule,rule>`                 |           | Skip rules for the whole run                |

Exit codes: `0` clean, `1` findings at or above `--fail-on` (or a file that does not parse, or `pin` references that could not be resolved), `2` bad arguments.

To accept one finding, say so where it happens, so the reason sits next to the code. The comment applies to its own line, or, on a line of its own, to the line below:

```yaml
# Deploy key is scoped to this environment; reviewed in #123
# wfguard-ignore: secrets-inherit
secrets: inherit
```

### Pinning

`wfguard pin` resolves each `owner/repo@ref` through the GitHub commits API and rewrites it in place, keeping quotes, comments and formatting, and adds the original ref as a comment so Dependabot and humans can still read it:

```diff
-      - uses: actions/checkout@v7.0.1
+      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
```

Only the `uses:` of jobs and steps is touched; local actions (`./`) and references already on a SHA are left alone. A version comment already on the line is replaced, any other comment is kept after the tag, and in flow style (`{ uses: … }`) no comment is added because it would swallow the rest of the line. If the result would not parse, the file is left unchanged. Anything that cannot be resolved is reported and left unchanged, and the command exits 1. Set `GITHUB_TOKEN` to avoid the unauthenticated rate limit.

### As a GitHub Action

```yaml
permissions: {}
jobs:
  wfguard:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions:
      contents: read
    steps:
      - uses: actions/checkout@<sha> # v7
        with:
          persist-credentials: false
      - uses: fahmialdalou/github-actions-toolkit@<commit-sha> # v0.1.0
        with:
          fail-on: warning # error | warning | note | never
          sarif: wfguard.sarif # optional
```

Findings appear as annotations on the pull request diff and as a table in the job summary. The plain report is printed between `::stop-commands::` markers, so text from a workflow under review cannot be read as a workflow command. The `findings` output holds the count. The action is a single bundled file (`dist/action.js`, Node 24) with no install step; CI fails if it drifts from the source.

## Reusable workflows

Every workflow in [`.github/workflows`](.github/workflows) is pinned, declares least-privilege permissions per job, sets timeouts, checks out without persisting credentials, and passes inputs to scripts through `env` rather than `${{ }}` interpolation. CI runs wfguard on them at `--fail-on note`.

| Workflow                | Does                                                                                                                                                   | Job permissions                                                               |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `node-ci.yml`           | Detects pnpm/yarn/npm from the lockfile (fails without one), frozen install, then runs each of `lint typecheck test build` that `package.json` defines | `contents: read`                                                              |
| `container-build.yml`   | Buildx image with SBOM and `mode=max` provenance, pushes nothing; safe for pull requests                                                               | `contents: read`                                                              |
| `container-publish.yml` | Same build, pushed to GHCR with a build provenance attestation; call from push or tag events only                                                      | `contents: read`, `packages: write`, `id-token: write`, `attestations: write` |
| `release.yml`           | On a `v*` tag: refuses if the tag does not match `package.json`, then creates a GitHub release with generated notes                                    | `contents: write`                                                             |
| `workflow-security.yml` | Runs wfguard on the caller's workflows and uploads SARIF to code scanning                                                                              | `contents: read`, `security-events: write`                                    |
| `shopify-theme.yml`     | Shopify Theme Check with a pinned `@shopify/cli` version; needs no store or credentials                                                                | `contents: read`                                                              |

Call them by commit SHA, like any other dependency:

```yaml
name: CI
on:
  pull_request:
  push:
    branches: [main]
permissions: {}
jobs:
  ci:
    uses: fahmialdalou/github-actions-toolkit/.github/workflows/node-ci.yml@<commit-sha> # v0.1.0
    permissions:
      contents: read
    with:
      node-version-file: .nvmrc # or node-version: 22
      scripts: lint typecheck test build
  workflows:
    uses: fahmialdalou/github-actions-toolkit/.github/workflows/workflow-security.yml@<commit-sha> # v0.1.0
    permissions:
      contents: read
      security-events: write
```

A reusable workflow cannot be given more permissions than its caller grants, so the caller's `permissions` block is the real ceiling. `workflow-security.yml` checks out the wfguard action from `job.workflow_repository` at `job.workflow_sha`, the exact repository and commit of the workflow you called, so pinning the workflow pins the linter too. It fails rather than fall back to a default branch if those values are missing (they are not available on GitHub Enterprise Server).

## How it works

```mermaid
flowchart LR
  files[".github/workflows/*.yml"] --> parse["yaml parseDocument<br/>(keeps line/column ranges)"]
  parse --> model["Workflow model<br/>jobs, steps, triggers"]
  model --> rules["9 rules"]
  rules --> suppress["# wfguard-ignore filter"]
  suppress --> fmt{"format"}
  fmt --> text["text"]
  fmt --> json["JSON"]
  fmt --> sarif["SARIF 2.1.0"]
  suppress --> action["Action: annotations,<br/>job summary, output"]
```

```mermaid
sequenceDiagram
  participant CLI as wfguard pin
  participant API as GitHub commits API
  participant File as workflow.yml
  CLI->>File: parse, collect owner/repo@ref scalars
  loop each unique reference
    CLI->>API: GET /repos/{repo}/commits/{ref} (accept: sha)
    API-->>CLI: 40-character SHA
  end
  CLI->>File: splice by source offset, add "# ref" comment
```

Details, including why rules work on the YAML AST rather than regex over text, are in [docs/architecture.md](docs/architecture.md) and the [decision records](docs/decisions).

## Limits

- Static analysis only. It does not follow composite actions or reusable workflows into other repositories, and does not know what an action does with the token.
- `script-injection` matches a curated list of attacker-controlled contexts (titles, bodies, branch names, commit messages and author fields, whole event objects through `toJSON`). A value laundered through a step output or an environment variable set elsewhere is not traced. `inputs.*` is not flagged: `workflow_dispatch` inputs need write access, and what a caller passes to a reusable workflow is not traced.
- `dangerous-checkout` recognises `actions/checkout` with a pull-request head `ref`; a `git fetch` of the PR in a `run:` step is not detected.
- A SHA pin protects against a moved tag, not against a malicious commit you pinned. Review what you pin, and let Dependabot propose updates.
- Like GitHub, only files directly in the given directory are read, not subdirectories.
- The yarn branch of `node-ci.yml` (classic `--frozen-lockfile`, Berry via corepack and `--immutable`) is not exercised in this repository's CI, which uses pnpm.
- Expressions are matched in `run:` and `actions/github-script`'s `script:`; other actions that evaluate their inputs as code are not modelled.

## Development

```bash
pnpm install
pnpm format:check && pnpm lint && pnpm typecheck
pnpm test        # 56 rule, pin, CLI and action tests
pnpm build       # dist/cli.js and the bundled dist/action.js
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for adding a rule and [SECURITY.md](SECURITY.md) for reporting issues.

## License

MIT
