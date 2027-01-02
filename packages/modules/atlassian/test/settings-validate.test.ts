import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SettingsDraft, SettingsMessage } from '@railhand/core-api';
import { draftOfView, makeSection, mappingOf, SettingsJira, standardTypes, type SectionRig } from './settings-rig.ts';

const JIRA = { workflow: { story: { HUMAN_REVIEW: 'Code Review' } }, projects: { PAY: {}, OPS: {} } };
const INFO_END =
  'Statuses and permissions were checked. Transitions between statuses were not checked. Without a direct transition the story becomes BLOCKED while it runs (AC-1803.2).';

/** `PAY` has the status `Code Review`, `OPS` has not. Neither has `Needs Refinement`. */
function twoProjects(): SettingsJira {
  const jira = new SettingsJira();
  jira.types.set(
    'PAY',
    standardTypes().map((type) => (type.statuses.includes('Code Review') ? type : { ...type, statuses: [...type.statuses, 'Code Review'] })),
  );
  jira.types.set('OPS', [
    { name: 'Story', statuses: ['To Do', 'In Progress', 'Ready for Review', 'BLOCKED', 'Refined', 'Done', 'Closed'] },
    { name: 'Sub-task', subtask: true, statuses: ['To Do', 'In Progress', 'Ready for Review', 'Ready for Development', 'Ready for Testing', 'BLOCKED', 'Done', 'Closed'] },
  ]);
  return jira;
}

async function messagesOf(rig: SectionRig, change: SettingsDraft = {}): Promise<SettingsMessage[]> {
  const opened = draftOfView(await rig.section.open(rig.input(), rig.signal));
  const loaded = await rig.section.run('load-from-jira', rig.input({ ...opened, referenceProject: 'PAY' }), rig.signal);
  const draft = { ...draftOfView(loaded), ...change };
  return (await rig.section.run('validate', rig.input(draft), rig.signal)).messages;
}

function only(messages: SettingsMessage[], level: SettingsMessage['level'], part: string): SettingsMessage[] {
  return messages.filter((message) => message.level === level && message.text.includes(part));
}

test('TC-1826 E1: a status that one project lacks is an error that names the project, and the project that has it is quiet', async (t) => {
  const rig = await makeSection(t, twoProjects(), JIRA);
  const messages = await messagesOf(rig);
  assert.equal(only(messages, 'error', 'OPS: The status "Code Review" (state HUMAN_REVIEW) does not exist for the issue type Story').length, 1, JSON.stringify(messages));
  assert.equal(only(messages, 'error', 'PAY: ').length, 0);
});

test('TC-1826 E1a: a missing Needs Refinement status is only a warning about the labels', async (t) => {
  const rig = await makeSection(t, twoProjects(), JIRA);
  const messages = await messagesOf(rig);
  const found = only(messages, 'warning', '"Needs Refinement" (state NEEDS_REFINEMENT)');
  assert.equal(found.length, 2);
  assert.ok(found.every((message) => message.text.includes('Labels are used instead')));
});

test('TC-1826 E2: two signals with one status are an error that names the lost signal, also when the text differs in case', async (t) => {
  const rig = await makeSection(t, twoProjects(), JIRA);
  const messages = await messagesOf(rig, { finalInherit: false, final: ['@text:refined', '@text:Done'] });
  const found = only(messages, 'error', 'in answered and in final');
  assert.equal(found.length, 1, JSON.stringify(messages));
  assert.equal(found[0]?.text, 'Refined is in answered and in final. Refined is always read as answered, so the signal final never comes.');
  assert.equal(found[0].fieldId, 'final');
});

test('TC-1826 E2: the status of NEEDS_REFINEMENT or of BLOCKED in final loses the later signal', async (t) => {
  const rig = await makeSection(t, twoProjects(), JIRA);
  const messages = await messagesOf(rig, { finalInherit: false, final: ['@text:BLOCKED'] });
  assert.equal(only(messages, 'error', 'BLOCKED is in blocked and in final. BLOCKED is always read as blocked, so the signal final never comes.').length, 1, JSON.stringify(messages));
});

test('TC-1826 E3: a state that maps to the answered status is an error, for a story state and for a part state', async (t) => {
  const rig = await makeSection(t, twoProjects(), JIRA);
  const base = mappingOf(await rig.section.open(rig.input(), rig.signal), 'story').value;
  const messages = await messagesOf(rig, { story: { ...base, REVIEWED: '@text:Refined' }, subTask: { PLANNED: '@text:Refined' } });
  assert.equal(only(messages, 'error', 'The story state REVIEWED maps to the answered status "Refined"').length, 1, JSON.stringify(messages));
  assert.equal(only(messages, 'error', 'The part state PLANNED maps to the answered status "Refined"').length, 1);
});

