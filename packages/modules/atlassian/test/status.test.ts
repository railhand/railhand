import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FakeJira } from './fake-jira.ts';
import { makeOnFake } from './helpers.ts';

function inProgress(fake: FakeJira, ...keys: string[]): void {
  for (const key of keys) fake.addIssue({ key, labels: ['railhand'], status: { id: '3', name: 'In Progress' } });
}

const transitionPosts = (server: { requestsTo(method: string, path?: string): unknown[] }, key: string): number => server.requestsTo('POST', `/rest/api/3/issue/${key}/transitions`).length;

test('TC-1806 a project map changes the status of its own keys only', async (t) => {
  const fake = new FakeJira();
  fake.projectStatuses.push('Spec Review');
  inProgress(fake, 'PAY-1', 'PROJ-1');
  const { tracker, server } = await makeOnFake(t, fake, { config: { jira: { projects: { PAY: { workflow: { story: { SPEC_REVIEW: 'Spec Review' } } } } } } });
  assert.deepEqual(await tracker.setStatus('PAY-1', 'SPEC_REVIEW'), { status: 'Spec Review' });
  assert.deepEqual(await tracker.setStatus('PROJ-1', 'SPEC_REVIEW'), { status: 'In Progress' });
  assert.equal(transitionPosts(server, 'PAY-1'), 1);
  assert.equal(transitionPosts(server, 'PROJ-1'), 0);
});

test('TC-1806 the global map and the default map apply, a status ID and the case are accepted', async (t) => {
  const fake = new FakeJira();
  inProgress(fake, 'PAY-1', 'PAY-2');
  const { tracker } = await makeOnFake(t, fake, { config: { jira: { workflow: { story: { HUMAN_REVIEW: 'code review', REVIEWED: '12' }, subTask: { PLANNED: '' } } } } });
  assert.equal((await tracker.setStatus('PAY-1', 'REVIEWED')).status, 'Done');
  assert.equal((await tracker.setStatus('PAY-2', 'IMPLEMENTING')).status, 'In Progress');
});

test('TC-1806 a sub-task uses the sub-task map and a state without a target changes nothing', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-5', parent: 'PAY-1', type: { id: '10002', name: 'Sub-task', subtask: true } });
  const { tracker, server } = await makeOnFake(t, fake);
  assert.equal((await tracker.setStatus('PAY-5', 'PLANNED')).status, 'Ready for Development');
  assert.equal((await tracker.setStatus('PAY-5', 'REBASING')).status, 'Ready for Development');
  assert.equal(transitionPosts(server, 'PAY-5'), 1);
});

test('TC-1806 the fields of jira.workflow.transitionFields go into the transition', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-5', parent: 'PAY-1', type: { id: '10002', name: 'Sub-task', subtask: true } });
  const { tracker, server } = await makeOnFake(t, fake, { config: { jira: { workflow: { subTask: { DONE: 'Done' }, transitionFields: { Done: { resolution: 'Done' } } } } } });
  await tracker.setStatus('PAY-5', 'DONE');
  const body = server.requestsTo('POST', '/rest/api/3/issue/PAY-5/transitions')[0]?.json as { fields: { resolution: { name: string } } };
  assert.deepEqual(body.fields, { resolution: { name: 'Done' } });
});

test('TC-1807 no direct transition gives a permanent error that names both statuses', async (t) => {
  const fake = new FakeJira();
  inProgress(fake, 'PAY-1');
  fake.blockedTargets.add('Ready for Review');
  const { tracker, server } = await makeOnFake(t, fake);
  await assert.rejects(tracker.setStatus('PAY-1', 'HUMAN_REVIEW'), (error: Error & { kind?: string }) => {
    return error.kind === 'permanent' && error.message.startsWith('BLOCKED') && error.message.includes('"In Progress"') && error.message.includes('"Ready for Review"');
  });
  assert.equal(transitionPosts(server, 'PAY-1'), 0);
});

test('TC-1809 a person status gives the signal, and the expected status gives none', async (t) => {
  const fake = new FakeJira();
  inProgress(fake, 'PAY-1');
  const { tracker } = await makeOnFake(t, fake);
  const expected = { status: 'In Progress' };
  assert.deepEqual(await tracker.readSignals('PAY-1', expected), []);
  const cases: [string, string][] = [['Refined', 'answered'], ['Needs Refinement', 'needs-refinement'], ['BLOCKED', 'pause'], ['Done', 'final'], ['Closed', 'final']];
  for (const [status, kind] of cases) {
    fake.setStatus('PAY-1', status);
    assert.deepEqual((await tracker.readSignals('PAY-1', expected)).map((signal) => signal.kind), [kind], status);
  }
  fake.setStatus('PAY-1', 'To Do');
  assert.deepEqual(await tracker.readSignals('PAY-1', expected), []);
});

