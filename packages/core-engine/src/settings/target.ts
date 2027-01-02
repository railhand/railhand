import type { SettingsPlacement } from '@railhand/core-api';
import { LineCounter, isMap, isNode, isScalar, parseDocument } from 'yaml';
import type { Pair, YAMLMap } from 'yaml';
import type { Sources } from '../config/merge.ts';
import { lookupSource } from '../config/merge.ts';

/** The pair of a key in a block map, or `undefined`. */
function pairOf(node: unknown, key: string): Pair | undefined {
  if (!isMap(node)) return undefined;
  return node.items.find((pair) => isScalar(pair.key) && String(pair.key.value) === key);
}

/** A map with its keys on lines of their own. Only inside such a map can lines be replaced or added. */
function isBlockMap(node: unknown): node is YAMLMap {
  return isMap(node) && node.flow !== true;
}

/** True for `key:` with nothing after it. Lines can be added below such a key. */
function isBare(value: unknown): boolean {
  return value === null || (isScalar(value) && value.value === null && value.source === '');
}

interface Found {
  depth: number;
  pair: Pair;
}

/**
 * The deepest pair of the path that an edit of lines can start from. The walk stops at a value that is not a block map, for
 * example a map in braces or `null`, because no line can be added or replaced inside it.
 */
function deepestPair(contents: unknown, path: readonly string[]): Found | undefined {
  let node = contents;
  let found: Found | undefined;
  for (const [index, key] of path.entries()) {
    const pair = pairOf(node, key);
    if (pair === undefined) break;
    found = { depth: index + 1, pair };
    if (!isBlockMap(pair.value)) break;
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

/** The column of a key, from 0. */
function columnOf(counter: LineCounter, key: unknown): number {
  const offset = isScalar(key) ? key.range?.[0] : undefined;
  return offset === undefined ? 0 : counter.linePos(offset).col - 1;
}

/** The place of a block in the target file and what its YAML must hold. */
export interface Spot {
  placement: SettingsPlacement;
  /** The path of the key that the YAML starts with. It can be shorter than the path of the change. */
  key: string[];
  /** The column of that key, from 0. The keys next to it in the file have the same column. */
  column: number;
}

/**
 * Where the block of `path` goes in the text of the target file (AC-215.6): `replace` with the first and last line when the path exists
 * or goes into a value that has no lines of its own, else `add-under` with the deepest parent that exists and its line, else
 * `add-top-level`. Line numbers start at 1.
 */
export function spotOf(text: string, path: readonly string[]): Spot {
  const counter = new LineCounter();
  const { contents } = parseDocument(text, { lineCounter: counter });
  const found = deepestPair(contents, path);
  if (found === undefined) {
    const first = isMap(contents) ? contents.items[0] : undefined;
    return { placement: { kind: 'add-top-level' }, key: path.slice(0, 1), column: columnOf(counter, first?.key) };
  }
  const { depth, pair } = found;
  if (depth === path.length || !(isBlockMap(pair.value) || isBare(pair.value))) {
    return { placement: { kind: 'replace', ...linesOf(text, pair, counter) }, key: path.slice(0, depth), column: columnOf(counter, pair.key) };
  }
  const keyStart = isScalar(pair.key) ? (pair.key.range?.[0] ?? 0) : 0;
  const placement = { kind: 'add-under', parentPath: path.slice(0, depth).join('.'), line: lineOf(counter, keyStart) } as const;
  const column = isMap(pair.value) ? columnOf(counter, pair.value.items[0]?.key) : columnOf(counter, pair.key) + 2;
  return { placement, key: path.slice(0, depth + 1), column };
}

/** The placement of `spotOf`. */
export function placementOf(text: string, path: readonly string[]): SettingsPlacement {
  return spotOf(text, path).placement;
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
