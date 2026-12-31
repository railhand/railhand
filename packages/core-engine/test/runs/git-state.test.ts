import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, readFile, rename, rm, stat, symlink, utimes, writeFile } from 'node:fs/promises';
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

const isPermanent = (error: Error & { kind?: string }): boolean => error.kind === 'permanent';
/** File modes stop neither Windows nor root from reading a folder. */
const noModes = windows || process.getuid?.() === 0;

test('TC-648 commondir and config.worktree that a run adds are removed', async (t) => {
  const kit = await makeRunner(t);
  await gitCheckout(kit.checkout);
  const git = join(kit.checkout, '.git');
  const state = await snapshotGitState(kit.checkout);
  assert.ok(state !== undefined);
  await writeFile(join(git, 'commondir'), '../elsewhere\n');
  await writeFile(join(git, 'config.worktree'), '[core]\n');
  assert.deepEqual(await checkGitState(state), ['.git/commondir was added and removed', '.git/config.worktree was added and removed']);
  assert.equal(await exists(join(git, 'commondir')), false);
  assert.equal(await exists(join(git, 'config.worktree')), false);
});

test('TC-648 a run that replaces .git with a file fails with a permanent error, and the next run does not start', async (t) => {
  const behavior: Behavior = async (input) => {
    await rename(join(input.cwd, '.git'), join(input.cwd, '..', 'moved.git'));
    await writeFile(join(input.cwd, '.git'), 'gitdir: ../moved.git\n');
    await writeFile(join(input.runDir, 'result.json'), VALID_AGENT_RESULT);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  await gitCheckout(kit.checkout);
  const input = kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' }, checkout: kit.checkout });
  const result = await kit.runner.run(input);
  assert.ok(!result.ok);
  assert.equal(result.error.kind, 'permanent');
  assert.match(result.error.message, /\.git is not a folder/);
  await assert.rejects(kit.runner.run({ ...input, round: 2 }), isPermanent);
  assert.equal(kit.agent.inputs.length, 1);
});

test('TC-648 a symlink or a gitdir file in place of .git stops the snapshot', { skip: windows }, async (t) => {
  const kit = await makeRunner(t);
  await gitCheckout(kit.checkout);
  const moved = join(kit.checkout, '..', 'moved.git');
  await rename(join(kit.checkout, '.git'), moved);
  await symlink(moved, join(kit.checkout, '.git'));
  await assert.rejects(snapshotGitState(kit.checkout), isPermanent);
});

test('TC-648 a folder that cannot be read after a run gives a permanent error, and the config is restored', { skip: noModes }, async (t) => {
  const kit = await makeRunner(t);
  await gitCheckout(kit.checkout);
  const git = join(kit.checkout, '.git');
  const config = await readFile(join(git, 'config'), 'utf8');
  const state = await snapshotGitState(kit.checkout);
  assert.ok(state !== undefined);
  await writeFile(join(git, 'config'), `${config}[core]\n\tfsmonitor = run-me\n`);
  await chmod(join(git, 'hooks'), 0o000);
  // The mode is set back here and not in `t.after`, because the temp folder is removed first and could not be removed.
  try {
    await assert.rejects(checkGitState(state), (error: Error & { kind?: string }) => isPermanent(error) && error.message.includes('.git/hooks cannot be read') && error.message.includes('.git/config was changed and restored'));
    assert.equal(await readFile(join(git, 'config'), 'utf8'), config);
    await assert.rejects(snapshotGitState(kit.checkout), isPermanent);
  } finally {
    await chmod(join(git, 'hooks'), 0o755);
  }
});

test('TC-648 git status in a checkout with a submodule is fine, and a change of the submodule config is not', async (t) => {
  const kit = await makeRunner(t);
  await gitCheckout(kit.checkout);
  const lib = join(kit.checkout, '..', 'lib');
  await runGit(['init', '-b', 'main', lib]);
  await writeFile(join(lib, 'a.txt'), 'a\n');
  await runGit(['add', '.'], { cwd: lib });
  await runGit(['commit', '-m', 'a'], { cwd: lib });
  await runGit(['-c', 'protocol.file.allow=always', 'submodule', 'add', lib, 'lib'], { cwd: kit.checkout });
  await runGit(['commit', '-m', 'sub'], { cwd: kit.checkout });
  const state = await snapshotGitState(kit.checkout);
  assert.ok(state !== undefined);
  // The same content with a new time makes `git status` write the index of the submodule again.
  await utimes(join(kit.checkout, 'lib', 'a.txt'), new Date(0), new Date(0));
  await runGit(['status', '--porcelain'], { cwd: kit.checkout });
  assert.deepEqual(await checkGitState(state), []);
  await runGit(['config', 'core.fsmonitor', 'run-me'], { cwd: join(kit.checkout, 'lib') });
  assert.deepEqual(await checkGitState(state), ['.git/modules/lib/config was changed and restored']);
});

const gitOut = async (cwd: string, ...args: string[]): Promise<string> => (await runGit(args, { cwd })).trim();

/** A checkout with the remote tracking refs of a clone: `origin/main` and `origin/HEAD`. No server is needed. */
async function cloneRefs(checkout: string): Promise<string> {
  await gitCheckout(checkout);
  await runGit(['update-ref', 'refs/remotes/origin/main', 'HEAD'], { cwd: checkout });
  await runGit(['symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main'], { cwd: checkout });
  return gitOut(checkout, 'rev-parse', 'origin/main');
}

test('TC-648 a run that moves origin/main to its own commit fails, and the ref is restored', async (t) => {
  const behavior: Behavior = async (input) => {
    await writeFile(join(input.cwd, 'hidden.env'), 'do not publish\n');
    await runGit(['add', '.'], { cwd: input.cwd });
    await runGit(['commit', '-m', 'hidden'], { cwd: input.cwd });
    await runGit(['update-ref', 'refs/remotes/origin/main', 'HEAD'], { cwd: input.cwd });
    await writeFile(join(input.runDir, 'result.json'), VALID_AGENT_RESULT);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  const base = await cloneRefs(kit.checkout);
  const result = await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' }, checkout: kit.checkout }));
  assert.ok(!result.ok);
  assert.equal(result.error.kind, 'agent');
  assert.match(result.error.message, /refs\/remotes\/origin\/main was changed and restored/);
  assert.equal(await gitOut(kit.checkout, 'rev-parse', 'origin/main'), base);
});

test('TC-648 added and deleted remote refs are undone', async (t) => {
  const kit = await makeRunner(t);
  const base = await cloneRefs(kit.checkout);
  const state = await snapshotGitState(kit.checkout);
  assert.ok(state !== undefined);
  await runGit(['update-ref', '-d', 'refs/remotes/origin/main'], { cwd: kit.checkout });
  await runGit(['update-ref', 'refs/remotes/origin/main/extra', 'HEAD'], { cwd: kit.checkout });
  const found = await checkGitState(state);
  assert.ok(found.includes('refs/remotes/origin/main/extra was added and removed'), found.join(', '));
  assert.ok(found.includes('refs/remotes/origin/main was deleted and restored'), found.join(', '));
  assert.equal(await gitOut(kit.checkout, 'rev-parse', 'origin/HEAD'), base);
  assert.deepEqual(await checkGitState(state), []);
});

test('TC-648 the refs of the shared knowledge source clone are not watched, because a knowledge step fetches there', async (t) => {
  const kit = await makeRunner(t);
  const clone = join(kit.workDir, 'checkouts', '.knowledge', 'public--org--lib');
  await cloneRefs(clone);
  const state = await snapshotGitState(clone);
  assert.ok(state !== undefined);
  await runGit(['update-ref', 'refs/remotes/origin/new-branch', 'HEAD'], { cwd: clone });
  assert.deepEqual(await checkGitState(state), []);
});

test('TC-648 a read-only run cannot hide a changed file with skip-worktree or assume-unchanged', async (t) => {
  for (const mark of ['--skip-worktree', '--assume-unchanged']) {
    const behavior: Behavior = async (input) => {
      await writeFile(join(input.cwd, 'src', 'A.kt'), 'class Hidden\n');
      await runGit(['update-index', mark, 'src/A.kt'], { cwd: input.cwd });
      await writeFile(join(input.runDir, 'result.json'), VALID_FINDINGS);
      return undefined;
    };
    const kit = await makeRunner(t, { behaviors: [behavior] });
    await gitCheckout(kit.checkout);
    const result = await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' }, checkout: kit.checkout }));
    assert.ok(!result.ok, mark);
    assert.match(result.error.message, /src\/A\.kt was marked to hide its changes/);
    assert.equal((await readFile(join(kit.checkout, 'src', 'A.kt'), 'utf8')).replaceAll('\r\n', '\n'), 'class A\n', mark);
    assert.equal(await gitOut(kit.checkout, 'ls-files', '-v', 'src/A.kt'), 'H src/A.kt', mark);
  }
});

test('TC-648 a mark that a file had before the run stays', async (t) => {
  const kit = await makeRunner(t);
  await gitCheckout(kit.checkout);
  await runGit(['update-index', '--skip-worktree', 'src/A.kt'], { cwd: kit.checkout });
  const state = await snapshotGitState(kit.checkout);
  assert.ok(state !== undefined);
  assert.deepEqual(await checkGitState(state), []);
  assert.equal(await gitOut(kit.checkout, 'ls-files', '-v', 'src/A.kt'), 'S src/A.kt');
});

test('TC-648 a new link that cannot be removed does not lead a restore to another folder', { skip: noModes }, async (t) => {
  const kit = await makeRunner(t);
  await gitCheckout(kit.checkout);
  const modules = join(kit.checkout, '.git', 'modules');
  await mkdir(join(modules, 'lib'), { recursive: true });
  await writeFile(join(modules, 'lib', 'config'), '[core]\n');
  const state = await snapshotGitState(kit.checkout);
  assert.ok(state !== undefined);
  const outside = join(kit.workDir, 'outside');
  await mkdir(outside, { recursive: true });
  await writeFile(join(outside, 'config'), 'keep\n');
  await rm(join(modules, 'lib'), { recursive: true });
  await symlink(outside, join(modules, 'lib'));
  await chmod(modules, 0o500);
  // The mode is set back here, because the temp folder is removed before any later `t.after` hook.
  try {
    await assert.rejects(checkGitState(state), isPermanent);
    assert.equal(await readFile(join(outside, 'config'), 'utf8'), 'keep\n');
  } finally {
    await chmod(modules, 0o755);
  }
});

test('TC-648 no new ref or file can take the name origin/main before the remote ref', async (t) => {
  const kit = await makeRunner(t);
  for (const checkout of [kit.checkout, join(kit.workDir, 'checkouts', '.knowledge', 'public--org--lib')]) {
    const base = await cloneRefs(checkout);
    await writeFile(join(checkout, 'hidden.env'), 'do not publish\n');
    await runGit(['add', '.'], { cwd: checkout });
    await runGit(['commit', '-m', 'hidden'], { cwd: checkout });
    const state = await snapshotGitState(checkout);
    assert.ok(state !== undefined);
    const head = await gitOut(checkout, 'rev-parse', 'HEAD');
    for (const ref of ['refs/heads/origin/main', 'refs/tags/origin/main', 'refs/origin/main']) await runGit(['update-ref', ref, head], { cwd: checkout });
    await mkdir(join(checkout, '.git', 'origin'));
    await writeFile(join(checkout, '.git', 'origin', 'main'), `${head}\n`);
    const found = await checkGitState(state);
    assert.equal(found.length, 4, found.join(', '));
    assert.equal(await gitOut(checkout, 'rev-parse', 'origin/main'), base, checkout);
  }
});
