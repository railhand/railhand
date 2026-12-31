import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { DocsStore } from '@railhand/core-api';
import { buildSpecFiles, type FakeHttpReply, type FakeHttpRoute } from '@railhand/core-testkit';
import { FakeConfluence } from './fake-confluence.ts';
import { FakeJira } from './fake-jira.ts';
import { makeModule, watchRetries, type Made } from './helpers.ts';

const KEY = 'PAY-1';
const CONTENT = '/wiki/rest/api/content';

const kindOf = (kind: string) => (error: Error & { kind?: string }): boolean => error.kind === kind;

/** The fake routes, but the route of `method` and `path` answers with `answer()` while `answer` returns a reply. */
function withFailure(routes: FakeHttpRoute[], method: string, path: string, answer: () => FakeHttpReply | undefined): FakeHttpRoute[] {
  return routes.map((route) => {
    const original = route.reply;
    if (route.method !== method || route.path !== path || original === undefined) return route;
    return { ...route, reply: (request) => answer() ?? original(request) };
  });
}

async function setup(t: TestContext, fake: FakeConfluence, failure?: { method: string; path: string; answer: () => FakeHttpReply | undefined }): Promise<Made & { docs: DocsStore }> {
  const base = [...new FakeJira().routes(), ...fake.routes()];
  const routes = failure === undefined ? base : withFailure(base, failure.method, failure.path, failure.answer);
  const made = await makeModule(t, routes, { config: { confluence: { basePageId: fake.baseId } } });
  const entry = made.instance.adapters.find((adapter) => adapter.port === 'DocsStore');
  assert.equal(entry?.port, 'DocsStore');
  return { ...made, docs: (entry as { adapter: DocsStore }).adapter };
}

/** A switch that makes the route fail while `on` is true. */
function failWhen(state: { on: boolean }, status: number): () => FakeHttpReply | undefined {
  return () => (state.on ? { status, json: { message: 'fail' } } : undefined);
}

test('TC-1835 a page that gets a 502 on create is posted once and the error is transient', async (t) => {
  const fake = new FakeConfluence();
  const state = { on: true };
  const { docs, server, ctx } = await setup(t, fake, { method: 'POST', path: CONTENT, answer: failWhen(state, 502) });
  const seen = watchRetries(ctx);
  await assert.rejects(docs.publishSpec(KEY, buildSpecFiles()), kindOf('transient'));
  assert.equal(server.requestsTo('POST', CONTENT).length, 1);
  assert.equal(seen.get(`POST ${CONTENT}`), 0);
});

test('TC-1835 a page that gets a 502 on update is put once and the error is transient', async (t) => {
  const fake = new FakeConfluence();
  const state = { on: false };
  const { docs, server, ctx } = await setup(t, fake, { method: 'PUT', path: `${CONTENT}/:id`, answer: failWhen(state, 502) });
  await docs.publishSpec(KEY, buildSpecFiles());
  const root = fake.byTitle('PAY-1: Spec');
  assert.ok(root);
  const seen = watchRetries(ctx);
  state.on = true;
  await assert.rejects(docs.publishSpec(KEY, buildSpecFiles({ index: '# Spec\n\nChanged.\n' })), kindOf('transient'));
  assert.equal(server.requestsTo('PUT', `${CONTENT}/${root.id}`).length, 1);
  assert.equal(seen.get(`PUT ${CONTENT}/${root.id}`), 0);
});

