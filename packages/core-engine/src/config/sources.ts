import { isTree, lookupSource } from './merge.ts';
import type { Sources } from './merge.ts';
import type { ValueLine } from './types.ts';

function isLeafList(value: unknown[]): boolean {
  return value.every((item) => typeof item !== 'object' || item === null);
}

function collect(value: unknown, path: (string | number)[], sources: Sources, lines: ValueLine[]): void {
  const text = path.map((part, index) => (typeof part === 'number' ? `[${String(part)}]` : index === 0 ? part : `.${part}`)).join('');
  if (isTree(value) && Object.keys(value).length > 0) {
    for (const [key, child] of Object.entries(value)) collect(child, [...path, key], sources, lines);
  } else if (Array.isArray(value) && value.length > 0 && !isLeafList(value)) {
    value.forEach((child: unknown, index) => {
      collect(child, [...path, index], sources, lines);
    });
  } else {
    lines.push({ path: text, value, source: lookupSource(sources, path) ?? 'default' });
  }
}

/**
 * One line per leaf value of the final config with its source: `argument`, `env:<NAME>`,
 * `file:<path>` or `default` (AC-206.2). A list of scalars is one leaf.
 */
export function describeLines(config: Record<string, unknown>, sources: Sources): ValueLine[] {
  const lines: ValueLine[] = [];
  for (const [key, value] of Object.entries(config)) collect(value, [key], sources, lines);
  return lines;
}

/** The text of a value in `config show`. Secrets are only names of variables, so they are safe to print. */
export function formatValue(value: unknown): string {
  return typeof value === 'string' ? value : JSON.stringify(value);
}
