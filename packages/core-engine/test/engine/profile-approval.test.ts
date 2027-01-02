import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import { fixedClock, runGit, tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { GateAdapter } from '../../src/engine/gate-adapter.ts';
import { FileProfileService } from '../../src/engine/profile-service.ts';
import { writeApprovals } from '../../src/knowledge/approval.ts';
import { KnowledgeStore } from '../../src/knowledge/files.ts';
import { renderDocument } from '../../src/knowledge/frontmatter.ts';
import { readPinnedKnowledge } from '../../src/knowledge/pinned.ts';
import { approvalHash, readProfile } from '../../src/knowledge/profile.ts';
import { workPaths } from '../../src/work/layout.ts';
import { KEY } from '../builders.ts';
import { approveProfileIn } from './profile-helpers.ts';

const REPOSITORY = 'github:yourcompany/sample';
const folderOf = (repository: string): string => repository.split('/').at(-1) ?? repository;

function profileOf(format: string): string {
  return `---\ncommands:\n  format: ${format}\n  lint: ""\n---\n# Profile\n`;
}

async function knowledgeDir(workDir: string): Promise<string> {
  const dir = join(workPaths(workDir).repoDir(folderOf(REPOSITORY)), 'knowledge');
  await mkdir(join(dir, 'history'), { recursive: true });
  return dir;
}

async function approve(dir: string, text: string): Promise<void> {
  const read = readProfile(text);
  assert.ok(read.ok);
  await writeApprovals(dir, { schemaVersion: 1, round: 1, approved: { hash: approvalHash(read.profile), user: 'jdoe', time: '2026-10-28T10:00:00Z' } });
}

test('the helper approves the profile.md of a folder', async (t) => {
  const workDir = await tempDir(t);
  const dir = await knowledgeDir(workDir);
  await writeFile(join(dir, 'profile.md'), profileOf('mvn -B verify'));
  await approveProfileIn(dir);
  assert.equal((await new FileProfileService(workDir, folderOf).approvedFacts(REPOSITORY)).gate.commands.format, 'mvn -B verify');
});

test('TC-524 the profile service refuses commands that nobody approved', async (t) => {
  const workDir = await tempDir(t);
  const dir = await knowledgeDir(workDir);
  const service = new FileProfileService(workDir, folderOf);
  assert.deepEqual((await service.approvedFacts(REPOSITORY)).gate.commands, {});
  await writeFile(join(dir, 'profile.md'), profileOf('mvn deploy'));
  await assert.rejects(service.approvedFacts(REPOSITORY), (error: unknown) => error instanceof OrchError && error.kind === 'permanent' && error.message.includes('not approved'));
  await approve(dir, profileOf('mvn deploy'));
  assert.equal((await service.approvedFacts(REPOSITORY)).gate.commands.format, 'mvn deploy');
});

test('TC-524 a profile that changed after the approval is refused, the approved copy in history is used', async (t) => {
  const workDir = await tempDir(t);
  const dir = await knowledgeDir(workDir);
  const service = new FileProfileService(workDir, folderOf);
  await approve(dir, profileOf('mvn -B verify'));
  await writeFile(join(dir, 'profile.md'), profileOf('mvn deploy'));
  await assert.rejects(service.approvedFacts(REPOSITORY), /not approved/);
  await writeFile(join(dir, 'history', 'profile-2026-10-20T10-00-00Z.md'), profileOf('mvn -B verify'));
  assert.equal((await service.approvedFacts(REPOSITORY)).gate.commands.format, 'mvn -B verify');
});

interface AdapterEnv {
  baseEnv?: Record<string, string>;
  buildCredentials?: readonly string[];
  envs?: (Record<string, string> | undefined)[];
}

async function adapterWith(t: Parameters<typeof tempDir>[0], calls: { program: string; args: string[] }[], extra: AdapterEnv = {}): Promise<{ adapter: GateAdapter; workDir: string }> {
  const workDir = await tempDir(t);
  const adapter = new GateAdapter({
    workDir,
    config: CoreConfigSchema.parse({ workDir }),
    exec: (program, args, options) => {
      calls.push({ program, args });
      extra.envs?.push(options?.env);
      return Promise.resolve({ exitCode: 0, stdout: '', stderr: '', timedOut: false });
    },
    coverage: [],
    agents: { run: () => Promise.reject(new Error('no agent run expected')) },
    clock: fixedClock('2026-10-28T10:00:00Z'),
    profiles: new FileProfileService(workDir, folderOf),
    mask: (text) => text,
    reviewChecks: [],
    baseEnv: extra.baseEnv ?? { PATH: process.env.PATH ?? '' },
    ...(extra.buildCredentials === undefined ? {} : { buildCredentials: extra.buildCredentials }),
    folderOf,
  });
  return { adapter, workDir };
}

async function checkoutOf(workDir: string): Promise<string> {
  const checkout = join(workDir, 'checkout');
  await runGit(['init', '-b', 'main', checkout]);
  await writeFile(join(checkout, 'a.txt'), 'one\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'first'], { cwd: checkout });
  await runGit(['checkout', '-b', 'feature'], { cwd: checkout });
  await writeFile(join(checkout, 'b.txt'), 'two\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'second'], { cwd: checkout });
  return checkout;
}

function requestOf(checkout: string, workDir: string) {
  return { gate: 'code' as const, storyKey: KEY, storyKind: 'feature' as const, partNumber: 1, stage: 'fix' as const, round: 1, checkout, baseDir: workDir, baseRef: 'main', repository: REPOSITORY, autonomy: 'full' as const, plan: { part: 1, touches: ['b.txt'], task: 't' }, others: [], specPart: 's', repoKnowledge: 'k' };
}

test('TC-524 the code gates run no command of a profile that is not approved', async (t) => {
  const calls: { program: string; args: string[] }[] = [];
  const { adapter, workDir } = await adapterWith(t, calls);
  const dir = await knowledgeDir(workDir);
  await writeFile(join(dir, 'profile.md'), profileOf('mvn deploy'));
  const checkout = await checkoutOf(workDir);
  await assert.rejects(adapter.run(requestOf(checkout, workDir)), /not approved/);
  assert.equal(calls.some((call) => call.program === 'mvn'), false);
});

test('TC-512 the gate runs the approved argument list, a quoted word with a space stays one argument', async (t) => {
  const calls: { program: string; args: string[] }[] = [];
  const { adapter, workDir } = await adapterWith(t, calls);
  const dir = await knowledgeDir(workDir);
  const text = `---\ncommands:\n  format: ["mvn", "-Dname=a b", "it's"]\n  lint: "tool --opt \\"x y\\" 'p q'"\n---\n# Profile\n`;
  await writeFile(join(dir, 'profile.md'), text);
  await approve(dir, text);
  const checkout = await checkoutOf(workDir);
  await adapter.run(requestOf(checkout, workDir));
  assert.deepEqual(calls.find((call) => call.program === 'mvn')?.args, ['-Dname=a b', "it's"]);
  assert.deepEqual(calls.find((call) => call.program === 'tool')?.args, ['--opt', 'x y', "'p", "q'"]);
});

test('TC-606 the profile env reaches the agent: an empty value takes the current value, an unapproved profile gives no env', async (t) => {
  const workDir = await tempDir(t);
  const dir = await knowledgeDir(workDir);
  const service = new FileProfileService(workDir, folderOf, { JAVA_HOME: '/opt/jdk21', OTHER: 'x' });
  const text = `---\ncommands:\n  format: mvn -B verify\nenv:\n  JAVA_HOME: ""\n  MAVEN_OPTS: "-Xmx1g"\n  MISSING: ""\n---\n# Profile\n`;
  await writeFile(join(dir, 'profile.md'), text);
  assert.deepEqual(await service.env(REPOSITORY), {});
  await approve(dir, text);
  assert.deepEqual(await service.env(REPOSITORY), { JAVA_HOME: '/opt/jdk21', MAVEN_OPTS: '-Xmx1g' });
  assert.deepEqual((await service.approvedFacts(REPOSITORY)).env, { JAVA_HOME: '/opt/jdk21', MAVEN_OPTS: '-Xmx1g' });
});

test('TC-606 a mixed case Gradle build credential reaches the gate commands, an RAILHAND_ name and other names do not', async (t) => {
  const calls: { program: string; args: string[] }[] = [];
  const envs: (Record<string, string> | undefined)[] = [];
  const baseEnv = { PATH: '/usr/bin', ORG_GRADLE_PROJECT_nexus_user: 'u1', ORG_GRADLE_PROJECT_nexus_password: 'p1', RAILHAND_NEXUS: 'x', OTHER: 'y' };
  const buildCredentials = ['ORG_GRADLE_PROJECT_nexus_user', 'ORG_GRADLE_PROJECT_nexus_password', 'RAILHAND_NEXUS'];
  const { adapter, workDir } = await adapterWith(t, calls, { baseEnv, buildCredentials, envs });
  const dir = await knowledgeDir(workDir);
  const text = profileOf('mvn -B verify');
  await writeFile(join(dir, 'profile.md'), text);
  await approve(dir, text);
  await adapter.run(requestOf(await checkoutOf(workDir), workDir));
  const env = envs[calls.findIndex((call) => call.program === 'mvn')];
  assert.deepEqual(env, { PATH: '/usr/bin', ORG_GRADLE_PROJECT_nexus_user: 'u1', ORG_GRADLE_PROJECT_nexus_password: 'p1' });
});

const RUNS_NOTHING_WITH_ENV = `---\ncommands: {}\nenv:\n  NODE_OPTIONS: "--require=./from-an-unapproved-profile.js"\n---\n# Profile\n`;

test('a changed profile that runs nothing does not replace the approved copy, and its env is not given', async (t) => {
  const workDir = await tempDir(t);
  const dir = await knowledgeDir(workDir);
  const service = new FileProfileService(workDir, folderOf);
  await approve(dir, profileOf('mvn -B verify'));
  await writeFile(join(dir, 'history', 'profile-2026-10-20T10-00-00Z.md'), profileOf('mvn -B verify'));
  for (const changed of [RUNS_NOTHING_WITH_ENV, '---\ncommands: {}\n---\n# Profile\n']) {
    await writeFile(join(dir, 'profile.md'), changed);
    assert.equal((await service.approvedFacts(REPOSITORY)).gate.commands.format, 'mvn -B verify');
    assert.deepEqual(await service.env(REPOSITORY), {});
  }
});

test('a profile that runs nothing but sets env needs an approval before its env is given', async (t) => {
  const workDir = await tempDir(t);
  const dir = await knowledgeDir(workDir);
  const service = new FileProfileService(workDir, folderOf);
  await writeFile(join(dir, 'profile.md'), RUNS_NOTHING_WITH_ENV);
  assert.deepEqual(await service.env(REPOSITORY), {});
  await approve(dir, RUNS_NOTHING_WITH_ENV);
  assert.deepEqual(await service.env(REPOSITORY), { NODE_OPTIONS: '--require=./from-an-unapproved-profile.js' });
});

const T1 = '2026-10-01T10:00:00Z';
const T2 = '2026-10-20T10:00:00Z';
const T3 = '2026-10-25T10:00:00Z';

/** Saves a new version of `profile.md` as a refresh does: the old file goes to `history/`, then the new one replaces it. */
async function saveProfile(dir: string, updated: string, data: Record<string, unknown>): Promise<void> {
  const store = new KnowledgeStore(dir);
  await store.copyToHistory('profile.md', updated);
  const meta = { type: 'repo-knowledge', kind: 'profile', repository: 'sample', created: T1, updated, validated: updated, sourceCommit: 'c1', inputsHash: 'h' };
  await store.write('profile.md', renderDocument({ ...meta, ...data }, `# Profile of ${updated}\n`));
}

test('TC-550 the gates of a running story take a new profile after its approval, and its knowledge text stays', async (t) => {
  const calls: { program: string; args: string[] }[] = [];
  const { adapter, workDir } = await adapterWith(t, calls);
  const dir = await knowledgeDir(workDir);
  const checkout = await checkoutOf(workDir);
  const recorded = { 'profile.md': T1 };
  const formatRun = async (): Promise<string[] | undefined> => {
    calls.length = 0;
    await adapter.run(requestOf(checkout, workDir));
    return calls.find((call) => call.program === 'mvn')?.args;
  };
  await saveProfile(dir, T1, { commands: { format: 'mvn -B verify' } });
  await approveProfileIn(dir);
  await saveProfile(dir, T2, { commands: { format: 'mvn -B package' } });
  assert.deepEqual(await formatRun(), ['-B', 'verify']);
  await approveProfileIn(dir);
  assert.deepEqual(await formatRun(), ['-B', 'package']);
  const knowledge = await readPinnedKnowledge(dir, recorded, 'pinned');
  assert.match(knowledge.repoKnowledge, /Profile of 2026-10-01/);
  assert.doesNotMatch(knowledge.repoKnowledge, /Profile of 2026-10-20/);
});

test('TC-551 a key outside the approval is used at once, and a changed command holds the whole new profile back', async (t) => {
  const workDir = await tempDir(t);
  const dir = await knowledgeDir(workDir);
  const service = new FileProfileService(workDir, folderOf);
  const read = async (): Promise<unknown[]> => {
    const facts = await service.approvedFacts(REPOSITORY);
    return [facts.gate.commands.format, facts.gate.protectedPaths, facts.settings.commitFormat];
  };
  await saveProfile(dir, T1, { commands: { format: 'mvn -B verify' }, protectedPaths: ['ci/'], commitFormat: 'one' });
  await approveProfileIn(dir);
  await saveProfile(dir, T2, { commands: { format: 'mvn -B verify' }, protectedPaths: ['deploy/'], commitFormat: 'two' });
  assert.deepEqual(await read(), ['mvn -B verify', ['deploy/'], 'two']);
  await saveProfile(dir, T3, { commands: { format: 'mvn -B package' }, protectedPaths: [], commitFormat: 'three' });
  assert.deepEqual(await read(), ['mvn -B verify', ['deploy/'], 'two']);
  await approveProfileIn(dir);
  assert.deepEqual(await read(), ['mvn -B package', [], 'three']);
  // A profile that cannot be read gets no command, also when history/ has the approved copy.
  await saveProfile(dir, '2026-10-26T10:00:00Z', { commands: 'broken' });
  await assert.rejects(service.approvedFacts(REPOSITORY), /front matter is not valid/);
});
