import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { collectFiles, failed, lintPaths } from './lint.js';
import { githubResolver, pinSource } from './pin.js';
import { formatJson, formatSarif, formatText } from './report.js';
import { RULE_IDS, RULES } from './rules/index.js';
import type { Severity } from './workflow.js';

export const VERSION = '0.1.0';

const USAGE = `wfguard ${VERSION} — security linter for GitHub Actions workflows

Usage:
  wfguard [paths...]            Lint workflow files or directories (default: .github/workflows)
  wfguard pin [paths...]        Pin actions to commit SHAs (dry run; add --write to change files)
  wfguard rules                 List the rules

Options:
  --format text|json|sarif      Output format (default: text)
  --output <file>               Write the report to a file instead of stdout
  --fail-on error|warning|note|never   Exit 1 at or above this severity (default: warning)
  --disable <rule,rule>         Skip rules
  --write                       pin: rewrite the files
  -h, --help                    Show this help

Suppress one finding with a comment on its line or the line above:
  # wfguard-ignore: rule-id`;

type Io = { out: (text: string) => void; err: (text: string) => void; color: boolean; env: NodeJS.ProcessEnv };

export async function run(argv: string[], io: Io): Promise<number> {
  try {
    return await main(argv, io);
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

async function main(argv: string[], io: Io): Promise<number> {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        format: { type: 'string', default: 'text' },
        output: { type: 'string' },
        'fail-on': { type: 'string', default: 'warning' },
        disable: { type: 'string', default: '' },
        write: { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h', default: false },
      },
    });
  } catch (error) {
    io.err(`${(error as Error).message}\n\n${USAGE}`);
    return 2;
  }
  const { values, positionals } = parsed;
  if (values.help) {
    io.out(USAGE);
    return 0;
  }

  const [command, ...rest] = positionals;
  if (command === 'rules') {
    io.out(RULES.map((rule) => `${rule.id.padEnd(30)} ${rule.severity.padEnd(8)} ${rule.title}`).join('\n'));
    return 0;
  }

  if (command === 'pin') {
    const targets = await collectFiles(rest.length > 0 ? rest : ['.github/workflows']);
    const resolve = githubResolver({ token: io.env['GITHUB_TOKEN'] ?? io.env['GH_TOKEN'] });
    let total = 0;
    let unresolved = 0;
    for (const file of targets) {
      const source = await readFile(file, 'utf8');
      const { source: pinned, changes, failures } = await pinSource(source, resolve);
      for (const change of changes) io.out(`${file}:${String(change.line)}  ${change.from} → ${change.to}`);
      for (const failure of failures)
        io.err(`${file}:${String(failure.line)}  ${failure.reference}: ${failure.reason}`);
      total += changes.length;
      unresolved += failures.length;
      if (values.write && changes.length > 0) await writeFile(file, pinned);
    }
    io.out(
      total === 0
        ? 'Nothing to pin.'
        : values.write
          ? `Pinned ${String(total)} references.`
          : `${String(total)} references to pin. Run again with --write.`,
    );
    if (unresolved > 0) io.err(`${String(unresolved)} references could not be resolved and were left unchanged.`);
    return unresolved > 0 ? 1 : 0;
  }

  const format = values.format;
  const failOn = values['fail-on'];
  if (!['text', 'json', 'sarif'].includes(format)) {
    io.err(`Unknown format "${format}"`);
    return 2;
  }
  if (!['error', 'warning', 'note', 'never'].includes(failOn)) {
    io.err(`Unknown --fail-on "${failOn}"`);
    return 2;
  }
  const disable = values.disable
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean);
  const unknown = disable.filter((id) => !RULE_IDS.includes(id));
  if (unknown.length > 0) {
    io.err(`Unknown rule(s): ${unknown.join(', ')}`);
    return 2;
  }

  const targets = command ? [command, ...rest] : ['.github/workflows'];
  let result;
  try {
    result = await lintPaths(targets, { disable });
  } catch (error) {
    io.err((error as Error).message);
    return 2;
  }
  const report =
    format === 'json'
      ? formatJson(result)
      : format === 'sarif'
        ? formatSarif(result, VERSION)
        : formatText(result, io.color && !values.output);
  if (values.output) await writeFile(values.output, `${report}\n`);
  else io.out(report);
  return failed(result, failOn as Severity | 'never') ? 1 : 0;
}
