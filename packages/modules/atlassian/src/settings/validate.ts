import type { SettingsMessage } from '@railhand/core-api';
import type { JiraConfig, WorkflowConfig } from '../config.ts';
import { checkWorkflowMap } from '../jira/workflow-check.ts';
import type { ProjectIssueType } from '../jira/session.ts';
import { findStatus, resolveWorkflow, type JiraStatus, type ResolvedWorkflow } from '../jira/workflow.ts';
import { blockFromDraft, typedValue, type WorkflowBlock } from './changes.ts';
import { INHERIT, nameOf } from './choices.ts';
import { ALL, blockOf, fieldKey, type TransitionRow, type WorkflowDraft } from './draft.ts';

/** What Jira said about one project (the statuses of each issue type and the rights of the user). */
export interface ProjectFacts {
  project: string;
  types: ProjectIssueType[];
  permissions: Record<string, boolean>;
}

/** What `validateDraft` knows besides the draft. `statuses` turns a status ID into a name. */
export interface JiraFacts {
  config: JiraConfig;
  statuses: JiraStatus[];
  /** The projects that the check meant to read. */
  targets: string[];
  /** Empty when Jira was not read or did not answer. */
  projects: ProjectFacts[];
  /** The reason when Jira did not answer. */
  failure?: string;
}

const TRANSITIONS_INFO = 'Transitions between statuses were not checked. Without a direct transition the story becomes BLOCKED while it runs (AC-1803.2).';

/** The info of rule I2 (AC-1811.10). Without an answer of Jira only `TRANSITIONS_INFO` is shown. */
export const CHECK_INFO = `Statuses and permissions were checked. ${TRANSITIONS_INFO}`;

const NO_CHANGE_STATES: readonly string[] = ['DONE', 'CANCELLED'];

function error(text: string, fieldId?: string): SettingsMessage {
  return { level: 'error', text, ...(fieldId === undefined ? {} : { fieldId }) };
}

function identityOf(reference: string, statuses: readonly JiraStatus[]): string {
  const found = findStatus(statuses, reference);
  return found === undefined ? `text:${reference.trim().toLowerCase()}` : `id:${found.id}`;
}

function rowProblem(row: TransitionRow, index: number): string | undefined {
  const label = `Row ${String(index + 1)}`;
  if (row.status === '' || row.status === INHERIT) return `${label} has no status.`;
  if (row.field.trim() === '') return `${label} has no field name.`;
  if (typedValue(row) !== undefined) return undefined;
  return row.type === 'number' ? `${label}: "${row.value}" is not a finite number.` : `${label}: the value of a boolean must be true or false.`;
}

/** The errors of the rows of `transitionFields` (AC-1811.13). */
function rowMessages(model: WorkflowDraft, statuses: readonly JiraStatus[]): SettingsMessage[] {
  const messages: SettingsMessage[] = [];
  const groups = new Map<string, number[]>();
  model.transitionFields.forEach((row, index) => {
    const problem = rowProblem(row, index);
    if (problem !== undefined) messages.push(error(problem, 'transitionFields'));
    if (row.status === '' || row.field.trim() === '') return;
    const key = `${identityOf(nameOf(row.status, statuses), statuses)}|${row.field.trim()}`;
    groups.set(key, [...(groups.get(key) ?? []), index]);
  });
  for (const rows of groups.values()) {
    if (rows.length < 2) continue;
    for (const index of rows) {
      const other = rows.find((item) => item !== index) ?? index;
      messages.push(error(`Row ${String(index + 1)} has the same status and field as Row ${String(other + 1)}.`, 'transitionFields'));
    }
  }
  return messages;
}

/**
 * The statuses of `transitionFields` with a field that a preset, a variable or an argument gives. The field is not written, but
 * its status still counts in the checks (AC-1811.5).
 */
function outsideTransitions(model: WorkflowDraft, config: JiraConfig): WorkflowConfig['transitionFields'] {
  const outside = new Set(model.outside.fields);
  const entries = Object.entries(blockOf(config, model.scope)?.transitionFields ?? {});
  return Object.fromEntries(entries.filter(([status, fields]) => Object.keys(fields).some((field) => outside.has(fieldKey(status, field)))));
}

