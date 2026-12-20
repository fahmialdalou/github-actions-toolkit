# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [semantic versioning](https://semver.org/).

## [0.1.0] - 2026-12-20

### Added

- `wfguard` CLI with nine rules: `unpinned-action`, `excessive-permissions`, `script-injection`, `dangerous-checkout`, `missing-permissions`, `secrets-inherit`, `checkout-persist-credentials`, `self-hosted-on-pull-request`, `missing-timeout`.
- Text, JSON and SARIF 2.1.0 output; `--fail-on`, `--disable`, and `# wfguard-ignore: rule-id` comments.
- `wfguard pin` to rewrite action references to commit SHAs, keeping formatting and the original ref as a comment.
- GitHub Action with pull request annotations, job summary and a `findings` output.
- Reusable workflows: Node CI, container build (read-only, for pull requests) and container publish with SBOM, provenance and attestation, release, workflow security scan, and Shopify Theme Check.
