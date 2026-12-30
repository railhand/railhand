import type { SettingsDraft, SettingsRow, SettingsSource } from '@railhand/core-api';
import type { JiraConfig, WorkflowConfig } from '../config.ts';
import { resolveWorkflow } from '../jira/workflow.ts';
import { INHERIT, NONE, normalizeChoice, textChoice, type StatusLists } from './choices.ts';

/** The scope value for the block `jira.workflow`, which holds for all projects. */
export const ALL = '@all';

/** One row of `transitionFields` in the editor (AC-1811.13). The status is a choice, `type` is `text`, `number` or `boolean`. */
export interface TransitionRow {
  status: string;
  field: string;
  type: string;
  value: string;
}

/** The values of the scope block that the config file does not own: a preset, a variable or an argument gives them. They stay in force. */
export interface Outside {
  story: Record<string, string>;
  subTask: Record<string, string>;
  answered?: string;
  final?: string[];
  /** The variable that gives a key, by the key (`story.REVIEWED`, `subTask.DONE`, `answered` or `final`). A variable wins over the file (D-75). */
  variables: Record<string, string>;
  /** The entries of `transitionFields` that the file does not own, as `fieldKey`. They get no row and are not written. */
  fields?: string[];
}

/**
 * The draft of the section as a typed model. A state that is not in `story` or `subTask` inherits. Each value is a choice:
 * `@inherit`, `@none`, `@text:<value>`, `@raw:<value>` or a status ID.
 */
export interface WorkflowDraft {
  scope: string;
  referenceProject: string;
  story: Record<string, string>;
  subTask: Record<string, string>;
  answered: string;
  finalInherit: boolean;
  final: string[];
  transitionFields: TransitionRow[];
  outside: Outside;
}

/** A draft that inherits everything. */
export function newDraft(scope: string = ALL): WorkflowDraft {
  return {
    scope,
    referenceProject: '',
    story: {},
    subTask: {},
    answered: INHERIT,
    finalInherit: true,
    final: [],
    transitionFields: [],
    outside: { story: {}, subTask: {}, variables: {} },
  };
}

/** The config path of the block of a scope. */
export function blockPath(scope: string): string[] {
  return scope === ALL ? ['jira', 'workflow'] : ['jira', 'projects', scope, 'workflow'];
}

/** The block of a scope in the config, if it has one. */
export function blockOf(config: JiraConfig, scope: string): WorkflowConfig | undefined {
  return scope === ALL ? config.workflow : config.projects[scope]?.workflow;
}

type SourceOf = (path: readonly string[]) => SettingsSource;

/** True when the config file gives the value at this path (a preset, a variable or an argument does not own it). */
function owned(sourceOf: SourceOf, path: readonly string[]): boolean {
  return sourceOf(path).kind === 'file';
}

/** The name of the variable that gives the value at this path, if a variable gives it. */
function variableOf(sourceOf: SourceOf, path: readonly string[]): string | undefined {
  const source = sourceOf(path);
  return source.kind === 'env' ? source.name : undefined;
}

function ownedMap(
  values: Record<string, string>,
  base: string[],
  sourceOf: SourceOf,
  variables: Record<string, string>,
): { own: Record<string, string>; outside: Record<string, string> } {
  const own: Record<string, string> = {};
  const outside: Record<string, string> = {};
  for (const [state, value] of Object.entries(values)) {
    if (owned(sourceOf, [...base, state])) own[state] = value === '' ? NONE : textChoice(value);
    else outside[state] = value;
    const variable = variableOf(sourceOf, [...base, state]);
    if (variable !== undefined) variables[`${base.at(-1) ?? ''}.${state}`] = variable;
  }
  return { own, outside };
}

/** One entry of `transitionFields` (a status and a field) as one text. */
export function fieldKey(status: string, field: string): string {
  return JSON.stringify([status, field]);
}

/** True when the config file gives this value. For a map it is enough that the file gives one part of it. */
function fileGives(sourceOf: SourceOf, path: readonly string[], value: unknown): boolean {
  const isMap = typeof value === 'object' && value !== null && !Array.isArray(value) && Object.keys(value).length > 0;
  if (!isMap) return owned(sourceOf, path);
  return Object.entries(value).some(([key, child]) => fileGives(sourceOf, [...path, key], child));
}

/** The entries of `transitionFields` that a preset, a variable or an argument gives, so the file does not own them (AC-1811.5). */
function outsideFields(block: WorkflowConfig, base: string[], sourceOf: SourceOf): string[] {
  return Object.entries(block.transitionFields).flatMap(([status, fields]) =>
    Object.entries(fields)
      .filter(([field, value]) => !fileGives(sourceOf, [...base, 'transitionFields', status, field], value))
      .map(([field]) => fieldKey(status, field)),
  );
}

/** One row for each text, number and boolean of `transitionFields`, without the entries in `skip`. */
function rowsOfBlock(block: WorkflowConfig, skip: ReadonlySet<string>): TransitionRow[] {
  const rows: TransitionRow[] = [];
  for (const [status, fields] of Object.entries(block.transitionFields)) {
    for (const [field, value] of Object.entries(fields)) {
      if (skip.has(fieldKey(status, field))) continue;
      if (typeof value === 'string') rows.push({ status: textChoice(status), field, type: 'text', value });
      else if (typeof value === 'number') rows.push({ status: textChoice(status), field, type: 'number', value: String(value) });
      else if (typeof value === 'boolean') rows.push({ status: textChoice(status), field, type: 'boolean', value: String(value) });
    }
  }
  return rows;
}

