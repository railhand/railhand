import type {
  SettingsMappingField,
  SettingsMappingRow,
  SettingsMultiselectField,
  SettingsOption,
  SettingsRowsField,
  SettingsSelectField,
  SettingsToggleField,
} from '@railhand/core-api';
import type { JiraConfig } from '../config.ts';
import { DEFAULT_STORY_MAP, DEFAULT_SUB_TASK_MAP } from '../jira/workflow.ts';
import { INHERIT, NONE, literalOption, nameOf, statusChoices, textChoices, type StatusLists } from './choices.ts';
import { blockOf, type WorkflowDraft } from './draft.ts';
import { inheritOf, ownLayer, shown, type Inherit, type Kind, type SourceOf } from './layers.ts';
import { PART_STATES, STORY_STATES } from './states.ts';

/** What the fields need from the section. */
export interface FieldInput {
  config: JiraConfig;
  model: WorkflowDraft;
  sourceOf: SourceOf;
  lists: StatusLists;
}

/** Each text of the config and of the default map, once, for the options before the statuses are loaded (AC-1811.2). */
function knownTexts(config: JiraConfig): string[] {
  const values: string[] = [...Object.values(DEFAULT_STORY_MAP), ...Object.values(DEFAULT_SUB_TASK_MAP), 'Refined', 'Closed', 'Done'];
  for (const block of [config.workflow, ...Object.values(config.projects).map((project) => project.workflow)]) {
    values.push(...Object.values(block.story), ...Object.values(block.subTask), ...(block.final ?? []), ...Object.keys(block.transitionFields));
    if (block.answered !== undefined) values.push(block.answered);
  }
  const seen = new Set<string>();
  const texts: string[] = [];
  for (const value of values) {
    if (value.trim() === '' || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    texts.push(value);
  }
  return texts.sort((a, b) => a.localeCompare(b));
}

/** The status options of a field, or the text options before a load. */
function statusOptionsOf(input: FieldInput, kind: 'story' | 'part' | 'all'): SettingsOption[] {
  return input.lists.loaded ? statusChoices(input.lists[kind]) : textChoices(knownTexts(input.config));
}

/** Adds the options for literal choices that the list does not have, such as `@raw:Old` (AC-1811.7). */
function withLiterals(options: SettingsOption[], choices: readonly string[]): SettingsOption[] {
  const result = [...options];
  for (const choice of choices) {
    const extra = literalOption(choice);
    if (extra !== undefined && !result.some((option) => option.value === extra.value)) result.push(extra);
  }
  return result;
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** The value and the source that a row shows (AC-1811.4). */
function shownOf(input: FieldInput, kind: Kind, state: string | undefined, choice: string, inherit: Inherit): { effective: string; source: string } {
  if (choice === INHERIT) return { effective: shown(inherit.value), source: inherit.source };
  const name = nameOf(choice, input.lists.statuses);
  const own = ownLayer(input.config, input.model.scope, kind, state, input.sourceOf);
  const ownName = own === undefined ? undefined : nameOf(own.value, input.lists.statuses);
  const same = own !== undefined && ownName !== undefined && sameName(ownName, name);
  return { effective: shown(name), source: same ? own.words : 'your change' };
}

function mappingRow(input: FieldInput, kind: 'story' | 'subTask', state: string, choice: string, options: SettingsOption[]): SettingsMappingRow {
  const inherit = inheritOf(input.config, input.model.scope, kind, state, input.sourceOf);
  const extra = withLiterals([{ value: INHERIT, label: inherit.label }], [choice]);
  return { key: state, label: state, ...shownOf(input, kind, state, choice, inherit), extraOptions: extra.filter((option) => !options.some((known) => known.value === option.value)) };
}

/** The mapping `story` (12 rows) or `subTask` (13 rows). */
export function mappingField(input: FieldInput, kind: 'story' | 'subTask'): SettingsMappingField {
  const states: readonly string[] = kind === 'story' ? STORY_STATES : PART_STATES;
  const chosen = kind === 'story' ? input.model.story : input.model.subTask;
  const options = [{ value: NONE, label: 'Do not change the status' }, ...statusOptionsOf(input, kind === 'story' ? 'story' : 'part')];
  const value = Object.fromEntries(states.map((state) => [state, chosen[state] ?? INHERIT]));
  return {
    type: 'mapping',
    id: kind,
    label: kind === 'story' ? 'Jira status of a story state' : 'Jira status of a part state (sub-task)',
    keyLabel: 'State',
    valueLabel: 'Jira status',
    options,
    rows: states.map((state) => mappingRow(input, kind, state, value[state] ?? INHERIT, options)),
    value,
  };
}

/** The select `answered`. */
export function answeredField(input: FieldInput): SettingsSelectField {
  const inherit = inheritOf(input.config, input.model.scope, 'answered', undefined, input.sourceOf);
  const options = withLiterals([{ value: INHERIT, label: inherit.label }, ...statusOptionsOf(input, 'all')], [input.model.answered]);
  return { type: 'select', id: 'answered', label: 'Answered status', help: 'A person sets this status to answer the questions. The orchestrator never sets it.', value: input.model.answered, options };
}

/** The toggle `finalInherit`. */
export function finalInheritField(input: FieldInput): SettingsToggleField {
  return {
    type: 'toggle',
    id: 'finalInherit',
    label: 'Inherit the final statuses',
    help: 'When it is on, the block has no list of final statuses. The list below is used only when it is off.',
    value: input.model.finalInherit,
  };
}

/** The multiselect `final`. */
export function finalField(input: FieldInput): SettingsMultiselectField {
  return {
    type: 'multiselect',
    id: 'final',
    label: 'Final statuses',
    help: 'A person who moves the issue to one of these statuses closes the story.',
    value: input.model.final,
    options: withLiterals(statusOptionsOf(input, 'all'), input.model.final),
  };
}

/** The editor of `transitionFields` (AC-1811.13). */
export function transitionField(input: FieldInput): SettingsRowsField {
  const statuses = withLiterals(statusOptionsOf(input, 'all'), input.model.transitionFields.map((row) => row.status));
  return {
    type: 'rows',
    id: 'transitionFields',
    label: 'Field values for a transition',
    help: 'Jira may need a field value when an issue moves to a status, for example resolution.',
    columns: [
      { id: 'status', label: 'Target status', kind: 'select', options: statuses },
      { id: 'field', label: 'Field', kind: 'text' },
      {
        id: 'type',
        label: 'Type',
        kind: 'select',
        options: ['text', 'number', 'boolean'].map((value) => ({ value, label: value })),
      },
      { id: 'value', label: 'Value', kind: 'text' },
    ],
    value: input.model.transitionFields.map((row) => ({ status: row.status, field: row.field, type: row.type, value: row.value })),
    maxRows: 100,
  };
}

/** True when a transition field of the block has a list or an object as value (AC-1811.9, AC-1811.13). */
export function hasReadOnlyFields(config: JiraConfig, scope: string): boolean {
  const block = blockOf(config, scope);
  const fields = Object.values(block?.transitionFields ?? {}).flatMap((entry) => Object.values(entry));
  return fields.some((value) => typeof value === 'object' && value !== null);
}
