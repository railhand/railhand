import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { runGit, tempDir } from '@railhand/core-testkit';
import { createSourceGit } from '../../src/knowledge/source-git.ts';
import { createCheckout } from '../../src/work/checkouts.ts';

/** A repository with one LF file, and the env of a developer whose git writes CRLF on checkout, as on Windows. */
async function fixture(t: TestContext): Promise<{ root: string; source: string; env: Record<string, string> }> {
  const root = await tempDir(t);
  const source = join(root, 'source');
  await runGit(['init', '-b', 'main', source]);
  await writeFile(join(source, 'a.txt'), 'one\ntwo\n');
  await runGit(['add', '.'], { cwd: source });
  await runGit(['commit', '-m', 'first'], { cwd: source });
  const global = join(root, 'global.gitconfig');
  await writeFile(global, '[core]\n\tautocrlf = true\n');
  return { root, source, env: { GIT_CONFIG_GLOBAL: global, GIT_CONFIG_NOSYSTEM: '1' } };
}

async function assertOwnSettings(dir: string): Promise<void> {
  assert.equal(await readFile(join(dir, 'a.txt'), 'utf8'), 'one\ntwo\n');
  for (const [key, value] of [['core.autocrlf', 'false'], ['core.longpaths', 'true']]) {
    assert.equal((await runGit(['config', '--local', '--get', key ?? ''], { cwd: dir })).trim(), value);
  }
}

test('TC-864 a part checkout keeps the line endings of the repository and allows long paths', async (t) => {
  const { root, source, env } = await fixture(t);
  const { dir } = await createCheckout({ workDir: join(root, 'work'), subTaskKey: 'TASK-0001-01', sourceUrl: source, baseBranch: 'main', env });
  await assertOwnSettings(dir);
});

test('TC-864 the knowledge source clone has the same two settings', async (t) => {
  const { root, source, env } = await fixture(t);
  const dir = join(root, 'knowledge-source');
  await createSourceGit().sync({ name: 'lib', sourceUrl: source, defaultBranch: 'main', gitEnv: env }, dir);
  await assertOwnSettings(dir);
});
