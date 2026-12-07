import type { SettingsSource } from '@railhand/core-api';
import type { JiraConfig } from '../config.ts';
import { DEFAULT_STORY_MAP, DEFAULT_SUB_TASK_MAP } from '../jira/workflow.ts';
import { ALL, blockOf, blockPath } from './draft.ts';

export type SourceOf = (path: readonly string[]) => SettingsSource;
/** The keys that a status choice can have: a state of a story, a state of a part, or the answered status. */
export type Kind = 'story' | 'subTask' | 'answered';

export const NO_CHANGE = 'no change';
const DEFAULT_ANSWERED = 'Refined';

/** Where the value that a row inherits comes from. */
export interface Inherit {
  value: string;
  /** For the row, for example `default`, `all projects` or `preset team.yaml`. */
  source: string;
  /** The label of the choice `@inherit`. */
  label: string;
}

/** The source in plain words (AC-1811.4). `fileWords` says what a value of the config file means in the layer. */
export function wordsOf(source: SettingsSource, fileWords: string): string {
  switch (source.kind) {
    case 'default':
      return 'default';
    case 'argument':
      return 'argument';
    case 'file':
      return fileWords;
    case 'preset':
      return `preset ${source.name}`;
    case 'env':
      return `variable ${source.name}`;
    default:
      return assertNever(source);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unexpected source ${JSON.stringify(value)}`);
}

function shown(value: string): string {
  return value === '' ? NO_CHANGE : value;
}

function valueIn(map: Record<string, string> | undefined, key: string | undefined): string | undefined {
  return key === undefined ? undefined : map?.[key];
}

function defaultOf(kind: Kind, state: string | undefined): string {
  if (kind === 'answered') return DEFAULT_ANSWERED;
  const value = valueIn(kind === 'story' ? DEFAULT_STORY_MAP : DEFAULT_SUB_TASK_MAP, state);
  return value ?? '';
}

/** The value of a layer at a key: the own block of the scope or the block of all projects. */
function layerValue(config: JiraConfig, scope: string, kind: Kind, state: string | undefined): { value: string | undefined; path: string[] } {
  const block = blockOf(config, scope);
  const path = [...blockPath(scope), ...(kind === 'answered' ? ['answered'] : [kind, state ?? ''])];
  if (block === undefined) return { value: undefined, path };
  return { value: kind === 'answered' ? block.answered : valueIn(block[kind], state), path };
}

/** What the `@inherit` choice of a key gives, and the words for it (AC-1811.4, AC-1811.5). */
export function inheritOf(config: JiraConfig, scope: string, kind: Kind, state: string | undefined, sourceOf: SourceOf): Inherit {
  const own = layerValue(config, scope, kind, state);
  const ownSource = own.value === undefined ? undefined : sourceOf(own.path);
  if (own.value !== undefined && ownSource !== undefined && ownSource.kind !== 'file') {
    const words = wordsOf(ownSource, '');
    return { value: own.value, source: words, label: `Inherit (from the ${words}: ${shown(own.value)})` };
  }
  if (scope !== ALL) {
    const all = layerValue(config, ALL, kind, state);
    if (all.value !== undefined) {
      const source = sourceOf(all.path);
      const words = wordsOf(source, 'all projects');
      const label = source.kind === 'file' ? `Inherit: ${shown(all.value)} (${words})` : `Inherit (from the ${words}: ${shown(all.value)})`;
      return { value: all.value, source: words, label };
    }
  }
  const value = defaultOf(kind, state);
  return { value, source: 'default', label: `Inherit: ${shown(value)} (default)` };
}

/** The value that the config file gives in the block of the scope itself, and the words for it (`file <path>` for all projects, `project <KEY>`). */
export function ownLayer(config: JiraConfig, scope: string, kind: Kind, state: string | undefined, sourceOf: SourceOf): { words: string; value: string } | undefined {
  const own = layerValue(config, scope, kind, state);
  if (own.value === undefined) return undefined;
  const source = sourceOf(own.path);
  if (source.kind !== 'file') return undefined;
  return { words: scope === ALL ? `file ${source.name}` : `project ${scope}`, value: own.value };
}

export { shown };