/** The block of the scope as the checks see it: what the draft writes, plus the values that the file does not own. */
function layerOf(model: WorkflowDraft, config: JiraConfig, block: WorkflowBlock): WorkflowConfig {
  const { outside } = model;
  const answered = block.answered ?? outside.answered;
  const final = block.final ?? outside.final;
  return {
    story: { ...outside.story, ...block.story },
    subTask: { ...outside.subTask, ...block.subTask },
    transitionFields: { ...outsideTransitions(model, config), ...block.transitionFields },
    ...(answered === undefined ? {} : { answered }),
    ...(final === undefined ? {} : { final }),
  };
}

/** The status map of a project after the draft replaced the block of the scope (D-74). */
function mergedWorkflow(model: WorkflowDraft, config: JiraConfig, block: WorkflowBlock, project: string): ResolvedWorkflow {
  const layer = layerOf(model, config, block);
  const changed: JiraConfig =
    model.scope === ALL
      ? { ...config, workflow: layer }
      : { ...config, projects: { ...config.projects, [model.scope]: { ...config.projects[model.scope], workflow: layer } } };
  return resolveWorkflow(changed, project);
}

interface Signal {
  name: 'needs-refinement' | 'answered' | 'blocked' | 'final';
  reference: string;
}

/** The four signals in the order that `readSignals` reads them (section 3.5). */
function signalsOf(workflow: ResolvedWorkflow): Signal[] {
  const list: Signal[] = [
    { name: 'needs-refinement', reference: workflow.story.NEEDS_REFINEMENT ?? '' },
    { name: 'answered', reference: workflow.answered },
    { name: 'blocked', reference: workflow.story.BLOCKED ?? '' },
    ...workflow.final.map((reference): Signal => ({ name: 'final', reference })),
  ];
  return list.filter((signal) => signal.reference.trim() !== '');
}

function fieldOf(name: Signal['name']): string {
  return name === 'final' || name === 'answered' ? name : 'story';
}

/** Rule E2: two signals with one status. The later signal never comes. */
function lostSignals(workflow: ResolvedWorkflow, statuses: readonly JiraStatus[]): SettingsMessage[] {
  const messages: SettingsMessage[] = [];
  const seen: { signal: Signal; identity: string }[] = [];
  for (const signal of signalsOf(workflow)) {
    const identity = identityOf(signal.reference, statuses);
    const first = seen.find((item) => item.identity === identity && item.signal.name !== signal.name);
    if (first !== undefined) {
      const { reference, name } = first.signal;
      messages.push(error(`${reference} is in ${name} and in ${signal.name}. ${reference} is always read as ${name}, so the signal ${signal.name} never comes.`, fieldOf(signal.name)));
    }
    seen.push({ signal, identity });
  }
  return messages;
}

/** Rule E3: a state maps to the answered status, which the adapter never sets. */
function answeredStates(workflow: ResolvedWorkflow, statuses: readonly JiraStatus[]): SettingsMessage[] {
  const answered = identityOf(workflow.answered, statuses);
  const messages: SettingsMessage[] = [];
  for (const [kind, map, field] of [['story', workflow.story, 'story'], ['part', workflow.subTask, 'subTask']] as const) {
    for (const [state, reference] of Object.entries(map)) {
      if (reference.trim() === '' || identityOf(reference, statuses) !== answered) continue;
      messages.push(error(`The ${kind} state ${state} maps to the answered status "${reference}". The adapter never sets the answered status (AC-1804.2).`, field));
    }
  }
  return messages;
}

/** Rule W1: a story state maps to a final status. */
function finalStates(workflow: ResolvedWorkflow, statuses: readonly JiraStatus[]): SettingsMessage[] {
  const finals = new Set(workflow.final.map((reference) => identityOf(reference, statuses)));
  const messages: SettingsMessage[] = [];
  for (const [state, reference] of Object.entries(workflow.story)) {
    if (NO_CHANGE_STATES.includes(state) || reference.trim() === '' || !finals.has(identityOf(reference, statuses))) continue;
    messages.push({ level: 'warning', text: `While the story is in ${state}, a person who closes the issue is not seen`, fieldId: 'story' });
  }
  return messages;
}

function statusesOf(types: ProjectIssueType[], fallback: readonly JiraStatus[]): readonly JiraStatus[] {
  const all = types.flatMap((type) => type.statuses);
  return all.length > 0 ? all : fallback;
}

