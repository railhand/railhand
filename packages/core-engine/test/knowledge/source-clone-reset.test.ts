import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fixedClock, NULL_DEVICE, runGit, tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { approvalQuestionId, readApprovals } from '../../src/knowledge/approval.ts';
import { knowledgeDirOf, sourceDirOf } from '../../src/knowledge/kinds.ts';
import { KnowledgeService } from '../../src/knowledge/service.ts';
import { createSourceGit } from '../../src/knowledge/source-git.ts';
import type { PrepareResult, RepoRef } from '../../src/knowledge/types.ts';
import { createLogger } from '../../src/log/logger.ts';
import { Masker } from '../../src/log/mask.ts';
import { FakeUnits, MemoryProvider, STORY } from './service-helpers.ts';

const GIT_ENV = { GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1' };

const status = (dir: string): Promise<string> => runGit(['status', '--porcelain'], { cwd: dir });

/** A service with a real source clone of a small repository, and a `fullCheck` that changes a file and leaves a new one. */
async function setup(t: TestContext, exitCode: number, leftLock = false): Promise<{ units: FakeUnits; source: string; approveAndPrepare: () => Promise<PrepareResult> }> {
  const root = await tempDir(t);
  const local = join(root, 'local');
  await runGit(['init', '-b', 'main', local]);
  await writeFile(join(local, 'pom.xml'), '<project/>\n');
  await runGit(['add', '.'], { cwd: local });
  await runGit(['commit', '-m', 'first'], { cwd: local });
  const repo: RepoRef = { name: 'demo-service', sourceUrl: local, defaultBranch: 'main', gitEnv: GIT_ENV };
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const units = new FakeUnits();
  const service = new KnowledgeService(createSourceGit(), units, new MemoryProvider(), () => Promise.resolve({ clean: true }), clock, {
    workDir: root,
    cloneRoot: join(root, 'checkouts'),
    config: CoreConfigSchema.parse({}),
    logger: createLogger({ clock, masker: new Masker(), stdout: false }),
    baseEnv: {},
    runCommand: async (argv, options) => {
      if (argv[0] === 'java') return { exitCode: 0, output: 'openjdk version "21.0.4"', timedOut: false };
      await writeFile(join(options.cwd, 'pom.xml'), 'rewritten by the build\n');
      await writeFile(join(options.cwd, 'build.log'), 'not ignored\n');
      // A `git` call of the build that was killed leaves this file.
      if (leftLock) await writeFile(join(options.cwd, '.git', 'index.lock'), '');
      return { exitCode, output: 'BUILD', timedOut: false };
    },
  });
  const approveAndPrepare = async (): Promise<PrepareResult> => {
    await service.prepare(repo, STORY);
    const hash = (await readApprovals(knowledgeDirOf(root, repo.name))).pendingHash ?? '';
    await service.answer(repo, STORY, { round: 1, answers: [{ questionId: approvalQuestionId(hash), text: 'approve' }] }, STORY.owner);
    return service.prepare(repo, STORY);
  };
  return { units, source: sourceDirOf(join(root, 'checkouts'), repo.name), approveAndPrepare };
}

test('TC-541 the source clone is clean again after a passed fullCheck that wrote files, so later read-only runs can use it', async (t) => {
  const { source, approveAndPrepare } = await setup(t, 0);
  assert.equal((await approveAndPrepare()).status, 'ready');
  assert.equal(await status(source), '');
});

test('TC-541 fix-profile reads a clean source clone, although the failed fullCheck wrote files into it', async (t) => {
  const { units, source, approveAndPrepare } = await setup(t, 1);
  const seen: string[] = [];
  units.fixQueue = [async (call) => {
    seen.push(await status(call.sourceDir ?? ''));
    return { ok: false, message: 'no fix' };
  }];
  assert.equal((await approveAndPrepare()).status, 'blocked');
  assert.deepEqual(seen, ['']);
  assert.equal(await status(source), '');
});

test('TC-541 a git lock file that a profile command left does not stop the step, the clone is made again', async (t) => {
  const { source, approveAndPrepare } = await setup(t, 0, true);
  assert.equal((await approveAndPrepare()).status, 'ready');
  assert.equal(await status(source), '');
});
