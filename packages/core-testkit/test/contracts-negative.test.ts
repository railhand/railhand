import assert from 'node:assert/strict';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join, normalize, sep } from 'node:path';
import { test } from 'node:test';
import type { AgentRunStatus, BestPracticesProvider, IssueTracker, QuestionRound, RepoLocator, StoryRecord, SubTaskInput, SubTaskRef, TrackerMessage } from '@railhand/core-api';
import {
  FakeCodeHost,
  FakeIssueTracker,
  FakeStateStore,
  issueTrackerContractCases,
  moduleProviderContractCases,
  runContractCase,
  stateStoreContractCases,
  type ContractCase,
  tempDir,
  codeHostContractCases,
  repoLocatorContractCases,
  agentRunnerContractCases,
  type AgentRunnerSubject,
  coverageReaderContractCases,
  bestPracticesContractCases,
} from '../src/index.ts';
import { stubBestPractices, stubModule } from './stubs.ts';

function find<T>(cases: ContractCase<T>[], part: string): ContractCase<T> {
  const found = cases.find((entry) => entry.name.includes(part));
  assert.ok(found, `no contract case with "${part}"`);
  return found;
}

/** A tracker that makes a second sub-task each time `upsertSubTask` is called. */
class BrokenSubTaskTracker extends FakeIssueTracker {
  #extra = 100;
  override async upsertSubTask(storyKey: string, part: SubTaskInput): Promise<SubTaskRef> {
    this.#extra += 1;
    return super.upsertSubTask(storyKey, { ...part, number: part.number + this.#extra });
  }
}

/** A tracker that posts a second message for the same marker. */
class BrokenMessageTracker extends FakeIssueTracker {
  #count = 0;
  override async postMessage(key: string, message: TrackerMessage): Promise<{ id: string }> {
    this.#count += 1;
    return super.postMessage(key, { ...message, marker: `${message.marker}-${String(this.#count)}` });
  }
}

/** A state store that does not keep the record. */
class ForgetfulStore extends FakeStateStore {
  override async save(record: StoryRecord): Promise<void> {
    await super.save({ ...record, owner: 'someone-else' });
  }
}

test('TC-902 a tracker that makes a second sub-task fails the idempotency test', async () => {
  const cases = issueTrackerContractCases();
  const subTask = find(cases, 'upsertSubTask twice');
  await assert.rejects(runContractCase(() => new BrokenSubTaskTracker(), subTask), /the second call must find the sub-task/);
  await runContractCase(() => new FakeIssueTracker(), subTask);
});

test('TC-902 a tracker that posts a second message fails the idempotent postMessage test', async () => {
  const message = find(issueTrackerContractCases(), 'postMessage with the same marker');
  await assert.rejects(runContractCase(() => new BrokenMessageTracker(), message), /the same marker must give the same message ID/);
});

test('TC-902 a tracker that throws a plain Error fails the error test', async () => {
  class PlainErrorTracker extends FakeIssueTracker {
    override readIssue(): Promise<never> {
      return Promise.reject(new Error('plain'));
    }
  }
  const errors = find(issueTrackerContractCases(), 'OrchError');
  await assert.rejects(runContractCase(() => new PlainErrorTracker(), errors), /failed with: Error: plain/);
});

test('TC-902 a state store that changes the record fails the save and load test', async () => {
  const roundTrip = find(stateStoreContractCases(), 'save then load');
  await assert.rejects(runContractCase(() => new ForgetfulStore(), roundTrip), /deep-equal/);
  await runContractCase(() => new FakeStateStore(), roundTrip);
});

test('TC-902 a code host that does not know a pull request must throw an OrchError', async () => {
  const repo = { hostId: 'fake-github', owner: 'yourcompany', name: 'sample' };
  const cases = codeHostContractCases({ repo, head: 'ai/part-1' });
  const errors = find(cases, 'OrchError');
  class PlainErrorHost extends FakeCodeHost {
    override readPullRequest(): Promise<never> {
      return Promise.reject(new Error('plain'));
    }
  }
  const dir = await tempDir();
  await assert.rejects(runContractCase(async () => PlainErrorHost.create({ dir, repos: [repo] }), errors), /failed with: Error: plain/);
});

test('TC-903 a provider whose schema accepts unknown keys fails the provider contract', async () => {
  const loose = await stubModule({ strict: false, zodRange: '^4.0.0' });
  const cases = moduleProviderContractCases({ packageDir: loose.packageDir });
  await assert.rejects(runContractCase(() => loose.provider, find(cases, 'unknown key')), /accepted an unknown key/);
  const strict = await stubModule({ strict: true, zodRange: '^4.0.0' });
  const strictCases = moduleProviderContractCases({ packageDir: strict.packageDir });
  for (const entry of strictCases) await runContractCase(() => strict.provider, entry);
});

test('TC-903 a manifest with an unknown key fails the manifest check', async () => {
  const bad = await stubModule({ strict: true, zodRange: '^4.0.0', manifest: { kind: 'module', id: 'stub', coreApi: 1, modes: ['local'], foo: 1 } });
  const cases = moduleProviderContractCases({ packageDir: bad.packageDir });
  await assert.rejects(runContractCase(() => bad.provider, find(cases, 'manifest')), /foo/);
});

test('TC-903 a plugin with another zod major than the core fails, and no zod entry passes', async () => {
  const old = await stubModule({ strict: true, zodRange: '^3.23.0' });
  const oldCases = moduleProviderContractCases({ packageDir: old.packageDir });
  await assert.rejects(runContractCase(() => old.provider, find(oldCases, 'zod')), /major/);
  const none = await stubModule({ strict: true });
  const noneCases = moduleProviderContractCases({ packageDir: none.packageDir });
  await runContractCase(() => none.provider, find(noneCases, 'zod'));
});

test('TC-903 a default export that is not a provider fails the shape check', async () => {
  const good = await stubModule({ strict: true, zodRange: '^4.0.0' });
  const cases = moduleProviderContractCases({ packageDir: good.packageDir });
  const broken = { id: 'x', configSchema: good.provider.configSchema, create: () => Promise.resolve({ adapters: [] }) };
  await assert.rejects(runContractCase(() => broken as unknown as typeof good.provider, find(cases, 'ModuleProviderSchema')), /check/);
});

test('TC-903 a valid config must pass the config schema', async () => {
  const strict = await stubModule({ strict: true, zodRange: '^4.0.0' });
  const cases = moduleProviderContractCases({ packageDir: strict.packageDir, validConfig: { path: 1 } });
  await assert.rejects(runContractCase(() => strict.provider, find(cases, 'valid config')), /the valid config was refused/);
});

test('TC-902 contract cases can run against a tracker typed as the port only', async () => {
  const tracker: IssueTracker = new FakeIssueTracker();
  assert.ok((await tracker.findStarts()).length > 0);
});

test('TC-902 a locator that reads outside of the repository fails the contract', async () => {
  const root = await tempDir();
  const locator = (allowed: (path: string) => boolean): RepoLocator => ({
    locate: (name) => Promise.resolve(name === 'sample' ? { name, path: join(root, 'sample'), origin: 'local' } : undefined),
    readFile: (located, path) => (allowed(path) ? readFile(join(located.path, path), 'utf8') : Promise.reject(new Error('refused'))),
  });
  const outside = find(repoLocatorContractCases({ knownName: 'sample' }), 'outside the repository');
  await assert.rejects(runContractCase(() => locator(() => true), outside), /Missing expected rejection/);
  await runContractCase(() => locator((path) => !normalize(path).startsWith(`..${sep}`)), outside);
  assert.deepEqual(await readdir(root), [], 'the contract removes its file');
});

/** A runner that writes its log and then gives the status that the signal and the test ask for. */
async function fixedRunner(statusOf: (signal: AbortSignal) => AgentRunStatus): Promise<AgentRunnerSubject> {
  const root = await tempDir();
  return {
    root,
    runDir: root,
    cwd: root,
    runner: {
      capabilities: { webSearch: false, model: false, skills: false, costReport: false },
      version: () => Promise.resolve('1'),
      async run(input, signal) {
        const logFile = join(input.runDir, 'agent.log');
        await writeFile(logFile, 'x');
        return { status: statusOf(signal), logFile };
      },
    },
  };
}

test('TC-902 a runner whose scripted run does not complete fails the contract', async () => {
  const scripted = find(agentRunnerContractCases(), 'a scripted run runs to its end');
  for (const status of ['failed', 'stalled', 'timeout', 'waiting-for-input'] as const) {
    await assert.rejects(runContractCase(() => fixedRunner(() => status), scripted), /must complete/);
  }
  await runContractCase(() => fixedRunner(() => 'completed'), scripted);
});

test('TC-909 a runner whose scripted run crashes fails the contract', async () => {
  const scripted = find(agentRunnerContractCases(), 'a scripted run runs to its end');
  await assert.rejects(runContractCase(() => fixedRunner(() => 'crashed'), scripted), /must complete/);
});

test('TC-902 a runner that ignores an aborted signal fails the contract', async () => {
  const aborted = find(agentRunnerContractCases(), 'aborted signal');
  await assert.rejects(runContractCase(() => fixedRunner(() => 'completed'), aborted), /aborted/);
  await runContractCase(() => fixedRunner((signal) => (signal.aborted ? 'failed' : 'completed')), aborted);
});

test('TC-902 a tracker that posts the questions again fails the contract', async () => {
  class RepeatingTracker extends FakeIssueTracker {
    override async postQuestions(key: string, round: QuestionRound): Promise<void> {
      await super.postQuestions(key, round);
      this.addComment(key, 'the same questions again');
    }
  }
  const questions = find(issueTrackerContractCases(), 'postQuestions can run twice');
  await assert.rejects(runContractCase(() => new RepeatingTracker(), questions), /must not add a comment/);
  await runContractCase(() => new FakeIssueTracker(), questions);
});

test('TC-902 a tracker that adds the same link again fails the contract', async () => {
  class LinkingTracker extends FakeIssueTracker {
    readonly #links: string[] = [];
    override async setBlockedBy(key: string, blockedBy: string[]): Promise<void> {
      this.#links.push(...blockedBy);
      await super.setBlockedBy(key, this.#links);
    }
  }
  const links = find(issueTrackerContractCases(), 'setBlockedBy and closeSubTask');
  await assert.rejects(runContractCase(() => new LinkingTracker(), links), /must not add a link/);
  await runContractCase(() => new FakeIssueTracker(), links);
});

test('TC-902 a coverage reader that reads no files fails the contract', async () => {
  const read = find(coverageReaderContractCases({ reportPath: 'report.xml' }), 'read gives a model');
  await assert.rejects(runContractCase(() => ({ format: 'none', read: () => Promise.resolve({ files: [] }) }), read), /no file/);
});

test('TC-1413 a readWithoutOverrides with a wrong result fails the best-practices contract', async () => {
  const broken = (): BestPracticesProvider => ({ ...stubBestPractices(true), readWithoutOverrides: () => Promise.resolve('other text') });
  const cases = bestPracticesContractCases();
  await assert.rejects(runContractCase(broken, find(cases, 'unknown file')), /'other text'/);
  await assert.rejects(runContractCase(broken, find(cases, 'write then read')), /'other text'/);
});
