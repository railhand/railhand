import type { ExpectedStatus, PartState, Signal, StoryState } from '@railhand/core-api';
import { readFields } from './read.ts';
import type { JiraSession } from './session.ts';
import { issuePath, type JiraIssue } from './types.ts';
import { findStatus, LABEL_NEEDS_REFINEMENT, LABEL_REFINED, projectOf, sameStatus, targetFor, transitionFieldsFor, type JiraStatus } from './workflow.ts';

interface Transition {
  id: string;
  name: string;
  to: JiraStatus;
}

const STATUS_FIELDS = 'status,issuetype,labels';

async function statusExists(session: JiraSession, issue: JiraIssue, reference: string): Promise<boolean> {
  const types = await session.projectStatuses(projectOf(issue.key));
  const own = types.filter((type) => type.id === issue.fields.issuetype?.id || type.name === issue.fields.issuetype?.name);
  return (own.length > 0 ? own : types).some((type) => findStatus(type.statuses, reference) !== undefined);
}

async function changeLabels(session: JiraSession, key: string, add: string[], remove: string[]): Promise<void> {
  const update = [...add.map((label) => ({ add: label })), ...remove.map((label) => ({ remove: label }))];
  if (update.length > 0) await session.client.json('jira', 'PUT', issuePath(key), { body: { update: { labels: update } } });
}

async function transitionTo(session: JiraSession, issue: JiraIssue, name: string, isSubTask: boolean): Promise<JiraStatus> {
  const current = issue.fields.status;
  const answer = await session.client.jira<{ transitions: Transition[] }>('GET', `${issuePath(issue.key)}/transitions`);
  const found = answer.transitions.find((transition) => sameStatus(transition.to, name));
  if (found === undefined) {
    const kind = isSubTask ? 'sub-task' : 'story';
    throw session.ctx.error(
      'permanent',
      `BLOCKED: the ${kind} ${issue.key} has no direct transition from "${current?.name ?? 'unknown'}" to "${name}". Add the transition to the Jira workflow or change jira.workflow.`,
      { key: issue.key, from: current?.name, to: name },
    );
  }
  const fields = transitionFieldsFor(session.workflowOf(issue.key), found.to);
  // Sent once (D-47). When the answer is lost, the repeated action sees that the status already matches.
  await session.client.json('jira', 'POST', `${issuePath(issue.key)}/transitions`, {
    body: { transition: { id: found.id }, ...(fields === undefined ? {} : { fields }) },
    retries: 0,
  });
  return found.to;
}

/**
 * Moves an issue to the status of the map for a state (AC-1803.1, AC-1803.2). A state that is not in the map
 * changes nothing. Without a direct transition the call fails with kind `permanent` and the text names both statuses,
 * so the story or part becomes `BLOCKED`. The result is the status and own labels that the orchestrator expects.
 */
export async function setStatus(session: JiraSession, key: string, target: StoryState | PartState): Promise<ExpectedStatus> {
  const issue = await readFields(session, key, STATUS_FIELDS);
  const isSubTask = issue.fields.issuetype?.subtask === true;
  const name = targetFor(session.workflowOf(key), isSubTask, target);
  const current = issue.fields.status ?? { id: '', name: 'Unknown' };
  const labels = issue.fields.labels ?? [];
  const own = labels.filter((label) => label === LABEL_NEEDS_REFINEMENT || label === LABEL_REFINED);
  // AC-1804.2: without a status for the question (an empty value or a status that the project does not have) the module asks with a label.
  if (!isSubTask && target === 'NEEDS_REFINEMENT' && (name === undefined || !(await statusExists(session, issue, name)))) {
    await changeLabels(session, key, labels.includes(LABEL_NEEDS_REFINEMENT) ? [] : [LABEL_NEEDS_REFINEMENT], labels.includes(LABEL_REFINED) ? [LABEL_REFINED] : []);
    return { status: current.name, labels: [LABEL_NEEDS_REFINEMENT] };
  }
  if (target !== 'NEEDS_REFINEMENT') await changeLabels(session, key, [], own);
  if (name === undefined || sameStatus(current, name)) return { status: current.name };
  return { status: (await transitionTo(session, issue, name, isSubTask)).name };
}

/**
 * True when the label `ai-refined` is an answer: the module asked with a label, or the project has no answered status,
 * so a person cannot answer with a status.
 */
async function refinedLabelCounts(session: JiraSession, issue: JiraIssue, expected: ExpectedStatus, answered: string): Promise<boolean> {
  return expected.labels?.includes(LABEL_NEEDS_REFINEMENT) === true || !(await statusExists(session, issue, answered));
}

/**
 * Finds what a person changed (FR-1804): a status that differs from the expected one, or the label `ai-refined`
 * (see `refinedLabelCounts`). Any other change is only logged. The adapter never sets the `answered` status.
 */
export async function readSignals(session: JiraSession, key: string, expected: ExpectedStatus): Promise<Signal[]> {
  const issue = await readFields(session, key, STATUS_FIELDS);
  const status = issue.fields.status;
  const workflow = session.workflowOf(key);
  const signals: Signal[] = [];
  if (status !== undefined && !sameStatus(status, expected.status)) {
    const isSubTask = issue.fields.issuetype?.subtask === true;
    const is = (reference: string | undefined): boolean => reference !== undefined && sameStatus(status, reference);
    if (is(targetFor(workflow, false, 'NEEDS_REFINEMENT'))) signals.push({ kind: 'needs-refinement', detail: status.name });
    else if (is(workflow.answered)) signals.push({ kind: 'answered', detail: status.name });
    else if (is(targetFor(workflow, isSubTask, 'BLOCKED'))) signals.push({ kind: 'pause', detail: status.name });
    else if (workflow.final.some(is)) signals.push({ kind: 'final', detail: status.name });
    else session.ctx.logger.info('The status of an issue changed to another status', { key, expected: expected.status, actual: status.name });
  }
  const labels = issue.fields.labels ?? [];
  if (labels.includes(LABEL_REFINED) && !signals.some((signal) => signal.kind === 'answered') && (await refinedLabelCounts(session, issue, expected, workflow.answered))) {
    signals.push({ kind: 'answered', detail: LABEL_REFINED });
  }
  return signals;
}
