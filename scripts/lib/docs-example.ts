import type { DocsFacts } from './docs-facts.ts';
import { scanMarkdown } from './markdown-scan.ts';

/** The first line of a YAML block that the check runs through `railhand config show` (AC-2308.4). */
const MARKER = '# example-config';
/** A name like `RAILHAND_GITHUB_TOKEN`: capital letters, digits, and at least one single underscore between parts. */
const ENV_NAME = /(?<![\w])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?![\w])/g;
const MIN_SECRET_LENGTH = 32;

/** The text of a block without the indent that a list item gives. */
function dedent(lines: readonly string[]): string[] {
  const indents = lines.filter((line) => line.trim() !== '').map((line) => /^\s*/.exec(line)?.[0].length ?? 0);
  const common = Math.min(...indents, Infinity);
  return lines.map((line) => (Number.isFinite(common) ? line.slice(common) : line).trimEnd());
}

/** A YAML block of a page that starts with `# example-config`. `line` is the line of the opening fence. */
export interface ExampleBlock {
  readonly line: number;
  readonly yaml: string;
}

/** The YAML blocks of a page whose first line is `# example-config`. */
export function exampleBlocks(text: string): ExampleBlock[] {
  return scanMarkdown(text)
    .fences.filter((fence) => fence.lang === 'yaml' || fence.lang === 'yml')
    .map((fence) => ({ line: fence.line, lines: dedent(fence.body) }))
    .filter((block) => block.lines[0] === MARKER)
    .map((block) => ({ line: block.line, yaml: block.lines.join('\n') }));
}

/** A line of YAML without a comment. A `#` starts a comment at the start of the line or after a space. */
function withoutComment(line: string): string {
  return line.replace(/(^|\s)#.*$/, '');
}

/** The names of environment variables in a YAML text (sorted, no duplicates). Comments and names with `__` are left out. */
export function envNamesOf(yaml: string): string[] {
  const names = new Set<string>();
  for (const line of yaml.split('\n')) {
    for (const match of withoutComment(line).matchAll(ENV_NAME)) {
      if (!match[0].startsWith('RAILHAND__')) names.add(match[0]);
    }
  }
  return [...names].sort();
}

/** A dummy value for each name. An id is a number, an URL is an URL and the rest is a long text, so a length check passes. */
export function dummyEnv(names: readonly string[]): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of names) {
    if (name.endsWith('_ID')) env[name] = '12345';
    else if (name.endsWith('_URL')) env[name] = 'https://hooks.example/dummy';
    else env[name] = 'dummy-value-'.padEnd(MIN_SECRET_LENGTH, 'x');
  }
  return env;
}

/**
 * Runs each example block of a page through `facts.checkConfig`. One finding for each error line,
 * with the page and the line of the block.
 */
export async function checkExampleConfigs(path: string, text: string, facts: DocsFacts): Promise<string[]> {
  const findings: string[] = [];
  for (const block of exampleBlocks(text)) {
    for (const error of await facts.checkConfig(block.yaml, envNamesOf(block.yaml))) {
      findings.push(`${path}:${String(block.line)}: the example config does not pass "config show": ${error}`);
    }
  }
  return findings;
}
