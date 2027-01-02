import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { RunMode, StartRequest } from '@railhand/core-api';
import { buildStoryRecord } from '@railhand/core-testkit';
import { markdownToAdf } from '../src/jira/adf.ts';
import { FakeJira, type FakeIssue } from './fake-jira.ts';
import { makeModule, type Made } from './helpers.ts';

/**
 * Two developers, `jdoe` (the account of the credentials) and `alex`, each with an orchestrator on one Jira project.
 * `alex` is chosen with `atlassian.userEmail`.
 */
const users = { method: 'GET', path: '/rest/api/3/user/search', json: [{ accountId: 'alex', emailAddress: 'alex@yourcompany.example' }] };

interface Machine extends Made {
  fake: FakeJira;
}

/** A new module instance on the fake Jira. A second call is a restart of the same orchestrator. */
async function machine(t: TestContext, fake: FakeJira, who: 'jdoe' | 'alex' = 'jdoe', mode?: RunMode): Promise<Machine> {
  const config = who === 'alex' ? { userEmail: 'alex@yourcompany.example' } : {};
  const made = await makeModule(t, [users, ...fake.routes()], { config, ...(mode === undefined ? {} : { mode }) });
  return { ...made, fake };
}

function labelled(fake: FakeJira, key: string, assignee: string | undefined): FakeIssue {
  return fake.addIssue({ key, labels: ['railhand'], changelogAdder: 'jdoe', ...(assignee === undefined ? {} : { assignee }) });
}

const keysOf = async (made: Machine): Promise<string[]> => (await made.tracker.findStarts()).map((start) => start.key ?? '');

/** What the orchestrator does to take a start: the property and the first save of the record. */
async function take(made: Machine, start: StartRequest): Promise<void> {
  const key = await made.tracker.acceptStart(start);
  await made.store.save(buildStoryRecord({ key, owner: start.owner }));
}

const explicitStart = (key: string, owner: string): StartRequest => ({ ref: key, key, title: key, kind: 'feature', owner, priority: 3, explicit: true });

const propertyOf = (fake: FakeJira, key: string): Record<string, unknown> => (fake.issues.get(key)?.properties.get('railhand') ?? {}) as Record<string, unknown>;

test('TC-1843 local mode takes only the starts that are assigned to the configured account, whoever added the label', async (t) => {
  const fake = new FakeJira();
  labelled(fake, 'PAY-1', 'jdoe').changelogAdder = 'alex';
  labelled(fake, 'PAY-2', 'alex');
  labelled(fake, 'PAY-3', undefined);
  const mine = await machine(t, fake);
  const starts = await mine.tracker.findStarts();
  assert.deepEqual(starts.map((start) => [start.key, start.owner]), [['PAY-1', 'jdoe']]);
  assert.equal(mine.server.requests.some((request) => request.path.endsWith('/changelog')), false);
  assert.deepEqual(await keysOf(await machine(t, fake, 'alex')), ['PAY-2']);
});

test('TC-1843 service mode and github-actions mode take every labelled issue, whoever is the assignee', async (t) => {
  const fake = new FakeJira();
  labelled(fake, 'PAY-1', 'alex');
  labelled(fake, 'PAY-2', undefined);
  for (const mode of ['service', 'github-actions'] as const) {
    const made = await machine(t, fake, 'jdoe', mode);
    assert.deepEqual((await made.tracker.findStarts()).map((start) => [start.key, start.owner]), [['PAY-1', 'jdoe'], ['PAY-2', 'jdoe']], mode);
  }
});

test('TC-1844 a story that is assigned to another account stops on the first orchestrator, and the second one does not take it over', async (t) => {
  const fake = new FakeJira();
  const issue = labelled(fake, 'PAY-1', 'jdoe');
  const first = await machine(t, fake);
  const [start] = await first.tracker.findStarts();
  assert.ok(start);
  await take(first, start);
  issue.assignee = 'alex';
  const second = await machine(t, fake, 'alex');
  for (const made of [first, second]) {
    assert.deepEqual(await made.store.listActive(), []);
    assert.deepEqual(await made.tracker.listChanged(undefined), []);
    assert.deepEqual(await keysOf(made), []);
  }
  await second.store.listActive();
  const warnings = second.ctx.logs.filter((entry) => entry.level === 'warn' && entry.fields?.key === 'PAY-1');
  assert.equal(warnings.length, 1);
  issue.assignee = 'jdoe';
  const restarted = await machine(t, fake);
  assert.deepEqual(await restarted.store.listActive(), ['PAY-1']);
  assert.deepEqual(await restarted.tracker.listChanged(undefined), ['PAY-1']);
});

