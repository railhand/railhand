import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { runCheckCli } from './lib/cli.ts';
import { listRepoFiles } from './lib/files.ts';
import type { Check } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

const MAX_FILE_BYTES = 5_000_000;

/** Splits the secret list at new lines and commas, lowercases it and drops empty entries. */
function parseWords(value: string | undefined): string[] {
  return (value ?? '')
    .split(/[\n,]/)
    .map((word) => word.trim().toLowerCase())
    .filter((word) => word !== '');
}

async function readText(path: string): Promise<string | undefined> {
  if ((await stat(path)).size > MAX_FILE_BYTES) return undefined;
  const buffer = await readFile(path);
  if (buffer.subarray(0, 8000).includes(0)) return undefined;
  return buffer.toString('utf8');
}

/**
 * Fails when a file name or a file line has a word of the secret `BLOCKED_WORDS` (NFR-02).
 * The output has the path and the line number, never the word. A file name that has the word is replaced by a placeholder.
 * Without the secret the check is skipped, unless `BLOCKED_WORDS_REQUIRED` is `true`.
 */
export const checkBlockedWords: Check = async (root, env) => {
  const words = parseWords(env.BLOCKED_WORDS);
  if (words.length === 0) {
    if (env.BLOCKED_WORDS_REQUIRED === 'true') {
      return { name: 'blocked-words', findings: ['BLOCKED_WORDS is required here but it is not set'] };
    }
    return { name: 'blocked-words', findings: [], note: 'skipped (BLOCKED_WORDS is not set)' };
  }
  const findings: string[] = [];
  const files = await listRepoFiles(root);
  for (const [position, file] of files.entries()) {
    const nameHit = words.some((word) => file.toLowerCase().includes(word));
    // A file name that has the word is never printed. The position in the sorted file list names the file instead.
    const shown = nameHit ? `<name with a blocked word, file ${String(position + 1)}>` : file;
    if (nameHit) findings.push(`${shown}:0`);
    const text = await readText(join(root, file));
    if (text === undefined) continue;
    const lines = text.toLowerCase().split('\n');
    lines.forEach((line, index) => {
      if (words.some((word) => line.includes(word))) findings.push(`${shown}:${String(index + 1)}`);
    });
  }
  return { name: 'blocked-words', findings };
};

if (import.meta.main) {
  process.exitCode = await runCheckCli(checkBlockedWords, process.argv.slice(2), process.env, consoleLog);
}
