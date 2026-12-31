import { OrchError, outputSchemas } from '@railhand/core-api';
import type { PromptStore } from '@railhand/core-api';
import type { CoreConfig } from '../config/core-schema.ts';
import { BUG_SKILL } from '../actions/part-inputs.ts';
import { checkPrompts, CORE_PROMPT_IDS } from '../prompts/checks.ts';
import { checkEffort } from '../prompts/effort.ts';
import { registrySources } from '../prompts/sources.ts';
import { gitleaksScan, syncSkills } from '../prompts/skills.ts';
import { FilePromptStore } from '../prompts/store.ts';
import { CORE_API_MAJOR } from '../plugins/types.ts';
import type { Registry } from '../plugins/registry.ts';

type PromptConfig = Pick<CoreConfig, 'prompts' | 'skills' | 'roles' | 'agent'>;

/** The skills that the roles and the prompts need. */
function neededSkills(registry: Registry, config: PromptConfig, store: FilePromptStore): string[] {
  const names = new Set<string>();
  for (const id of registry.ids('prompt')) for (const skill of store.has('prompt', id) ? store.get(id).skills : []) names.add(skill);
  for (const id of registry.ids('role')) for (const skill of store.has('role', id) ? store.role(id).skills : []) names.add(skill);
  for (const role of Object.values(config.roles)) for (const skill of role.skills) names.add(skill);
  // The engine adds this skill to the Developer runs of a bug fix (AC-319.1), so it is copied and scanned at the start like the others.
  if (store.has('skill', BUG_SKILL)) names.add(BUG_SKILL);
  return [...names];
}

/**
 * Loads the prompts, roles and skills, checks them (FR-603) and copies the skills into the work folder (FR-605). A problem is an
 * `OrchError` (exit code 2). With `readOnly` the skills are not checked and not copied, because a command that only reads must not
 * change the copies that a running `serve` gives to its agents (AC-802.4, AC-809.4).
 */
export async function bootPrompts(registry: Registry, config: PromptConfig, workDir: string, baseEnv: Record<string, string>, effortLevels?: readonly string[], readOnly = false): Promise<PromptStore> {
  const store = await FilePromptStore.load(registrySources(registry, { prompts: config.prompts, skills: config.skills }));
  const packs = registry.plugins.filter((plugin) => plugin.manifest.kind !== 'module').map((plugin) => ({ name: plugin.packageName, coreApi: plugin.manifest.coreApi }));
  const reviewChecks = registry.reviewChecks.map((check) => ({ id: check.id, prompt: check.prompt, role: check.role }));
  const errors = checkPrompts(store, { promptIds: CORE_PROMPT_IDS, coreApi: CORE_API_MAJOR, roles: config.roles, packs, reviewChecks }, outputSchemas).map((error) => error.message);
  errors.push(...checkEffort(store, config, effortLevels));
  if (!readOnly) {
    const synced = await syncSkills({ workDir, store, names: neededSkills(registry, config, store), scan: gitleaksScan(baseEnv) });
    errors.push(...synced.errors.map((error) => error.message));
  }
  // A wrong prompt, skill or effort is a config error, so it has the exit code of one (AC-801.2).
  if (errors.length > 0) throw new OrchError('permanent', `The prompts or skills are not valid:\n${errors.join('\n')}`, { system: 'prompts', details: { errors, exitCode: 2 } });
  return store;
}
