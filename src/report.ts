import { RULES } from './rules/index.js';
import type { LintResult } from './lint.js';
import type { Severity } from './workflow.js';

const LABEL: Record<Severity, string> = { error: 'error  ', warning: 'warning', note: 'note   ' };

export function formatText(result: LintResult, color = false): string {
  const paint = (code: number, value: string) => (color ? `\u001b[${String(code)}m${value}\u001b[0m` : value);
  const tone: Record<Severity, number> = { error: 31, warning: 33, note: 36 };
  const lines = [
    ...result.errors.map((error) => `${error.file}: ${paint(31, 'parse error')} ${error.message}`),
    ...result.findings.map(
      (finding) =>
        `${finding.file}:${String(finding.line)}:${String(finding.column)}  ${paint(tone[finding.severity], LABEL[finding.severity])}  ${finding.message}  ${paint(2, finding.ruleId)}`,
    ),
  ];
  const count = (severity: Severity) => result.findings.filter((finding) => finding.severity === severity).length;
  const plural = (n: number, word: string) => `${String(n)} ${word}${n === 1 ? '' : 's'}`;
  const summary = [
    plural(result.files.length, 'file'),
    plural(count('error'), 'error'),
    plural(count('warning'), 'warning'),
    plural(count('note'), 'note'),
  ].join(', ');
  return [...lines, lines.length > 0 ? '' : null, summary].filter((line) => line !== null).join('\n');
}

export function formatJson(result: LintResult): string {
  return JSON.stringify({ files: result.files, findings: result.findings, errors: result.errors }, null, 2);
}

/** Shown by GitHub code scanning as critical/high (≥ 7), medium (≥ 4) or low. */
const SECURITY_SEVERITY: Record<Severity, string> = { error: '8.0', warning: '5.0', note: '2.0' };

/** SARIF 2.1.0, as accepted by GitHub code scanning (`github/codeql-action/upload-sarif`). */
export function formatSarif(result: LintResult, version: string, root = process.cwd()): string {
  const relative = (file: string) =>
    (file.startsWith(`${root}/`) ? file.slice(root.length + 1) : file)
      .replaceAll('\\', '/')
      .split('/')
      .map(encodeURIComponent)
      .join('/');
  return JSON.stringify(
    {
      $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          tool: {
            driver: {
              name: 'wfguard',
              version,
              informationUri: 'https://github.com/fahmialdalou/github-actions-toolkit',
              rules: RULES.map((rule) => ({
                id: rule.id,
                name: rule.id,
                shortDescription: { text: rule.title },
                fullDescription: { text: rule.help },
                help: { text: rule.help, markdown: rule.help },
                defaultConfiguration: { level: rule.severity },
                properties: {
                  tags: ['security', 'github-actions'],
                  'security-severity': SECURITY_SEVERITY[rule.severity],
                },
              })),
            },
          },
          invocations: [
            {
              executionSuccessful: result.errors.length === 0,
              toolExecutionNotifications: result.errors.map((error) => ({
                level: 'error',
                message: { text: `Could not parse workflow: ${error.message}` },
                locations: [{ physicalLocation: { artifactLocation: { uri: relative(error.file) } } }],
              })),
            },
          ],
          results: result.findings.map((finding) => ({
            ruleId: finding.ruleId,
            level: finding.severity,
            message: { text: finding.message },
            locations: [
              {
                physicalLocation: {
                  artifactLocation: { uri: relative(finding.file) },
                  region: { startLine: finding.line, startColumn: finding.column },
                },
              },
            ],
          })),
        },
      ],
    },
    null,
    2,
  );
}
