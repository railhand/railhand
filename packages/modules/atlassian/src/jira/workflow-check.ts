import { HISTORY_FILE } from './properties.ts';
import type { JiraSession, ProjectIssueType } from './session.ts';
import { findStatus, resolveWorkflow } from './workflow.ts';

/** The problems that `check-workflow` found. Errors stop the start, warnings do not. */
export interface WorkflowReport {
  errors: string[];
  warnings: string[];
}

const PERMISSIONS: Record<string, string> = { CREATE_ATTACHMENTS: 'Create attachments', LINK_ISSUES: 'Link issues' };
/** Only a warning: the module still works without it, but old copies of `state-history.json` stay. */
const DELETE_OWN = 'DELETE_OWN_ATTACHMENTS';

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
 * Checks that every mapped status exists for the story and sub-task issue types of a project, and that the user
 * has the rights "Create attachments" and "Link issues" (AC-1803.3). A missing `Needs Refinement` or answered
 * status is only a warning, because the labels `ai-needs-refinement` and `ai-refined` replace them (AC-1804.2).
 * A missing right "Delete own attachments" is also only a warning.
 */
export async function checkWorkflow(session: JiraSession, project: string): Promise<WorkflowReport> {
  const report: WorkflowReport = { errors: [], warnings: [] };
  session.forgetStatuses();
  const types = await session.projectStatuses(project);
  const stories = types.filter((type) => !type.subtask && type.name.toLowerCase() !== 'epic');
  const wanted = session.jira.subTask.issueType.toLowerCase();
  const subTasks = types.filter((type) => type.subtask && type.name.toLowerCase() === wanted);
  if (stories.length === 0) report.errors.push(`The project ${project} has no story issue type.`);
  if (subTasks.length === 0) report.errors.push(`The project ${project} has no sub-task issue type named "${session.jira.subTask.issueType}" (jira.subTask.issueType).`);
  const workflow = resolveWorkflow(session.jira, project);
  checkMap(workflow.story, stories, ['NEEDS_REFINEMENT'], report);
  checkMap(workflow.subTask, subTasks, [], report);
  const answered = missing(stories, workflow.answered);
  if (answered.length > 0) report.warnings.push(`The status "${workflow.answered}" (answered) does not exist for the issue type ${answered.join(', ')}. The label ai-refined is used instead.`);
  const answer = await session.client.jira<{ permissions: Record<string, { havePermission?: boolean }> }>('GET', '/rest/api/3/mypermissions', {
    query: { projectKey: project, permissions: [...Object.keys(PERMISSIONS), DELETE_OWN].join(',') },
  });
  for (const [id, label] of Object.entries(PERMISSIONS)) {
    if (answer.permissions[id]?.havePermission !== true) report.errors.push(`The user has no permission "${label}" in the project ${project}.`);
  }
  if (answer.permissions[DELETE_OWN]?.havePermission !== true) {
    report.warnings.push(`The user may not delete its own attachments in the project ${project}, so old copies of ${HISTORY_FILE} stay on the issue.`);
  }
  report.errors = [...new Set(report.errors)];
  return report;
}
