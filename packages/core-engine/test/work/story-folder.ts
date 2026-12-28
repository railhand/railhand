import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { brotliDecompressSync } from 'node:zlib';
import { readTar } from '../../src/work/tar.ts';

/** The files of a finished story that go into the archive. The run folders are one of the story and one of a part. */
export const ARCHIVED: Readonly<Record<string, string>> = {
  'decisions.md': '# Decisions\n',
  'spec/index.md': '# Spec\n',
  'logs/agents/TASK-0001-analyze-1/prompt.md': 'analyze\n',
  'logs/agents/TASK-0001-analyze-1/result.json': '{"ok":true}',
  'logs/agents/TASK-0001-analyze-1/context/issue.md': '# Issue\n',
  'TASK-0001-01/subtask.md': '# Part 1\n',
  'TASK-0001-01/logs/agents/TASK-0001-01-implement-1/result.json': '{"part":1}',
};

/** The files that the cleanup deletes without an archive. */
export const DELETED: Readonly<Record<string, string>> = {
  'logs/agents/TASK-0001-analyze-1/agent.log': 'line\n'.repeat(1000),
  'logs/agents/TASK-0001-analyze-1/pi-agent/auth.json': '{"key":"not-a-real-key"}',
  'TASK-0001-01/logs/agents/TASK-0001-01-implement-1/agent.log': 'line\n',
};

/** The files that the cleanup keeps. */
export const KEPT: Readonly<Record<string, string>> = {
  'story.md': '# TASK-0001\n',
  'logs/run-log.jsonl': '{"time":"2026-10-20T10:00:00.000Z","kind":"x"}\n',
};

/** Writes files below `dir`. The names use `/`. */
export async function writeFiles(dir: string, files: Readonly<Record<string, string>>): Promise<void> {
  for (const [name, content] of Object.entries(files)) {
    const file = join(dir, ...name.split('/'));
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

/** Makes the folder of a finished story with logs, run folders and kept files. */
export async function makeStoryFolder(dir: string): Promise<void> {
  await writeFiles(dir, { ...KEPT, ...ARCHIVED, ...DELETED });
}

/** All files and links below `dir`, sorted, with `/`. */
export async function listFiles(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries.filter((entry) => !entry.isDirectory()).map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/')).sort();
}

/** The files of one archive as name and text. */
export async function archiveFiles(file: string): Promise<Record<string, string>> {
  return Object.fromEntries(readTar(brotliDecompressSync(await readFile(file))).map((entry) => [entry.path, entry.data.toString('utf8')]));
}
