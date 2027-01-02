import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { DocsStore, Notifier } from '@railhand/core-api';
import { buildNotification, buildQuestionRound, buildSpecFiles, buildStoryRecord, buildSubTaskInput, type RecordedRequest } from '@railhand/core-testkit';
import { FakeConfluence } from './fake-confluence.ts';
import { FakeJira } from './fake-jira.ts';
import { makeModule, type Made } from './helpers.ts';

/** The account name `jroe` is only in the home folder, so no request may hold it. */
const HOMES = [
  { home: '/Users/jroe', sep: '/', other: '/Users/JRoe' },
  { home: 'C:\\Users\\jroe', sep: '\\', other: 'c:/users/JRoe' },
];

type Made2 = Made & { fake: FakeJira; docs: DocsStore; notifier: Notifier };

async function make(t: TestContext, home: string, confluence: FakeConfluence): Promise<Made2> {
  const fake = new FakeJira();
  fake.addStart('PAY-1');
  const made = await makeModule(t, [...fake.routes(), ...confluence.routes()], { home, config: { confluence: { basePageId: confluence.baseId } } });
  const docs = made.instance.adapters.find((entry) => entry.port === 'DocsStore');
  const notifier = made.instance.adapters.find((entry) => entry.port === 'Notifier');
  assert.ok(docs?.port === 'DocsStore' && notifier?.port === 'Notifier');
  return { ...made, fake, docs: docs.adapter, notifier: notifier.adapter };
}

/** The requests that write. Their bodies are what other people can read. */
function writes(requests: readonly RecordedRequest[]): RecordedRequest[] {
  return requests.filter((request) => request.method === 'POST' || request.method === 'PUT');
}

function assertHidden(requests: readonly RecordedRequest[]): void {
  for (const request of writes(requests)) assert.doesNotMatch(request.body, /jroe/i, `${request.method} ${request.path}`);
}

/** A text with two paths below the home folder, as a report quotes them. */
function textsOf({ home, sep, other }: (typeof HOMES)[number]): { file: string; text: string } {
  const file = `${home}${sep}railhand${sep}run.log`;
  return { file, text: `Read ${file} and ${other}${sep}notes.md` };
}

/** Every write of the tracker, the state store and the notifier with one home folder. */
async function checkJira(t: TestContext, system: (typeof HOMES)[number]): Promise<void> {
  const { home, sep } = system;
  const { file, text } = textsOf(system);
  const made = await make(t, home, new FakeConfluence());
  const { tracker, store, notifier, server } = made;
  await tracker.postMessage('PAY-1', { marker: 'railhand:PAY-1:block-1', body: `# PAY-1 is blocked\n\n${text}\n\n\`\`\`\n${file}\n\`\`\`\n` });
  await tracker.postQuestions('PAY-1', buildQuestionRound(1, { marker: 'railhand:PAY-1:round-1', questions: [{ id: 'Q-1', title: `Keep ${file}?`, context: text, options: [file, 'no'], recommended: 'no' }] }));
  await notifier.notify(buildNotification({ storyKey: 'PAY-1', title: `Stopped in ${home}`, action: text, where: file, report: text }));
  const sub = await tracker.upsertSubTask('PAY-1', buildSubTaskInput(1, { title: `Move ${file}`, description: text }));
  await tracker.upsertSubTask('PAY-1', buildSubTaskInput(1, { title: `Move ${file} again`, description: text, specHash: 'def456' }));
  // More than 20 history entries, so the full history also goes into an attachment.
  const history = Array.from({ length: 21 }, () => ({ time: '2026-10-28T10:00:00.000Z', to: 'BLOCKED' as const, reason: `cannot read\n${file}` }));
  await store.save(buildStoryRecord({ key: 'PAY-1', history }));
  await tracker.attach(sub.key, [
    { name: 'plan.md', content: `${text}\n`, mimeType: 'text/markdown' },
    { name: 'tasks.json', content: JSON.stringify({ log: `first line\n${file}` }), mimeType: 'application/json' },
    { name: 'broken.json', content: `not JSON: ${file}`, mimeType: 'application/json' },
  ]);
  assertHidden(server.requests);
  const comments = made.fake.issues.get('PAY-1')?.comments ?? [];
  assert.equal(comments.length, 3);
  assert.match(JSON.stringify(comments), /~/);
  const loaded = await store.load('PAY-1');
  assert.equal(loaded?.history[0]?.reason, `cannot read\n~${sep}railhand${sep}run.log`);
  assert.equal(loaded.history.length, 21);
  assert.equal(made.fake.issues.get(sub.key)?.summary, `Move ~${sep}railhand${sep}run.log again`);
  const tasks = made.fake.issues.get(sub.key)?.attachments.find((entry) => entry.filename === 'tasks.json');
  assert.deepEqual(JSON.parse(tasks?.content ?? '{}'), { log: `first line\n~${sep}railhand${sep}run.log` });
}

/** Every write of the docs store with one home folder. */
async function checkConfluence(t: TestContext, system: (typeof HOMES)[number]): Promise<void> {
  const { home } = system;
  const { file, text } = textsOf(system);
  const confluence = new FakeConfluence();
  const made = await make(t, home, confluence);
  const title = 'PAY-1: Notes of ~';
  // A page that a crash left without its property is found by the title that Confluence got.
  confluence.pages.set('555', { id: '555', title, parent: confluence.baseId, version: 1, body: 'old', properties: new Map(), comments: [] });
  const spec = buildSpecFiles({
    index: `# Notes of ${home}\n\n${text}\n\n\`\`\`\n${file}\n\`\`\`\n`,
    parts: [{ number: 1, title: `Read ${home}`, slug: 'read', content: text }],
    clarifications: text,
  });
  await made.docs.publishSpec('PAY-1', spec);
  await made.docs.publishSpec('PAY-1', spec);
  assertHidden(made.server.requests);
  assert.equal(confluence.made().length, 3);
  assert.equal(confluence.byTitle(title)?.id, '555');
  assert.ok(confluence.byTitle('PAY-1 part 01: Read ~'));
  assert.equal(made.server.requestsTo('POST', '/wiki/rest/api/content').length, 2, 'the second publish makes no page');
}

test('TC-1840 every text that goes to Jira has ~ instead of the home folder', async (t) => {
  for (const system of HOMES) await t.test(system.home, (inner) => checkJira(inner, system));
});

test('TC-1841 every Confluence page has ~ instead of the home folder, also in its title', async (t) => {
  for (const system of HOMES) await t.test(system.home, (inner) => checkConfluence(inner, system));
});

test('TC-1840 a URL that has the text of the home folder in its path is not changed', async (t) => {
  const made = await make(t, '/Users/jroe', new FakeConfluence());
  const url = 'https://github.yourcompany.example/Users/jroe/pull/7';
  await made.notifier.notify(buildNotification({ storyKey: 'PAY-1', where: url }));
  assert.ok(writes(made.server.requests)[0]?.body.includes(url));
});
