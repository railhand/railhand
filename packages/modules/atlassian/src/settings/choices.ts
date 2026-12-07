import type { SettingsOption } from '@railhand/core-api';
import type { ProjectIssueType } from '../jira/session.ts';
import { sameStatus, type JiraStatus } from '../jira/workflow.ts';

/** The choice "the key is not in the block of the scope" (D-75). */
export const INHERIT = '@inherit';
/** The choice "do not change the status". It gives the empty text in the config. */
export const NONE = '@none';
const RAW = '@raw:';
const TEXT = '@text:';
/** The limit of one option value of the format (core-api section 3.11). */
const MAX_VALUE = 100;

/** A value of the config that names no status of the list (AC-1811.7). */
export function rawChoice(value: string): string {
  return `${RAW}${value}`.slice(0, MAX_VALUE);
}

/** A value of the config before the statuses are loaded (AC-1811.2). */
export function textChoice(value: string): string {
  return `${TEXT}${value}`.slice(0, MAX_VALUE);
}

/** The text of a `@raw:` or `@text:` choice, or `undefined` for any other choice. */
export function literalOf(choice: string): string | undefined {
  if (choice.startsWith(RAW)) return choice.slice(RAW.length);
  if (choice.startsWith(TEXT)) return choice.slice(TEXT.length);
  return undefined;
}

/** A status of the status project. `label` names the story types that lack it (D-73). */
export interface StatusOption {
  id: string;
  name: string;
  label: string;
}

/** What is known about the statuses of the status project. */
export interface StatusLists {
  loaded: boolean;
  story: StatusOption[];
  part: StatusOption[];
  /** Story and part statuses once each, for `final` and for transition fields. */
  all: StatusOption[];
  /** Every status of the project once, to turn an ID into a name. */
  statuses: JiraStatus[];
}

export const NOT_LOADED: StatusLists = { loaded: false, story: [], part: [], all: [], statuses: [] };

function unique<T extends { id: string }>(items: T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

function storyOptions(types: ProjectIssueType[]): StatusOption[] {
  const stories = types.filter((type) => !type.subtask && type.name.toLowerCase() !== 'epic');
  return unique(stories.flatMap((type) => type.statuses)).map((status) => {
    const lacking = stories.filter((type) => !type.statuses.some((item) => item.id === status.id)).map((type) => type.name);
    return { id: status.id, name: status.name, label: lacking.length === 0 ? status.name : `${status.name} (not in ${lacking.join(', ')})` };
  });
}

/**
 * The status lists of a project (AC-1811.6): the story options are each status of at least one story issue type, and the part
 * options are the statuses of the sub-task type `jira.subTask.issueType`.
 */
export function statusLists(types: ProjectIssueType[] | undefined, subTaskType: string): StatusLists {
  if (types === undefined) return NOT_LOADED;
  const story = storyOptions(types);
  const wanted = subTaskType.toLowerCase();
  const parts = types.filter((type) => type.subtask && type.name.toLowerCase() === wanted);
  const part = unique(parts.flatMap((type) => type.statuses)).map((status) => ({ id: status.id, name: status.name, label: status.name }));
  return {
    loaded: true,
    story,
    part,
    all: unique([...story, ...part]),
    statuses: unique(types.flatMap((type) => type.statuses)),
  };
}

export function statusChoices(list: readonly StatusOption[]): SettingsOption[] {
  return list.map((status) => ({ value: status.id, label: status.label }));
}

/** The options before the statuses are loaded: each text of the config and of the default map (AC-1811.2). */
export function textChoices(texts: readonly string[]): SettingsOption[] {
  return texts.map((text) => ({ value: textChoice(text), label: text }));
}

/** The label of a literal choice that the list has no option for. */
export function literalOption(choice: string): SettingsOption | undefined {
  const text = literalOf(choice);
  if (text === undefined) return undefined;
  return { value: choice, label: choice.startsWith(RAW) ? `${text} (not found in the workflow)` : text };
}

/**
 * Turns a choice of the draft into the choice that fits the loaded list (AC-1811.2, AC-1811.7): a `@text:` or `@raw:` value
 * that names a status becomes its ID, and any other value becomes `@raw:`. An ID of another project is found again by its name.
 */
export function normalizeChoice(choice: string, list: readonly StatusOption[], names: ReadonlyMap<string, string>): string {
  if (choice === INHERIT || choice === NONE || choice === '') return choice;
  let reference = literalOf(choice);
  if (reference === undefined) {
    if (list.some((option) => option.id === choice)) return choice;
    reference = names.get(choice) ?? choice;
  }
  const wanted = reference;
  const found = list.find((option) => sameStatus({ id: option.id, name: option.name }, wanted));
  return found === undefined ? rawChoice(wanted) : found.id;
}

/** The status name that a choice shows. The empty text means no change. */
export function nameOf(choice: string, statuses: readonly JiraStatus[]): string {
  if (choice === NONE || choice === INHERIT) return '';
  const literal = literalOf(choice);
  if (literal !== undefined) return literal;
  return statuses.find((status) => status.id === choice)?.name ?? choice;
}

/**
 * The value that the config gets for a choice (AC-1811.12, D-71): `undefined` for inherit, the empty text for none, the text
 * of a literal, else the name of the status. The ID stays when the config names the status by its ID (`existing`) or when
 * another status has the same name.
 */
export function configValueOf(choice: string, statuses: readonly JiraStatus[], existing: ReadonlySet<string>): string | undefined {
  if (choice === INHERIT || choice === '') return undefined;
  if (choice === NONE) return '';
  const literal = literalOf(choice);
  if (literal !== undefined) return literal;
  const status = statuses.find((item) => item.id === choice);
  if (status === undefined || existing.has(status.id)) return choice;
  const twin = statuses.some((item) => item.id !== status.id && item.name.toLowerCase() === status.name.toLowerCase());
  return twin ? status.id : status.name;
}