test('TC-1850 rule W4: a missing right to edit issues is only a warning that names the project', async (t) => {
  const jira = twoProjects();
  jira.denied.set('OPS', new Set(['EDIT_ISSUES']));
  const rig = await makeSection(t, jira, JIRA);
  const messages = await messagesOf(rig);
  assert.equal(only(messages, 'warning', 'OPS: The user has no permission "Edit issues" in the project OPS').length, 1, JSON.stringify(messages));
  assert.equal(only(messages, 'error', 'Edit issues').length, 0);
});

test('TC-1826 E4: a missing permission is an error that names the project and the permission', async (t) => {
  const jira = twoProjects();
  jira.denied.set('OPS', new Set(['LINK_ISSUES']));
  const rig = await makeSection(t, jira, JIRA);
  const messages = await messagesOf(rig);
  assert.equal(only(messages, 'error', 'OPS: The user has no permission "Link issues" in the project OPS').length, 1, JSON.stringify(messages));
  assert.equal(only(messages, 'error', 'Create attachments').length, 0);
});

test('TC-1826 W1: a story state that maps to a final status is a warning, but not a part state and not DONE or CANCELLED', async (t) => {
  const rig = await makeSection(t, twoProjects(), JIRA);
  const messages = await messagesOf(rig, {
    story: { REVIEWING: '@text:Done', DONE: '@text:Done', CANCELLED: '@text:Closed' },
    subTask: { DONE: '@text:Done' },
  });
  const found = messages.filter((message) => message.text.startsWith('While the story is in'));
  assert.deepEqual(found.map((message) => [message.level, message.text]), [['warning', 'While the story is in REVIEWING, a person who closes the issue is not seen']]);
});

test('TC-1826 I1 and I2: a NEEDS_REFINEMENT without a status gives an info about the labels, and the info of the check is the last message', async (t) => {
  const rig = await makeSection(t, twoProjects(), JIRA);
  const base = mappingOf(await rig.section.open(rig.input(), rig.signal), 'story').value;
  const messages = await messagesOf(rig, { story: { ...base, NEEDS_REFINEMENT: '@none' } });
  assert.equal(only(messages, 'info', 'ai-needs-refinement').length, 1);
  assert.equal(only(messages, 'warning', 'NEEDS_REFINEMENT').length, 0);
  assert.deepEqual(messages.at(-1), { level: 'info', text: INFO_END });
  assert.equal(messages.filter((message) => message.text === INFO_END).length, 1);
});

test('TC-1826 a project scope checks only its own project with the merge of the other layers', async (t) => {
  const rig = await makeSection(t, twoProjects(), JIRA);
  const view = await rig.section.run('change-scope', rig.input({ scope: 'OPS' }), rig.signal);
  const loaded = await rig.section.run('load-from-jira', rig.input(draftOfView(view)), rig.signal);
  const messages = (await rig.section.run('validate', rig.input(draftOfView(loaded)), rig.signal)).messages;
  assert.equal(rig.server.requestsTo('GET', '/rest/api/3/project/PAY/statuses').length, 0);
  assert.equal(only(messages, 'error', 'The status "Code Review" (state HUMAN_REVIEW)').length, 1, JSON.stringify(messages));
  assert.equal(only(messages, 'error', 'OPS: ').length, 0);
});

test('TC-1826 without a project the check gives the warning with the reason, and E2 still runs', async (t) => {
  const rig = await makeSection(t, new SettingsJira(), {});
  const view = await rig.section.run('validate', rig.input({ scope: '@all', referenceProject: '', answered: '@text:Done', finalInherit: false, final: ['@text:Done'] }), rig.signal);
  assert.equal(rig.server.requests.length, 0);
  assert.equal(
    only(view.messages, 'warning', 'Statuses and permissions were not checked: no project is chosen. Run railhand atlassian check-workflow <project> before the start.').length,
    1,
    JSON.stringify(view.messages),
  );
  assert.equal(only(view.messages, 'error', 'Done is in answered and in final').length, 1);
});

