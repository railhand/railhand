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
  ['info-labels', 'When NEEDS_REFINEMENT has no status, or the project has no answered status, the labels ai-needs-refinement and ai-refined are used (AC-1804.2).'],
  ['info-answered', 'The orchestrator never sets the answered status itself.'],
  ['info-restart', 'A change is used after a restart of railhand.'],
];

/** The project keys of the config and of Jira, sorted, once each. */
export function knownProjects(config: JiraConfig, fromJira: readonly string[]): string[] {
  return [...new Set([...Object.keys(config.projects), ...fromJira])].sort();
}

function scopeGroup(input: ViewInput): SettingsElement {
  const keys = knownProjects(input.config, input.projects);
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
  return { type: 'group', id: 'scope-group', title: 'Scope', children };
}

function infos(input: ViewInput): SettingsInfo[] {
  const list: SettingsInfo[] = [];
  if (!input.loaded) {
    list.push({ type: 'info', id: 'info-not-loaded', level: 'info', text: 'Statuses are not loaded yet. Use Load projects and statuses from Jira.' });
  }
  for (const [id, text] of INFO_TEXTS) list.push({ type: 'info', id, level: 'info', text });
  if (hasReadOnlyFields(input.config, input.model.scope)) {
    list.push({ type: 'info', id: 'info-readonly', level: 'info', text: 'A list or an object in transitionFields is shown here read-only and is kept as it is.' });
  }
  return list;
}

function buttons(): SettingsActionButton[] {
  return ['load-from-jira', 'change-scope', 'validate'].map((action) => ({ type: 'action', id: `action-${action}`, action }));
}

/** Builds the form from the config, the draft and the statuses (AC-1811.3). It makes no call. */
export function buildView(input: ViewInput): SettingsView {
  const fields: FieldInput = { config: input.config, model: input.model, sourceOf: input.sourceOf, lists: input.lists };
  return {
    format: 1,
    sectionId: SECTION_ID,
    elements: [
      scopeGroup(input),
      mappingField(fields, 'story'),
      mappingField(fields, 'subTask'),
      answeredField(fields),
      finalInheritField(fields),
      finalField(fields),
      transitionField(fields),
      ...infos(input),
      ...buttons(),
    ],
    messages: input.messages,
  };
}
