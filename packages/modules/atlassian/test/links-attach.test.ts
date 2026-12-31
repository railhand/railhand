import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildSubTaskInput } from '@railhand/core-testkit';
import { FakeJira } from './fake-jira.ts';
import { makeModule, makeOnFake } from './helpers.ts';

function threeIssues(): FakeJira {
  const fake = new FakeJira();
  for (const key of ['PAY-1', 'PAY-2', 'PAY-3']) fake.addIssue({ key, labels: ['railhand'] });
  return fake;
}

test('TC-1812 attach uploads the new file first and then deletes the old file with the same name', async (t) => {
  const fake = threeIssues();
  fake.issues.get('PAY-1')?.attachments.push({ id: '70', filename: 'plan.txt', content: 'old' }, { id: '71', filename: 'other.txt', content: 'keep' });
  const { tracker, server } = await makeOnFake(t, fake);
  await tracker.attach('PAY-1', [{ name: 'plan.txt', content: 'new text', mimeType: 'text/plain' }]);
  const writes = server.requests.filter((request) => request.method === 'DELETE' || request.method === 'POST').map((request) => `${request.method} ${request.path}`);
  assert.deepEqual(writes, ['POST /rest/api/3/issue/PAY-1/attachments', 'DELETE /rest/api/3/attachment/70']);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issue/PAY-1/attachments')[0]?.headers['x-atlassian-token'], 'no-check');
  assert.deepEqual(
    fake.issues.get('PAY-1')?.attachments.map((file) => [file.filename, file.content]),
    [['other.txt', 'keep'], ['plan.txt', 'new text']],
  );
});

test('TC-1812 a failed upload keeps the old file with the same name', async (t) => {
  const fake = threeIssues();
  fake.issues.get('PAY-1')?.attachments.push({ id: '70', filename: 'plan.txt', content: 'old' });
  const { tracker, server } = await makeModule(t, [{ method: 'POST', path: '/rest/api/3/issue/PAY-1/attachments', status: 500, json: { errorMessages: ['boom'] } }, ...fake.routes()]);
  await assert.rejects(tracker.attach('PAY-1', [{ name: 'plan.txt', content: 'new text' }]));
  assert.equal(server.requests.filter((request) => request.method === 'DELETE').length, 0);
  assert.deepEqual(fake.issues.get('PAY-1')?.attachments.map((file) => file.content), ['old']);
});

test('TC-1812 a file over the site limit fails with kind permanent and nothing is deleted', async (t) => {
  const fake = threeIssues();
  fake.uploadLimit = 10;
  fake.issues.get('PAY-1')?.attachments.push({ id: '70', filename: 'plan.txt', content: 'old' });
  const { tracker, server } = await makeOnFake(t, fake);
  await assert.rejects(
    tracker.attach('PAY-1', [{ name: 'plan.txt', content: new Uint8Array(11) }]),
    (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes('11 bytes') && error.message.includes('10'),
  );
  assert.equal(server.requests.filter((request) => request.method === 'DELETE' || request.method === 'POST').length, 0);
  await tracker.attach('PAY-1', []);
});

test('TC-1812 attach fails with kind permanent when attachments are turned off on the site', async (t) => {
  const fake = threeIssues();
  const off = { method: 'GET', path: '/rest/api/3/attachment/meta', json: { enabled: false, uploadLimit: 1000 } };
  const { tracker, server } = await makeModule(t, [off, ...fake.routes()]);
  await assert.rejects(
    tracker.attach('PAY-1', [{ name: 'plan.txt', content: 'new' }]),
    (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes('turned off'),
  );
  assert.equal(server.requests.filter((request) => request.method !== 'GET').length, 0);
});

test('TC-1812 setBlockedBy makes links of the configured type and never removes a link of a person', async (t) => {
  const fake = threeIssues();
  fake.links.push({ id: '900', blocker: 'PAY-9', blocked: 'PAY-2' });
  const { tracker, server } = await makeOnFake(t, fake);
  await tracker.setBlockedBy('PAY-2', ['PAY-3', 'PAY-9']);
  const created = server.requestsTo('POST', '/rest/api/3/issueLink');
  assert.equal(created.length, 1);
  assert.deepEqual(created[0]?.json, { type: { name: 'Blocks' }, inwardIssue: { key: 'PAY-3' }, outwardIssue: { key: 'PAY-2' } });
  assert.deepEqual(fake.issues.get('PAY-2')?.properties.get('railhand-links'), { schemaVersion: 1, blockedBy: ['PAY-3'] });
  await tracker.setBlockedBy('PAY-2', ['PAY-3', 'PAY-9']);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issueLink').length, 1);
  await tracker.setBlockedBy('PAY-2', []);
  assert.deepEqual(fake.links.map((link) => (link.id === '900' ? 'human' : 'ours')), ['human']);
  assert.deepEqual(fake.issues.get('PAY-2')?.properties.get('railhand-links'), { schemaVersion: 1, blockedBy: [] });
  assert.equal(server.requestsTo('DELETE', '/rest/api/3/issueLink/900').length, 0);
});

test('TC-1812 a link that a person removed is made again', async (t) => {
  const fake = threeIssues();
  const { tracker, server } = await makeOnFake(t, fake);
  await tracker.setBlockedBy('PAY-2', ['PAY-1']);
  fake.links.length = 0;
  await tracker.setBlockedBy('PAY-2', ['PAY-1']);
  assert.equal(server.requestsTo('POST', '/rest/api/3/issueLink').length, 2);
});

test('TC-1812 closeSubTask moves the sub-task to Closed and marks the property', async (t) => {
  const fake = threeIssues();
  const { tracker } = await makeOnFake(t, fake);
  const ref = await tracker.upsertSubTask('PAY-1', buildSubTaskInput(1));
  await tracker.closeSubTask(ref.key);
  assert.equal(fake.issues.get(ref.key)?.status.name, 'Closed');
  assert.equal((fake.issues.get(ref.key)?.properties.get('railhand') as { state: string }).state, 'CANCELLED');
});

test('TC-1812 a DELETE that answers 404 counts as deleted, for an old attachment and for a link', async (t) => {
  const fake = threeIssues();
  fake.issues.get('PAY-1')?.attachments.push({ id: '70', filename: 'plan.txt', content: 'old' });
  const gone = (path: string) => ({ method: 'DELETE', path, status: 404, json: { errorMessages: ['Not found'] } });
  const { tracker, server } = await makeModule(t, [gone('/rest/api/3/attachment/:id'), gone('/rest/api/3/issueLink/:id'), ...fake.routes()]);
  await tracker.attach('PAY-1', [{ name: 'plan.txt', content: 'new text' }]);
  await tracker.setBlockedBy('PAY-2', ['PAY-3']);
  await tracker.setBlockedBy('PAY-2', []);
  assert.equal(server.requests.filter((request) => request.method === 'DELETE').length, 2);
  assert.deepEqual(fake.issues.get('PAY-2')?.properties.get('railhand-links'), { schemaVersion: 1, blockedBy: [] });
});
