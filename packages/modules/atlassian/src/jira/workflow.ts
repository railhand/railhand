import type { PartState, StoryState } from '@railhand/core-api';
import type { JiraConfig, WorkflowConfig } from '../config.ts';

/** The own labels for a project that has no `Needs Refinement` status (AC-1804.2). */
export const LABEL_NEEDS_REFINEMENT = 'ai-needs-refinement';
export const LABEL_REFINED = 'ai-refined';

/** The default status map of the spec (section 3.1). A state that is not here does not change the status. */
export const DEFAULT_STORY_MAP: Readonly<Record<string, string>> = {
  ANALYZING: 'In Progress',
  SPEC_DRAFTING: 'In Progress',
  PLANNING: 'In Progress',
  IMPLEMENTING: 'In Progress',
  REVIEWING: 'In Progress',
  NEEDS_REFINEMENT: 'Needs Refinement',
  HUMAN_REVIEW: 'Ready for Review',
  REVIEWED: 'Ready for Review',
  BLOCKED: 'BLOCKED',
};

export const DEFAULT_SUB_TASK_MAP: Readonly<Record<string, string>> = {
  PLANNING: 'In Progress',
  PLAN_REVIEW: 'In Progress',
  CODING: 'In Progress',
  GATES: 'In Progress',
  AI_REVIEW: 'In Progress',
  FIXING: 'In Progress',
  PR_REVIEW: 'In Progress',
  PLANNED: 'Ready for Development',
  HUMAN_REVIEW: 'Ready for Review',
  DONE: 'Ready for Testing',
  BLOCKED: 'BLOCKED',
  CANCELLED: 'Closed',
};

/** The workflow of one project after all merges. */
export interface ResolvedWorkflow {
  story: Record<string, string>;
  subTask: Record<string, string>;
  answered: string;
  final: string[];
  transitionFields: Record<string, Record<string, unknown>>;
}

/**
 * The `transitionFields` of two layers. Status names ignore letter case (AC-1803.1), so a status of `layer` replaces
 * the same status of `base` also when it is written in another case.
 */
function mergeFields(base: ResolvedWorkflow['transitionFields'], layer: ResolvedWorkflow['transitionFields']): ResolvedWorkflow['transitionFields'] {
  const replaced = new Set(Object.keys(layer).map((status) => status.toLowerCase()));
  return { ...Object.fromEntries(Object.entries(base).filter(([status]) => !replaced.has(status.toLowerCase()))), ...layer };
}

function mergeLayer(base: ResolvedWorkflow, layer: WorkflowConfig): ResolvedWorkflow {
  return {
    story: { ...base.story, ...layer.story },
    subTask: { ...base.subTask, ...layer.subTask },
    answered: layer.answered ?? base.answered,
    final: layer.final ?? base.final,
    transitionFields: mergeFields(base.transitionFields, layer.transitionFields),
  };
}

/** The key of the project of an issue key, for example `PAY` for `PAY-12`. */
export function projectOf(issueKey: string): string {
  const index = issueKey.lastIndexOf('-');
  return index < 0 ? issueKey : issueKey.slice(0, index);
}

/**
 * The status map of a project (AC-1803.1): the defaults, changed by `jira.workflow` (all projects),
 * and then by `jira.projects.<KEY>.workflow` (only that project).
 */
export function resolveWorkflow(config: JiraConfig, project: string): ResolvedWorkflow {
  const defaults: ResolvedWorkflow = {
    story: { ...DEFAULT_STORY_MAP },
    subTask: { ...DEFAULT_SUB_TASK_MAP },
    answered: 'Refined',
    final: ['Closed', 'Done'],
    transitionFields: {},
  };
  const own = Object.entries(config.projects).find(([key]) => key.toUpperCase() === project.toUpperCase())?.[1];
  const global = mergeLayer(defaults, config.workflow);
  return own === undefined ? global : mergeLayer(global, own.workflow);
}

/** The status name or ID for a state, or `undefined` when the state does not change the status. */
export function targetFor(workflow: ResolvedWorkflow, isSubTask: boolean, state: StoryState | PartState): string | undefined {
  const value = (isSubTask ? workflow.subTask : workflow.story)[state];
  return value === undefined || value.trim() === '' ? undefined : value.trim();
}

/** A status of Jira, as it is in an issue or a transition. */
export interface JiraStatus {
  id: string;
  name: string;
}

/** True when `reference` (a status name without case, or a status ID) names the status (AC-1803.1). */
export function sameStatus(status: JiraStatus, reference: string): boolean {
  return status.id === reference || status.name.toLowerCase() === reference.toLowerCase();
}

/** The status of a name or an ID in a list, if any. */
export function findStatus(statuses: readonly JiraStatus[], reference: string): JiraStatus | undefined {
  return statuses.find((status) => sameStatus(status, reference));
}

/** Makes the `fields` of a transition from `jira.workflow.transitionFields`. `resolution` and `priority` need `{ name }`. */
export function transitionFieldsFor(workflow: ResolvedWorkflow, target: JiraStatus): Record<string, unknown> | undefined {
  const entry = Object.entries(workflow.transitionFields).find(([name]) => sameStatus(target, name))?.[1];
  if (entry === undefined) return undefined;
  const fields: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(entry)) {
    fields[name] = typeof value === 'string' && (name === 'resolution' || name === 'priority') ? { name: value } : value;
  }
  return fields;
}
