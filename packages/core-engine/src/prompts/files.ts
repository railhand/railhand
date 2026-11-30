import { createHash } from 'node:crypto';
import { readdir, readFile, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import type { Role, Skill } from '@railhand/core-api';
import type { ZodError } from 'zod';
import { z } from 'zod';
import { sha256Text, splitFrontMatter } from './front-matter.ts';

/** The most lines that a `SKILL.md` may have (AC-605.1). */
export const MAX_SKILL_LINES = 500;

/** The result of reading one file. A file with problems has no `value`. */
export interface Parsed<T> {
  value?: T;
  errors: string[];
}

/** A prompt as it is in the file. `outputSchema` is not checked against the known schemas yet. */
export interface RawPrompt {
  id: string;
  version: number;
  description: string;
  role: string;
  skills: string[];
  outputSchema: string;
  variables: string[];
  body: string;
  sha256: string;
  file: string;
}

const PromptFront = z.strictObject({
  id: z.string().min(1),
  version: z.number().int().positive(),
  description: z.string(),
  role: z.string().min(1),
  skills: z.array(z.string().min(1)).default([]),
  outputSchema: z.string().min(1),
  variables: z.array(z.string().min(1)).default([]),
});

const RoleFront = z.strictObject({
  id: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  skills: z.array(z.string().min(1)).default([]),
  model: z.string().default(''),
  effort: z.string().default(''),
});

/** Turns the issues of a `zod` error into short texts. An unknown key reads "unknown key <name>". */
export function formatIssues(error: ZodError): string[] {
  return error.issues.map((issue) => {
    if (issue.code === 'unrecognized_keys') return `unknown key ${issue.keys.join(', ')}`;
    const where = issue.path.length === 0 ? '' : `${issue.path.map(String).join('.')}: `;
    return `${where}${issue.message}`;
  });
}

function nameOf(file: string): string {
  return basename(file).replace(/\.md$/, '');
}

/** Reads a prompt file (agent-runs section 3.3). The ID must equal the file name. */
export async function parsePromptFile(file: string): Promise<Parsed<RawPrompt>> {
  const text = await readFile(file, 'utf8');
  const split = splitFrontMatter(text);
  if (split.error !== undefined) return { errors: [split.error] };
  const front = PromptFront.safeParse(split.data);
  if (!front.success) return { errors: formatIssues(front.error) };
  if (front.data.id !== nameOf(file)) return { errors: [`the id "${front.data.id}" is not the file name "${nameOf(file)}"`] };
  return { value: { ...front.data, body: split.body, sha256: sha256Text(text), file }, errors: [] };
}

/** Reads a role file. The keys are strict, so a role file can not carry tool or limit settings (AC-604.3). */
export async function parseRoleFile(file: string): Promise<Parsed<Role>> {
  const split = splitFrontMatter(await readFile(file, 'utf8'));
  if (split.error !== undefined) return { errors: [split.error] };
  const front = RoleFront.safeParse(split.data);
  if (!front.success) return { errors: formatIssues(front.error) };
  if (front.data.id !== nameOf(file)) return { errors: [`the id "${front.data.id}" is not the file name "${nameOf(file)}"`] };
  return { value: { ...front.data, charter: split.body.trim() }, errors: [] };
}

async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => !entry.isDirectory())
    .map((entry) => join(entry.parentPath, entry.name).slice(dir.length + 1).replaceAll('\\', '/'))
    .sort();
}

/** SHA-256 of a folder: the sorted relative paths and the content of all files. */
export async function hashDirectory(dir: string): Promise<string> {
  const hash = createHash('sha256');
  for (const path of await listFiles(dir)) {
    hash.update(path).update('\0').update(await readFile(join(dir, path))).update('\0');
  }
  return hash.digest('hex');
}

const SkillFront = z.object({ name: z.string().min(1), description: z.string().min(1) });

/** Reads a skill from the `SKILL.md` file of its folder. Checks `name`, `description`, the folder name and the line limit (AC-605.1). */
export async function parseSkillFile(file: string): Promise<Parsed<Skill>> {
  const dir = dirname(file);
  const text = await readFile(file, 'utf8');
  const split = splitFrontMatter(text);
  if (split.error !== undefined) return { errors: [split.error] };
  const errors: string[] = [];
  const front = SkillFront.safeParse(split.data);
  if (!front.success) errors.push(...front.error.issues.map((issue) => `${issue.path.join('.')}: needs a name and a description`));
  else if (front.data.name !== basename(dir)) errors.push(`the name "${front.data.name}" is not the folder name "${basename(dir)}"`);
  const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
  if (lines > MAX_SKILL_LINES) errors.push(`SKILL.md has ${String(lines)} lines, at most ${String(MAX_SKILL_LINES)} are allowed`);
  if (errors.length > 0 || !front.success) return { errors };
  const hasScripts = await stat(join(dir, 'scripts')).then((entry) => entry.isDirectory(), () => false);
  return { value: { name: front.data.name, description: front.data.description, dir, sha256: await hashDirectory(dir), hasScripts }, errors: [] };
}