function unchecked(facts: JiraFacts, reason: string): SettingsMessage {
  const project = facts.targets[0] ?? '<project>';
  return { level: 'warning', text: `Statuses and permissions were not checked: ${reason.replace(/\.+$/, '')}. Run railhand atlassian check-workflow ${project} before the start.` };
}

/** Rules E1, E1a and E4 with `checkWorkflowMap`, or the warning of AC-1811.11. */
function jiraMessages(model: WorkflowDraft, facts: JiraFacts, block: WorkflowBlock): SettingsMessage[] {
  if (facts.failure !== undefined) return [unchecked(facts, facts.failure)];
  if (facts.projects.length === 0) return [unchecked(facts, 'no project is chosen')];
  const prefix = facts.projects.length > 1;
  return facts.projects.flatMap((item) => {
    const workflow = mergedWorkflow(model, facts.config, block, item.project);
    const report = checkWorkflowMap(item.types, workflow, item.permissions, { project: item.project, subTaskType: facts.config.subTask.issueType });
    const text = (value: string): string => (prefix ? `${item.project}: ${value}` : value);
    return [
      ...report.errors.map((value) => error(text(value))),
      ...report.warnings.map((value): SettingsMessage => ({ level: 'warning', text: text(value) })),
    ];
  });
}

/** Rules E2, E3 and W1 for each project that was checked, or once for the scope when no project is known. */
function signalMessages(model: WorkflowDraft, facts: JiraFacts, block: WorkflowBlock): SettingsMessage[] {
  const targets =
    facts.projects.length > 0
      ? facts.projects.map((item) => ({ project: item.project, statuses: statusesOf(item.types, facts.statuses) }))
      : [{ project: model.scope === ALL ? '' : model.scope, statuses: facts.statuses }];
  const messages = targets.flatMap((target) => {
    const workflow = mergedWorkflow(model, facts.config, block, target.project);
    return [...lostSignals(workflow, target.statuses), ...answeredStates(workflow, target.statuses), ...finalStates(workflow, target.statuses)];
  });
  return messages.filter((message, index) => messages.findIndex((other) => other.text === message.text) === index);
}

/** Rule I1: no status for NEEDS_REFINEMENT means the labels. */
function labelInfo(model: WorkflowDraft, facts: JiraFacts, block: WorkflowBlock): SettingsMessage[] {
  const project = model.scope === ALL ? '' : model.scope;
  const reference = mergedWorkflow(model, facts.config, block, project).story.NEEDS_REFINEMENT;
  if (reference !== undefined && reference.trim() !== '') return [];
  return [{ level: 'info', text: 'NEEDS_REFINEMENT has no status, so the labels ai-needs-refinement and ai-refined are used (AC-1804.2).', fieldId: 'story' }];
}

/** A key that a variable gives and that the draft sets too: the variable wins over the file (D-75). */
function variableWarnings(model: WorkflowDraft, block: WorkflowBlock): SettingsMessage[] {
  const messages: SettingsMessage[] = [];
  for (const [key, variable] of Object.entries(model.outside.variables)) {
    const [part, state] = key.split('.');
    const set =
      state === undefined
        ? block[part as 'answered' | 'final'] !== undefined
        : block[part as 'story' | 'subTask']?.[state] !== undefined;
    if (set) messages.push({ level: 'warning', text: `The variable ${variable} sets ${key}. It wins over the config file, so this value has no effect until the variable is removed.` });
  }
  return messages;
}

/**
 * Checks the draft with the rules E1 to I2 of the spec section 3.5 and gives one message for each finding (AC-1811.10). The
 * Jira facts were read before. The last message is always the info of rule I2.
 */
export function validateDraft(model: WorkflowDraft, facts: JiraFacts): SettingsMessage[] {
  const block = blockFromDraft(model, facts.config, facts.statuses);
  return [
    ...rowMessages(model, facts.statuses),
    ...variableWarnings(model, block),
    ...jiraMessages(model, facts, block),
    ...signalMessages(model, facts, block),
    ...labelInfo(model, facts, block),
    // `projects` is empty when no project is known and when Jira did not answer. The warning of AC-1811.11 then says why.
    { level: 'info', text: facts.projects.length > 0 ? CHECK_INFO : TRANSITIONS_INFO },
  ];
}
