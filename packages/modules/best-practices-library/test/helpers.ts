import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import type { TestContext } from 'node:test';

/** The text of a library file with a front matter and rule blocks. */
export function libraryFile(updated: string, body: string): string {
  return `---\nupdated: ${updated}\ntechnology: kotlin\n---\n# Rules\n\n${body}\n## Change log\n- ${updated} first version\n`;
}

export const COMMON_BODY = [
  '### BP-KOTLIN-001 Use val by default',
  'Declare variables with `val`.',
  'Good: `val a = 1`',
  '',
  '### BP-KOTLIN-003 Prefer data classes',
  'Use `data class` for plain values.',
  '```kotlin',
  '### not a rule heading inside code',
  '```',
  '',
  '### BP-KOTLIN-005 Avoid !!',
  'Do not use the not-null operator.',
  '',
].join('\n');

/** Writes files (relative path to content) below a folder. */
export async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, content, 'utf8');
  }
}

/** A fixture pack as in TC-1401: `kotlin/index.md`, `kotlin/common.md`, `kotlin/2.2.md`, and ignored files. */
export async function makePack(t: TestContext): Promise<string> {
  const root = await tempDir(t);
  await writeTree(root, {
    'kotlin/index.md': libraryFile('2026-10-01', ''),
    'kotlin/common.md': libraryFile('2026-10-02', COMMON_BODY),
    'kotlin/2.2.md': libraryFile('2026-10-03', '### BP-KOTLIN-2.2-001 Use context parameters\nText.\n'),
    'kotlin/notes.txt': 'not a markdown file',
    'history/kotlin-old.md': libraryFile('2025-01-01', ''),
    'docs/overview.md': '# A page about the pack, not a technology\n',
    'java/index.md': '# no front matter\n',
    'java/broken.md': '---\nupdated: [unclosed\n---\ntext\n',
    'README.md': 'a file at the top level is ignored\n',
  });
  return root;
}
