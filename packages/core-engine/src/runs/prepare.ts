import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Prompt } from '@railhand/core-api';
import { sha256Text } from '../prompts/front-matter.ts';
import { renderPromptDocument } from '../prompts/render.ts';
import type { PromptSkill } from '../prompts/render.ts';
import { copyRunSkills } from '../prompts/run-skills.ts';
import { resolveRole, runSkillNames } from '../prompts/roles.ts';
import type { ResolvedRole } from '../prompts/roles.ts';
import { makeRunDir, PROMPT_FILE, writeContextFiles, writeOutputSchema } from './run-dir.ts';
import type { RunServices, RunSpec } from './run-types.ts';

/** What a run wrote and used before the agent started. */
export interface PreparedRun {
  promptFile: string;
  skills: PromptSkill[];
}

/** The role of a prompt with the config applied (AC-604.1). */
export function roleOf(services: Pick<RunServices, 'store' | 'deps'>, prompt: Prompt): ResolvedRole {
  const { config } = services.deps;
  return resolveRole(services.store.role(prompt.role), config.roles[prompt.role], { model: config.agent.model, effort: config.agent.effort });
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
    toolProfile: spec.profile,
    runDir: spec.runDir,
    resultFile: join(spec.runDir, 'result.json'),
    schemaFile,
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
    ...(spec.resumeSessionId === undefined ? {} : { resumeSessionId: spec.resumeSessionId }),
    configHash: sha256Text(JSON.stringify(config)),
  });
}
