import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { join } from 'node:path';
import { runGit, tempDir } from '@railhand/core-testkit';
import { exec } from '../../src/platform/exec.ts';
import { prependPath, snapshotEnv } from '../../src/runs/sandbox.ts';
import { findRealGit, writeWrappers } from '../../src/runs/wrappers.ts';

const windows = process.platform === 'win32';
const IDENTITY = { GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@yourcompany.example', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@yourcompany.example' };

async function setup(t: Parameters<typeof tempDir>[0]): Promise<{ repo: string; env: Record<string, string> }> {
  const root = await tempDir(t);
  const bin = join(root, 'bin');
  const repo = join(root, 'repo');
  await runGit(['init', '-b', 'main', repo]);
  await writeFile(join(repo, 'a.txt'), 'one\n');
  await runGit(['add', '.'], { cwd: repo });
  const base = snapshotEnv(process.env);
  const realGit = await findRealGit(base);
  assert.ok(realGit !== undefined, 'git must be on PATH');
  await writeWrappers(bin, process.platform, realGit);
  return { repo, env: { ...prependPath(base, bin), GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: '1', ...IDENTITY } };
}

async function commits(repo: string): Promise<string> {
  return (await runGit(['log', '--oneline'], { cwd: repo }).catch(() => '')).trim();
}

test('TC-618 an alias for commit does not pass the wrapper: -c, --config-env, the environment and .git/config', { skip: windows }, async (t) => {
  const { repo, env } = await setup(t);
  const attempts: { args: string[]; env?: Record<string, string> }[] = [
    { args: ['-c', 'alias.ci=commit', 'ci', '-m', 'x'] },
    { args: ['-C', repo, '-c', 'alias.ci=commit', 'ci', '-m', 'x'] },
    { args: ['--config-env=alias.ci=CI_ALIAS', 'ci', '-m', 'x'], env: { CI_ALIAS: 'commit' } },
    { args: ['--exec-path=/tmp/evil', 'status'] },
    { args: ['--attr-source', 'HEAD', 'commit', '-m', 'x'] },
    { args: ['--unknown-option', 'status'] },
    { args: ['ci', '-m', 'x'], env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'alias.ci', GIT_CONFIG_VALUE_0: 'commit' } },
    { args: ['ci', '-m', 'x'], env: { GIT_CONFIG_PARAMETERS: "'alias.ci=commit'" } },
  ];
  for (const attempt of attempts) {
    const result = await exec('git', attempt.args, { cwd: repo, env: { ...env, ...attempt.env } });
    assert.notEqual(result.exitCode, 0, attempt.args.join(' '));
  }
  assert.equal(await commits(repo), '');
});

test('TC-618 an alias in .git/config for commit, a shell alias and an alias for a long name are refused', { skip: windows }, async (t) => {
  const { repo, env } = await setup(t);
  await runGit(['config', 'alias.ci', 'commit'], { cwd: repo });
  await runGit(['config', 'alias.save-all', 'commit -a'], { cwd: repo });
  await runGit(['config', 'alias.sh', '!git commit -m x'], { cwd: repo });
  for (const args of [['ci', '-m', 'x'], ['save-all', '-m', 'x'], ['-C', repo, 'ci', '-m', 'x'], ['sh']]) {
    const result = await exec('git', args, { cwd: repo, env });
    assert.notEqual(result.exitCode, 0, args.join(' '));
  }
  assert.equal(await commits(repo), '');
});

test('TC-618 the other git commands still pass the wrapper, and a harmless alias is refused too', { skip: windows }, async (t) => {
  const { repo, env } = await setup(t);
  const status = await exec('git', ['status', '--short'], { cwd: repo, env });
  assert.equal(status.exitCode, 0);
  assert.match(status.stdout, /a\.txt/);
  const nested = await exec('git', ['-C', repo, '--no-pager', 'diff', '--cached', '--stat'], { env });
  assert.equal(nested.exitCode, 0);
  assert.match(nested.stdout, /a\.txt/);
  const version = await exec('git', ['--version'], { cwd: repo, env });
  assert.equal(version.exitCode, 0);
  await runGit(['config', 'alias.st', 'status -s'], { cwd: repo });
  const alias = await exec('git', ['st'], { cwd: repo, env });
  assert.notEqual(alias.exitCode, 0);
  const unknown = await exec('git', ['no-such-command'], { cwd: repo, env });
  assert.notEqual(unknown.exitCode, 0);
});
