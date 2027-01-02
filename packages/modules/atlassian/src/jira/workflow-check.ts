import { readPermissions } from './projects.ts';
import { HISTORY_FILE } from './properties.ts';
import type { JiraSession, ProjectIssueType } from './session.ts';
import { findStatus, resolveWorkflow, type ResolvedWorkflow } from './workflow.ts';

/** The problems that `check-workflow` found. Errors stop the start, warnings do not. */
export interface WorkflowReport {
  errors: string[];
  warnings: string[];
}

const PERMISSIONS: Record<string, string> = { CREATE_ATTACHMENTS: 'Create attachments', LINK_ISSUES: 'Link issues' };
/** Only a warning: the module still works without it, but old copies of `state-history.json` stay. */
const DELETE_OWN = 'DELETE_OWN_ATTACHMENTS';
/** Only a warning here: without it the label of a finished story cannot be changed (AC-1803.4). */
const EDIT_ISSUES = 'EDIT_ISSUES';

function missing(types: ProjectIssueType[], reference: string): string[] {
  return types.filter((type) => findStatus(type.statuses, reference) === undefined).map((type) => type.name);
}

function checkMap(map: Record<string, string>, types: ProjectIssueType[], fallbacks: string[], report: WorkflowReport): void {
  for (const [state, reference] of Object.entries(map)) {
    if (reference.trim() === '') continue;
    const names = missing(types, reference);
    if (names.length === 0) continue;
    const text = `The status "${reference}" (state ${state}) does not exist for the issue type ${names.join(', ')}.`;
    (fallbacks.includes(state) ? report.warnings : report.errors).push(fallbacks.includes(state) ? `${text} Labels are used instead.` : text);
  }
}

/**
 * One warning for each status of `final` and `transitionFields` that no issue type of the module has (AC-1811.15). Such a
 * typo has no other sign: the status never matches, so a close by a person is not seen and the fields are never sent.
 */
function checkListed(workflow: ResolvedWorkflow, types: ProjectIssueType[], project: string, report: WorkflowReport): void {
  const statuses = types.flatMap((type) => type.statuses);
  const lists = [
    { key: 'final', references: workflow.final, effect: 'it never shows that a person closed the issue' },
    { key: 'transitionFields', references: Object.keys(workflow.transitionFields), effect: 'its fields are never sent' },
  ];
  for (const { key, references, effect } of lists) {
    for (const reference of references) {
      if (reference.trim() === '' || findStatus(statuses, reference) !== undefined) continue;
      report.warnings.push(`The status "${reference}" (${key}) is not in the workflow of the project ${project}, so ${effect}.`);
    }
  }
}

/** What the check needs to name a project in its messages and to find the sub-task issue type. */
export interface WorkflowMapOptions {
  project: string;
  /** The value of `jira.subTask.issueType`. */
  subTaskType: string;
}

/** The permission IDs that the check reads. */
export const WORKFLOW_PERMISSION_IDS: readonly string[] = [...Object.keys(PERMISSIONS), DELETE_OWN, EDIT_ISSUES];

/**
 * The pure part of `checkWorkflow`: checks that every mapped status exists for the story and sub-task issue types of a
 * project, and that the user has the rights "Create attachments" and "Link issues" (AC-1803.3). A missing `Needs Refinement` or answered
 * status is only a warning, because the labels `ai-needs-refinement` and `ai-refined` replace them (AC-1804.2).
 * A missing right "Delete own attachments" or "Edit issues" is also only a warning (AC-1803.4), and so is a status of `final`
 * or `transitionFields` that the project does not have (AC-1811.15). The settings section uses it too (AC-1811.10).
 */
export function checkWorkflowMap(
  types: ProjectIssueType[],
  workflow: ResolvedWorkflow,
  permissions: Record<string, boolean>,
  options: WorkflowMapOptions,
): WorkflowReport {
  const { project } = options;
  const report: WorkflowReport = { errors: [], warnings: [] };
  const stories = types.filter((type) => !type.subtask && type.name.toLowerCase() !== 'epic');
  const wanted = options.subTaskType.toLowerCase();
  const subTasks = types.filter((type) => type.subtask && type.name.toLowerCase() === wanted);
  if (stories.length === 0) report.errors.push(`The project ${project} has no story issue type.`);
  if (subTasks.length === 0) report.errors.push(`The project ${project} has no sub-task issue type named "${options.subTaskType}" (jira.subTask.issueType).`);
  checkMap(workflow.story, stories, ['NEEDS_REFINEMENT'], report);
  checkMap(workflow.subTask, subTasks, [], report);
  checkListed(workflow, [...stories, ...subTasks], project, report);
  const answered = missing(stories, workflow.answered);
  if (answered.length > 0) report.warnings.push(`The status "${workflow.answered}" (answered) does not exist for the issue type ${answered.join(', ')}. The label ai-refined is used instead.`);
  for (const [id, label] of Object.entries(PERMISSIONS)) {
    if (permissions[id] !== true) report.errors.push(`The user has no permission "${label}" in the project ${project}.`);
  }
  if (permissions[DELETE_OWN] !== true) {
    report.warnings.push(`The user may not delete its own attachments in the project ${project}, so old copies of ${HISTORY_FILE} stay on the issue.`);
  }
  if (permissions[EDIT_ISSUES] !== true) {
    report.warnings.push(`The user has no permission "Edit issues" in the project ${project}, so finished stories keep the label jira.label.`);
  }
  report.errors = [...new Set(report.errors)];
  return report;
}

/**
 * Checks the workflow of a project against Jira (AC-1803.3): reads the statuses and the rights of the user and
 * calls `checkWorkflowMap` with the status map of the project.
 */
export async function checkWorkflow(session: JiraSession, project: string): Promise<WorkflowReport> {
  session.forgetStatuses();
  const types = await session.projectStatuses(project);
  const permissions = await readPermissions(session.client, project, WORKFLOW_PERMISSION_IDS);
  return checkWorkflowMap(types, resolveWorkflow(session.jira, project), permissions, { project, subTaskType: session.jira.subTask.issueType });
}
