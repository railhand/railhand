import type { ConfigChange } from '@railhand/core-api';
import type { JiraConfig } from '../config.ts';
import type { JiraStatus } from '../jira/workflow.ts';
import { INHERIT, NONE, configValueOf } from './choices.ts';
import { blockOf, blockPath, fieldKey, type TransitionRow, type WorkflowDraft } from './draft.ts';
import { PART_STATES, STORY_STATES } from './states.ts';

/** The block of the scope as it goes into the config (AC-1811.12). Keys of an empty map are left out. */
export interface WorkflowBlock {
  story?: Record<string, string>;
  subTask?: Record<string, string>;
  answered?: string;
  final?: string[];
  transitionFields?: Record<string, Record<string, unknown>>;
}

/** Every text that the existing block of the scope has. A status that the config names by its ID keeps its ID (D-71). */
function existingValues(config: JiraConfig, scope: string): Set<string> {
  const block = blockOf(config, scope);
  if (block === undefined) return new Set();
  return new Set([...Object.values(block.story), ...Object.values(block.subTask), ...(block.final ?? []), ...(block.answered === undefined ? [] : [block.answered]), ...Object.keys(block.transitionFields)]);
}

function mapOf(states: readonly string[], chosen: Record<string, string>, statuses: readonly JiraStatus[], existing: ReadonlySet<string>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const state of states) {
    const value = configValueOf(chosen[state] ?? INHERIT, statuses, existing);
    if (value !== undefined) map[state] = value;
  }
  return map;
}

/** The typed value of a row, or `undefined` when the row has no valid value (AC-1811.13). */
export function typedValue(row: TransitionRow): string | number | boolean | undefined {
  if (row.type === 'number') {
    const number = Number(row.value);
    return row.value.trim() !== '' && Number.isFinite(number) ? number : undefined;
  }
  if (row.type === 'boolean') {
    if (row.value === 'true') return true;
    return row.value === 'false' ? false : undefined;
  }
  return row.value;
}

/**
 * The values of `transitionFields` that have no row: a list, an object or `null` (which clears a field). They are copied
 * unchanged (AC-1811.13), but only when the file owns them.
 */
function keptFields(config: JiraConfig, model: WorkflowDraft): Record<string, Record<string, unknown>> {
  const kept: Record<string, Record<string, unknown>> = {};
  const outside = new Set(model.outside.fields);
  for (const [status, fields] of Object.entries(blockOf(config, model.scope)?.transitionFields ?? {})) {
    for (const [field, value] of Object.entries(fields)) {
      if (typeof value !== 'object' || outside.has(fieldKey(status, field))) continue;
      (kept[status] ??= {})[field] = structuredClone(value);
    }
  }
  return kept;
}

function transitionFieldsOf(model: WorkflowDraft, config: JiraConfig, statuses: readonly JiraStatus[], existing: ReadonlySet<string>): Record<string, Record<string, unknown>> {
  const result = keptFields(config, model);
  for (const row of model.transitionFields) {
    const status = configValueOf(row.status, statuses, existing);
    const value = typedValue(row);
    if (status === undefined || status === '' || row.field.trim() === '' || value === undefined) continue;
    const key = Object.keys(result).find((name) => name.toLowerCase() === status.toLowerCase()) ?? status;
    (result[key] ??= {})[row.field.trim()] = value;
  }
  return result;
}

/** The whole block of the scope that the draft describes. An empty object means that the block is removed. */
export function blockFromDraft(model: WorkflowDraft, config: JiraConfig, statuses: readonly JiraStatus[]): WorkflowBlock {
  const existing = existingValues(config, model.scope);
  const block: WorkflowBlock = {};
  const story = mapOf(STORY_STATES, model.story, statuses, existing);
  const subTask = mapOf(PART_STATES, model.subTask, statuses, existing);
  if (Object.keys(story).length > 0) block.story = story;
  if (Object.keys(subTask).length > 0) block.subTask = subTask;
  const answered = model.answered === NONE ? undefined : configValueOf(model.answered, statuses, existing);
  if (answered !== undefined) block.answered = answered;
  if (!model.finalInherit) {
    block.final = model.final.map((choice) => configValueOf(choice, statuses, existing)).filter((value): value is string => value !== undefined && value !== '');
  }
  const fields = transitionFieldsOf(model, config, statuses, existing);
  if (Object.keys(fields).length > 0) block.transitionFields = fields;
  return block;
}

/**
 * The one change of the draft (AC-1811.12): the whole block of the scope. An empty block has no value, so the core removes it.
 * For a project the key `jira.projects.<KEY>` stays, because the core only removes the key `workflow`.
 */
export function changesOf(model: WorkflowDraft, config: JiraConfig, statuses: readonly JiraStatus[]): ConfigChange[] {
  const path = blockPath(model.scope);
  const block = blockFromDraft(model, config, statuses);
  return [Object.keys(block).length === 0 ? { path } : { path, value: block }];
}
