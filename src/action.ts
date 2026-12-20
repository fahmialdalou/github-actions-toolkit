import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { failed, lintPaths } from './lint.js';
import { formatSarif, formatText } from './report.js';
import { VERSION } from './run.js';
import type { Severity } from './workflow.js';

const input = (name: string, fallback: string) => process.env[`INPUT_${name.toUpperCase()}`]?.trim() || fallback;

const paths = input('paths', '.github/workflows').split(/\s+/).filter(Boolean);
const failOn = input('fail-on', 'warning');
if (!['error', 'warning', 'note', 'never'].includes(failOn)) {
  process.stdout.write(`::error::Unknown fail-on "${failOn}"; use error, warning, note or never\n`);
  process.exit(2);
}
const sarifPath = input('sarif', '');

const escapeData = (value: string) => value.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
const escapeProperty = (value: string) => escapeData(value).replaceAll(':', '%3A').replaceAll(',', '%2C');
const cell = (value: string) => value.replace(/[\r\n]+/g, ' ').replaceAll('|', '\\|');

const plural = (count: number, word: string) => `${String(count)} ${word}${count === 1 ? '' : 's'}`;

let result;
try {
  result = await lintPaths(paths);
} catch (error) {
  process.stdout.write(`::error::${escapeData(error instanceof Error ? error.message : String(error))}\n`);
  process.exit(2);
}

// The plain report echoes workflow content; never let it be read as workflow commands.
const token = randomUUID();
process.stdout.write(`::stop-commands::${token}\n${formatText(result)}\n::${token}::\n`);

// Annotations appear on the pull request diff.
for (const finding of result.findings) {
  const command = finding.severity === 'error' ? 'error' : finding.severity === 'warning' ? 'warning' : 'notice';
  process.stdout.write(
    `::${command} file=${escapeProperty(finding.file)},line=${String(finding.line)},col=${String(finding.column)},title=${finding.ruleId}::${escapeData(finding.message)}\n`,
  );
}
for (const error of result.errors)
  process.stdout.write(`::error file=${escapeProperty(error.file)}::${escapeData(error.message)}\n`);

if (sarifPath) await appendFile(sarifPath, formatSarif(result, VERSION), { flag: 'w' });
const summaryFile = process.env['GITHUB_STEP_SUMMARY'];
if (summaryFile) {
  const rows = result.findings.map(
    (finding) =>
      `| ${finding.severity} | \`${finding.ruleId}\` | ${cell(finding.file)}:${String(finding.line)} | ${cell(finding.message)} |`,
  );
  await appendFile(
    summaryFile,
    [
      `### wfguard: ${plural(result.findings.length, 'finding')} in ${plural(result.files.length, 'file')}`,
      '',
      ...(rows.length
        ? ['| Severity | Rule | Location | Message |', '| --- | --- | --- | --- |', ...rows]
        : ['No findings.']),
      '',
    ].join('\n'),
  );
}
const output = process.env['GITHUB_OUTPUT'];
if (output) await appendFile(output, `findings=${String(result.findings.length)}\n`);
if (failed(result, failOn as Severity | 'never')) process.exitCode = 1;
