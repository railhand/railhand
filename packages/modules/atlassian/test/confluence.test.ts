import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { DocsStore, ModuleCommand } from '@railhand/core-api';
import { buildSpecFiles } from '@railhand/core-testkit';
import provider from '../src/index.ts';
import { FakeConfluence, type FakePage } from './fake-confluence.ts';
import { FakeJira } from './fake-jira.ts';
import { makeModule, type Made } from './helpers.ts';

export async function makeDocs(t: TestContext, fake: FakeConfluence, confluence: Record<string, unknown> = {}): Promise<Made & { docs: DocsStore }> {
  const made = await makeModule(t, [...new FakeJira().routes(), ...fake.routes()], { config: { confluence: { basePageId: fake.baseId, ...confluence } } });
  const entry = made.instance.adapters.find((adapter) => adapter.port === 'DocsStore');
  assert.equal(entry?.port, 'DocsStore');
  return { ...made, docs: (entry as { adapter: DocsStore }).adapter };
}

const KEY = 'PAY-1';

test('TC-1813 publishSpec makes the root, two parts and the clarifications log, and sets the review status', async (t) => {
  const fake = new FakeConfluence();
  const { docs, server } = await makeDocs(t, fake);
  const links = await docs.publishSpec(KEY, buildSpecFiles());
  const pages = fake.made();
  assert.equal(pages.length, 4);
  const root = fake.byTitle('PAY-1: Spec');
  assert.ok(root);
  assert.equal(root.parent, fake.baseId);
  assert.deepEqual(pages.filter((page) => page.parent === root.id).map((page) => page.title).sort(), ['PAY-1 Clarifications log', 'PAY-1 part 01: Add endpoint', 'PAY-1 part 02: Add tests']);
  assert.deepEqual(root.properties.get('railhand-key')?.value, { schemaVersion: 1, key: KEY, role: 'root', contentHash: (root.properties.get('railhand-key')?.value as { contentHash: string }).contentHash });
  assert.match(root.body, /<h1>Spec<\/h1>/);
  assert.equal(root.state?.name, 'Ready for review');
  const puts = server.requestsTo('PUT', `/wiki/rest/api/content/${root.id}/state`);
  const put = puts[0];
  assert.equal(puts.length, 1);
  assert.ok(put);
  assert.deepEqual(put.json, { id: 11 });
  assert.equal(put.query.status, 'current');
  assert.equal(links.root, `${server.url}/wiki/pages/viewpage.action?pageId=${root.id}`);
  assert.deepEqual(links.parts.map((part) => part.number), [1, 2]);
  assert.ok(links.clarifications?.includes('pageId='));
});

test('TC-1813 a second publish with the same files writes no new page version, a changed part updates only that page', async (t) => {
  const fake = new FakeConfluence();
  const { docs, server } = await makeDocs(t, fake);
  const first = await docs.publishSpec(KEY, buildSpecFiles());
  const second = await docs.publishSpec(KEY, buildSpecFiles());
  assert.deepEqual(second, first);
  assert.equal(server.requestsTo('POST', '/wiki/rest/api/content').length, 4);
  assert.equal(fake.made().filter((page) => page.version > 1).length, 1, 'only the root has a new version, from the status');
  const spec = buildSpecFiles();
  const [one, two] = spec.parts;
  assert.ok(one && two);
  await docs.publishSpec(KEY, { ...spec, parts: [one, { ...two, content: '# Part 2\n\nChanged.\n' }] });
  const part = fake.byTitle('PAY-1 part 02: Add tests');
  assert.ok(part);
  assert.equal(part.version, 2);
  assert.match(part.body, /Changed\./);
  assert.equal(fake.byTitle('PAY-1 part 01: Add endpoint')?.version, 1);
  assert.equal(fake.made().length, 4);
});

test('TC-1813 a page without the property but with the title is adopted, and a missing clarifications text gets a placeholder', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await makeDocs(t, fake);
  fake.pages.set('555', { id: '555', title: 'PAY-1: Spec', parent: fake.baseId, version: 3, body: 'old', properties: new Map(), comments: [] });
  await docs.publishSpec(KEY, buildSpecFiles({ index: '# Spec\n\nNew.\n', clarifications: undefined as never }));
  assert.equal(fake.made().length, 4);
  const adopted = fake.pages.get('555');
  assert.ok(adopted);
  assert.ok(adopted.version >= 4);
  assert.match(adopted.body, /New\./);
  assert.ok(adopted.properties.has('railhand-key'));
  assert.match(fake.byTitle('PAY-1 Clarifications log')?.body ?? '', /No clarifications yet/);
});

