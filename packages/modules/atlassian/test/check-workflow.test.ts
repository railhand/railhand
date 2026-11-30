import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ModuleCommand } from '@railhand/core-api';
import provider from '../src/index.ts';
import { FakeJira } from './fake-jira.ts';
import { fixtureRoute, makeModule, makeOnFake, type Made } from './helpers.ts';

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
