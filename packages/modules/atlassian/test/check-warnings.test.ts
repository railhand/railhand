import assert from 'node:assert/strict';
import { test } from 'node:test';
import provider from '../src/index.ts';
import { FakeJira } from './fake-jira.ts';
import { makeOnFake } from './helpers.ts';

test('TC-1808 check() with no project in jira.projects is ok and warns that no workflow was checked', async (t) => {
  const made = await makeOnFake(t, new FakeJira());
  const result = await provider.check(made.instance);
  assert.equal(result.ok, true);
  const warnings = result.warnings ?? [];
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? '', /No project is listed in jira\.projects, so the workflow was not checked/);
  assert.match(warnings[0] ?? '', /railhand atlassian check-workflow <project>/);
  assert.equal(made.server.requestsTo('GET', '/rest/api/3/mypermissions').length, 0);
});

test('TC-1808 check() warns, and does not fail, when the account cannot delete its own attachments', async (t) => {
  const fake = new FakeJira();
  fake.denied.add('DELETE_OWN_ATTACHMENTS');
  const made = await makeOnFake(t, fake, { config: { jira: { projects: { PAY: {} } } } });
  const result = await provider.check(made.instance);
  assert.equal(result.ok, true);
  assert.equal(made.server.requestsTo('GET', '/rest/api/3/mypermissions')[0]?.query.permissions?.includes('DELETE_OWN_ATTACHMENTS'), true);
  const warning = result.warnings?.find((entry) => entry.includes('delete'));
  assert.match(warning ?? '', /^PAY: .*delete its own attachments.*state-history\.json/);
});

test('TC-1808 check() has no attachment warning when the account may delete its own attachments', async (t) => {
  const made = await makeOnFake(t, new FakeJira(), { config: { jira: { projects: { PAY: {} } } } });
  const result = await provider.check(made.instance);
  assert.equal(result.warnings?.some((entry) => entry.includes('delete')), false);
});

test('TC-1808 check() warns about each key of a status map that is not a state, and stays ok', async (t) => {
  const jira = {
    workflow: { story: { HUMAN_REVIW: 'Done', HUMAN_REVIEW: 'Done' }, subTask: { coding: 'Done' } },
    projects: { PAY: { workflow: { story: { CODING: '' }, subTask: { CODING: '' } } } },
  };
  const made = await makeOnFake(t, new FakeJira(), { config: { jira } });
  const result = await provider.check(made.instance);
  assert.equal(result.ok, true);
  const warnings = (result.warnings ?? []).filter((entry) => entry.includes('is not a state'));
  assert.deepEqual(warnings.map((entry) => entry.split(', which')[0]), [
    'jira.workflow.story has the key "HUMAN_REVIW"',
    'jira.workflow.subTask has the key "coding"',
    'jira.projects.PAY.workflow.story has the key "CODING"',
  ]);
});