test('TC-1813 the children are read page by page', async (t) => {
  const fake = new FakeConfluence();
  fake.pageSize = 1;
  const { docs } = await makeDocs(t, fake);
  await docs.publishSpec(KEY, buildSpecFiles());
  await docs.publishSpec('PAY-2', buildSpecFiles());
  const links = await docs.publishSpec(KEY, buildSpecFiles());
  assert.equal(fake.made().length, 8);
  assert.equal(links.parts.length, 2);
});

test('TC-1813 readReview maps the status of the root page and reads the footer and inline comments of all spec pages', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await makeDocs(t, fake);
  await docs.publishSpec(KEY, buildSpecFiles());
  const root = fake.byTitle('PAY-1: Spec');
  const part = fake.byTitle('PAY-1 part 01: Add endpoint');
  const log = fake.byTitle('PAY-1 Clarifications log');
  assert.ok(root && part && log);
  assert.deepEqual(await docs.readReview(KEY), { decision: 'pending', comments: [] });
  root.comments.push({ id: 'c1', location: 'footer', author: 'Jane Doe', created: '2026-10-28T10:05:00.000+0100', body: '<p>Looks <strong>good</strong></p>' });
  part.comments.push({ id: 'c2', location: 'inline', author: 'Bob', created: '2026-10-28T11:00:00.000Z', body: '<p>Why this?</p>', selection: 'Delivers: endpoint' });
  part.comments.push({ id: 'c3', location: 'footer', author: 'Bob', created: '2026-10-28T11:00:00.000Z', body: '<p>old</p>', resolved: true });
  log.comments.push({ id: 'c4', location: 'footer', author: 'Eve', created: '2026-10-28T12:00:00.000Z', body: '<p>Q</p>' });
  root.state = { id: '12', name: 'approved' };
  const review = await docs.readReview(KEY);
  assert.equal(review.decision, 'approved');
  assert.deepEqual(review.comments, [
    { id: 'c1', author: 'Jane Doe', text: 'Looks good', created: '2026-10-28T09:05:00.000Z' },
    { id: 'c2', file: '01-add-endpoint.md', author: 'Bob', text: 'On the text "Delivers: endpoint":\nWhy this?', created: '2026-10-28T11:00:00.000Z' },
    { id: 'c4', file: 'decisions.md', author: 'Eve', text: 'Q', created: '2026-10-28T12:00:00.000Z' },
  ]);
  root.state = { id: '13', name: 'Changes requested' };
  assert.equal((await docs.readReview(KEY)).decision, 'changes-requested');
  root.state = { id: '11', name: 'Ready for review' };
  assert.equal((await docs.readReview(KEY)).decision, 'pending');
});

test('TC-1813 startNewReview sets the review status again, and a story that was never published is a permanent error', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await makeDocs(t, fake);
  await assert.rejects(docs.readReview(KEY), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes(KEY));
  await assert.rejects(docs.startNewReview(KEY), (error: Error & { kind?: string }) => error.kind === 'permanent');
  await docs.publishSpec(KEY, buildSpecFiles());
  const root = fake.byTitle('PAY-1: Spec');
  assert.ok(root);
  root.state = { id: '13', name: 'Changes requested' };
  await docs.startNewReview(KEY);
  assert.equal(root.state.name, 'Ready for review');
  assert.equal((await docs.readReview(KEY)).decision, 'pending');
});

test('TC-1813 publish needs the base page and a review status that the space has', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await makeDocs(t, fake, { status: { review: 'Waiting', approved: 'Approved', changes: 'Changes requested' } });
  await assert.rejects(docs.publishSpec(KEY, buildSpecFiles()), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes('"Waiting"'));
  const none = await makeModule(t, [], { config: {} });
  const entry = none.instance.adapters.find((adapter) => adapter.port === 'DocsStore');
  await assert.rejects((entry as { adapter: DocsStore }).adapter.publishSpec(KEY, buildSpecFiles()), /confluence\.basePageId/);
});

test('TC-1813 the mermaid macro of the config is used in the pages', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await makeDocs(t, fake, { mermaidMacro: 'mermaid-macro' });
  await docs.publishSpec(KEY, buildSpecFiles({ index: '# Spec\n\n```mermaid\ngraph TD\n```\n' }));
  assert.match(fake.byTitle('PAY-1: Spec')?.body ?? '', /ac:name="mermaid-macro"/);
});

