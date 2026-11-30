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
    { port: 'Notifier', id: 'markdown-attention', adapter: notifier('markdown-attention') },
    { port: 'Notifier', id: 'desktop', adapter: notifier('desktop') },
  ] as AdapterInstance[];
}

test('markdown-attention is on when the tracker is markdown, also without modules.notifiers', () => {
  const picked = pickAdapters(adapters('markdown'), CoreConfigSchema.parse({}));
  assert.deepEqual(picked.notifiers.map((entry) => entry.id), ['markdown-attention']);
});

test('markdown-attention is added once, after the notifiers of the config', () => {
  const picked = pickAdapters(adapters('markdown'), CoreConfigSchema.parse({ modules: { notifiers: ['desktop', 'markdown-attention'] } }));
  assert.deepEqual(picked.notifiers.map((entry) => entry.id), ['desktop', 'markdown-attention']);
  const other = pickAdapters(adapters('markdown'), CoreConfigSchema.parse({ modules: { notifiers: ['desktop'] } }));
  assert.deepEqual(other.notifiers.map((entry) => entry.id), ['desktop', 'markdown-attention']);
});

test('markdown-attention is not added for another tracker', () => {
  const picked = pickAdapters(adapters('jira'), CoreConfigSchema.parse({ modules: { tracker: 'jira' } }));
  assert.deepEqual(picked.notifiers, []);
});
