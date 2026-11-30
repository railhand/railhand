import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

/** The folder of the skills inside the run directory (`capabilities.skills.dir`). */
export const SKILLS_DIR = '.claude/skills';

/** The names of the skills that the engine put into the run directory. A missing folder means none. */
export async function listRunSkills(runDir: string): Promise<string[]> {
  try {
    const entries = await readdir(join(runDir, SKILLS_DIR), { withFileTypes: true });
    return entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
  } catch {
    return [];
  }
}

/** The expected skills that the `init` event does not list. */
export function missingSkills(expected: string[], loaded: string[] | undefined): string[] {
  if (loaded === undefined) return expected;
  return expected.filter((name) => !loaded.includes(name));
}