test('TC-1813 the start check fails when a status name is missing in the space, check() and check-workflow', async (t) => {
  const fake = new FakeConfluence();
  fake.spaceStates = fake.spaceStates.filter((state) => state.name !== 'Approved');
  const made = await makeDocs(t, fake);
  const result = await provider.check(made.instance);
  assert.equal(result.ok, false);
  assert.match(result.message, /"Approved" \(confluence\.status\.approved\)/);
  assert.match(result.message, /ENG/);
  const command: ModuleCommand | undefined = made.instance.commands?.find((entry) => entry.name === 'check-workflow');
  assert.ok(command);
  let err = '';
  assert.equal(await command.run(['PAY'], { out: () => undefined, err: (text) => (err += text) }), 1);
  assert.match(err, /ERROR: The Confluence status "Approved"/);
});

test('TC-1813 the title of the root page does not repeat the key when the first heading starts with it', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await makeDocs(t, fake);
  await docs.publishSpec(KEY, buildSpecFiles({ index: '# PAY-1: Order total\n\nText.\n' }));
  assert.ok(fake.byTitle('PAY-1: Order total'));
  assert.equal(fake.byTitle('PAY-1: PAY-1: Order total'), undefined);
});

test('TC-1813 the key is not repeated when the first heading starts with it without a colon, and a longer key is not a match', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await makeDocs(t, fake);
  await docs.publishSpec(KEY, buildSpecFiles({ index: '# PAY-1 Order total\n\nText.\n' }));
  assert.ok(fake.byTitle('PAY-1 Order total'));
  const other = new FakeConfluence();
  const second = await makeDocs(t, other);
  await second.docs.publishSpec(KEY, buildSpecFiles({ index: '# PAY-10 Other story\n\nText.\n' }));
  assert.ok(other.byTitle('PAY-1: PAY-10 Other story'));
});

test('TC-1813 an index without a heading gives the root title with the word Spec', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await makeDocs(t, fake);
  await docs.publishSpec(KEY, buildSpecFiles({ index: 'Text without a heading.\n' }));
  assert.ok(fake.byTitle('PAY-1: Spec'), fake.made().map((page) => page.title).join(', '));
});

/** Gives the property of a page the version of a later module. */
function makeNewer(page: FakePage | undefined, keepKey = true): FakePage {
  assert.ok(page);
  const property = page.properties.get('railhand-key');
  assert.ok(property);
  const { key, ...rest } = property.value as { key: string };
  property.value = { ...rest, ...(keepKey ? { key } : {}), schemaVersion: 2 };
  return page;
}

function refusesPage(page: FakePage): (error: Error & { kind?: string }) => boolean {
  return (error) => error.kind === 'permanent' && error.message.includes(page.id) && error.message.includes('schemaVersion 2');
}

test('TC-1834 a page of a newer version stops publish and review of its story and is never written', async (t) => {
  const fake = new FakeConfluence();
  const { docs, server } = await makeDocs(t, fake);
  await docs.publishSpec(KEY, buildSpecFiles());
  const root = makeNewer(fake.byTitle('PAY-1: Spec'));
  const writes = (): number => server.requests.filter((request) => request.method !== 'GET').length;
  const before = writes();
  const changed = buildSpecFiles({ index: '# Spec\n\nChanged.\n' });
  await assert.rejects(docs.publishSpec(KEY, changed), refusesPage(root));
  await assert.rejects(docs.readReview(KEY), refusesPage(root));
  await assert.rejects(docs.startNewReview(KEY), refusesPage(root));
  assert.equal(writes(), before);
  // Another story under the same base page is not stopped.
  await docs.publishSpec('PAY-2', buildSpecFiles({ index: '# PAY-2 Other\n' }));
});

test('TC-1834 a newer page without the story key is found by its title, and a newer part page stops the review', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await makeDocs(t, fake);
  await docs.publishSpec(KEY, buildSpecFiles());
  const root = makeNewer(fake.byTitle('PAY-1: Spec'), false);
  const body = root.body;
  await assert.rejects(docs.publishSpec(KEY, buildSpecFiles({ index: '# Spec\n\nChanged.\n' })), refusesPage(root));
  assert.equal(root.body, body);

  const other = new FakeConfluence();
  const second = await makeDocs(t, other);
  await second.docs.publishSpec(KEY, buildSpecFiles());
  const part = makeNewer(other.byTitle('PAY-1 part 01: Add endpoint'));
  await assert.rejects(second.docs.readReview(KEY), refusesPage(part));
});

test('TC-1811 an HTML comment of the orchestrator, such as the marker of a decision, is not shown on a Confluence page', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await makeDocs(t, fake);
  await docs.publishSpec(KEY, buildSpecFiles({ clarifications: '# Decisions\n\n## DEC-001\nAnswer: B\n\n<!-- railhand:PAY-1:decisions-1 -->\n' }));
  const page = fake.byTitle('PAY-1 Clarifications log');
  assert.ok(page);
  assert.match(page.body, /DEC-001/);
  assert.doesNotMatch(page.body, /railhand|&lt;!--/);
});
