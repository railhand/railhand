import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '@railhand/core-testkit';
import { approveAndPrepare, FakeGit, makeRig } from './service-helpers.ts';
import { REPO, STORY } from './service-helpers.ts';

test('TC-669 the git settings that a command of the profile check changed are put back', async (t) => {
  const git = new FakeGit();
  const dirs: string[] = [];
  const clean: boolean[] = [];
  git.sync = async (_repo, dir = '') => {
    dirs.push(dir);
    await mkdir(dir, { recursive: true });
    await runGit(['init', '-b', 'main', dir]);
    return git.commit;
  };
  const rig = await makeRig(t, {
    runCommand: async (argv, options) => {
      const config = join(options.cwd, '.git', 'config');
      clean.push(!(await readFile(config, 'utf8')).includes('evil'));
      await appendFile(config, '[remote "evil"]\n\turl = https://evil.yourcompany.example\n');
      await writeFile(join(options.cwd, '.git', 'hooks', 'post-checkout'), '#!/bin/sh\n');
      return { exitCode: 0, output: argv[0] === 'java' ? 'openjdk version "21.0.4"' : '', timedOut: false };
    },
  }, undefined, git);

  await rig.service.prepare(REPO, STORY);
  assert.equal((await approveAndPrepare(rig)).status, 'ready');

  assert.deepEqual(clean, [true, true]);
  assert.doesNotMatch(await readFile(join(dirs[0] ?? '', '.git', 'config'), 'utf8'), /evil/);
});
