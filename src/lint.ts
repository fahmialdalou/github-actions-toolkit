import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { RULES } from './rules/index.js';
import { Workflow, type Finding, type Severity } from './workflow.js';

export type LintOptions = { disable?: string[] };
export type LintResult = { findings: Finding[]; errors: Array<{ file: string; message: string }>; files: string[] };

const SUPPRESS = /#\s*wfguard-ignore:\s*([\w-]+(?:\s*,\s*[\w-]+)*)/;

/**
 * `# wfguard-ignore: rule-id` at the end of the finding's line, or on a comment-only line directly
 * above it, suppresses it. A trailing comment never reaches the next line.
 */
function suppressed(lines: string[], finding: Finding): boolean {
  const above = lines[finding.line - 2];
  const candidates = [lines[finding.line - 1], above?.trimStart().startsWith('#') ? above : undefined];
  for (const line of candidates) {
    const ids = line
      ?.match(SUPPRESS)?.[1]
      ?.split(',')
      .map((id) => id.trim());
    if (ids?.includes(finding.ruleId)) return true;
  }
  return false;
}

export function lintSource(file: string, source: string, options: LintOptions = {}): LintResult {
  const parsed = Workflow.parse(file, source);
  if (!(parsed instanceof Workflow)) return { findings: [], errors: [{ file, message: parsed.error }], files: [file] };
  const lines = source.split('\n');
  const disabled = new Set(options.disable ?? []);
  const findings = RULES.filter((rule) => !disabled.has(rule.id))
    .flatMap((rule) => rule.check(parsed))
    .filter((finding) => !suppressed(lines, finding))
    .sort((a, b) => a.line - b.line || a.column - b.column || a.ruleId.localeCompare(b.ruleId));
  return { findings, errors: [], files: [file] };
}

/** Like GitHub, reads the `.yml` and `.yaml` files directly in a directory, not in its subdirectories. */
async function collect(target: string): Promise<string[]> {
  const info = await stat(target);
  if (info.isFile()) return [target];
  const entries = await readdir(target, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile() && /\.ya?ml$/.test(entry.name))
    .map((entry) => path.join(target, entry.name))
    .sort();
}

export async function collectFiles(targets: string[]): Promise<string[]> {
  return (await Promise.all(targets.map(collect))).flat();
}

export async function lintPaths(targets: string[], options: LintOptions = {}): Promise<LintResult> {
  const files = await collectFiles(targets);
  const results = await Promise.all(files.map(async (file) => lintSource(file, await readFile(file, 'utf8'), options)));
  return {
    files,
    findings: results.flatMap((result) => result.findings),
    errors: results.flatMap((result) => result.errors),
  };
}

const RANK: Record<Severity | 'never', number> = { note: 1, warning: 2, error: 3, never: 4 };

export function failed(result: LintResult, failOn: Severity | 'never'): boolean {
  return result.errors.length > 0 || result.findings.some((finding) => RANK[finding.severity] >= RANK[failOn]);
}
