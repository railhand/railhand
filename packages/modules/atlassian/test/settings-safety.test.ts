import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSettingsView } from '@railhand/core-api';
import { TOKEN_ENV, EMAIL_ENV, EMAIL } from './helpers.ts';
import { draftOfView, makeSection, SettingsJira } from './settings-rig.ts';

const SECRET = 'secret-token-123';
const JIRA = { workflow: { story: { HUMAN_REVIEW: 'Code Review' } }, projects: { PAY: {} } };
const SECRETS = { [EMAIL_ENV]: EMAIL, [TOKEN_ENV]: SECRET };

test('TC-1830 the section sends only GET requests and no result holds the token', async (t) => {
  const rig = await makeSection(t, new SettingsJira(), JIRA, { secrets: SECRETS });
  const opened = await rig.section.open(rig.input(), rig.signal);
  const loaded = await rig.section.run('load-from-jira', rig.input(draftOfView(opened)), rig.signal);
  const checked = await rig.section.run('validate', rig.input(draftOfView(loaded)), rig.signal);
  const changes = await rig.section.changes(rig.input({ ...draftOfView(loaded), answered: '@text:Refined' }), rig.signal);

  assert.ok(rig.server.requests.length > 0);
  assert.deepEqual([...new Set(rig.server.requests.map((request) => request.method))], ['GET']);
  assert.equal(rig.server.unmatched.length, 0);
  for (const result of [opened, loaded, checked, changes]) {
    const text = JSON.stringify(result);
    assert.ok(!text.includes(SECRET));
    assert.ok(!text.includes(EMAIL));
  }
  for (const view of [opened, loaded, checked]) {
    const parsed = parseSettingsView(view, rig.section.actions.map((action) => action.id));
    assert.ok(parsed.ok, JSON.stringify(parsed));
  }
});

test('TC-1830 an abort of the signal ends a slow status request at once', async (t) => {
  const jira = new SettingsJira();
  jira.statusDelayMs = 3_000;
  const rig = await makeSection(t, jira, JIRA, { secrets: SECRETS });
  const controller = new AbortController();
  const started = Date.now();
  const call = rig.section.run('load-from-jira', rig.input({ scope: '@all', referenceProject: 'PAY' }), controller.signal);
  const outcome = assert.rejects(call);
  setTimeout(() => {
    controller.abort();
  }, 100);
  await outcome;
  assert.ok(Date.now() - started < 1_500);
  assert.deepEqual([...new Set(rig.server.requests.map((request) => request.method))], ['GET']);
});

test('TC-1830 an abort during the check is not turned into the warning about Jira', async (t) => {
  const jira = new SettingsJira();
  jira.statusDelayMs = 3_000;
  const rig = await makeSection(t, jira, JIRA, { secrets: SECRETS });
  const controller = new AbortController();
  const call = rig.section.run('validate', rig.input({ scope: '@all', referenceProject: 'PAY' }), controller.signal);
  const outcome = assert.rejects(call);
  setTimeout(() => {
    controller.abort();
  }, 100);
  await outcome;
});
