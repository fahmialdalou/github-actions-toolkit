import { isScalar, parseDocument, type Scalar } from 'yaml';
import { Workflow } from './workflow.js';

export type PinChange = { from: string; to: string; line: number };
export type PinFailure = { reference: string; line: number; reason: string };
export type Resolver = (repository: string, ref: string) => Promise<string>;

const PINNABLE = /^([\w.-]+)\/([\w.-]+)(\/[^@]*)?@(.+)$/;
const FULL_SHA = /^[0-9a-f]{40}$/;

/** Resolves a tag or branch to a commit SHA with the GitHub REST API. */
export function githubResolver(
  options: { token?: string | undefined; fetch?: typeof fetch; apiUrl?: string } = {},
): Resolver {
  const fetchImpl = options.fetch ?? globalThis.fetch.bind(globalThis);
  const api = options.apiUrl ?? 'https://api.github.com';
  const cache = new Map<string, Promise<string>>();
  return (repository, ref) => {
    const key = `${repository}@${ref}`;
    let pending = cache.get(key);
    if (!pending) {
      pending = (async () => {
        const response = await fetchImpl(`${api}/repos/${repository}/commits/${encodeURIComponent(ref)}`, {
          headers: {
            accept: 'application/vnd.github.sha',
            'user-agent': 'wfguard',
            ...(options.token ? { authorization: `Bearer ${options.token}` } : {}),
          },
          signal: AbortSignal.timeout(10_000),
        });
        const body = (await response.text()).trim();
        if (!response.ok || !FULL_SHA.test(body)) {
          throw new Error(`Could not resolve ${key}: HTTP ${String(response.status)}`);
        }
        return body;
      })();
      cache.set(key, pending);
    }
    return pending;
  };
}

const VERSION_COMMENT = /^#\s*v?\d[\w.+-]*\s*$/;

/**
 * Rewrites `uses: owner/repo@tag` to `uses: owner/repo@<sha> # tag` for jobs and steps. Edits the
 * original text by offset, so comments, quoting and formatting elsewhere in the file are untouched.
 * An existing version comment is replaced; any other comment is kept after the tag. Inside flow
 * collections (`{ uses: … }`) no comment is added, because it would swallow the rest of the line.
 */
export async function pinSource(
  source: string,
  resolve: Resolver,
): Promise<{ source: string; changes: PinChange[]; failures: PinFailure[] }> {
  const workflow = Workflow.parse('workflow', source);
  if (!(workflow instanceof Workflow)) {
    return { source, changes: [], failures: [{ reference: '(file)', line: 1, reason: workflow.error }] };
  }
  const targets = new Map<Scalar, boolean>();
  for (const job of workflow.jobs) {
    const containers = [job.node, ...job.steps.map((step) => step.node)];
    for (const container of containers) {
      const node = container.get('uses', true);
      if (isScalar(node) && typeof node.value === 'string') targets.set(node, container.flow === true);
    }
  }

  const lineOf = (offset: number) => source.slice(0, offset).split('\n').length;
  const edits: Array<{ start: number; end: number; replacement: string; change: PinChange }> = [];
  const failures: PinFailure[] = [];
  for (const [node, inFlow] of targets) {
    const value = node.value as string;
    const match = PINNABLE.exec(value);
    if (!match || FULL_SHA.test(match[4] ?? '') || !node.range) continue;
    const [, owner, repo, subpath = '', ref = ''] = match;
    let sha: string;
    try {
      sha = await resolve(`${owner ?? ''}/${repo ?? ''}`, ref);
    } catch (error) {
      failures.push({ reference: value, line: lineOf(node.range[0]), reason: (error as Error).message });
      continue;
    }
    const pinned = `${owner ?? ''}/${repo ?? ''}${subpath}@${sha}`;
    const [start, valueEnd] = node.range;
    const quote = source[start] === '"' || source[start] === "'" ? source[start] : '';
    const change = { from: value, to: pinned, line: lineOf(start) };
    if (inFlow) {
      edits.push({ start, end: valueEnd, replacement: `${quote}${pinned}${quote}`, change });
      continue;
    }
    const newline = source.indexOf('\n', valueEnd);
    const lineEnd = newline === -1 ? source.length : newline;
    const rest = source.slice(valueEnd, lineEnd);
    const hash = rest.search(/(^|\s)#/);
    const existing = hash === -1 ? '' : rest.slice(rest.indexOf('#', hash)).trimEnd();
    const comment =
      existing === '' || VERSION_COMMENT.test(existing) ? `# ${ref}` : `# ${ref} ${existing.slice(1).trim()}`;
    edits.push({ start, end: lineEnd, replacement: `${quote}${pinned}${quote} ${comment}`, change });
  }

  let output = source;
  for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
    output = output.slice(0, edit.start) + edit.replacement + output.slice(edit.end);
  }
  const check = parseDocument(output);
  if (check.errors.length > 0) {
    return {
      source,
      changes: [],
      failures: [
        ...failures,
        {
          reference: '(file)',
          line: 1,
          reason: `Pinning would produce invalid YAML; file left unchanged (${check.errors[0]?.message ?? ''})`,
        },
      ],
    };
  }
  return { source: output, changes: edits.map((edit) => edit.change), failures };
}