/** The `answered` and `final` keys of the block: the draft values for the file, and the values that stay outside (a preset, a variable or an argument). */
function listKeys(
  block: WorkflowConfig,
  base: string[],
  sourceOf: SourceOf,
  outside: Outside,
): { answered: string; finalInherit: boolean; final: string[] | undefined } {
  const { answered, final } = block;
  const answeredOwned = answered !== undefined && owned(sourceOf, [...base, 'answered']);
  const finalOwned = final !== undefined && owned(sourceOf, [...base, 'final']);
  if (answered !== undefined && !answeredOwned) outside.answered = answered;
  if (final !== undefined && !finalOwned) outside.final = final;
  for (const key of ['answered', 'final'] as const) {
    const variable = block[key] === undefined ? undefined : variableOf(sourceOf, [...base, key]);
    if (variable !== undefined) outside.variables[key] = variable;
  }
  return {
    answered: answeredOwned ? textChoice(answered) : INHERIT,
    finalInherit: !finalOwned,
    final: finalOwned ? final : undefined,
  };
}

/**
 * The draft that shows the config as it is now (`open` and `change-scope`). Values of the file become `@text:` choices, and
 * values of a preset, a variable or an argument stay `@inherit` and go to `outside`.
 */
export function draftFromConfig(config: JiraConfig, scope: string, referenceProject: string, sourceOf: SourceOf): WorkflowDraft {
  const model = { ...newDraft(scope), referenceProject };
  const effectiveFinal = resolveWorkflow(config, scope === ALL ? '' : scope).final;
  const block = blockOf(config, scope);
  if (block === undefined) return { ...model, final: effectiveFinal.map(textChoice) };
  const base = blockPath(scope);
  const variables: Record<string, string> = {};
  const story = ownedMap(block.story, [...base, 'story'], sourceOf, variables);
  const subTask = ownedMap(block.subTask, [...base, 'subTask'], sourceOf, variables);
  const fields = outsideFields(block, base, sourceOf);
  const outside: Outside = { story: story.outside, subTask: subTask.outside, variables, fields };
  const lists = listKeys(block, base, sourceOf, outside);
  return {
    ...model,
    story: story.own,
    subTask: subTask.own,
    answered: lists.answered,
    finalInherit: lists.finalInherit,
    final: (lists.final ?? effectiveFinal).map(textChoice),
    transitionFields: rowsOfBlock(block, new Set(fields)),
    outside,
  };
}

function text(value: unknown, fallback: string): string {
  return typeof value === 'string' ? value : fallback;
}

function choiceMap(value: unknown): Record<string, string> {
  const map: Record<string, string> = {};
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return map;
  for (const [key, item] of Object.entries(value)) {
    if (typeof item === 'string') map[key] = item;
  }
  return map;
}

function cell(row: SettingsRow, id: string): string {
  const value = row[id];
  return value === undefined ? '' : String(value);
}

function rowsOfDraft(value: unknown): TransitionRow[] {
  if (!Array.isArray(value)) return [];
  const rows: TransitionRow[] = [];
  for (const item of value as unknown[]) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) continue;
    const row = item as SettingsRow;
    rows.push({ status: cell(row, 'status'), field: cell(row, 'field'), type: cell(row, 'type') || 'text', value: cell(row, 'value') });
  }
  return rows;
}

/**
 * Reads the draft of the browser (D-77). A missing or wrong value inherits. The values that no file owns come from the config again,
 * because the draft has no field for them.
 */
export function draftFromInput(draft: SettingsDraft, config: JiraConfig, sourceOf: SourceOf): WorkflowDraft {
  const scope = text(draft.scope, ALL);
  const outside = draftFromConfig(config, scope, '', sourceOf).outside;
  const final = draft.final;
  return {
    scope,
    referenceProject: text(draft.referenceProject, ''),
    story: choiceMap(draft.story),
    subTask: choiceMap(draft.subTask),
    answered: text(draft.answered, INHERIT),
    finalInherit: draft.finalInherit !== false,
    final: Array.isArray(final) ? (final as unknown[]).filter((item): item is string => typeof item === 'string') : [],
    transitionFields: rowsOfDraft(draft.transitionFields),
    outside,
  };
}

/** Turns the choices of the draft into choices of the loaded list. Before a load the draft stays as it is. */
export function normalizeDraft(model: WorkflowDraft, lists: StatusLists, names: ReadonlyMap<string, string>): WorkflowDraft {
  if (!lists.loaded) return model;
  const map = (values: Record<string, string>, list: StatusLists['story']): Record<string, string> =>
    Object.fromEntries(Object.entries(values).map(([state, choice]) => [state, normalizeChoice(choice, list, names)]));
  return {
    ...model,
    story: map(model.story, lists.story),
    subTask: map(model.subTask, lists.part),
    answered: normalizeChoice(model.answered, lists.all, names),
    final: model.final.map((choice) => normalizeChoice(choice, lists.all, names)),
    transitionFields: model.transitionFields.map((row) => ({ ...row, status: normalizeChoice(row.status, lists.all, names) })),
  };
}
