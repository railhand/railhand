import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runCheckCli } from './lib/cli.ts';
import { readJsonObject, readWorkspaceDirs } from './lib/files.ts';
import { checkReadmeOutline } from './lib/readme-outline.ts';
import type { Check } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

const REQUIRED = ['README.md', 'AGENTS.md', 'LICENSE'];

async function readOrUndefined(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Fails when a workspace package has no `README.md`, `AGENTS.md` or `LICENSE` (NFR-09).
 * The LICENSE must be the Apache License 2.0. The finding names the package.
 * A non-empty `README.md` must have the six `##` sections of AC-N09.2 in order.
 * Each missing or misplaced section is one finding that names the package and the section.
 */
export const checkPackageDocs: Check = async (root) => {
  const findings: string[] = [];
  for (const dir of await readWorkspaceDirs(root)) {
    const manifest = await readJsonObject(join(root, dir, 'package.json'));
    const name = typeof manifest.name === 'string' ? manifest.name : dir;
    const label = `${name} (${dir})`;
    for (const file of REQUIRED) {
      const text = await readOrUndefined(join(root, dir, file));
      if (text === undefined) findings.push(`${label}: ${file} is missing`);
      else if (text.trim() === '') findings.push(`${label}: ${file} is empty`);
      else if (file === 'LICENSE' && !(text.includes('Apache License') && text.includes('Version 2.0'))) {
        findings.push(`${label}: LICENSE is not Apache License 2.0`);
      } else if (file === 'README.md') {
        for (const problem of checkReadmeOutline(text)) findings.push(`${label}: ${problem}`);
      }
    }
  }
  return { name: 'package-docs', findings };
};

if (import.meta.main) {
  process.exitCode = await runCheckCli(checkPackageDocs, process.argv.slice(2), process.env, consoleLog);
}
