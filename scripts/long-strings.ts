import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runCheckCli } from './lib/cli.ts';
import { listRepoFiles } from './lib/files.ts';
import { findLongStrings } from './lib/ts-scan.ts';
import type { Check } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

const MAX_LENGTH = 400;

function isProductionSource(file: string): boolean {
  if (!file.startsWith('packages/') || !file.endsWith('.ts') || file.endsWith('.d.ts')) return false;
  if (file.endsWith('.test.ts')) return false;
  return !file.split('/').includes('test');
}

/**
 * Fails when a non-test `.ts` file in `packages/` has a string or template literal
 * of more than 400 characters (NFR-07). Prompt text belongs in the prompt pack.
 */
export const checkLongStrings: Check = async (root) => {
  const findings: string[] = [];
  for (const file of (await listRepoFiles(root)).filter(isProductionSource)) {
    const text = await readFile(join(root, file), 'utf8');
    for (const { line, length } of findLongStrings(text, MAX_LENGTH)) {
      findings.push(`${file}:${String(line)}: string literal of ${String(length)} characters (limit ${String(MAX_LENGTH)})`);
    }
  }
  return { name: 'long-strings', findings };
};

if (import.meta.main) {
  process.exitCode = await runCheckCli(checkLongStrings, process.argv.slice(2), process.env, consoleLog);
}
