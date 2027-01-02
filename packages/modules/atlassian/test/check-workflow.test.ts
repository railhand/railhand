import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleCommand } from '@railhand/core-api';
import provider from '../src/index.ts';
import { FakeJira } from './fake-jira.ts';
import { fixtureRoute, makeModule, makeOnFake, type Made } from './helpers.ts';
import { SettingsJira } from './settings-rig.ts';

async function run(made: Made, args: string[]): Promise<{ code: number; out: string; err: string }> {
  const command: ModuleCommand | undefined = made.instance.commands?.find((entry) => entry.name === 'check-workflow');
  assert.ok(command);
  let out = '';
  let err = '';
  const code = await command.run(args, { out: (text) => (out += text), err: (text) => (err += text) });
  return { code, out, err };
}

test('TC-1808 a mapped status that the project does not have gives exit 1 with its name', async (t) => {
  const made = await makeOnFake(t, new FakeJira(), { config: { jira: { workflow: { story: { HUMAN_REVIEW: 'Code Review' } } } } });
  const result = await run(made, ['PAY']);
  assert.equal(result.code, 1);
  assert.match(result.err, /"Code Review" \(state HUMAN_REVIEW\)/);
});

test('TC-1808 the default map passes, a missing Needs Refinement is only a warning, and the project key is read in any case', async (t) => {
  const made = await makeOnFake(t, new FakeJira());
  const result = await run(made, ['pay']);
  assert.equal(result.code, 0);
  assert.match(result.out, /Labels are used instead/);
  assert.match(result.out, /ai-refined/);
  assert.match(result.out, /ready/);
  assert.equal(made.server.requestsTo('GET', '/rest/api/3/mypermissions')[0]?.query.projectKey, 'PAY');
});

test('TC-1808 missing rights give exit 1', async (t) => {
  const fake = new FakeJira();
  fake.denied.add('CREATE_ATTACHMENTS');
  const result = await run(await makeOnFake(t, fake), ['PAY']);
  assert.equal(result.code, 1);
  assert.match(result.err, /Create attachments/);
});

test('TC-1808 a project without a sub-task type of the config gives exit 1, and a wrong call gives exit 2', async (t) => {
  const made = await makeOnFake(t, new FakeJira(), { config: { jira: { subTask: { issueType: 'Task list' } } } });
  const result = await run(made, ['PAY']);
  assert.equal(result.code, 1);
  assert.match(result.err, /Task list/);
  assert.equal((await run(made, [])).code, 2);
});

test('TC-1808 a project with fixtures of the statuses answer is checked', async (t) => {
  const made = await makeModule(t, [
    fixtureRoute('GET', '/rest/api/3/project/PAY/statuses', 'project-statuses.json'),
    fixtureRoute('GET', '/rest/api/3/mypermissions', 'permissions-missing.json'),
  ]);
  const result = await run(made, ['PAY']);
  assert.equal(result.code, 1);
  assert.match(result.err, /Create attachments/);
  assert.doesNotMatch(result.err, /Link issues/);
  assert.doesNotMatch(result.err, /state/);
});

test('TC-1808 check() runs the workflow check for the projects of the config', async (t) => {
  const made = await makeOnFake(t, new FakeJira(), { config: { jira: { projects: { PAY: { workflow: { story: { HUMAN_REVIEW: 'Code Review' } } } } } } });
  const result = await provider.check(made.instance);
  assert.equal(result.ok, false);
  assert.match(result.message, /PAY: .*Code Review/);
});

/** `Closed` is only a status of the sub-task type. `Archived` and `Parked` are only statuses of types that the module does not use. */
function typesWithOwnStatuses(): SettingsJira {
  const jira = new SettingsJira();
  jira.types.set('PAY', [
    { name: 'Story', statuses: ['In Progress', 'Ready for Review', 'BLOCKED', 'Refined', 'Needs Refinement', { name: 'Done', id: '12' }] },
    { name: 'Sub-task', subtask: true, statuses: ['In Progress', 'Ready for Review', 'Ready for Development', 'Ready for Testing', 'BLOCKED', 'Closed'] },
    { name: 'Epic', statuses: ['Archived'] },
    { name: 'Other sub-task', subtask: true, statuses: ['Parked'] },
  ]);
  return jira;
}

const notListed = (status: string, key: string, effect: string): string => `The status "${status}" (${key}) is not in the workflow of the project PAY, so ${effect}.`;
const finalWarning = (status: string): string => notListed(status, 'final', 'it never shows that a person closed the issue');
const fieldsWarning = (status: string): string => notListed(status, 'transitionFields', 'its fields are never sent');

test('TC-1855 a status of final or transitionFields that the project does not have is a warning in check-workflow and check()', async (t) => {
  const workflow = { final: ['done', 'Closed', 'Closd', 'Archived'], transitionFields: { '12': { resolution: 'Done' }, Parked: { resolution: 'Done' } } };
  const jira = { workflow, projects: { PAY: { workflow: { transitionFields: { Don: { resolution: 'Done' } } } } } };
  const myself = { method: 'GET', path: '/rest/api/3/myself', json: { accountId: 'jdoe', displayName: 'Jane Doe' } };
  const made = await makeModule(t, [...typesWithOwnStatuses().routes(), myself], { config: { jira } });
  const expected = [finalWarning('Closd'), finalWarning('Archived'), fieldsWarning('Parked'), fieldsWarning('Don')];

  const result = await run(made, ['PAY']);
  assert.equal(result.code, 0);
  assert.equal(result.err, '');
  assert.deepEqual(result.out.split('\n').filter((line) => line.includes('is not in the workflow')), expected.map((text) => `WARNING: ${text}`));

  const checked = await provider.check(made.instance);
  assert.equal(checked.ok, true);
  assert.deepEqual(checked.warnings, expected.map((text) => `PAY: ${text}`));
});

test('TC-1855 the default final list is checked too', async (t) => {
  const fake = new FakeJira();
  fake.projectStatuses = fake.projectStatuses.filter((name) => name !== 'Closed');
  const result = await run(await makeOnFake(t, fake, { config: { jira: { workflow: { subTask: { CANCELLED: 'Done' } } } } }), ['PAY']);
  assert.equal(result.code, 0);
  assert.match(result.out, /WARNING: The status "Closed" \(final\) is not in the workflow of the project PAY/);
  assert.doesNotMatch(result.out, /"Done" \(final\)/);
});
