import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { isOrchError } from '@railhand/core-api';
import { fixedClock, runGit, tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { GateAdapter } from '../../src/engine/gate-adapter.ts';
import { parseOverridePaths } from '../../src/engine/override-paths.ts';
import { FileProfileService } from '../../src/engine/profile-service.ts';
import type { CodeGateRequest } from '../../src/engine/services.ts';
import type { GateExec } from '../../src/gates/types.ts';
import type { UnitInput, UnitResult } from '../../src/runs/types.ts';
import { workPaths } from '../../src/work/layout.ts';
import { KEY } from '../builders.ts';
import { approveProfileIn } from './profile-helpers.ts';

const REPOSITORY = 'github:yourcompany/sample';
const folderOf = (): string => 'sample';

interface Rig {
  adapter: GateAdapter;
  workDir: string;
  checkout: string;
  commands: string[];
  reviews: UnitInput[];
}

async function put(dir: string, path: string, content: string): Promise<void> {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), content);
}

async function rig(t: TestContext, knowledge: Record<string, string>, changed: Record<string, string>, options: { failing?: string; onCommand?: (checkout: string, program: string) => Promise<void> } = {}): Promise<Rig> {
  const workDir = await tempDir(t);
  const dir = join(workPaths(workDir).repoDir('sample'), 'knowledge');
  for (const [name, text] of Object.entries(knowledge)) await put(dir, name, text);
  await approveProfileIn(dir);
  const checkout = join(workDir, 'checkout');
  await runGit(['init', '-b', 'main', checkout]);
  await put(checkout, 'README.md', 'base\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'first'], { cwd: checkout });
  await runGit(['checkout', '-b', 'feature'], { cwd: checkout });
  for (const [path, text] of Object.entries(changed)) await put(checkout, path, text);
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'second'], { cwd: checkout });
  const commands: string[] = [];
  const reviews: UnitInput[] = [];
  const exec: GateExec = async (program, args) => {
    commands.push([program, ...args].join(' '));
    await options.onCommand?.(checkout, program);
    return { exitCode: 0, stdout: '', stderr: '', timedOut: false };
  };
  const agents = {
    run(input: UnitInput): Promise<UnitResult> {
      reviews.push(input);
      if (input.promptId === options.failing) return Promise.reject(new Error('the plugin review crashed'));
      return Promise.resolve({ ok: true, unitId: 'u', promptId: input.promptId, outputSchema: 'findings', runDir: '', result: { findings: [], summary: 's' }, costUsd: 0, repaired: false, runs: 1 });
    },
  };
  const adapter = new GateAdapter({
    workDir,
    config: CoreConfigSchema.parse({ workDir }),
    exec,
    coverage: [],
    agents,
    clock: fixedClock('2026-10-28T10:00:00Z'),
    profiles: new FileProfileService(workDir, folderOf),
    mask: (text) => text,
    reviewChecks: [],
    baseEnv: { PATH: process.env.PATH ?? '' },
    folderOf,
  });
  return { adapter, workDir, checkout, commands, reviews };
}

function request(r: Rig, patch: Partial<CodeGateRequest> = {}): CodeGateRequest {
  return { gate: 'code', storyKey: KEY, storyKind: 'feature', partNumber: 1, round: 1, stage: 'fix', checkout: r.checkout, baseDir: r.workDir, baseRef: 'main', repository: REPOSITORY, autonomy: 'full', plan: { part: 1, touches: ['api/', 'core/', 'deploy/', 'docs/', 'pom.xml'], task: 'plan text' }, others: [], specPart: 'spec', repoKnowledge: 'k', ...patch };
}

const PROFILE = (extra = ''): string => `---\ncommands:\n  fastTest: mvn -pl {module} -am test\n${extra}---\n# Profile\n`;

test('Gate 5 fails for a path of overrides.md (front matter and section)', async (t) => {
  const overrides = '---\npaths: [deploy/]\n---\n# Overrides\n\n## Protected paths\n\n- `docs/frozen.md` do not change\n- ./legacy/**\n\n## Other\n\n- not/a/path\n';
  const r = await rig(t, { 'profile.md': PROFILE(), 'overrides.md': overrides }, { 'deploy/prod.yaml': 'a: 1\n', 'docs/frozen.md': 'x\n', 'api/A.kt': 'class A\n' });
  const gate5 = (await r.adapter.run(request(r))).find((report) => report.gate === 5);
  assert.equal(gate5?.status, 'FAILED');
  const { reason } = gate5;
  assert.match(reason, /deploy\/prod\.yaml is a path of overrides\.md/u);
  assert.match(reason, /docs\/frozen\.md is a path of overrides\.md/u);
  assert.doesNotMatch(reason, /api\/A\.kt/u);
});

