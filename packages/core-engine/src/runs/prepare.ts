import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import type { Prompt, Role } from '@railhand/core-api';
import { sha256Text } from '../prompts/front-matter.ts';
import { renderPromptDocument } from '../prompts/render.ts';
import type { PromptSkill } from '../prompts/render.ts';
import { copyRunSkills } from '../prompts/run-skills.ts';
import type { CoreConfig } from '../config/core-schema.ts';
import { isLocalRole } from '../local-model/config.ts';
import type { LocalModelProbe } from '../local-model/probe.ts';
import { resolveRoleModel } from '../local-model/resolve.ts';
import { resolveRole, roleModelChain, runSkillNames } from '../prompts/roles.ts';
import type { ResolvedRole } from '../prompts/roles.ts';
import { makeRunDir, PROMPT_FILE, writeContextFiles, writeOutputSchema } from './run-dir.ts';
import type { RunServices, RunSpec } from './run-types.ts';

/** What a run wrote and used before the agent started. */
export interface PreparedRun {
  promptFile: string;
  skills: PromptSkill[];
}

/** True when a run for `roleId` uses the local model (D-93 all-local, or D-101 listed in `localModel.roles`). */
export function isLocalRun(services: Pick<RunServices, 'deps'>, roleId: string): boolean {
  return services.deps.local !== undefined && isLocalRole(services.deps.config.localModel, roleId);
}

/**
 * A role file with the config applied (AC-604.1), as a run gets it. `probe` is the answer of the local server, or
 * `undefined` for a setup without a local model. `doctor` uses it too, so it cannot show another value than a run has.
 */
export function effectiveRole(file: Role, config: Pick<CoreConfig, 'agent' | 'roles' | 'localModel'>, probe: LocalModelProbe | undefined): ResolvedRole {
  const defaults = { model: config.agent.model, effort: config.agent.effort };
  const role = resolveRole(file, config.roles[file.id], defaults);
  if (probe === undefined || config.localModel === undefined || !isLocalRole(config.localModel, file.id)) return role;
  // With a local model the role always has a served model. The word `default` does not stop the search (AC-219.2).
  const found = resolveRoleModel(roleModelChain(file, config.roles[file.id], defaults), config.localModel, probe);
  if ('error' in found) throw new OrchError('permanent', found.error.message, { system: 'engine' });
  return { ...role, model: found.model };
}

/** The role of a prompt with the config applied (AC-604.1). */
export function roleOf(services: Pick<RunServices, 'store' | 'deps'>, prompt: Prompt): ResolvedRole {
  const { config, local } = services.deps;
  return effectiveRole(services.store.role(prompt.role), config, local?.probe);
}

/** The text of `extraContext`: the config value and the value of the unit. */
function extraContextOf(services: RunServices, spec: RunSpec): string {
  return [services.deps.config.extraContext, spec.vars.extraContext ?? ''].filter((text) => text.trim() !== '').join('\n\n');
}

/** Writes the run directory: `prompt.md`, `context/`, `output-schema.json` and the skills (AC-601.1, AC-605.2). */
export async function prepareRun(services: RunServices, spec: RunSpec): Promise<PreparedRun> {
  const { deps, store, agent } = services;
  await makeRunDir(spec.runDir);
  const contextFiles = await writeContextFiles(spec.runDir, spec.contextFiles);
  const schemaFile = await writeOutputSchema(spec.runDir, spec.schema);
  const skills = await copyRunSkills({
    workDir: deps.workDir,
    runDir: spec.runDir,
    names: runSkillNames(spec.role, [...spec.prompt.skills, ...(spec.extraSkills ?? [])]),
    store,
    skillsCapability: agent.capabilities.skills,
    toolProfile: spec.profile,
  });
  const extraContext = extraContextOf(services, spec);
  const text = renderPromptDocument({
    prompt: spec.prompt,
    role: spec.role,
    vars: { ...spec.vars, extraContext },
    extraContext,
    leadHint: spec.vars.leadHint ?? '',
    previousRun: spec.vars.previousRun ?? '',
    toolProfile: spec.profile,
    runDir: spec.runDir,
    resultFile: join(spec.runDir, 'result.json'),
    schemaFile,
    // A module may keep the checkout of a stranger out of the folders of the agent, so the prompt names it (AC-603.4).
    ...(spec.untrustedCheckout === true && spec.checkout !== undefined ? { checkout: spec.checkout } : {}),
    contextFiles,
    skills,
    skillsLoadedByAgent: agent.capabilities.skills !== false,
  });
  const promptFile = join(spec.runDir, PROMPT_FILE);
  await writeFile(promptFile, text);
  return { promptFile, skills };
}

/** Logs the prompt, the pack, the role and the skills of a run (AC-603.5, NFR-06). */
export async function logRunStart(services: RunServices, spec: RunSpec, prepared: PreparedRun, used: { model?: string | undefined; effort?: string | undefined }): Promise<void> {
  const { deps, store } = services;
  const config = { agent: deps.config.agent, roles: deps.config.roles, extraContext: deps.config.extraContext };
  await deps.runLog?.(spec.storyKey).append({
    kind: 'agent-run',
    storyKey: spec.storyKey,
    unit: spec.unitId,
    promptId: spec.prompt.id,
    promptVersion: String(spec.prompt.version),
    pack: spec.prompt.pack,
    packVersion: spec.prompt.packVersion,
    sha256: spec.prompt.sha256,
    role: spec.role.id,
    skills: prepared.skills.map((skill) => ({ name: skill.name, sha256: store.skill(skill.name).sha256 })),
    toolProfile: spec.profile,
    ...(used.model === undefined ? {} : { model: used.model }),
    ...(used.effort === undefined ? {} : { effort: used.effort }),
    ...(isLocalRun(services, spec.role.id) && deps.local !== undefined ? { localModel: { provider: deps.local.probe.target.provider, baseUrl: deps.local.probe.target.baseUrl } } : {}),
    configHash: sha256Text(JSON.stringify(config)),
  });
}
