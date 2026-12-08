import type { SettingsPlacement } from '@railhand/core-api';
import { LineCounter, isMap, isNode, isScalar, parseDocument } from 'yaml';
import type { Pair } from 'yaml';
import type { Sources } from '../config/merge.ts';
import { lookupSource } from '../config/merge.ts';

/** The pair of a key in a block map, or `undefined`. */
function pairOf(node: unknown, key: string): Pair | undefined {
  if (!isMap(node)) return undefined;
  return node.items.find((pair) => isScalar(pair.key) && String(pair.key.value) === key);
}

interface Found {
  depth: number;
  pair: Pair;
}

/** Walks the path in the document and gives the deepest pair that exists, with the number of path segments that it covers. */
function deepestPair(text: string, path: readonly string[], counter: LineCounter): Found | undefined {
  const document = parseDocument(text, { lineCounter: counter });
  let node: unknown = document.contents;
  let found: Found | undefined;
  for (const [index, key] of path.entries()) {
    const pair = pairOf(node, key);
    if (pair === undefined) break;
    found = { depth: index + 1, pair };
    node = pair.value;
  }
  return found;
}

function lineOf(counter: LineCounter, offset: number): number {
  return counter.linePos(offset).line;
}

/** The first and the last line of a pair. The last line is the line of the last character of the value. */
function linesOf(text: string, pair: Pair, counter: LineCounter): { firstLine: number; lastLine: number } {
  const keyRange = isScalar(pair.key) ? pair.key.range : undefined;
  const start = keyRange?.[0] ?? 0;
  const valueRange = isNode(pair.value) ? pair.value.range : undefined;
  let end = Math.max(keyRange?.[1] ?? start, valueRange?.[1] ?? 0);
  while (end > start + 1 && /\s/.test(text[end - 1] ?? '')) end -= 1;
  return { firstLine: lineOf(counter, start), lastLine: lineOf(counter, Math.max(end - 1, start)) };
}

/**
 * Where the block of `path` goes in the text of the target file (AC-215.6): `replace` with the first and last line when the path exists,
 * else `add-under` with the deepest parent path that exists and its line, else `add-top-level`. Line numbers start at 1.
 */
export function placementOf(text: string, path: readonly string[]): SettingsPlacement {
  const counter = new LineCounter();
  const found = deepestPair(text, path, counter);
  if (found === undefined) return { kind: 'add-top-level' };
  if (found.depth === path.length) return { kind: 'replace', ...linesOf(text, found.pair, counter) };
  const keyStart = isScalar(found.pair.key) ? (found.pair.key.range?.[0] ?? 0) : 0;
  return { kind: 'add-under', parentPath: path.slice(0, found.depth).join('.'), line: lineOf(counter, keyStart) };
}

/** True when the YAML text has the path. A text that is not valid YAML has no path. */
export function hasPath(text: string, path: readonly string[]): boolean {
  const document = parseDocument(text);
  return document.errors.length === 0 && document.hasIn(path);
}

/** The environment variables that set the path or a key below it. A variable that sets a parent list is found too. */
export function variablesOf(sources: Sources, path: readonly string[]): string[] {
  const dotted = path.join('.');
  const names: string[] = [];
  const add = (label: string | undefined): void => {
    if (label?.startsWith('env:') !== true) return;
    const name = label.slice('env:'.length);
    if (!names.includes(name)) names.push(name);
  };
  for (const [key, label] of sources) {
    if (key === dotted || key.startsWith(`${dotted}.`)) add(label);
  }
  add(lookupSource(sources, path));
  return names;
}

/** A file of the `extends` chain with its text. */
export interface OtherFile {
  file: string;
  text: string | undefined;
}

/**
 * The warnings of a block (AC-215.7): each variable that sets the path, then each other file that also has it.
 * A warning names the variable or the file and never prints a value.
 */
export function blockWarnings(input: { path: readonly string[]; sources: Sources; others: readonly OtherFile[] }): string[] {
  const warnings = variablesOf(input.sources, input.path).map(
    (name) => `The variable ${name} sets a value here. A change in the file does not change this value while the variable is set`,
  );
  for (const other of input.others) {
    if (other.text !== undefined && hasPath(other.text, input.path)) {
      warnings.push(`The preset ${other.file} also sets this block. The main file wins key by key, so a key that you remove here still comes from the preset`);
    }
  }
  return warnings;
}

/** What `instructionOf` needs to know about a block. */
export interface InstructionInput {
  file: string;
  action: 'replace' | 'remove';
  placement: SettingsPlacement;
  /** The dotted path. */
  path: string;
}

/** The instruction of a block in plain words (section 3.5 of the spec). */
export function instructionOf(input: InstructionInput): string {
  const { file, placement, path } = input;
  if (input.action === 'remove' && placement.kind !== 'replace') {
    return `There is nothing to remove in ${file}. The block ${path} comes from a preset, see the warning.`;
  }
  switch (placement.kind) {
    case 'replace':
      return input.action === 'remove'
        ? `In ${file}, remove lines ${String(placement.firstLine)} to ${String(placement.lastLine)} (the block ${path}).`
        : `In ${file}, replace lines ${String(placement.firstLine)} to ${String(placement.lastLine)} (the block ${path}) with the YAML below.`;
    case 'add-under':
      return `In ${file}, add the lines below under ${placement.parentPath} (line ${String(placement.line)}). Do not add a second top-level \`${path.split('.')[0] ?? ''}:\` key.`;
    case 'add-top-level':
      return `In ${file}, add the YAML below at the top level.`;
    case 'new-file':
      return `Create ${file} with the YAML below.`;
  }
}
