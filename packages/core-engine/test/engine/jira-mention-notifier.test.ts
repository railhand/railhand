import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AdapterInstance, Notifier } from '@railhand/core-api';
import { FakeDocsStore, FakeIssueTracker, FakeStateStore } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { pickAdapters } from '../../src/engine/ports.ts';

function notifier(id: string): Notifier {
  return { id, notify: () => Promise.resolve() };
}

function adapters(trackerId: string): AdapterInstance[] {
  return [
    { port: 'IssueTracker', id: trackerId, adapter: new FakeIssueTracker({ starts: [] }) },
    { port: 'StateStore', id: trackerId, adapter: new FakeStateStore() },
    { port: 'DocsStore', id: trackerId, adapter: new FakeDocsStore() },
    { port: 'Notifier', id: 'jira-mention', adapter: notifier('jira-mention') },
    { port: 'Notifier', id: 'markdown-attention', adapter: notifier('markdown-attention') },
    { port: 'Notifier', id: 'desktop', adapter: notifier('desktop') },
  ] as AdapterInstance[];
}

function ids(notifiers: Notifier[]): string[] {
  return notifiers.map((entry) => entry.id);
}

test('TC-1820 jira-mention is on when the tracker is atlassian, also without modules.notifiers', () => {
  const picked = pickAdapters(adapters('jira'), CoreConfigSchema.parse({ modules: { tracker: 'atlassian' } }));
  assert.deepEqual(ids(picked.notifiers), ['jira-mention']);
});

test('TC-1820 jira-mention is added once, after the notifiers of the config', () => {
  const added = pickAdapters(adapters('jira'), CoreConfigSchema.parse({ modules: { tracker: 'atlassian', notifiers: ['desktop'] } }));
  assert.deepEqual(ids(added.notifiers), ['desktop', 'jira-mention']);
  const listed = pickAdapters(adapters('jira'), CoreConfigSchema.parse({ modules: { tracker: 'atlassian', notifiers: ['jira-mention', 'desktop'] } }));
  assert.deepEqual(ids(listed.notifiers), ['jira-mention', 'desktop']);
});

test('TC-1820 jira-mention is not added for the tracker markdown', () => {
  const picked = pickAdapters(adapters('markdown'), CoreConfigSchema.parse({ modules: { tracker: 'markdown' } }));
  assert.deepEqual(ids(picked.notifiers), ['markdown-attention']);
});
