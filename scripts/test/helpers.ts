import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';

/** Makes a temp folder with the given files and removes it after the test. */
export async function makeTree(t: TestContext, files: Record<string, string>): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'railhand-scripts-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const [name, content] of Object.entries(files)) {
    const file = join(root, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
  return root;
}

/** Makes a workspace package.json text for tests. */
export function pkg(fields: Record<string, unknown>): string {
  return JSON.stringify({ version: '0.1.0', license: 'Apache-2.0', ...fields }, null, 2);
}

/** Minimal text that the LICENSE check accepts. */
export const APACHE_TEXT = 'Apache License\nVersion 2.0, January 2004\n';

/** A package README with the six required sections (AC-N09.2). */
export const README_OUTLINE = [
  '# a',
  '',
  'One line summary.',
  '',
  '## Why this package exists',
  '## What it does',
  '## Install',
  '## Configure',
  '## Make changes',
  '## Check and build',
  '',
].join('\n');
