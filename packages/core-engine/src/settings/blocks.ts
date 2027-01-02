import { isDeepStrictEqual } from 'node:util';
import type { ConfigChange, GeneratedBlock, SettingsPlacement } from '@railhand/core-api';
import { parseDocument } from 'yaml';
import type { Sources } from '../config/merge.ts';
import { isTree } from '../config/merge.ts';
import type { Masker } from '../log/mask.ts';
import { applyChanges, blockYaml } from './generate.ts';
import { blockWarnings, hasPath, instructionOf, spotOf } from './target.ts';
import type { OtherFile, Spot } from './target.ts';

/** What the blocks need to know about the config files. */
export interface BlockContext {
  /** The target file. */
  file: string;
  sources: Sources;
  others: readonly OtherFile[];
  masker: Masker;
}

export type BlocksResult = { ok: true; blocks: GeneratedBlock[] } | { ok: false; message: string };

/** One block and the text of the target file after a person followed its instruction. */
interface Step {
  block: GeneratedBlock;
  text: string | undefined;
}

/** The text of the target file after a person follows the instruction of a block. */
function paste(text: string, placement: SettingsPlacement, yaml: string): string {
  const lines = text.split('\n');
  const added = yaml === '' ? [] : yaml.replace(/\n$/, '').split('\n');
  switch (placement.kind) {
    case 'replace':
      lines.splice(placement.firstLine - 1, placement.lastLine - placement.firstLine + 1, ...added);
      return lines.join('\n');
    case 'add-under':
      lines.splice(placement.line, 0, ...added);
      return lines.join('\n');
    case 'add-top-level':
      return `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${yaml}`;
    case 'new-file':
      return yaml;
  }
}

/** An empty map and no value count as the same: after a removal `key:` has no value, where the edited document has `{}`. */
function withoutEmptyMaps(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutEmptyMaps);
  if (!isTree(value)) return value;
  const entries = Object.entries(value).map(([key, item]) => [key, withoutEmptyMaps(item)] as const);
  return entries.length === 0 ? null : Object.fromEntries(entries);
}

/** The values of a YAML text, or `undefined` when it is not valid YAML. */
function valuesOf(text: string): unknown {
  const document = parseDocument(text);
  if (document.errors.length > 0) return undefined;
  try {
    return document.toJS();
  } catch {
    return undefined; // An alias whose anchor is gone.
  }
}

/** The YAML of the key of the spot with its new value, at the column that the key has in the file. */
function yamlAt(edited: string, spot: Spot): string {
  const value = spot.key.reduce<unknown>((node, part) => (isTree(node) ? node[part] : undefined), valuesOf(edited));
  return blockYaml(spot.key.slice(-1), value).replace(/^(?=.)/gm, ' '.repeat(spot.column));
}

function warningsOf(context: BlockContext, change: ConfigChange): string[] {
  return blockWarnings({ path: change.path, sources: context.sources, others: context.others });
}

/** The block of a removal that only a preset has. There are no lines to change in the target file. */
function presetOnlyStep(context: BlockContext, change: ConfigChange, current: string | undefined): Step {
  const path = change.path.join('.');
  const found: SettingsPlacement = current === undefined ? { kind: 'new-file' } : spotOf(current, change.path).placement;
  const placement: SettingsPlacement = found.kind === 'replace' ? { kind: 'add-top-level' } : found;
  const instruction = instructionOf({ file: context.file, action: 'remove', placement, path });
  return { block: { path, action: 'remove', yaml: '', placement, instruction, warnings: warningsOf(context, change) }, text: current };
}

/** The block that changes lines of the target file, or `by-hand` when the lines cannot be shown safely. */
function lineStep(context: BlockContext, change: ConfigChange, current: string | undefined): Step | 'by-hand' {
  const path = change.path.join('.');
  const text = current ?? '';
  const spot = spotOf(text, change.path);
  const placement: SettingsPlacement = current === undefined ? { kind: 'new-file' } : spot.placement;
  // A map in braces has no lines of its own, so the whole map is replaced, also for a removal.
  const wholeParent = placement.kind === 'replace' && spot.key.length < change.path.length;
  const action = change.value === undefined && !wholeParent ? 'remove' : 'replace';
  const edited = applyChanges(text, [change]).text;
  const yaml = action === 'remove' ? '' : yamlAt(edited, spot);
  // The shown texts are masked. A value of the file that the mask changes would be lost when the person pastes the YAML.
  if (wholeParent && context.masker.mask(yaml) !== yaml) return 'by-hand';
  const pasted = paste(text, placement, yaml);
  // The check of the output: the pasted file must be valid YAML with the same values as the edited document.
  if (!isDeepStrictEqual(withoutEmptyMaps(valuesOf(pasted)), withoutEmptyMaps(valuesOf(edited)))) return 'by-hand';
  const instruction = instructionOf({ file: context.file, action, placement, path: placement.kind === 'replace' ? spot.key.join('.') : path });
  return { block: { path, action, yaml, placement, instruction, warnings: warningsOf(context, change) }, text: pasted };
}

/**
 * The block of one change for the text that the file has after the blocks before it. `undefined` means that the change
 * needs no block: it removes a block that no file has.
 */
function stepOf(context: BlockContext, change: ConfigChange, current: string | undefined): Step | 'by-hand' | undefined {
  if (change.value !== undefined || (current !== undefined && hasPath(current, change.path))) return lineStep(context, change, current);
  const inPreset = context.others.some((other) => other.text !== undefined && hasPath(other.text, change.path));
  return inPreset ? presetOnlyStep(context, change, current) : undefined;
}

/**
 * One block for each change that needs one (AC-215.4). A block counts on the blocks before it, so a person who follows them
 * in the shown order gets a valid file, also when two changes need the same missing key.
 */
export function blocksOf(context: BlockContext, changes: readonly ConfigChange[], text: string | undefined): BlocksResult {
  const blocks: GeneratedBlock[] = [];
  // Editors do not count a byte order mark as a column.
  let current = text?.replace(/^\uFEFF/, '');
  for (const change of changes) {
    const step = stepOf(context, change, current);
    if (step === undefined) continue;
    if (step === 'by-hand') return { ok: false, message: `The YAML for ${change.path.join('.')} cannot be shown safely. Change the config file by hand` };
    const before = blocks.length === 0 ? '' : 'First follow the blocks above. ';
    blocks.push({ ...step.block, instruction: `${before}${step.block.instruction}` });
    current = step.text;
  }
  return { ok: true, blocks };
}