test('TC-1827 when nothing was checked the last info does not say that statuses and permissions were checked', async (t) => {
  const end = {
    level: 'info',
    text: 'Transitions between statuses were not checked. Without a direct transition the story becomes BLOCKED while it runs (AC-1803.2).',
  };
  const noProject = await makeSection(t, new SettingsJira(), {});
  const none = await noProject.section.run('validate', noProject.input({ scope: '@all', referenceProject: '' }), noProject.signal);
  assert.deepEqual(none.messages.at(-1), end);

  const jira = new SettingsJira();
  jira.failing = true;
  const down = await makeSection(t, jira, { projects: { PAY: {} } });
  const failed = await down.section.changes(down.input(draftOfView(await down.section.open(down.input(), down.signal))), down.signal);
  assert.deepEqual(failed.messages.at(-1), end);
  assert.equal(failed.messages.filter((message) => message.text.includes('were checked')).length, 0);
});

test('TC-1827 when Jira does not answer the check gives one warning, E2 still runs by the text, and Generate may go on', async (t) => {
  const jira = new SettingsJira();
  jira.failing = true;
  const rig = await makeSection(t, jira, { projects: { PAY: {} } });
  const opened = draftOfView(await rig.section.open(rig.input(), rig.signal));
  const draft = { ...opened, answered: '@text:Done', finalInherit: false, final: ['@text:done'] };

  const view = await rig.section.run('validate', rig.input(draft), rig.signal);
  const warnings = view.messages.filter((message) => message.level === 'warning');
  assert.equal(warnings.length, 1);
  assert.match(warnings[0]?.text ?? '', /^Statuses and permissions were not checked: .+\. Run railhand atlassian check-workflow PAY before the start\.$/);
  const errors = view.messages.filter((message) => message.level === 'error');
  assert.deepEqual(errors.map((message) => message.text), ['Done is in answered and in final. Done is always read as answered, so the signal final never comes.']);

  const result = await rig.section.changes(rig.input(draft), rig.signal);
  assert.deepEqual(result.messages.filter((message) => message.level !== 'info'), view.messages.filter((message) => message.level !== 'info'));
  assert.deepEqual(result.changes, [{ path: ['jira', 'workflow'], value: { answered: 'Done', final: ['done'] } }]);

  const fine = await rig.section.changes(rig.input({ ...draft, final: ['@text:Closed'] }), rig.signal);
  assert.equal(fine.messages.filter((message) => message.level === 'error').length, 0);
  assert.equal(fine.messages.filter((message) => message.level === 'warning').length, 1);
});

const TYPO = { final: ['Done', 'Closd'], transitionFields: { Don: { resolution: 'Done' } } };

test('TC-1856 W5: a status of final or transitionFields that a project does not have is a warning for each project, and Generate goes on', async (t) => {
  const jira = { workflow: TYPO, projects: { PAY: {}, OPS: {} } };
  const rig = await makeSection(t, twoProjects(), jira);
  const messages = await messagesOf(rig);
  const found = messages.filter((message) => message.text.includes('is not in the workflow'));
  assert.deepEqual(
    found.map((message) => [message.level, message.text.split(' is not in')[0]]),
    [
      ['warning', 'PAY: The status "Closd" (final)'],
      ['warning', 'PAY: The status "Don" (transitionFields)'],
      ['warning', 'OPS: The status "Closd" (final)'],
      ['warning', 'OPS: The status "Don" (transitionFields)'],
    ],
    JSON.stringify(messages),
  );
  assert.equal(messages.filter((message) => message.level === 'error').length, 0);

  const opened = draftOfView(await rig.section.open(rig.input(), rig.signal));
  const result = await rig.section.changes(rig.input({ ...opened, referenceProject: 'PAY' }), rig.signal);
  assert.equal(result.messages.filter((message) => message.text.includes('is not in the workflow')).length, 4);
  assert.deepEqual(result.changes, [{ path: ['jira', 'workflow'], value: TYPO }]);
});

test('TC-1857 W5 also counts the statuses of transitionFields that a preset gives, which are not written', async (t) => {
  const rig = await makeSection(t, twoProjects(), { workflow: { transitionFields: { Don: { resolution: 'Done' } } }, projects: { PAY: {} } });
  const sources = { 'jira.workflow.transitionFields.Don.resolution': { kind: 'preset', name: 'team.yaml' } } as const;
  const opened = draftOfView(await rig.section.open(rig.input(undefined, sources), rig.signal));
  const result = await rig.section.changes(rig.input(opened, sources), rig.signal);
  assert.equal(result.messages.filter((message) => message.level === 'warning' && message.text.startsWith('The status "Don" (transitionFields)')).length, 1, JSON.stringify(result.messages));
  assert.deepEqual(result.changes, [{ path: ['jira', 'workflow'] }]);
});