test('without overrides.md the same change passes Gate 5', async (t) => {
  const r = await rig(t, { 'profile.md': PROFILE() }, { 'deploy/prod.yaml': 'a: 1\n' });
  assert.equal((await r.adapter.run(request(r))).find((report) => report.gate === 5)?.status, 'PASSED');
});

test('Gate 3 runs fastTest once for each changed module of the profile table', async (t) => {
  const r = await rig(t, { 'profile.md': PROFILE('modules: [api, core, services/billing]\n') }, { 'api/src/A.kt': 'class A\n', 'services/billing/B.kt': 'class B\n' });
  await r.adapter.run(request(r));
  assert.deepEqual(r.commands.filter((line) => line.startsWith('mvn')), ['mvn -pl api -am test', 'mvn -pl services/billing -am test']);
});

test('a file outside every module runs fullCheck, never the root module', async (t) => {
  const r = await rig(t, { 'profile.md': PROFILE('modules: [api, core]\n').replace('commands:\n', 'commands:\n  fullCheck: mvn clean verify\n') }, { 'api/A.kt': 'class A\n', 'pom.xml': '<project/>\n' });
  await r.adapter.run(request(r));
  assert.deepEqual(r.commands.filter((line) => line.startsWith('mvn')), ['mvn clean verify']);
});

test('with no module table and no fullCheck Gate 3 is NOT_VERIFIED and runs no test', async (t) => {
  const r = await rig(t, { 'profile.md': PROFILE() }, { 'api/A.kt': 'class A\n' });
  const gate3 = (await r.adapter.run(request(r))).find((report) => report.gate === 3);
  assert.equal(gate3?.status, 'NOT_VERIFIED');
  assert.deepEqual(r.commands.filter((line) => line.startsWith('mvn')), []);
});

test('parseOverridePaths reads the front matter list and the bullets below a Paths heading only', () => {
  const text = '---\npaths: [deploy/, "infra/**"]\n---\n# Overrides\n\n## Paths\n\n- `docs/frozen.md` do not change\n- ./legacy/**\n\n## Facts\n\n- JDK is 21\n';
  assert.deepEqual(parseOverridePaths(text), ['deploy/', 'infra/**', 'docs/frozen.md', 'legacy/**']);
  assert.deepEqual(parseOverridePaths('# Overrides\n\nThe JDK is 21.\n'), []);
  assert.deepEqual(parseOverridePaths(''), []);
});

test('TC-402 a missing checkout runs no gate and is a permanent error that names the folder', async (t) => {
  const r = await rig(t, { 'profile.md': PROFILE() }, { 'api/A.kt': 'class A\n' });
  const gone = join(r.workDir, 'gone');
  await assert.rejects(r.adapter.run(request(r, { checkout: gone })), (error: unknown) => {
    assert.ok(isOrchError(error));
    assert.equal(error.kind, 'permanent');
    assert.ok(error.message.includes(gone), error.message);
    return true;
  });
  assert.deepEqual(r.commands, []);
});

test('a file that the format command changed in an earlier round does not fail the touches check later', async (t) => {
  // The formatter changes a file outside of touches. In the second round it finds nothing to change there.
  const format = async (checkout: string, program: string): Promise<void> => {
    if (program === 'fmt') await put(checkout, 'README.md', 'formatted\n');
  };
  const r = await rig(t, { 'profile.md': PROFILE('  format: fmt --write\n') }, { 'api/A.kt': 'class A\n' }, { onCommand: format });
  const touches = async (stage: CodeGateRequest['stage']): Promise<string | undefined> => {
    const gate5 = (await r.adapter.run(request(r, { stage }))).find((report) => report.gate === 5);
    return gate5?.checks?.find((check) => check.id === 'touches')?.status;
  };
  assert.equal(await touches('fix'), 'PASSED');
  assert.equal(await touches('pre-pr'), 'PASSED');
  // The record is kept for the part, so a new adapter after a restart reads it too.
  assert.deepEqual(JSON.parse(await readFile(join(r.workDir, 'format-changed.json'), 'utf8')), { schemaVersion: 1, files: ['README.md'] });
});
