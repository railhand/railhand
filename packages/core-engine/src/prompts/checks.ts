import type { StartError } from '../plugins/types.ts';
import { FORBIDDEN_CHECK_ROLE, REVIEW_PAIRS } from './roles.ts';
import type { RoleOverride } from './roles.ts';
import type { FilePromptStore } from './store.ts';
import type { RawPrompt } from './files.ts';
import { KNOWN_VARIABLES, usedVariables } from './variables.ts';

/** The 21 prompts of the core (prompt-pack section 3.1). The code knows the IDs only. */
export const CORE_PROMPT_IDS: readonly string[] = [
  'analyze-repository',
  'refresh-knowledge',
  'fix-profile',
  'update-best-practices',
  'analyze-requirements',
  'write-spec',
  'review-spec',
  'fix-spec',
  'write-plan',
  'review-plan',
  'fix-plan',
  'implement-part',
  'fix-gate',
  'fix-findings',
  'resolve-conflicts',
  'review-code-spec',
  'review-code-standards',
  'write-pr-description',
  'handle-pr-comment',
  'lead-triage',
  'repair-result',
];

/** The prompt that runs with the role and the schema of the failed run. Its `role` may be `inherit`. */
export const REPAIR_PROMPT_ID = 'repair-result';
export const INHERIT_ROLE = 'inherit';

/** What the start check needs to know (AC-603.3). */
export interface PromptNeeds {
  /** Prompt IDs that must exist: `CORE_PROMPT_IDS` and the IDs that loaded modules need. */
  promptIds: readonly string[];
  /** Plugin review checks (AC-604.2, AC-604.45). `packageName` is the plugin that gives the check. */
  reviewChecks?: readonly { id: string; prompt: string; role: string; packageName: string }[];
  /** The `coreApi` major of this engine, and the packs that give prompts. */
  coreApi: number;
  packs?: readonly { name: string; coreApi: number }[];
  /** The `roles` block of the config. */
  roles?: Readonly<Record<string, RoleOverride>>;
}

type Errors = StartError[];

const error = (code: string, message: string): StartError => ({ code, message });

function fileProblems(store: FilePromptStore): Errors {
  return store.problems
    .filter((problem) => problem.kind !== 'skill')
    .flatMap((problem) => problem.errors.map((text) => error(`${problem.kind}-invalid`, `The ${problem.kind} ${problem.id} (${problem.file}): ${text}`)));
}

function duplicates(store: FilePromptStore): Errors {
  return (['prompt', 'role'] as const).flatMap((kind) =>
    store.duplicates(kind).map((dup) => error(`${kind}-duplicate`, `The ${kind} ${dup.id} is in more than one file: ${dup.files.join(' and ')}`)),
  );
}

function variableErrors(store: FilePromptStore): Errors {
  const errors: Errors = [];
  for (const id of store.promptIds()) {
    const prompt = store.raw(id);
    if (prompt === undefined) continue;
    const where = `The prompt ${id} (${prompt.file})`;
    for (const name of usedVariables(prompt.body)) {
      if (!prompt.variables.includes(name)) errors.push(error('prompt-variable', `${where} uses {{${name}}}, which is not in its variables list`));
    }
    for (const name of prompt.variables) {
      if (!KNOWN_VARIABLES.includes(name)) errors.push(error('prompt-variable', `${where} lists the variable ${name}, which the code does not provide`));
    }
  }
  return errors;
}

function referenceErrors(store: FilePromptStore, schemas: Readonly<Record<string, unknown>>): Errors {
  const errors: Errors = [];
  for (const id of store.promptIds()) {
    const prompt = store.raw(id);
    if (prompt === undefined) continue;
    const where = `The prompt ${id} (${prompt.file})`;
    if (!Object.hasOwn(schemas, prompt.outputSchema)) errors.push(error('prompt-schema', `${where} uses the unknown output schema ${prompt.outputSchema}`));
    const inherits = id === REPAIR_PROMPT_ID && prompt.role === INHERIT_ROLE;
    if (!inherits && !store.has('role', prompt.role)) errors.push(error('prompt-role', `${where} uses the unknown role ${prompt.role}`));
    for (const skill of prompt.skills) if (!store.has('skill', skill)) errors.push(error('skill-missing', `${where} names the skill ${skill}, which does not exist`));
  }
  for (const id of store.roleIds()) {
    for (const skill of store.role(id).skills) if (!store.has('skill', skill)) errors.push(error('skill-missing', `The role ${id} names the skill ${skill}, which does not exist`));
  }
  return errors;
}

function configErrors(store: FilePromptStore, roles: Readonly<Record<string, RoleOverride>>): Errors {
  const errors: Errors = [];
  for (const [id, override] of Object.entries(roles)) {
    if (!store.has('role', id)) errors.push(error('config-role', `The config key roles.${id} names a role that does not exist`));
    for (const skill of override.skills ?? []) if (!store.has('skill', skill)) errors.push(error('skill-missing', `The config key roles.${id}.skills names the skill ${skill}, which does not exist`));
  }
  return errors;
}

