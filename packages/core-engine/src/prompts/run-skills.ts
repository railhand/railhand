import { cp, lstat, mkdir, realpath, rm, stat } from 'node:fs/promises';
import { isAbsolute, join, normalize, sep } from 'node:path';
import { OrchError } from '@railhand/core-api';
import type { PromptStore, ToolProfile } from '@railhand/core-api';
import type { PromptSkill } from './render.ts';

/** Options of `copyRunSkills`. */
export interface RunSkillsOptions {
  workDir: string;
  runDir: string;
  /** The skills of the role and the prompt (`runSkillNames`). */
  names: readonly string[];
  store: PromptStore;
  /** `capabilities.skills` of the agent module. */
  skillsCapability: { dir: string } | false;
  toolProfile: ToolProfile;
}

/** The folder in the run directory for an agent module that has no skills capability. */
export const PLAIN_SKILLS_DIR = 'skills';

function relativeDir(dir: string): string {
  const clean = normalize(dir);
  if (isAbsolute(clean) || clean === '..' || clean.startsWith(`..${sep}`)) {
    throw new OrchError('permanent', `The skills folder "${dir}" of the agent module must be a folder inside the run directory`, { system: 'skills' });
  }
  return clean;
}

async function sourceDir(workDir: string, name: string, store: PromptStore): Promise<string> {
  const synced = join(workDir, 'skills', name);
  const present = await stat(synced).then((entry) => entry.isDirectory(), () => false);
  return present ? synced : store.skill(name).dir;
}

/**
 * Copies the skills of one run into the run directory (AC-605.2). The folder is `capabilities.skills.dir`,
 * or `skills/` when the agent module has no skills capability. The `scripts/` folder of a skill
 * is copied only for the tool profile `edit-build` (AC-605.4). Returns the skills for `prompt.md`.
 */
export async function copyRunSkills(options: RunSkillsOptions): Promise<PromptSkill[]> {
  const base = join(options.runDir, options.skillsCapability === false ? PLAIN_SKILLS_DIR : relativeDir(options.skillsCapability.dir));
  const result: PromptSkill[] = [];
  for (const name of options.names) {
    const skill = options.store.skill(name);
    // The folder of an override skill can be a link, and the filter below leaves out links.
    const from = await realpath(await sourceDir(options.workDir, name, options.store));
    const to = join(base, name);
    const scripts = join(from, 'scripts');
    const keepScripts = options.toolProfile === 'edit-build';
    await rm(to, { recursive: true, force: true });
    await mkdir(base, { recursive: true });
    await cp(from, to, { recursive: true, dereference: false, filter: async (path) => (keepScripts || (path !== scripts && !path.startsWith(`${scripts}${sep}`))) && !(await lstat(path)).isSymbolicLink() });
    result.push({ name, description: skill.description, file: join(to, 'SKILL.md'), hasScripts: skill.hasScripts });
  }
  return result;
}
