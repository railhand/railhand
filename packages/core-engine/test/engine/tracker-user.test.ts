import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AuthUser } from '@railhand/core-api';
import { buildStartRequest } from '@railhand/core-testkit';
import { createControlApi } from '../../src/engine/control.ts';
import { makeEngine } from './helpers.ts';

const LOCAL: AuthUser = { id: 'local', name: 'Local user', groups: [] };
const GIT_EMAIL = 'git@yourcompany.example';

async function setup(t: Parameters<typeof makeEngine>[0]) {
  const h = await makeEngine(t, { config: { user: { name: 'jdoe', email: GIT_EMAIL } } });
  h.tracker.addUser({ id: 'git-owner', name: 'Owner of the git address', email: GIT_EMAIL });
  h.tracker.setCurrentUser({ id: 'acc-77', name: 'Una User' });
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0960', title: 'x', owner: 'colleague' }));
  return h;
}

test('TC-353 the owner of an added story is the account that the tracker gives with currentUser, not the git address', async (t) => {
  const h = await setup(t);
  await createControlApi(h.orch).addIssue('TASK-0960', LOCAL);
  await h.orch.settled();
  assert.equal((await h.state.load('TASK-0960'))?.owner, 'acc-77');
  assert.equal(h.tracker.calls.of('findUserByEmail').some((call) => call.args[0] === GIT_EMAIL), false);
  await h.orch.stop();
});

test('TC-353 the local user is the account of currentUser, and a tracker without currentUser gives no account', async (t) => {
  const h = await setup(t);
  assert.equal((await createControlApi(h.orch).currentTrackerUser(LOCAL))?.id, 'acc-77');
  await h.orch.stop();
  const plain = await makeEngine(t, { config: { user: { name: 'jdoe', email: GIT_EMAIL } } });
  plain.tracker.addUser({ id: 'git-owner', name: 'Owner of the git address', email: GIT_EMAIL });
  assert.equal(await createControlApi(plain.orch).currentTrackerUser(LOCAL), undefined);
  await plain.orch.stop();
});
