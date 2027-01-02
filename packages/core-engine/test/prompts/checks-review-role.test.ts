import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { isOrchError } from '@railhand/core-api';
import { tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { bootPrompts } from '../../src/engine/boot.ts';
import { basePackFiles, makeStore, PACK, promptFile } from './helpers.ts';
import type { TestStore } from './helpers.ts';

const PLUGIN = '@yourcompany/review-pack';

const prompt = (role: string): string => promptFile('review-kotlin', { role, schema: 'findings', variables: ['diff'], body: '{{diff}}' });

/** A content pack with one review check. Its prompt has the role `quality-engineer`. */
function reviewPlugin(checkRole: string) {
  const check = { id: 'kotlin', description: 'Checks Kotlin rules', prompt: 'review-kotlin', role: checkRole };
  const manifest = { kind: 'content-pack', coreApi: 1, provides: { prompts: ['review-kotlin'], reviewChecks: [check] } };
  return { name: PLUGIN, manifest, files: { 'prompts/review-kotlin.md': prompt('quality-engineer') } };
}

/**
 * Runs the prompt check of the engine start and gives its lines about review checks. The small test pack has not all core
 * prompts, so the start fails for other reasons too. `readOnly` skips the skill copy, which needs `gitleaks`.
 */
async function reviewErrorsOfStart(t: TestContext, { registry, overrideDir }: TestStore): Promise<string[]> {
  const config = CoreConfigSchema.parse({ prompts: { pack: PACK, overrideDir } });
  const failure: unknown = await bootPrompts(registry, config, await tempDir(t), {}, undefined, true).then(
    () => assert.fail('the start must fail'),
    (error: unknown) => error,
  );
  assert.ok(isOrchError(failure));
  assert.equal(failure.details?.exitCode, 2);
  return (failure.details.errors as string[]).filter((line) => line.includes('review check'));
}

test('TC-468 a review check with another role in the manifest than in its prompt is a start error with exit code 2', async (t) => {
  const store = await makeStore(t, basePackFiles(), {}, [reviewPlugin('architect')]);
  const [line, ...others] = await reviewErrorsOfStart(t, store);
  assert.deepEqual(others, []);
  assert.match(line ?? '', /review check kotlin of the plugin @yourcompany\/review-pack has the role architect in its manifest/);
  assert.match(line ?? '', /its prompt review-kotlin \(.*review-kotlin\.md\) has the role quality-engineer/);
});

test('TC-468 a review check with the same role in the manifest and in its prompt is fine', async (t) => {
  const store = await makeStore(t, basePackFiles(), {}, [reviewPlugin('quality-engineer')]);
  assert.deepEqual(await reviewErrorsOfStart(t, store), []);
});

test('TC-469 an override prompt with another role for a review check is a start error that names the override file', async (t) => {
  const store = await makeStore(t, basePackFiles(), { prompts: { 'review-kotlin.md': prompt('architect') } }, [reviewPlugin('quality-engineer')]);
  const [line, ...others] = await reviewErrorsOfStart(t, store);
  assert.deepEqual(others, []);
  assert.match(line ?? '', /has the role quality-engineer in its manifest/);
  assert.ok(line?.includes(`(${store.store.fileOf('prompt', 'review-kotlin') ?? ''}) has the role architect`), line);
  assert.ok(line?.includes(store.overrideDir), line);
});

test('TC-469 an override prompt that keeps the role of a review check is fine', async (t) => {
  const store = await makeStore(t, basePackFiles(), { prompts: { 'review-kotlin.md': prompt('quality-engineer') } }, [reviewPlugin('quality-engineer')]);
  assert.deepEqual(await reviewErrorsOfStart(t, store), []);
});
