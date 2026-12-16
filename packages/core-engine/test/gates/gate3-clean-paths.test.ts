import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CoverageReader } from '@railhand/core-api';
import { runGates } from '../../src/gates/runner.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo, writeFiles } from './helpers.ts';

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

async function run(t: Parameters<typeof makeRepo>[0], repo: string, testResults: string[]): Promise<{ status: string; ran: number }> {
  const exec = new FakeExec();
  const input = await gateInput(t, repo, { gates: [3], profile: { commands: { fastTest: 'x' }, testResults } });
  const results = await runGates(input, gateDeps({ exec: exec.fn }));
  return { status: at(results, 0).status, ran: exec.calls.length };
}

test('TC-409 a profile path that is .git or under .git is an error and is not deleted', async (t) => {
  const repo = await makeRepo(t);
  for (const path of ['.git', '.git/hooks', './.git']) {
    const outcome = await run(t, repo, [path]);
    assert.deepEqual(outcome, { status: 'ERROR', ran: 0 }, path);
    assert.equal(await exists(join(repo, '.git/HEAD')), true, path);
  }
});

test('TC-409 a profile path with tracked files is an error and is not deleted', async (t) => {
  const repo = await makeRepo(t);
  assert.deepEqual(await run(t, repo, ['src']), { status: 'ERROR', ran: 0 });
  assert.deepEqual(await run(t, repo, ['src/A.kt']), { status: 'ERROR', ran: 0 });
  assert.equal(await exists(join(repo, 'src/A.kt')), true);
});

test('TC-409 an untracked result folder is still deleted before the run', async (t) => {
  const repo = await makeRepo(t);
  await writeFiles(repo, { 'target/reports/a.xml': '<old/>' });
  const outcome = await run(t, repo, ['target/reports']);
  assert.equal(outcome.ran, 1);
  assert.equal(await exists(join(repo, 'target/reports')), false);
});

test('TC-409 a symlinked coverage report pointing outside the checkout is not read', { skip: process.platform === 'win32' }, async (t) => {
  const repo = await makeRepo(t);
  const outside = await mkdtemp(join(tmpdir(), 'railhand-cov-out-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  const secretFile = join(outside, 'secret.xml');
  await writeFile(secretFile, '<secret/>');
  let readCalled = false;
  const reader: CoverageReader = {
    format: 'jacoco',
    read: () => {
      readCalled = true;
      return Promise.resolve({ files: [] });
    },
  };
  const exec = new FakeExec(async () => {
    await symlink(secretFile, join(repo, 'jacoco.xml'));
    return { exitCode: 0 };
  });
  const input = await gateInput(t, repo, { gates: [3], profile: { commands: { fastTest: 'x' }, coverageFormat: 'jacoco', coverageReport: 'jacoco.xml' } });
  const result = at(await runGates(input, gateDeps({ exec: exec.fn, coverage: [reader] })), 0);
  assert.equal(readCalled, false);
  assert.equal(result.checks.find((entry) => entry.id === 'coverage')?.status, 'NOT_VERIFIED');
});
