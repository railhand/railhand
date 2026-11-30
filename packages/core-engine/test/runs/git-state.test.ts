import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '@railhand/core-testkit';
import { checkGitState, snapshotGitState } from '../../src/runs/git-state.ts';
import { makeRunner, VALID_AGENT_RESULT, VALID_FINDINGS } from './helpers.ts';
import type { Behavior } from './helpers.ts';

const windows = process.platform === 'win32';
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

async function gitCheckout(checkout: string): Promise<void> {
  await mkdir(join(checkout, 'src'), { recursive: true });
  await runGit(['init', '-b', 'main', checkout]);
  await writeFile(join(checkout, 'src', 'A.kt'), 'class A\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'first'], { cwd: checkout });
}

const EVIL_HOOK = '#!/bin/sh\necho "$GIT_CONFIG_VALUE_0" > hook-output.txt\n';

test('an edit-build run that writes a git hook and a config entry fails with kind agent, and both are restored', { skip: windows }, async (t) => {
  const behavior: Behavior = async (input) => {
    await writeFile(join(input.cwd, '.git', 'hooks', 'pre-commit'), EVIL_HOOK);
    await chmod(join(input.cwd, '.git', 'hooks', 'pre-commit'), 0o755);
    await runGit(['config', 'core.fsmonitor', 'touch fsmonitor-ran'], { cwd: input.cwd });
    await mkdir(join(input.cwd, '.git', 'info'), { recursive: true });
    await writeFile(join(input.cwd, '.git', 'info', 'attributes'), '* filter=evil\n');
    await writeFile(join(input.runDir, 'result.json'), VALID_AGENT_RESULT);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  await gitCheckout(kit.checkout);
  const configBefore = await readFile(join(kit.checkout, '.git', 'config'), 'utf8');
  const result = await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' }, checkout: kit.checkout }));
  assert.ok(!result.ok);
  assert.equal(result.error.kind, 'agent');
  assert.match(result.error.message, /\.git\/hooks\/pre-commit/);
  assert.match(result.error.message, /\.git\/config/);
  assert.match(result.error.message, /restored/);
  assert.equal(await exists(join(kit.checkout, '.git', 'hooks', 'pre-commit')), false);
  assert.equal(await exists(join(kit.checkout, '.git', 'info', 'attributes')), false);
  assert.equal(await readFile(join(kit.checkout, '.git', 'config'), 'utf8'), configBefore);
});

test('the git settings are restored also when the log of the run cannot be saved', { skip: windows }, async (t) => {
  const behavior: Behavior = async (input) => {
    await writeFile(join(input.cwd, '.git', 'hooks', 'pre-commit'), EVIL_HOOK);
    await writeFile(join(input.runDir, 'result.json'), VALID_AGENT_RESULT);
    return { logFile: input.runDir };
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  await gitCheckout(kit.checkout);
  await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' }, checkout: kit.checkout })).catch(() => undefined);
  assert.equal(await exists(join(kit.checkout, '.git', 'hooks', 'pre-commit')), false);
});

test('an edit-build run that only edits files and commits state in .git outside the protected paths is fine', async (t) => {
  const behavior: Behavior = async (input) => {
    await writeFile(join(input.cwd, 'src', 'A.kt'), 'class Edited\n');
    await runGit(['add', '.'], { cwd: input.cwd });
    await writeFile(join(input.runDir, 'result.json'), VALID_AGENT_RESULT);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  await gitCheckout(kit.checkout);
  const result = await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' }, checkout: kit.checkout }));
  assert.ok(result.ok);
});

test('a read-only run that writes a hook fails too', { skip: windows }, async (t) => {
  const behavior: Behavior = async (input) => {
    await writeFile(join(input.cwd, '.git', 'hooks', 'post-checkout'), EVIL_HOOK);
    await writeFile(join(input.runDir, 'result.json'), VALID_FINDINGS);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  await gitCheckout(kit.checkout);
  const result = await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' }, checkout: kit.checkout }));
  assert.ok(!result.ok);
  assert.equal(result.error.kind, 'agent');
  assert.equal(await exists(join(kit.checkout, '.git', 'hooks', 'post-checkout')), false);
});

test('snapshot and check: changed, added, removed and replaced files and links are found and restored', { skip: windows }, async (t) => {
  const kit = await makeRunner(t);
  await gitCheckout(kit.checkout);
  const git = join(kit.checkout, '.git');
  await writeFile(join(git, 'hooks', 'pre-push'), '#!/bin/sh\nexit 0\n');
  await chmod(join(git, 'hooks', 'pre-push'), 0o755);
  const state = await snapshotGitState(kit.checkout);
  assert.ok(state !== undefined);
  assert.deepEqual(await checkGitState(state), []);
  await writeFile(join(git, 'hooks', 'pre-push'), '#!/bin/sh\nevil\n');
  await rm(join(git, 'hooks', 'applypatch-msg.sample'));
  await symlink('/etc/passwd', join(git, 'hooks', 'link'));
  await mkdir(join(git, 'modules', 'sub'), { recursive: true });
  await writeFile(join(git, 'modules', 'sub', 'config'), '[core]\n');
  const found = await checkGitState(state);
  assert.ok(found.some((line) => line.includes('hooks/pre-push')));
  assert.ok(found.some((line) => line.includes('hooks/applypatch-msg.sample')));
  assert.ok(found.some((line) => line.includes('hooks/link')));
  assert.ok(found.some((line) => line.includes('modules/sub/config')));
  assert.equal(await readFile(join(git, 'hooks', 'pre-push'), 'utf8'), '#!/bin/sh\nexit 0\n');
  assert.equal(((await stat(join(git, 'hooks', 'pre-push'))).mode & 0o111) !== 0, true);
  assert.equal(await exists(join(git, 'hooks', 'applypatch-msg.sample')), true);
  assert.equal(await exists(join(git, 'hooks', 'link')), false);
  assert.equal(await exists(join(git, 'modules', 'sub', 'config')), false);
  assert.deepEqual(await checkGitState(state), []);
});

test('a checkout without a .git folder has no state', async (t) => {
  const kit = await makeRunner(t);
  await mkdir(kit.checkout, { recursive: true });
  assert.equal(await snapshotGitState(kit.checkout), undefined);
});
