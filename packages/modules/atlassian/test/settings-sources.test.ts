import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftOfView, findElement, makeSection, mappingOf, selectOf, SettingsJira } from './settings-rig.ts';

const STORY_ROW = (view: Awaited<ReturnType<Awaited<ReturnType<typeof makeSection>>['section']['open']>>, state: string) =>
  mappingOf(view, 'story').rows.find((row) => row.key === state);

test('TC-1823 a value from an argument or from a preset in the block of a project stays inherited and says where it comes from', async (t) => {
  const jira = { projects: { PAY: { workflow: { story: { REVIEWED: 'Done', REVIEWING: 'Closed' }, answered: 'Checked' } } } };
  const rig = await makeSection(t, new SettingsJira(), jira);
  const sources = {
    'jira.projects.PAY.workflow.story.REVIEWED': { kind: 'argument' },
    'jira.projects.PAY.workflow.story.REVIEWING': { kind: 'preset', name: 'team.yaml' },
    'jira.projects.PAY.workflow.answered': { kind: 'preset', name: 'team.yaml' },
  } as const;
  const view = await rig.section.run('change-scope', rig.input({ scope: 'PAY' }, sources), rig.signal);
  assert.equal(mappingOf(view, 'story').value.REVIEWED, '@inherit');
  assert.equal(STORY_ROW(view, 'REVIEWED')?.source, 'argument');
  assert.equal(STORY_ROW(view, 'REVIEWING')?.source, 'preset team.yaml');
  assert.equal(selectOf(view, 'answered').value, '@inherit');
  const changes = await rig.section.changes(rig.input(draftOfViewWith(view), sources), rig.signal);
  assert.deepEqual(changes.changes, [{ path: ['jira', 'projects', 'PAY', 'workflow'] }]);
});

function draftOfViewWith(view: Parameters<typeof draftOfView>[0]): ReturnType<typeof draftOfView> {
  return { ...draftOfView(view), scope: 'PAY' };
}

test('TC-1823 a value of a preset still counts in the check, so a status of the preset that is also final is an error', async (t) => {
  const rig = await makeSection(t, new SettingsJira(), { workflow: { answered: 'Done' }, projects: { PAY: {} } });
  const sources = { 'jira.workflow.answered': { kind: 'preset', name: 'team.yaml' } } as const;
  const view = await rig.section.run('validate', rig.input({ scope: '@all', referenceProject: 'PAY' }, sources), rig.signal);
  assert.ok(view.messages.some((message) => message.level === 'error' && message.text.includes('Done is in answered and in final')), JSON.stringify(view.messages));
});

test('TC-1823 a key that a variable gives and that the draft sets gives a warning, and an inherited key gives none', async (t) => {
  const rig = await makeSection(t, new SettingsJira(), { workflow: { story: { REVIEWED: 'Done' }, answered: 'Reviewed', final: ['Closed'] }, projects: { PAY: {} } });
  const sources = {
    'jira.workflow.story.REVIEWED': { kind: 'env', name: 'RAILHAND__JIRA__WORKFLOW__STORY__REVIEWED' },
    'jira.workflow.answered': { kind: 'env', name: 'RAILHAND__JIRA__WORKFLOW__ANSWERED' },
    'jira.workflow.final': { kind: 'env', name: 'RAILHAND__JIRA__WORKFLOW__FINAL' },
  } as const;
  const quiet = await rig.section.run('validate', rig.input({ scope: '@all', referenceProject: 'PAY' }, sources), rig.signal);
  assert.equal(quiet.messages.filter((message) => message.text.startsWith('The variable')).length, 0);
  const draft = { scope: '@all', referenceProject: 'PAY', story: { REVIEWED: '@text:Closed' }, answered: '@text:Refined', finalInherit: false, final: ['@text:Done'] };
  const loud = await rig.section.run('validate', rig.input(draft, sources), rig.signal);
  const warnings = loud.messages.filter((message) => message.text.startsWith('The variable')).map((message) => message.text);
  assert.equal(warnings.length, 3, JSON.stringify(warnings));
  assert.match(warnings.join('\n'), /RAILHAND__JIRA__WORKFLOW__STORY__REVIEWED sets story\.REVIEWED\. It wins over the config file/);
  assert.match(warnings.join('\n'), /RAILHAND__JIRA__WORKFLOW__ANSWERED sets answered\./);
  assert.match(warnings.join('\n'), /RAILHAND__JIRA__WORKFLOW__FINAL sets final\./);
});

test('TC-1822 a draft with values of a wrong type inherits and does not stop the section', async (t) => {
  const rig = await makeSection(t, new SettingsJira(), { projects: { PAY: {} } });
  const draft = {
    scope: 5,
    story: 5,
    subTask: ['a'],
    answered: 7,
    finalInherit: 'no',
    final: [1, 2],
    transitionFields: [{ status: 3, field: true, type: '', value: 4 }, 'x'],
  } as unknown as Parameters<typeof rig.input>[0];
  const view = await rig.section.run('validate', rig.input(draft), rig.signal);
  assert.equal(selectOf(view, 'scope').value, '@all');
  assert.equal(mappingOf(view, 'story').value.REVIEWED, '@inherit');
  assert.equal(selectOf(view, 'answered').value, '@inherit');
});

test('TC-1822 an unknown action is a permanent error', async (t) => {
  const rig = await makeSection(t, new SettingsJira(), {});
  await assert.rejects(rig.section.run('nope', rig.input({}), rig.signal), /no action "nope"/);
});

test('TC-1823 a transition field of a preset, a variable or an argument has no row and is not written into the file', async (t) => {
  const transitionFields = { Done: { resolution: 'Done', labels: ['a'], meta: { x: 1 } }, Closed: { resolution: null, comment: 'x', flag: true, mixed: { own: 1, other: 2 } } };
  const rig = await makeSection(t, new SettingsJira(), { workflow: { transitionFields }, projects: { PAY: {} } });
  const preset = { kind: 'preset', name: 'team.yaml' } as const;
  const sources = {
    'jira.workflow.transitionFields.Done.resolution': preset,
    'jira.workflow.transitionFields.Done.labels': { kind: 'argument' },
    'jira.workflow.transitionFields.Done.meta.x': preset,
    'jira.workflow.transitionFields.Closed.resolution': preset,
    'jira.workflow.transitionFields.Closed.flag': { kind: 'env', name: 'RAILHAND__JIRA__WORKFLOW__TRANSITION_FIELDS' },
    'jira.workflow.transitionFields.Closed.mixed.other': preset,
  } as const;
  const view = await rig.section.open(rig.input(undefined, sources), rig.signal);
  const rows = findElement(view, 'transitionFields');
  assert.deepEqual(rows.type === 'rows' && rows.value.map((row) => row.field), ['comment']);
  const changes = await rig.section.changes(rig.input(draftOfView(view), sources), rig.signal);
  // A map that the file gives in part is kept as a whole, so no value of the file is lost.
  assert.deepEqual(changes.changes, [{ path: ['jira', 'workflow'], value: { transitionFields: { Closed: { mixed: { own: 1, other: 2 }, comment: 'x' } } } }]);
});