test('TC-1844 a changed sub-task gives its story only to the orchestrator of the assignee, and service mode lists every story', async (t) => {
  const fake = new FakeJira();
  labelled(fake, 'PAY-1', 'alex').properties.set('railhand', { schemaVersion: 1, kind: 'story', owner: 'jdoe', record: buildStoryRecord({ key: 'PAY-1' }) });
  fake.addIssue({ key: 'PAY-5', labels: ['railhand'], parent: 'PAY-1', assignee: 'jdoe' }).properties.set('railhand', { schemaVersion: 1, kind: 'part', storyKey: 'PAY-1', number: 1, state: 'CODING', specHash: 'h' });
  assert.deepEqual(await (await machine(t, fake)).tracker.listChanged(undefined), []);
  const service = await machine(t, fake, 'jdoe', 'service');
  assert.deepEqual(await service.tracker.listChanged(undefined), ['PAY-1']);
  assert.deepEqual(await service.store.listActive(), ['PAY-1']);
});

test('TC-1845 a story that a person added by name stays with that account without the assignee, also after a restart', async (t) => {
  const fake = new FakeJira();
  const issue = fake.addIssue({ key: 'PAY-1', assignee: 'alex' });
  await take(await machine(t, fake), explicitStart('PAY-1', 'jdoe'));
  assert.deepEqual(issue.labels, ['railhand']);
  const restarted = await machine(t, fake);
  assert.deepEqual(await restarted.store.listActive(), ['PAY-1']);
  assert.deepEqual(await restarted.tracker.listChanged(undefined), ['PAY-1']);
  const record = await restarted.store.load('PAY-1');
  assert.ok(record);
  await restarted.store.save(record);
  assert.equal(propertyOf(fake, 'PAY-1').added, true);
  const assignee = await machine(t, fake, 'alex');
  assert.deepEqual(await assignee.store.listActive(), []);
  assert.deepEqual(await keysOf(assignee), []);
});

test('TC-1846 an added story whose first save failed is a start again only for the account that added it', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1', assignee: 'alex' });
  await (await machine(t, fake)).tracker.acceptStart(explicitStart('PAY-1', 'jdoe'));
  assert.deepEqual(await keysOf(await machine(t, fake, 'alex')), []);
  const restarted = await machine(t, fake);
  const [again] = await restarted.tracker.findStarts();
  assert.equal(again?.key, 'PAY-1');
  // The request of the poll is not explicit. The flag of the property must stay.
  await take(restarted, again);
  assert.equal(propertyOf(fake, 'PAY-1').added, true);
});

test('TC-1847 an explicit start of a tracked story keeps its record and sets the flag', async (t) => {
  const fake = new FakeJira();
  const issue = labelled(fake, 'PAY-1', 'jdoe');
  const first = await machine(t, fake);
  const [start] = await first.tracker.findStarts();
  assert.ok(start);
  await take(first, start);
  issue.assignee = 'alex';
  const before = propertyOf(fake, 'PAY-1').record;
  await first.tracker.acceptStart(explicitStart('PAY-1', 'jdoe'));
  assert.deepEqual(propertyOf(fake, 'PAY-1').record, before);
  assert.deepEqual(await first.store.listActive(), ['PAY-1']);
});

test('TC-1848 in local mode the answers of a person who is not the assignee or the reporter are read', async (t) => {
  const fake = new FakeJira();
  const issue = labelled(fake, 'PAY-1', 'jdoe');
  const mine = await machine(t, fake);
  await mine.tracker.postQuestions('PAY-1', { round: 1, marker: 'railhand:PAY-1:round-1', questions: [{ id: 'Q1', title: 'Currency', context: 'The story has no currency.', options: ['USD', 'EUR'], recommended: 'EUR' }] });
  issue.comments.push({ id: '900', author: { accountId: 'sam', displayName: 'Sam Roe' }, body: markdownToAdf('Q1: EUR'), created: '2026-10-28T11:00:00.000+0000' });
  assert.deepEqual((await mine.tracker.readAnswers('PAY-1', 1))?.answers, [{ questionId: 'Q1', text: 'EUR' }]);
});
