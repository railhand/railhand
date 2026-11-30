import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DocsStore } from '@railhand/core-api';
import { buildSpecFiles } from '@railhand/core-testkit';
import { FakeConfluence } from './fake-confluence.ts';
import { FakeJira } from './fake-jira.ts';
import { makeModule } from './helpers.ts';

const permanent = (error: Error & { kind?: string }): boolean => error.kind === 'permanent' && error.message.includes('not a list');

test('a search answer without an issues list is a permanent error and not a TypeError', async (t) => {
  const { store } = await makeModule(t, [{ method: 'POST', path: '/rest/api/3/search/jql', json: { odd: true } }, ...new FakeJira().routes()]);
  await assert.rejects(store.listActive(), permanent);
});

test('a comment answer without a comments list is a permanent error and not a TypeError', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1' });
  const { tracker } = await makeModule(t, [{ method: 'GET', path: '/rest/api/3/issue/PAY-1/comment', json: { odd: true } }, ...fake.routes()]);
  await assert.rejects(tracker.postMessage('PAY-1', { marker: 'railhand:PAY-1:m', body: 'x' }), permanent);
});

test('a child page answer without a results list is a permanent error and not a TypeError', async (t) => {
  const confluence = new FakeConfluence();
  const odd = { method: 'GET', path: `/wiki/rest/api/content/${confluence.baseId}/child/page`, json: { odd: true } };
  const made = await makeModule(t, [odd, ...new FakeJira().routes(), ...confluence.routes()], { config: { confluence: { basePageId: confluence.baseId } } });
  const entry = made.instance.adapters.find((adapter) => adapter.port === 'DocsStore');
  assert.equal(entry?.port, 'DocsStore');
  await assert.rejects((entry as { adapter: DocsStore }).adapter.publishSpec('PAY-1', buildSpecFiles()), permanent);
});
