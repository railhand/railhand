import assert from 'node:assert/strict';
import { mkdir, readdir, truncate, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { OrchError } from '@railhand/core-api';
import type { AuthUser } from '@railhand/core-api';
import { buildStartRequest } from '@railhand/core-testkit';
import { createControlApi } from '../../src/engine/control.ts';
import { fileLink } from '../link-helpers.ts';
import { buildRecord, makeEngine } from './helpers.ts';
import type { EngineHarness } from './helpers.ts';

const LOCAL: AuthUser = { id: 'local', name: 'Local user', groups: [] };

async function requestFiles(h: EngineHarness): Promise<string[]> {
  return (await readdir(h.paths.requestsDir).catch(() => [] as string[])).filter((name) => name.endsWith('.json'));
}

test('addIssue for a story that is already tracked gives a plain error and writes no request', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('IMPLEMENTING'));
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0001', title: 'x' }));
  await assert.rejects(() => createControlApi(h.orch).addIssue('TASK-0001', LOCAL), /TASK-0001 is already tracked \(state IMPLEMENTING\)/);
  assert.deepEqual(await requestFiles(h), []);
  await h.orch.stop();
});

test('local mode: a person with a tracker account other than the configured user cannot add a story', async (t) => {
  const h = await makeEngine(t);
  h.tracker.addUser({ id: 'acc-99', name: 'Other Person', email: 'other@yourcompany.example' });
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0950', title: 'x', owner: 'colleague' }));
  const other: AuthUser = { id: 'oidc-5', name: 'Other', email: 'other@yourcompany.example', groups: [] };
  await assert.rejects(() => createControlApi(h.orch).addIssue('TASK-0950', other), /In local mode only the configured user can add a story/);
  assert.deepEqual(await requestFiles(h), []);
  await h.orch.stop();
});

test('local mode: the configured user with a tracker account can add a story with his own login email', async (t) => {
  const h = await makeEngine(t, { config: { user: { name: 'jdoe' } } });
  h.tracker.addUser({ id: 'acc-77', name: 'Una User', email: 'una@yourcompany.example' });
  h.tracker.setCurrentUser({ id: 'acc-77', name: 'Una User', email: 'una@yourcompany.example' });
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0951', title: 'x', owner: 'colleague' }));
  const una: AuthUser = { id: 'oidc-7', name: 'Una', email: 'una@yourcompany.example', groups: [] };
  await createControlApi(h.orch).addIssue('TASK-0951', una);
  await h.orch.settled();
  assert.equal((await h.state.load('TASK-0951'))?.owner, 'acc-77');
  await h.orch.stop();
});

test('the login ID local is the configured user only in local mode', async (t) => {
  const h = await makeEngine(t, { config: { mode: 'service', user: { name: 'jdoe' } } });
  h.tracker.setCurrentUser({ id: 'jdoe-id', name: 'J Doe', email: 'jdoe@yourcompany.example' });
  const service = createControlApi(h.orch, { mode: 'service' });
  assert.equal(await service.currentTrackerUser(LOCAL), undefined);
  const local = createControlApi(h.orch, { mode: 'local' });
  assert.equal((await local.currentTrackerUser(LOCAL))?.id, 'jdoe-id');
  await h.orch.stop();
});

test('addIssue fails when the account lookup fails, so no wrong owner is saved for the story', async (t) => {
  const h = await makeEngine(t, { config: { user: { name: 'jdoe' } } });
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0952', title: 'x', owner: 'colleague' }));
  const down = (): Promise<never> => Promise.reject(new OrchError('transient', 'HTTP 503 from the tracker', { system: 'jira' }));
  Object.assign(h.tracker, { findUserByEmail: down, currentUser: down });
  const una: AuthUser = { id: 'oidc-7', name: 'Una', email: 'una@yourcompany.example', groups: [] };
  const control = createControlApi(h.orch);
  await assert.rejects(() => control.addIssue('TASK-0952', una), (error: unknown) => error instanceof OrchError && error.kind === 'transient' && error.message.includes('HTTP 503'));
  await assert.rejects(() => control.addIssue('TASK-0952', LOCAL), /HTTP 503/);
  assert.deepEqual(await requestFiles(h), []);
  // The list filter of the page only finds nothing.
  assert.equal(await control.currentTrackerUser(una), undefined);
  assert.equal(await control.currentTrackerUser(LOCAL), undefined);
  await h.orch.stop();
});

test('addIssue keeps the fallback owner when the tracker refuses the account lookup for good', async (t) => {
  const h = await makeEngine(t, { config: { user: { name: 'jdoe' } } });
  await h.tracker.acceptStart(buildStartRequest({ key: 'TASK-0953', title: 'x', owner: 'colleague' }));
  const refused = (): Promise<never> => Promise.reject(new OrchError('permanent', 'HTTP 403 from the tracker', { system: 'jira' }));
  Object.assign(h.tracker, { findUserByEmail: refused, currentUser: refused });
  const una: AuthUser = { id: 'oidc-7', name: 'Una', email: 'una@yourcompany.example', groups: [] };
  await createControlApi(h.orch).addIssue('TASK-0953', una);
  assert.equal((await requestFiles(h)).length, 1);
  await h.orch.stop();
});

test('addIssue takes only a regular .md file of at most 1 MB', async (t) => {
  const h = await makeEngine(t);
  Object.assign(h.tracker, { startFromFile: (path: string) => Promise.resolve(`inbox/${basename(path)}`) });
  const control = createControlApi(h.orch);
  const big = join(h.workDir, 'big.md');
  await writeFile(big, '');
  await truncate(big, 1_048_577);
  const exact = join(h.workDir, 'exact.md');
  await writeFile(exact, '');
  await truncate(exact, 1_048_576);
  const secret = join(h.workDir, 'token.txt');
  await writeFile(secret, 'a secret');
  await mkdir(join(h.workDir, 'folder.md'));
  await assert.rejects(() => control.addIssue(secret, LOCAL), /path of a story file that ends with \.md/);
  await assert.rejects(() => control.addIssue('/etc/hosts', LOCAL), /path of a story file that ends with \.md/);
  await assert.rejects(() => control.addIssue(join(h.workDir, 'folder.md'), LOCAL), /not a regular file/);
  await assert.rejects(() => control.addIssue(join(h.workDir, 'missing.md'), LOCAL), /not a regular file/);
  await assert.rejects(() => control.addIssue(big, LOCAL), /larger than 1 MB/);
  assert.match((await control.addIssue(exact, LOCAL)).message, /Story file saved: inbox\/exact\.md/);
  await h.orch.stop();
});

test('addIssue refuses a story file that is a link', async (t) => {
  const h = await makeEngine(t);
  const control = createControlApi(h.orch);
  const secret = join(h.workDir, 'token.txt');
  await writeFile(secret, 'a secret');
  const folder = join(h.workDir, 'story-folder');
  await mkdir(folder);
  await fileLink(secret, folder, join(h.workDir, 'link.md'));
  await assert.rejects(() => control.addIssue(join(h.workDir, 'link.md'), LOCAL), /not a regular file/);
  await h.orch.stop();
});
