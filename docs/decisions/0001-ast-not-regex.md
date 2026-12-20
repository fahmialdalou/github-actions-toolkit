# 1. Rules work on the YAML AST, not on text

Status: accepted

## Context

Many workflow checks can be written as regular expressions over the file. That is quick, but YAML has several ways to write the same thing (block and flow style, quoted and plain scalars, multi-line strings, three shapes of `on:`), and a regex cannot tell a `uses:` key from the same text inside a `run:` script or a comment.

## Decision

Parse with `yaml`'s `parseDocument`, which keeps node ranges, and build a small typed model (`Workflow`, `Job`, `Step`). Rules query the model; regular expressions are only used on values already known to be the right field (a `uses` string, the expressions inside a `run` script).

## Consequences

- No false positives from comments, scripts or alternative YAML styles.
- Findings point at exact lines and columns, which annotations and SARIF need.
- `pin` can rewrite by offset, so it never reformats a file. It re-parses its output and refuses to write a file that would not parse.
- Anchors, aliases and merge keys are expanded before rules run, so a job written with them is checked like any other.
- A dependency on `yaml` (no transitive dependencies). The action bundles it, so users install nothing.