function pairErrors(store: FilePromptStore): Errors {
  const errors: Errors = [];
  for (const [writer, reviewer] of REVIEW_PAIRS) {
    const [a, b] = [store.raw(writer), store.raw(reviewer)];
    if (a !== undefined && a.role === b?.role) {
      errors.push(error('role-pair', `The prompts ${writer} and ${reviewer} have the same role (${a.role}). A review needs another role than the work it reviews`));
    }
  }
  return errors;
}

/** The output schema that a review check prompt must have. Another schema would give no findings and a passed gate. */
const REVIEW_CHECK_SCHEMA = 'findings';

/** The variables that Gate 6 and a review request give to a review run. Another variable makes the run fail in the gate. */
const REVIEW_CHECK_VARIABLES: readonly string[] = ['specPart', 'diff', 'gateResults', 'reviewTarget', 'repoKnowledge', 'leadHint', 'extraContext'];

type ReviewCheckNeed = NonNullable<PromptNeeds['reviewChecks']>[number];

/**
 * A run takes the role of the prompt, but the start check of the role and the choice of the local model for Gate 6 take the role
 * of the manifest. So both must be the same (AC-604.45). `prompt` is the file that wins, also a file of the override folder.
 */
function reviewRoleErrors(check: ReviewCheckNeed, prompt: RawPrompt): Errors {
  if (check.role === prompt.role) return [];
  const manifest = `The review check ${check.id} of the plugin ${check.packageName} has the role ${check.role} in its manifest`;
  return [error('review-check-role-mismatch', `${manifest}, but its prompt ${check.prompt} (${prompt.file}) has the role ${prompt.role}. Give both the same role`)];
}

/** The problems of the prompt of a review check (AC-603.3, AC-604.45, AC-607.2). */
function reviewPromptErrors(check: ReviewCheckNeed, prompt: RawPrompt): Errors {
  const errors: Errors = reviewRoleErrors(check, prompt);
  const where = `The review check ${check.id} uses the prompt ${check.prompt}`;
  if (prompt.outputSchema !== REVIEW_CHECK_SCHEMA) {
    errors.push(error('review-check-schema', `${where}, which has the output schema ${prompt.outputSchema}. A review check needs the output schema ${REVIEW_CHECK_SCHEMA}`));
  }
  const unknown = prompt.variables.filter((name) => !REVIEW_CHECK_VARIABLES.includes(name));
  if (unknown.length > 0) {
    errors.push(error('review-check-variable', `${where}, which lists the variable ${unknown.join(', ')}. A review check gets only ${REVIEW_CHECK_VARIABLES.join(', ')}`));
  }
  return errors;
}

/** The problems of each plugin review check, with its role and its prompt (AC-604.2, AC-604.45). */
function reviewCheckErrors(store: FilePromptStore, checks: readonly ReviewCheckNeed[]): Errors {
  const errors: Errors = [];
  for (const check of checks) {
    const prompt = store.raw(check.prompt);
    if (check.role === FORBIDDEN_CHECK_ROLE || prompt?.role === FORBIDDEN_CHECK_ROLE) {
      errors.push(error('review-check-role', `The review check ${check.id} has the role ${FORBIDDEN_CHECK_ROLE}. A review check needs another role`));
    }
    if (!store.has('role', check.role)) errors.push(error('review-check-role', `The review check ${check.id} uses the unknown role ${check.role}`));
    if (!store.has('prompt', check.prompt)) errors.push(error('review-check-prompt', `The review check ${check.id} uses the prompt ${check.prompt}, which no pack or plugin gives`));
    // A prompt file that cannot be read is already an error of `fileProblems`.
    else if (prompt !== undefined) errors.push(...reviewPromptErrors(check, prompt));
  }
  return errors;
}

/**
 * The start check of prompts, roles and the pack (AC-603.1 to AC-603.3, AC-604.1, AC-604.2).
 * It returns one error per problem and stops nothing, so the start can print all of them.
 * `schemas` is the map of output schemas, for example `outputSchemas` of `core-api`.
 */
export function checkPrompts(store: FilePromptStore, needs: PromptNeeds, schemas: Readonly<Record<string, unknown>>): StartError[] {
  const errors: Errors = [...duplicates(store), ...fileProblems(store)];
  for (const id of needs.promptIds) if (!store.has('prompt', id)) errors.push(error('prompt-missing', `The prompt ${id} is needed, but no pack or plugin gives it`));
  for (const pack of needs.packs ?? []) {
    if (pack.coreApi !== needs.coreApi) errors.push(error('pack-core-api', `The pack ${pack.name} needs coreApi ${String(pack.coreApi)}, but this core has ${String(needs.coreApi)}`));
  }
  errors.push(...variableErrors(store), ...referenceErrors(store, schemas), ...pairErrors(store));
  errors.push(...configErrors(store, needs.roles ?? {}), ...reviewCheckErrors(store, needs.reviewChecks ?? []));
  return errors;
}
