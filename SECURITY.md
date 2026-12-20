# Security policy

## Reporting

Please report vulnerabilities privately through [GitHub security advisories](https://github.com/fahmialdalou/github-actions-toolkit/security/advisories/new), not in a public issue. Include a workflow that reproduces the problem. I aim to reply within a week.

In scope:

- A workflow pattern that wfguard should flag as exploitable but reports as clean (a false negative in an `error` rule).
- Anything in the reusable workflows that grants more than documented, leaks a token, or lets pull request code run with write access.
- The action or CLI doing something beyond reading workflow files, writing the requested report, and (for `pin`) calling the GitHub commits API.

## What wfguard does with your data

- The linter reads files locally and makes no network calls.
- `pin` sends `owner/repo` and the ref of each action to `api.github.com`, with `GITHUB_TOKEN` or `GH_TOKEN` if set. It needs no scopes beyond reading public repositories.
- The action writes annotations, the job summary, the `findings` output and, if asked, a SARIF file. It does not use the token.

## Supported versions

Only the latest release receives fixes.