test('TC-1835 a page property that gets a 502 is written once, for the first write and for a change', async (t) => {
  const fake = new FakeConfluence();
  const state = { on: true };
  const first = await setup(t, fake, { method: 'POST', path: `${CONTENT}/:id/property`, answer: failWhen(state, 502) });
  const seen = watchRetries(first.ctx);
  await assert.rejects(first.docs.publishSpec(KEY, buildSpecFiles()), kindOf('transient'));
  const created = fake.byTitle('PAY-1: Spec');
  assert.ok(created);
  assert.equal(first.server.requestsTo('POST', `${CONTENT}/${created.id}/property`).length, 1);
  assert.equal(seen.get(`POST ${CONTENT}/${created.id}/property`), 0);

  const other = new FakeConfluence();
  const switchOn = { on: false };
  const second = await setup(t, other, { method: 'PUT', path: `${CONTENT}/:id/property/:key`, answer: failWhen(switchOn, 502) });
  await second.docs.publishSpec(KEY, buildSpecFiles());
  const root = other.byTitle('PAY-1: Spec');
  assert.ok(root);
  const putSeen = watchRetries(second.ctx);
  switchOn.on = true;
  await assert.rejects(second.docs.publishSpec(KEY, buildSpecFiles({ index: '# Spec\n\nChanged.\n' })), kindOf('transient'));
  assert.equal(second.server.requestsTo('PUT', `${CONTENT}/${root.id}/property/railhand-key`).length, 1);
  assert.equal(putSeen.get(`PUT ${CONTENT}/${root.id}/property/railhand-key`), 0);
});

test('TC-1835 a 409 version conflict on a page update is a transient error, so the engine lists the pages again and repeats', async (t) => {
  const fake = new FakeConfluence();
  const state = { on: false };
  const { docs } = await setup(t, fake, { method: 'PUT', path: `${CONTENT}/:id`, answer: failWhen(state, 409) });
  await docs.publishSpec(KEY, buildSpecFiles());
  state.on = true;
  await assert.rejects(docs.publishSpec(KEY, buildSpecFiles({ index: '# Spec\n\nChanged.\n' })), (error: Error & { kind?: string }) => error.kind === 'transient' && error.message.includes('409'));
  state.on = false;
  await docs.publishSpec(KEY, buildSpecFiles({ index: '# Spec\n\nChanged.\n' }));
  assert.match(fake.byTitle('PAY-1: Spec')?.body ?? '', /Changed\./);
});

test('a page that already has the wanted status gets no second status write and no new version', async (t) => {
  const fake = new FakeConfluence();
  const { docs, server } = await setup(t, fake);
  await docs.publishSpec(KEY, buildSpecFiles());
  const root = fake.byTitle('PAY-1: Spec');
  assert.ok(root);
  const version = root.version;
  await docs.publishSpec(KEY, buildSpecFiles());
  await docs.startNewReview(KEY);
  assert.equal(server.requestsTo('PUT', `${CONTENT}/${root.id}/state`).length, 1);
  assert.equal(root.version, version);
  root.state = { id: '13', name: 'Changes requested' };
  await docs.startNewReview(KEY);
  assert.equal(server.requestsTo('PUT', `${CONTENT}/${root.id}/state`).length, 2);
  assert.equal(root.state.name, 'Ready for review');
});

test('TC-1813 a page title is cut at 255 characters', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await setup(t, fake);
  const spec = buildSpecFiles({ index: `# ${'long '.repeat(80)}\n\nText.\n` });
  const [part] = spec.parts;
  assert.ok(part);
  await docs.publishSpec(KEY, { ...spec, parts: [{ ...part, title: 'x'.repeat(300) }] });
  const titles = fake.made().map((page) => page.title);
  assert.equal(titles.length, 3);
  for (const title of titles) assert.ok(title.length <= 255, `${String(title.length)} characters`);
  assert.ok(titles.some((title) => title.startsWith('PAY-1: long long')));
  assert.ok(titles.some((title) => title.startsWith('PAY-1 part 01: xxx')));
});

test('a heading with a very long run of spaces does not slow down the publish', { timeout: 30_000 }, async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await setup(t, fake);
  const started = Date.now();
  await docs.publishSpec(KEY, buildSpecFiles({ index: `# a${' '.repeat(5000)}b\n\nText.\n` }));
  assert.ok(Date.now() - started < 10_000);
  assert.ok(fake.made().some((page) => page.title.startsWith('PAY-1: a ')));
});

test('TC-1813 the title of the root page is not taken from a line of a code block', async (t) => {
  const fake = new FakeConfluence();
  const { docs } = await setup(t, fake);
  await docs.publishSpec(KEY, buildSpecFiles({ index: '```sh\n# install the tool\n```\n\n#\n\n## Discount endpoint ##\n' }));
  assert.ok(fake.byTitle('PAY-1: Discount endpoint'), fake.made().map((page) => page.title).join(', '));
});
