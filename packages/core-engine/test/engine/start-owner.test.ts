import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import type { AuthUser, StartRequest } from '@railhand/core-api';
import { buildStartRequest } from '@railhand/core-testkit';
import { createControlApi } from '../../src/engine/control.ts';
import { writeRequest } from '../../src/work/requests.ts';
import { buildRecord, makeEngine } from './helpers.ts';

type Harness = Awaited<ReturnType<typeof makeEngine>>;

const LOCAL: AuthUser = { id: 'local', name: 'Local user', groups: [] };

async function issueOfColleague(h: Harness, key: string): Promise<void> {
  await h.tracker.acceptStart(buildStartRequest({ key, title: 'Reported by a colleague', owner: 'colleague' }));
}

/** A tick without a poll, so only the start request of the person makes the record (no recovery by `listChanged`). */
async function tickOnce(h: Harness): Promise<void> {
  await h.orch.tick({ poll: false });
  await h.orch.stop();
}

/** The request of the last `acceptStart` call of the tracker. */
function accepted(h: Harness): StartRequest | undefined {
  return h.tracker.calls.of('acceptStart').at(-1)?.args[0] as StartRequest | undefined;
}

test('TC-371 local mode: a start of a key from the command line gets the configured user as owner and is marked explicit', async (t) => {
  const h = await makeEngine(t);
  await issueOfColleague(h, 'TASK-0910');
  await h.orch.start('TASK-0910');
  await tickOnce(h);
  assert.equal((await h.state.load('TASK-0910'))?.owner, 'jdoe');
  assert.equal(accepted(h)?.explicit, true);
});

test('TC-371 local mode: the tracker account of the configured person owns a start from a request file and from the web page', async (t) => {
  const h = await makeEngine(t);
  h.tracker.setCurrentUser({ id: 'acc-77', name: 'Una User', email: 'una@yourcompany.example' });
  await issueOfColleague(h, 'TASK-0911');
  await writeRequest(h.workDir, { schemaVersion: 1, command: 'start', args: ['TASK-0911'], user: 'jdoe', time: h.clock.now().toISOString() });
  await h.orch.tick({ poll: false });
  assert.equal((await h.state.load('TASK-0911'))?.owner, 'acc-77');
  assert.equal(accepted(h)?.explicit, true);
  await issueOfColleague(h, 'TASK-0912');
  await createControlApi(h.orch).addIssue('TASK-0912', LOCAL);
  await h.orch.settled();
  assert.equal((await h.state.load('TASK-0912'))?.owner, 'acc-77');
  assert.equal(accepted(h)?.explicit, true);
  await h.orch.stop();
});

test('TC-371 service mode: a start of a key from the command line keeps the reporter as owner', async (t) => {
  const h = await makeEngine(t, { config: { mode: 'service' } });
  await issueOfColleague(h, 'TASK-0913');
  await h.orch.start('TASK-0913');
  await tickOnce(h);
  assert.equal((await h.state.load('TASK-0913'))?.owner, 'colleague');
});

test('TC-371 local mode: a refused account lookup gives user.name, and a short tracker problem stops the start', async (t) => {
  const h = await makeEngine(t);
  await issueOfColleague(h, 'TASK-0914');
  h.tracker.currentUser = () => Promise.reject(new OrchError('transient', 'Jira answers 503'));
  await assert.rejects(h.orch.start('TASK-0914'), /503/);
  h.tracker.currentUser = () => Promise.reject(new OrchError('permanent', 'No right to read users'));
  await h.orch.start('TASK-0914');
  assert.equal(h.orch.pendingStarts[0]?.owner, 'jdoe');
  await h.orch.stop();
});

/** A tracked story of `owner` that the tracker does not list, like a Jira story that was assigned to another person. */
async function leftOutStory(h: Harness, key: string, owner: string): Promise<void> {
  await issueOfColleague(h, key);
  await h.state.save({ ...buildRecord('SPEC_DRAFTING'), key, owner });
  h.state.listActive = () => Promise.resolve([]);
}

test('TC-372 an explicit start takes back an own story that the tracker does not list any more', async (t) => {
  const h = await makeEngine(t);
  await leftOutStory(h, 'TASK-0920', 'jdoe');
  await h.orch.start('TASK-0920');
  await tickOnce(h);
  assert.equal(accepted(h)?.explicit, true);
  // The first call is the setup of the issue.
  assert.equal(h.tracker.calls.of('acceptStart').length, 2);
  assert.equal((await h.state.load('TASK-0920'))?.state, 'SPEC_DRAFTING');
});

test('TC-372 the web page adds an own story again that the tracker does not list any more', async (t) => {
  const h = await makeEngine(t);
  await leftOutStory(h, 'TASK-0921', 'jdoe');
  await createControlApi(h.orch).addIssue('TASK-0921', LOCAL);
  await h.orch.settled();
  assert.equal(accepted(h)?.explicit, true);
  await h.orch.stop();
});

test('TC-372 an explicit start of a story that another person started changes nothing', async (t) => {
  const h = await makeEngine(t);
  await leftOutStory(h, 'TASK-0922', 'alex');
  await h.orch.start('TASK-0922');
  await tickOnce(h);
  // Only the setup of the issue.
  assert.equal(h.tracker.calls.of('acceptStart').length, 1);
  await assert.rejects(createControlApi(h.orch).addIssue('TASK-0922', LOCAL), /already tracked/);
});

test('TC-2010 a start of a key keeps the repository and the pull request of the issue', async (t) => {
  const h = await makeEngine(t);
  await issueOfColleague(h, 'TASK-0915');
  const url = 'https://github.yourcompany.example/yourcompany/sample/pull/1';
  const read = h.tracker.readIssue.bind(h.tracker);
  h.tracker.readIssue = async (key) => ({ ...(await read(key)), repository: 'github:yourcompany/sample', links: [{ url, relation: 'pull request' }] });
  await h.orch.start('TASK-0915');
  await tickOnce(h);
  const record = await h.state.load('TASK-0915');
  assert.deepEqual([record?.repository, record?.pullRequestUrl], ['github:yourcompany/sample', url]);
});
