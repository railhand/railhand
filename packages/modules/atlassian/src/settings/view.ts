import type { SettingsActionButton, SettingsElement, SettingsInfo, SettingsMessage, SettingsOption, SettingsSelectField, SettingsView } from '@railhand/core-api';
import type { JiraConfig } from '../config.ts';
import type { StatusLists } from './choices.ts';
import { ALL, type WorkflowDraft } from './draft.ts';
import type { SourceOf } from './layers.ts';
import { answeredField, finalField, finalInheritField, hasReadOnlyFields, mappingField, transitionField, type FieldInput } from './mapping.ts';

/** The ID of the section (AC-1811.1). */
export const SECTION_ID = 'atlassian.jira-workflow';

/** What the view is built from (the test seam of section 3.4). */
export interface ViewInput {
  config: JiraConfig;
  model: WorkflowDraft;
  sourceOf: SourceOf;
  lists: StatusLists;
  /** True after `load-from-jira` ran in this module instance. */
  loaded: boolean;
  /** The project keys that Jira gave. */
  projects: readonly string[];
  messages: SettingsMessage[];
}

const INFO_TEXTS: readonly [string, string][] = [
  ['info-labels', 'When NEEDS_REFINEMENT has no status, the labels ai-needs-refinement and ai-refined are used. When the project has no answered status, the label ai-refined is used (AC-1804.2).'],
  ['info-answered', 'The orchestrator never sets the answered status itself.'],
  ['info-restart', 'A change is used after a restart of railhand.'],
];

/** The project keys of the config and of Jira, sorted, once each. */
export function knownProjects(config: JiraConfig, fromJira: readonly string[]): string[] {
  return [...new Set([...Object.keys(config.projects), ...fromJira])].sort();
}

/**
 * A select of the format holds at most 2000 options (core-api section 3.11). One place is for "All projects" and one for a scope
 * that Jira does not list, so 1998 are left for projects.
 */
const MAX_PROJECT_OPTIONS = 1998;

/**
 * The project keys of the select lists. A site with more projects than fit gets the first ones in sort order, but the projects of the
 * config, the scope and the reference project are never cut, so a saved setting stays visible.
 */
function listedProjects(input: ViewInput): { keys: string[]; cut: boolean } {
  const all = knownProjects(input.config, input.projects);
  if (all.length <= MAX_PROJECT_OPTIONS) return { keys: all, cut: false };
  const kept = new Set([...Object.keys(input.config.projects), input.model.scope, input.model.referenceProject].filter((key) => all.includes(key)));
  for (const key of all) {
    if (kept.size >= MAX_PROJECT_OPTIONS) break;
    kept.add(key);
  }
  return { keys: all.filter((key) => kept.has(key)), cut: true };
}

function scopeGroup(input: ViewInput, keys: readonly string[]): SettingsElement {
  const projects: SettingsOption[] = keys.map((key) => ({ value: key, label: key }));
  const scopeOptions = keys.includes(input.model.scope) || input.model.scope === ALL ? projects : [...projects, { value: input.model.scope, label: input.model.scope }];
  const scope: SettingsSelectField = {
    type: 'select',
    id: 'scope',
    label: 'Scope',
    help: 'All projects writes jira.workflow. A project writes jira.projects.<KEY>.workflow.',
    value: input.model.scope,
    options: [{ value: ALL, label: 'All projects (jira.workflow)' }, ...scopeOptions],
    refresh: 'change-scope',
  };
  const children: SettingsElement[] = [scope];
  if (input.model.scope === ALL) {
    children.push({
      type: 'select',
      id: 'referenceProject',
      label: 'Project for the status list',
      help: 'The statuses of this project are the choices of the lists below.',
      value: input.model.referenceProject,
      options: projects,
      refresh: 'load-from-jira',
    });
  }
  children.push({ type: 'action', id: 'action-load-from-jira', action: 'load-from-jira' });
  return { type: 'group', id: 'scope-group', title: 'Scope', children };
}

function infos(input: ViewInput, cut: boolean): SettingsInfo[] {
  const list: SettingsInfo[] = [];
  if (cut) {
    list.push({ type: 'info', id: 'info-projects-cut', level: 'warning', text: `Jira has more projects than the lists can show. The lists show the projects of the config and the first others up to ${String(MAX_PROJECT_OPTIONS)}.` });
  }
  if (!input.loaded) {
    list.push({ type: 'info', id: 'info-not-loaded', level: 'info', text: 'Statuses are not loaded yet. Use Load projects and statuses from Jira.' });
  }
  for (const [id, text] of INFO_TEXTS) list.push({ type: 'info', id, level: 'info', text });
  if (hasReadOnlyFields(input.config, input.model.scope)) {
    list.push({ type: 'info', id: 'info-readonly', level: 'info', text: 'A list or an object in transitionFields is shown here read-only and is kept as it is.' });
  }
  return list;
}

/** The button of Check only. Load is in the group Scope, and `change-scope` runs when the select `scope` changes (AC-1811.3). */
function buttons(): SettingsActionButton[] {
  return [{ type: 'action', id: 'action-validate', action: 'validate' }];
}

/** Builds the form from the config, the draft and the statuses (AC-1811.3). It makes no call. */
export function buildView(input: ViewInput): SettingsView {
  const fields: FieldInput = { config: input.config, model: input.model, sourceOf: input.sourceOf, lists: input.lists };
  const { keys, cut } = listedProjects(input);
  return {
    format: 1,
    sectionId: SECTION_ID,
    elements: [
      scopeGroup(input, keys),
      mappingField(fields, 'story'),
      mappingField(fields, 'subTask'),
      answeredField(fields),
      finalInheritField(fields),
      finalField(fields),
      transitionField(fields),
      ...infos(input, cut),
      ...buttons(),
    ],
    messages: input.messages,
  };
}
