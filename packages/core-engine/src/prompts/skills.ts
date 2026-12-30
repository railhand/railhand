import { errorMessage } from '@railhand/core-api';
import { cp, mkdir, readdir, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { atomicWrite } from '../platform/files.ts';
import { exec } from '../platform/exec.ts';
import type { StartError } from '../plugins/types.ts';
import { hashDirectory } from './files.ts';
import type { FilePromptStore } from './store.ts';

/** The result of a secret scan of one skill folder. */
export interface ScanResult {
  clean: boolean;
  message?: string;
}

/** Scans a skill folder for secrets (AC-605.1). */
export type SkillScan = (dir: string) => Promise<ScanResult>;

const SkillsFile = z.object({
  schemaVersion: z.literal(1),
  skills: z.record(z.string(), z.object({ source: z.string(), version: z.string(), sha256: z.string() })),
});

/** The content of `<workDir>/skills/skills.json` (D-20). */
export type SkillsJson = z.infer<typeof SkillsFile>;

/** The path of `skills.json`. */
export function skillsJsonPath(workDir: string): string {
  return join(workDir, 'skills', 'skills.json');
}

async function readSkillsJson(workDir: string): Promise<SkillsJson> {
  try {
    const parsed = SkillsFile.safeParse(JSON.parse(await readFile(skillsJsonPath(workDir), 'utf8')));
    return parsed.success ? parsed.data : { schemaVersion: 1, skills: {} };
  } catch {
    return { schemaVersion: 1, skills: {} };
  }
}

/**
 * The secret scan with `gitleaks dir` (D-14). Exit 0 is clean, exit 3 means findings,
 * any other code or a missing program is a failed scan. `env` is the env of the `gitleaks` process.
 * A `gitleaks:allow` comment does not hide a secret, because a model can write such a comment.
 */
export function gitleaksScan(env: Record<string, string>, command = 'gitleaks'): SkillScan {
  return async (dir) => {
    const report = join(tmpdir(), `railhand-gitleaks-${randomBytes(6).toString('hex')}.json`);
    try {
      const args = ['dir', dir, '--exit-code', '3', '--report-format', 'json', '--report-path', report, '--no-banner', '--ignore-gitleaks-allow'];
      const result = await exec(command, args, { env, timeoutMs: 60_000 });
      if (result.exitCode === 0) return { clean: true };
      if (result.exitCode === 3) return { clean: false, message: 'gitleaks found a secret' };
      return { clean: false, message: `gitleaks failed with exit code ${String(result.exitCode)}: ${result.stderr.trim()}` };
    } catch (error) {
      return { clean: false, message: errorMessage(error) };
    } finally {
      await rm(report, { force: true });
    }
  };
}

/** The relative paths of the symbolic links in a folder. `gitleaks dir` does not follow a link, so a link to a secret file would pass the scan. */
export async function findLinks(dir: string): Promise<string[]> {
  const items = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return items.filter((item) => item.isSymbolicLink()).map((item) => relative(dir, join(item.parentPath, item.name)).replaceAll('\\', '/')).sort();
}

/** Options of `syncSkills`. */
export interface SkillSyncOptions {
  workDir: string;
  store: FilePromptStore;
  /** The skills that roles and prompts need. */
  names: readonly string[];
  scan: SkillScan;
}

/** What `syncSkills` did. */
export interface SkillSyncResult {
  errors: StartError[];
  copied: string[];
  unchanged: string[];
}

async function isCurrent(dest: string, recorded: string | undefined, sha256: string): Promise<boolean> {
  if (recorded !== sha256) return false;
  const present = await stat(dest).then((entry) => entry.isDirectory(), () => false);
  return present && (await hashDirectory(dest)) === sha256;
}

function invalidSkillErrors(options: SkillSyncOptions, names: readonly string[]): StartError[] {
  return options.store.problems
    .filter((problem) => problem.kind === 'skill' && names.includes(problem.id))
    .flatMap((problem) => problem.errors.map((text) => ({ code: 'skill-invalid', message: `The skill ${problem.id} (${problem.file}): ${text}` })));
}

/** A skill name is one folder below `<workDir>/skills/`. A name such as `..` would delete and replace another folder. */
const SKILL_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/** Checks one skill and copies it when it is new or changed. Returns the `skills.json` entry, or `undefined` when it has an error. */
async function syncOne(options: SkillSyncOptions, name: string, known: SkillsJson, result: SkillSyncResult): Promise<SkillsJson['skills'][string] | undefined> {
  if (!SKILL_NAME.test(name)) {
    result.errors.push({ code: 'skill-invalid', message: `The skill name "${name}" is not valid. Use letters, digits, ".", "_" or "-" and start with a letter or a digit` });
    return undefined;
  }
  const skill = options.store.skill(name);
  const dest = join(options.workDir, 'skills', name);
  const pack = options.store.packOf('skill', name);
  const entry = { source: pack?.name ?? 'unknown', version: pack?.version ?? '0.0.0', sha256: skill.sha256 };
  if (await isCurrent(dest, known.skills[name]?.sha256, skill.sha256)) {
    result.unchanged.push(name);
    return entry;
  }
  // The folder of an override skill can be a link. `gitleaks dir` does not follow it, and `cp` would copy the link only.
  const source = await realpath(skill.dir);
  const links = await findLinks(source);
  if (links.length > 0) {
    result.errors.push({ code: 'skill-invalid', message: `The skill ${name} (${skill.dir}) has a symbolic link (${links.join(', ')}). A skill folder may have only regular files` });
    return undefined;
  }
  const scan = await options.scan(source);
  if (!scan.clean) {
    result.errors.push({ code: 'skill-secret', message: `The skill ${name} (${skill.dir}) did not pass the secret scan: ${scan.message ?? 'not clean'}` });
    return undefined;
  }
  await rm(dest, { recursive: true, force: true });
  await mkdir(join(options.workDir, 'skills'), { recursive: true });
  await cp(source, dest, { recursive: true });
  result.copied.push(name);
  return entry;
}

/**
 * Checks the skills that roles and prompts need and copies them to `<workDir>/skills/` (AC-605.1).
 * Each skill needs `name` and `description`, the name equals the folder name, `SKILL.md` has at most 500 lines,
 * and `gitleaks dir` finds nothing. `skills.json` keeps source, version and SHA-256. A skill is copied again only
 * when its hash changed or its copy was changed. A skill with an error is not copied.
 */
export async function syncSkills(options: SkillSyncOptions): Promise<SkillSyncResult> {
  const names = [...new Set(options.names)].sort();
  const result: SkillSyncResult = { errors: invalidSkillErrors(options, names), copied: [], unchanged: [] };
  const known = await readSkillsJson(options.workDir);
  const next: SkillsJson = { schemaVersion: 1, skills: {} };
  for (const name of names) {
    if (!options.store.has('skill', name) || options.store.problems.some((problem) => problem.kind === 'skill' && problem.id === name)) continue;
    const entry = await syncOne(options, name, known, result);
    if (entry !== undefined) next.skills[name] = entry;
  }
  await mkdir(join(options.workDir, 'skills'), { recursive: true });
  await atomicWrite(skillsJsonPath(options.workDir), `${JSON.stringify(next, null, 2)}\n`);
  return result;
}
