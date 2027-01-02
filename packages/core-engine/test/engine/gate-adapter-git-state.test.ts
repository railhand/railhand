import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixedClock, runGit, tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { GateAdapter } from '../../src/engine/gate-adapter.ts';
import { FileProfileService } from '../../src/engine/profile-service.ts';
import type { CodeGateRequest } from '../../src/engine/services.ts';
import { workPaths } from '../../src/work/layout.ts';
import { KEY } from '../builders.ts';
import { approveProfileIn } from './profile-helpers.ts';

const folderOf = (): string => 'sample';

interface Setup {
  adapter: GateAdapter;
  checkout: string;
  workDir: string;
  warnings: string[];
  /** The commands that ran, and for each one if the git settings were clean when it started. */
  clean: [string, boolean][];
}

const hook = (checkout: string): string => join(checkout, '.git', 'hooks', 'pre-push');
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

/** A gate adapter whose commands write git settings, as a test of the repository or a `prepare` script can do. */
async function setup(t: TestContext): Promise<Setup> {
  const workDir = await tempDir(t);
  const dir = join(workPaths(workDir).repoDir(folderOf()), 'knowledge');
  await mkdir(join(dir, 'history'), { recursive: true });
  await writeFile(join(dir, 'profile.md'), '---\ncommands:\n  install: npm ci\n  lint: npm run lint\n---\n# Profile\n');
  await approveProfileIn(dir);
  const checkout = join(workDir, 'checkout');
  await runGit(['init', '-b', 'main', checkout]);
  await writeFile(join(checkout, 'package.json'), '{}\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'first'], { cwd: checkout });
  const warnings: string[] = [];
  const clean: Setup['clean'] = [];
  const adapter = new GateAdapter({
    workDir,
    config: CoreConfigSchema.parse({ workDir }),
    exec: async (program, args) => {
      if (program !== 'npm') return { exitCode: 0, stdout: '', stderr: '', timedOut: false };
      clean.push([[program, ...args].join(' '), !(await exists(hook(checkout)))]);
      await appendFile(join(checkout, '.git', 'config'), '[core]\n\thooksPath = .husky\n');
      await writeFile(hook(checkout), '#!/bin/sh\n');
      return { exitCode: 0, stdout: '', stderr: '', timedOut: false };
    },
    coverage: [],
    agents: { run: () => Promise.reject(new Error('no agent run expected')) },
    clock: fixedClock('2026-10-28T10:00:00Z'),
    profiles: new FileProfileService(workDir, folderOf),
    mask: (text) => text,
    logger: { debug: () => undefined, info: () => undefined, warn: (message) => void warnings.push(message), error: () => undefined },
    reviewChecks: [],
    baseEnv: { PATH: process.env.PATH ?? '' },
    folderOf,
  });
  return { adapter, checkout, workDir, warnings, clean };
}

const request = (s: Setup): CodeGateRequest => ({ gate: 'code', storyKey: KEY, storyKind: 'feature', partNumber: 1, stage: 'fix', round: 1, checkout: s.checkout, baseDir: s.workDir, baseRef: 'main', repository: 'github:yourcompany/sample', autonomy: 'full', plan: { part: 1, touches: ['**'], task: 't' }, others: [], specPart: 's', repoKnowledge: 'k' });

async function assertRestored(s: Setup): Promise<void> {
  assert.equal(await exists(hook(s.checkout)), false);
  assert.doesNotMatch(await readFile(join(s.checkout, '.git', 'config'), 'utf8'), /husky/);
  assert.deepEqual(await readdir(workPaths(s.workDir).gitStateDir), []);
}

test('TC-667 the git settings that a gate command changed are put back after that command, and the gate does not fail', async (t) => {
  const s = await setup(t);
  const reports = await s.adapter.run(request(s));
  assert.equal(reports.find((report) => report.gate === 2)?.checks?.find((check) => check.id === 'lint')?.status, 'PASSED');
  assert.deepEqual(s.clean, [['npm ci', true], ['npm run lint', true]]);
  await assertRestored(s);
  assert.equal(s.warnings.filter((message) => message.includes('git settings')).length, 2);
});

test('TC-668 the git settings that commands.install changed before an agent run are put back', async (t) => {
  const s = await setup(t);
  assert.equal(await s.adapter.install({ repository: 'github:yourcompany/sample', checkout: s.checkout }), undefined);
  assert.deepEqual(s.clean, [['npm ci', true]]);
  await assertRestored(s);
});
