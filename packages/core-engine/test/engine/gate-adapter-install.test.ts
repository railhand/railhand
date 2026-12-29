import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ExecOptions } from '@railhand/core-api';
import { fixedClock, runGit, tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { GateAdapter } from '../../src/engine/gate-adapter.ts';
import { FileProfileService } from '../../src/engine/profile-service.ts';
import type { CodeGateRequest } from '../../src/engine/services.ts';
import { workPaths } from '../../src/work/layout.ts';
import { KEY } from '../builders.ts';
import { approveProfileIn } from './profile-helpers.ts';

const REPOSITORY = 'github:yourcompany/sample';
const folderOf = (): string => 'sample';

interface Setup {
  adapter: GateAdapter;
  checkout: string;
  workDir: string;
  calls: { line: string; options: ExecOptions }[];
}

/** A gate adapter with a fake `exec`, a checkout with one commit and a profile with an install command. */
async function setup(t: TestContext, approved = true, output = ''): Promise<Setup> {
  const workDir = await tempDir(t);
  const dir = join(workPaths(workDir).repoDir(folderOf()), 'knowledge');
  await mkdir(join(dir, 'history'), { recursive: true });
  await writeFile(join(dir, 'profile.md'), '---\ncommands:\n  install: npm ci\n  lint: npm run lint\n---\n# Profile\n');
  if (approved) await approveProfileIn(dir);
  const checkout = join(workDir, 'checkout');
  await runGit(['init', '-b', 'main', checkout]);
  await writeFile(join(checkout, 'package.json'), '{}\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'first'], { cwd: checkout });
  const calls: Setup['calls'] = [];
  const adapter = new GateAdapter({
    workDir,
    config: CoreConfigSchema.parse({ workDir }),
    exec: (program, args, options = {}) => {
      calls.push({ line: [program, ...args].join(' '), options });
      const stopped = program === 'npm' && args[0] === 'ci' && options.signal?.aborted === true;
      const failed = output !== '' && program === 'npm' && args[0] === 'run';
      return Promise.resolve({ exitCode: stopped ? -1 : failed ? 1 : 0, stdout: failed ? output : '', stderr: '', timedOut: false });
    },
    coverage: [],
    agents: { run: () => Promise.reject(new Error('no agent run expected')) },
    clock: fixedClock('2026-10-28T10:00:00Z'),
    profiles: new FileProfileService(workDir, folderOf),
    mask: (text) => text.replaceAll('tok-3f9a1c7e5b2d8a4f', '***'),
    reviewChecks: [],
    baseEnv: { PATH: process.env.PATH ?? '' },
    folderOf,
  });
  return { adapter, checkout, workDir, calls };
}

function request(s: Setup, patch: Partial<CodeGateRequest> = {}): CodeGateRequest {
  return { gate: 'code', storyKey: KEY, storyKind: 'feature', partNumber: 1, stage: 'fix', round: 1, checkout: s.checkout, baseDir: s.workDir, baseRef: 'main', repository: REPOSITORY, autonomy: 'full', plan: { part: 1, touches: ['**'], task: 't' }, others: [], specPart: 's', repoKnowledge: 'k', ...patch };
}

const installs = (s: Setup): number => s.calls.filter((call) => call.line === 'npm ci').length;

test('TC-434 the checks of a review request and Gate 6 never run commands.install', async (t) => {
  const s = await setup(t);
  await s.adapter.runPullRequest({ storyKey: KEY, round: 1, checkout: s.checkout, baseDir: s.workDir, baseRef: 'main', repository: REPOSITORY });
  await s.adapter.run(request(s, { stage: 'review' })).catch(() => undefined);
  assert.equal(installs(s), 0);
});

test('TC-434 the install before an agent runs only an approved command', async (t) => {
  const s = await setup(t, false);
  assert.equal(await s.adapter.install({ repository: REPOSITORY, checkout: s.checkout }), undefined);
  assert.equal(s.calls.length, 0);
});

test('TC-435 the install before an agent saves the state, so the gates do not run it again', async (t) => {
  const s = await setup(t);
  assert.equal(await s.adapter.install({ repository: REPOSITORY, checkout: s.checkout }), undefined);
  await s.adapter.run(request(s));
  assert.equal(installs(s), 1);
});

test('TC-436 a stop reaches commands.install of the gates and of the install before an agent', async (t) => {
  const s = await setup(t);
  const controller = new AbortController();
  controller.abort();
  const reports = await s.adapter.run(request(s, { signal: controller.signal }));
  assert.equal(reports[0]?.status, 'ERROR');
  assert.match((await s.adapter.install({ repository: REPOSITORY, checkout: s.checkout, signal: controller.signal })) ?? '', /stopped/);
  assert.deepEqual(s.calls.map((call) => [call.line, call.options.signal === controller.signal]), [['npm ci', true], ['npm ci', true]]);
});

test('TC-868 the gate adapter masks the output of a failed command before it makes the report', async (t) => {
  const s = await setup(t, true, 'error: request with tok-3f9a1c7e5b2d8a4f was refused\n');
  const reports = await s.adapter.run(request(s));
  assert.equal(reports[0]?.excerpt, 'error: request with *** was refused');
});
