import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { REPO_ROOT } from '../lib/cli.ts';
import { listRepoFiles } from '../lib/files.ts';

// The engine adds best practices only when `technologies[].name` of `profile.md` is exactly a folder of the pack.
// A folder that a prompt does not name gets no rules, and nothing else reports it.

const PACK = 'packages/packs/best-practices';
const PROMPTS = ['analyze-repository', 'refresh-knowledge'];

/** The technology folders of the pack: the folders that have an `index.md`. */
async function technologies(): Promise<string[]> {
  const names: string[] = [];
  for (const entry of await readdir(join(REPO_ROOT, PACK), { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const files = await readdir(join(REPO_ROOT, PACK, entry.name));
    if (files.includes('index.md')) names.push(entry.name);
  }
  return names.sort();
}

test('TC-2105 the knowledge prompts name every technology folder of the best-practices pack', async () => {
  const folders = await technologies();
  assert.ok(folders.length > 0, 'the pack has technology folders');
  const files = await listRepoFiles(REPO_ROOT);
  for (const prompt of PROMPTS) {
    const path = files.find((file) => file.endsWith(`/prompts/knowledge/${prompt}.md`));
    assert.ok(path, `the prompt ${prompt} exists`);
    const text = await readFile(join(REPO_ROOT, path), 'utf8');
    assert.deepEqual(folders.filter((name) => !text.includes(`\`${name}\``)), [], `${prompt} does not name these folders`);
  }
});
