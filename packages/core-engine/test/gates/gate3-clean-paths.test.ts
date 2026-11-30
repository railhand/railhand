import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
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
