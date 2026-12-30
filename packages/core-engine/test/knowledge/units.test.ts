import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { OrchError } from '@railhand/core-api';
import { createKnowledgeUnits } from '../../src/knowledge/units.ts';
import type { UnitRunLike } from '../../src/knowledge/units.ts';
import { defaultCommandRunner } from '../../src/knowledge/profile-run.ts';
import type { UnitInput, UnitResult } from '../../src/runs/types.ts';

const CALL = { storyKey: 'TASK-0001', repository: 'demo', round: 2, sourceDir: '/checkout', variables: { currentFile: 'x' } };

function success(schema: string, result: unknown): UnitResult {
  return { ok: true, unitId: 'u', promptId: 'p', outputSchema: schema as 'knowledge-refresh', runDir: '/run', result, costUsd: 0, repaired: false, runs: 1 };
}

test('TC-501 the units call the four prompts with the checkout and the story folder', async () => {
  const seen: UnitInput[] = [];
  const runner: UnitRunLike = {
    run: (input) => {
      seen.push(input);
      const schema = { 'analyze-repository': 'repo-knowledge', 'update-best-practices': 'best-practices-update' }[input.promptId] ?? 'knowledge-refresh';
      return Promise.resolve(success(schema, { changed: false }));
    },
  };
  const units = createKnowledgeUnits(runner, { baseDirOf: (key) => `/work/stories/${key}` });
  await units.analyze(CALL);
  await units.refresh(CALL);
  await units.fixProfile({ ...CALL, profileEnv: { JAVA_HOME: '/jdk' }, contextFiles: [{ name: 'a.txt', content: 'a' }] });
  await units.updateBestPractices({ storyKey: CALL.storyKey, repository: CALL.repository, round: 1, variables: CALL.variables });
  assert.deepEqual(seen.map((input) => input.promptId), ['analyze-repository', 'refresh-knowledge', 'fix-profile', 'update-best-practices']);
  assert.equal(seen[0]?.checkout, '/checkout');
  assert.equal(seen[0].baseDir, '/work/stories/TASK-0001');
  assert.equal(seen[0].round, 2);
  assert.deepEqual(seen[2]?.profileEnv, { JAVA_HOME: '/jdk' });
  assert.equal(seen[3]?.checkout, undefined);
});

test('TC-509 a failed run and a thrown error give a message and no exception', async () => {
  const failing: UnitRunLike = {
    run: () =>
      Promise.resolve({ ok: false, unitId: 'u', promptId: 'p', runDir: '/run', error: new OrchError('agent', 'it stalled'), outcome: 'stalled', costUsd: 0, runs: 1 }),
  };
  const first = await createKnowledgeUnits(failing, { baseDirOf: () => '/b' }).refresh(CALL);
  assert.equal(first.ok, false);
  assert.match(first.message, /refresh-knowledge failed \(stalled\): it stalled/);
  const throwing: UnitRunLike = { run: () => Promise.reject(new Error('bad variable')) };
  const second = await createKnowledgeUnits(throwing, { baseDirOf: () => '/b' }).analyze(CALL);
  assert.match(second.ok ? '' : second.message, /could not run: bad variable/);
});

test('TC-504 the default command runner starts a program with an argument list and reports the exit code', async () => {
  const env = { PATH: process.env.PATH ?? '' };
  const ok = await defaultCommandRunner([process.execPath, '-e', 'console.log("out"); console.error("err")'], { cwd: process.cwd(), env, timeoutMs: 20_000 });
  assert.equal(ok.exitCode, 0);
  assert.match(ok.output, /out/);
  assert.match(ok.output, /err/);
  const bad = await defaultCommandRunner([process.execPath, '-e', 'process.exit(3)'], { cwd: process.cwd(), env, timeoutMs: 20_000 });
  assert.equal(bad.exitCode, 3);
  assert.equal(bad.timedOut, false);
});

test('TC-504 the default command runner looks for a program that starts with ./ in the folder of the command', async (t) => {
  const dir = await tempDir(t);
  const script = join(dir, 'tool.sh');
  await writeFile(script, '#!/bin/sh\necho "from $(basename "$PWD")"\n', { mode: 0o755 });
  if (process.platform === 'win32') return;
  const result = await defaultCommandRunner(['./tool.sh'], { cwd: dir, env: { PATH: process.env.PATH ?? '' }, timeoutMs: 20_000 });
  assert.equal(result.exitCode, 0);
  assert.match(result.output, /from railhand-test-/);
});

test('TC-501 the signal of a unit call reaches the unit runner', async () => {
  const seen: UnitInput[] = [];
  const runner: UnitRunLike = {
    run: (input) => {
      seen.push(input);
      return Promise.resolve(success('knowledge-refresh', { changed: false }));
    },
  };
  const units = createKnowledgeUnits(runner, { baseDirOf: (key) => `/work/stories/${key}` });
  const controller = new AbortController();
  await units.refresh({ ...CALL, signal: controller.signal });
  await units.refresh(CALL);
  assert.equal(seen[0]?.signal, controller.signal);
  assert.equal(seen[1]?.signal, undefined);
});

test('TC-504 the default command runner ends a running program when the signal aborts', async () => {
  const controller = new AbortController();
  const env = { PATH: process.env.PATH ?? '' };
  const started = Date.now();
  const run = defaultCommandRunner([process.execPath, '-e', 'setTimeout(() => undefined, 5000)'], { cwd: process.cwd(), env, timeoutMs: 20_000, signal: controller.signal });
  setTimeout(() => {
    controller.abort();
  }, 300);
  const result = await run;
  assert.notEqual(result.exitCode, 0);
  assert.equal(result.timedOut, false);
  assert.ok(Date.now() - started < 3000, 'the program was stopped, not waited for');
});

test('TC-504 the default command runner looks for a relative path without ./ in the folder of the command', { skip: process.platform === 'win32' && 'the test program is a shell script' }, async (t) => {
  const dir = await tempDir(t);
  await mkdir(join(dir, 'scripts'));
  await writeFile(join(dir, 'scripts', 'test.sh'), '#!/bin/sh\necho "from the checkout"\n', { mode: 0o755 });
  const result = await defaultCommandRunner(['scripts/test.sh'], { cwd: dir, env: { PATH: process.env.PATH ?? '' }, timeoutMs: 20_000 });
  assert.equal(result.exitCode, 0);
  assert.match(result.output, /from the checkout/);
});
