import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { PartRecord } from '@railhand/core-api';
import { buildPartRecord, buildStoryRecord } from '@railhand/core-testkit';
import { makeFixture, openStory, read } from './helpers.ts';

const PR_URL = 'https://github.yourcompany.example/o/r/pull/7';
const NOTHING = /Nothing waits for you now/;

/**
 * A story in `IMPLEMENTING` with two parts. The history of the story never changes here, as it is for a change of one part.
 * `save` changes the first part, and the store writes `ATTENTION.md` again.
 */
async function storyWithParts(t: TestContext) {
  const fixture = await makeFixture(t);
  const key = await openStory(fixture);
  const history = [{ time: '2026-10-28T09:00:00Z', to: 'IMPLEMENTING' as const, reason: 'plan approved' }];
  const save = async (patch: Partial<PartRecord>): Promise<void> => {
    fixture.clock.advance(1000);
    const parts = [buildPartRecord({ number: 1, ...patch }), buildPartRecord({ number: 2, state: 'PLANNED' })];
    await fixture.runtime.state.save(buildStoryRecord({ key, state: 'IMPLEMENTING', history, parts }));
  };
  const notify = async (kind: 'blocked' | 'pr-ready', action: string): Promise<void> => {
    fixture.clock.advance(1000);
    await fixture.runtime.notifier.notify({ kind, storyKey: key, title: action, action, where: PR_URL, recipients: [] });
  };
  return { save, notify, attention: () => read(fixture.dir, 'ATTENTION.md') };
}

test('TC-1117 the item of a blocked part stays while the part is blocked and goes after the resume', async (t) => {
  const { save, notify, attention } = await storyWithParts(t);
  await save({ state: 'CODING' });
  // The notification is sent before the state of the part changes.
  await notify('blocked', 'Read the report');
  assert.match(await attention(), /Read the report/);
  await save({ state: 'BLOCKED', stateBefore: 'CODING' });
  assert.match(await attention(), /Read the report/);
  await save({ state: 'CODING' });
  assert.match(await attention(), NOTHING);
});

test('TC-1117 the item of a pull request stays during the review and a rebase, and goes when the part is merged', async (t) => {
  const { save, notify, attention } = await storyWithParts(t);
  await save({ state: 'PR_REVIEW' });
  await notify('pr-ready', 'Review the pull request');
  await save({ state: 'HUMAN_REVIEW' });
  assert.match(await attention(), /Review the pull request/);
  // After a rebase the part returns to the human review without a new notification.
  await save({ state: 'REBASING', stateBefore: 'HUMAN_REVIEW' });
  assert.match(await attention(), /Review the pull request/);
  await save({ state: 'HUMAN_REVIEW' });
  assert.match(await attention(), /Review the pull request/);
  await save({ state: 'DONE' });
  assert.match(await attention(), NOTHING);
});
