import assert from 'node:assert/strict';
import { test } from 'node:test';
import { makeFixture, openStory } from './helpers.ts';

test('TC-1116 currentUser is the owner of the config, as account ID and as name', async (t) => {
  const fixture = await makeFixture(t, { owner: 'jdoe' });
  assert.deepEqual(await fixture.runtime.tracker.currentUser(), { id: 'jdoe', name: 'jdoe' });
});

test('TC-1116 the account of currentUser is the reporter and the assignee of a story without owner', async (t) => {
  const fixture = await makeFixture(t, { owner: 'una' });
  const key = await openStory(fixture);
  const account = await fixture.runtime.tracker.currentUser();
  const issue = await fixture.runtime.tracker.readIssue(key);
  assert.equal(issue.reporter?.id, account?.id);
  assert.equal(issue.assignee?.id, account?.id);
  // A folder has no user list, so no email gives an account (AC-1110.4).
  assert.equal(await fixture.runtime.tracker.findUserByEmail('una@yourcompany.example'), undefined);
});
