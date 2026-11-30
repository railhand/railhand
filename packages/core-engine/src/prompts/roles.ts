import type { Role } from '@railhand/core-api';

/** What the config can say about a role: `roles.<id>.model`, `roles.<id>.effort` and `roles.<id>.skills`. */
export interface RoleOverride {
  model?: string;
  effort?: string;
  skills?: readonly string[];
}

/** The defaults of the `agent` block for roles that say nothing: `agent.model` and `agent.effort` (D-63). */
export interface RoleDefaults {
  model?: string;
  effort?: string;
}

/** The word that means "pass nothing and let the agent use its own value". It stops the search of `model` and of `effort`. */
export const DEFAULT_WORD = 'default';

/** The first value that is not empty: the config of the role, the role file, then the `agent` block. The word `default` gives an empty text. */
function firstOf(values: readonly (string | undefined)[]): string {
  const found = values.find((value) => value !== undefined && value !== '');
  return found === undefined || found === DEFAULT_WORD ? '' : found;
}

/** A role after the config is applied (AC-604.1). */
export type ResolvedRole = Role;

/** The prompt pairs where the reviewer must have another role than the writer (AC-604.2). */
export const REVIEW_PAIRS: readonly (readonly [writer: string, reviewer: string])[] = [
  ['write-spec', 'review-spec'],
  ['write-plan', 'review-plan'],
  ['implement-part', 'review-code-spec'],
  ['implement-part', 'review-code-standards'],
];

/** A plugin review check may not have this role (AC-604.2). */
export const FORBIDDEN_CHECK_ROLE = 'developer';

/**
 * Applies the config to a role file. The model and the effort come from the first of these that is not empty: `roles.<id>` of the
 * config, the role file, `agent.model` or `agent.effort`. The word `default` ends the search and gives an empty text, so the agent
 * module uses its own value (D-63). The skills of the config are added to the skills of the file (no repeats, file skills first).
 */
export function resolveRole(role: Role, override: RoleOverride | undefined, defaults?: RoleDefaults): ResolvedRole {
  const model = firstOf([override?.model, role.model, defaults?.model]);
  const effort = firstOf([override?.effort, role.effort, defaults?.effort]);
  const skills = [...new Set([...role.skills, ...(override?.skills ?? [])])];
  return { ...role, model, skills, ...(effort === '' && role.effort === undefined ? {} : { effort }) };
}

/** The skill names of a role and a prompt without repeats, role skills first (AC-605.2). */
export function runSkillNames(role: Pick<Role, 'skills'>, promptSkills: readonly string[]): string[] {
  return [...new Set([...role.skills, ...promptSkills])];
}
