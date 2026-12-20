import { isMap, isScalar, isSeq, LineCounter, parseDocument, type Node, type YAMLMap } from 'yaml';

export type Severity = 'error' | 'warning' | 'note';

export type Finding = {
  ruleId: string;
  severity: Severity;
  message: string;
  file: string;
  line: number;
  column: number;
};

export type Location = { line: number; column: number };

export type Step = {
  index: number;
  uses: string | null;
  run: string | null;
  with: Record<string, string>;
  node: YAMLMap;
};

export type Job = {
  id: string;
  /** The `id:` key, which is where a finding about the whole job points. */
  key: unknown;
  node: YAMLMap;
  uses: string | null;
  steps: Step[];
};

/** A parsed workflow with helpers that resolve YAML nodes to source positions. */
export class Workflow {
  readonly triggers: Set<string>;
  readonly jobs: Job[];

  private constructor(
    readonly file: string,
    readonly root: YAMLMap,
    private readonly lines: LineCounter,
  ) {
    this.triggers = readTriggers(root.get('on', true));
    this.jobs = readJobs(root.get('jobs', true));
  }

  static parse(file: string, source: string): Workflow | { error: string } {
    const lines = new LineCounter();
    const document = parseDocument(source, { lineCounter: lines, uniqueKeys: false });
    if (document.errors.length > 0) return { error: document.errors[0]?.message ?? 'Invalid YAML' };
    if (!isMap(document.contents)) return { error: 'A workflow must be a YAML mapping' };
    return new Workflow(file, document.contents, lines);
  }

  locate(node: unknown): Location {
    const range = (node as Node | null | undefined)?.range;
    if (!range) return { line: 1, column: 1 };
    const position = this.lines.linePos(range[0]);
    return { line: position.line, column: position.col };
  }

  /** Location of the value under `key` in `map`, falling back to the map itself. */
  locateKey(map: YAMLMap, key: string): Location {
    return this.locate(map.get(key, true) ?? map);
  }

  finding(ruleId: string, severity: Severity, message: string, at: Location): Finding {
    return { ruleId, severity, message, file: this.file, ...at };
  }
}

export const text = (node: unknown): string | null => {
  if (!isScalar(node)) return null;
  const { value } = node;
  return typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : null;
};

function readTriggers(node: unknown): Set<string> {
  if (isScalar(node)) return new Set([String(node.value)]);
  if (isSeq(node))
    return new Set(node.items.map((item) => text(item)).filter((value): value is string => value !== null));
  if (isMap(node))
    return new Set(node.items.map((pair) => text(pair.key)).filter((value): value is string => value !== null));
  return new Set();
}

function readJobs(node: unknown): Job[] {
  if (!isMap(node)) return [];
  return node.items.flatMap((pair) => {
    const id = text(pair.key);
    if (!id || !isMap(pair.value)) return [];
    const job = pair.value;
    const steps = job.get('steps', true);
    return [
      {
        id,
        key: pair.key,
        node: job,
        uses: text(job.get('uses', true)),
        steps: isSeq(steps)
          ? steps.items.flatMap((step, index) => {
              if (!isMap(step)) return [];
              const withNode = step.get('with', true);
              const inputs: Record<string, string> = {};
              if (isMap(withNode)) {
                for (const input of withNode.items) {
                  const key = text(input.key);
                  const value = text(input.value);
                  if (key && value !== null) inputs[key] = value;
                }
              }
              return [
                {
                  index,
                  uses: text(step.get('uses', true)),
                  run: text(step.get('run', true)),
                  with: inputs,
                  node: step,
                },
              ];
            })
          : [],
      },
    ];
  });
}