test('TC-1809 jira.workflow.answered and final change the signals', async (t) => {
  const fake = new FakeJira();
  inProgress(fake, 'PAY-1');
  const { tracker } = await makeOnFake(t, fake, { config: { jira: { workflow: { answered: 'To Do', final: ['Ready for Testing'] } } } });
  fake.setStatus('PAY-1', 'To Do');
  assert.deepEqual((await tracker.readSignals('PAY-1', { status: 'In Progress' })).map((signal) => signal.kind), ['answered']);
  fake.setStatus('PAY-1', 'Done');
  assert.deepEqual(await tracker.readSignals('PAY-1', { status: 'In Progress' }), []);
});

test('TC-1809 a project without Needs Refinement uses the label ai-needs-refinement and ai-refined gives answered', async (t) => {
  const fake = new FakeJira();
  inProgress(fake, 'PAY-1');
  const { tracker, server } = await makeOnFake(t, fake);
  const expected = await tracker.setStatus('PAY-1', 'NEEDS_REFINEMENT');
  assert.deepEqual(expected, { status: 'In Progress', labels: ['ai-needs-refinement'] });
  assert.equal(transitionPosts(server, 'PAY-1'), 0);
  assert.ok(fake.issues.get('PAY-1')?.labels.includes('ai-needs-refinement'));
  assert.deepEqual(await tracker.readSignals('PAY-1', expected), []);
  const issue = fake.issues.get('PAY-1');
  assert.ok(issue);
  issue.labels = ['railhand', 'ai-refined'];
  assert.deepEqual((await tracker.readSignals('PAY-1', expected)).map((signal) => signal.kind), ['answered']);
  await tracker.setStatus('PAY-1', 'ANALYZING');
  assert.deepEqual(issue.labels, ['railhand']);
});

test('TC-1809 a project with the Needs Refinement status moves the issue there', async (t) => {
  const fake = new FakeJira();
  fake.projectStatuses.push('Needs Refinement');
  inProgress(fake, 'PAY-1');
  const { tracker } = await makeOnFake(t, fake);
  assert.deepEqual(await tracker.setStatus('PAY-1', 'NEEDS_REFINEMENT'), { status: 'Needs Refinement' });
  assert.equal(fake.issues.get('PAY-1')?.labels.includes('ai-needs-refinement'), false);
});

test('TC-1809 a project with Needs Refinement and no answered status reads the label ai-refined as answered', async (t) => {
  const fake = new FakeJira();
  fake.projectStatuses.push('Needs Refinement');
  inProgress(fake, 'PAY-1');
  const { tracker } = await makeOnFake(t, fake);
  const expected = await tracker.setStatus('PAY-1', 'NEEDS_REFINEMENT');
  assert.deepEqual(expected, { status: 'Needs Refinement' });
  assert.deepEqual(await tracker.readSignals('PAY-1', expected), []);
  fake.issues.get('PAY-1')?.labels.push('ai-refined');
  assert.deepEqual(await tracker.readSignals('PAY-1', expected), [{ kind: 'answered', detail: 'ai-refined' }]);
});

test('TC-1809 the label ai-refined alone is not read when the project has the answered status and was not asked by label', async (t) => {
  const fake = new FakeJira();
  fake.projectStatuses.push('Needs Refinement', 'Refined');
  inProgress(fake, 'PAY-1');
  const { tracker } = await makeOnFake(t, fake);
  const expected = await tracker.setStatus('PAY-1', 'NEEDS_REFINEMENT');
  fake.issues.get('PAY-1')?.labels.push('ai-refined');
  assert.deepEqual(await tracker.readSignals('PAY-1', expected), []);
});

test('TC-1809 an empty status for NEEDS_REFINEMENT uses the labels', async (t) => {
  const fake = new FakeJira();
  inProgress(fake, 'PAY-1');
  const { tracker, server } = await makeOnFake(t, fake, { config: { jira: { workflow: { story: { NEEDS_REFINEMENT: '' } } } } });
  const expected = await tracker.setStatus('PAY-1', 'NEEDS_REFINEMENT');
  assert.deepEqual(expected, { status: 'In Progress', labels: ['ai-needs-refinement'] });
  assert.equal(transitionPosts(server, 'PAY-1'), 0);
  fake.issues.get('PAY-1')?.labels.push('ai-refined');
  assert.deepEqual((await tracker.readSignals('PAY-1', expected)).map((signal) => signal.kind), ['answered']);
});

test('TC-1806 the transition fields of a project win over jira.workflow also with other letter case', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-5', parent: 'PAY-1', type: { id: '10002', name: 'Sub-task', subtask: true } });
  const jira = {
    workflow: { transitionFields: { Done: { resolution: 'Done' }, Closed: { resolution: 'Rejected' } } },
    projects: { PAY: { workflow: { subTask: { DONE: 'Done' }, transitionFields: { done: { resolution: 'Fixed' } } } } },
  };
  const { tracker, server } = await makeOnFake(t, fake, { config: { jira } });
  await tracker.setStatus('PAY-5', 'DONE');
  const body = server.requestsTo('POST', '/rest/api/3/issue/PAY-5/transitions')[0]?.json as { fields: unknown };
  assert.deepEqual(body.fields, { resolution: { name: 'Fixed' } });
});
