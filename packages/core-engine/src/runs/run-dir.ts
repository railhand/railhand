import { cp, lstat, mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { OrchError } from '@railhand/core-api';
import { z } from 'zod';
import type { ZodType } from 'zod';
import type { ContextFile } from './types.ts';

/** The file names of the run directory (AC-601.1). */
export const PROMPT_FILE = 'prompt.md';
export const SCHEMA_FILE = 'output-schema.json';
export const CONTEXT_DIR = 'context';

function contextPath(runDir: string, name: string): string {
  const clean = normalize(name);
  if (name === '' || isAbsolute(clean) || clean === '..' || clean.startsWith(`..${sep}`) || clean === '.') {
    throw new OrchError('permanent', `The context file name "${name}" must be a relative path inside context/`, { system: 'runs' });
  }
  return join(runDir, CONTEXT_DIR, clean);
}

/**
 * Makes the run directory and removes the result of an earlier try of the same unit.
 * Everything that the agent needs is written here before the run (AC-601.1).
 */
export async function makeRunDir(runDir: string): Promise<void> {
  await mkdir(join(runDir, CONTEXT_DIR), { recursive: true });
  await rm(join(runDir, 'result.json'), { force: true });
  await rm(join(runDir, 'result.invalid.json'), { force: true });
}

/**
 * Copies a file or a folder into the run directory without opening a FIFO or following a symlink (D-37).
 * A source that is itself a symlink or another special file is refused. Inside a folder, such entries are left out.
 */
async function copyContext(from: string, target: string): Promise<void> {
  const top = await lstat(from);
  if (!top.isFile() && !top.isDirectory()) {
    throw new OrchError('permanent', `The context source "${from}" is not a regular file or folder`, { system: 'runs' });
  }
  const regular = async (entry: string): Promise<boolean> => {
    const info = await lstat(entry);
    return info.isFile() || info.isDirectory();
  };
  await cp(from, target, { recursive: true, dereference: false, filter: regular });
}

/** Writes or copies the context files. Returns the absolute paths in the order given. */
export async function writeContextFiles(runDir: string, files: readonly ContextFile[]): Promise<string[]> {
  const paths: string[] = [];
  for (const file of files) {
    const target = contextPath(runDir, file.name);
    if ((file.from === undefined) === (file.content === undefined)) {
      throw new OrchError('permanent', `The context file "${file.name}" needs exactly one of "from" and "content"`, { system: 'runs' });
    }
    await mkdir(dirname(target), { recursive: true });
    if (file.from !== undefined) await copyContext(file.from, target);
    else await writeFile(target, file.content ?? '');
    paths.push(target);
  }
  return paths;
}

/** Writes `output-schema.json`, the JSON Schema of the output of the prompt. */
export async function writeOutputSchema(runDir: string, schema: ZodType): Promise<string> {
  const file = join(runDir, SCHEMA_FILE);
  await writeFile(file, `${JSON.stringify(z.toJSONSchema(schema), null, 2)}\n`);
  return file;
}
