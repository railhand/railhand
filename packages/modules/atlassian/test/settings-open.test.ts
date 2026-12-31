import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PART_STATES, parseSettingsView, STORY_STATES } from '@railhand/core-api';
import { CONFIG_FILE, draftOfView, findElement, makeSection, mappingOf, selectOf, SettingsJira, topIds } from './settings-rig.ts';

const JIRA = { workflow: { story: { HUMAN_REVIEW: 'Code Review' } }, projects: { PAY: {} } };

test('TC-1826 the info about the labels says which label answers when the project has no answered status', async (t) => {
  const rig = await makeSection(t, new SettingsJira(), JIRA);
  const info = findElement(await rig.section.open(rig.input(), rig.signal), 'info-labels');
  assert.equal(
    info.type === 'info' && info.text,
    'When NEEDS_REFINEMENT has no status, the labels ai-needs-refinement and ai-refined are used. When the project has no answered status, the label ai-refined is used (AC-1804.2).',
  );
});

test('TC-1822 open makes no request and gives the section, its actions and the elements in order', async (t) => {
  const rig = await makeSection(t, new SettingsJira(), JIRA);
  const { section } = rig;
  assert.equal(section.id, 'atlassian.jira-workflow');
  assert.equal(section.title, 'Jira workflow');
  assert.deepEqual(section.configPaths, ['jira.workflow', 'jira.projects.*.workflow']);
  assert.deepEqual(section.changesEffect, { kind: 'reads-external', label: 'Reads Jira' });
  assert.deepEqual(
    section.actions.map((action) => [action.id, action.label, action.discardsDraft, action.effect]),
    [
      ['load-from-jira', 'Load projects and statuses from Jira', false, { kind: 'reads-external', label: 'Reads Jira' }],
      ['change-scope', 'Change the scope', true, { kind: 'reads-external', label: 'Reads Jira' }],
      ['validate', 'Check', false, { kind: 'reads-external', label: 'Reads Jira' }],
    ],
  );

  const view = await section.open(rig.input(), rig.signal);
  assert.equal(rig.server.requests.length, 0);
  assert.equal(view.sectionId, 'atlassian.jira-workflow');
  const checked = parseSettingsView(view, section.actions.map((action) => action.id));
  assert.ok(checked.ok, JSON.stringify(checked));
  assert.deepEqual(topIds(view), [
    'scope-group',
    'story',
    'subTask',
    'answered',
    'finalInherit',
    'final',
    'transitionFields',
    'info-not-loaded',
    'info-labels',
    'info-answered',
    'info-restart',
    'action-validate',
  ]);
  const group = findElement(view, 'scope-group');
  assert.equal(group.type, 'group');
  assert.deepEqual(group.children.map((child) => child.id), ['scope', 'referenceProject', 'action-load-from-jira']);
  assert.deepEqual(mappingOf(view, 'story').rows.map((row) => row.key), [...STORY_STATES]);
  assert.deepEqual(mappingOf(view, 'subTask').rows.map((row) => row.key), [...PART_STATES]);
  assert.equal(mappingOf(view, 'story').rows.length, 12);
  assert.equal(mappingOf(view, 'subTask').rows.length, 13);
  const notLoaded = findElement(view, 'info-not-loaded');
  assert.equal(notLoaded.type === 'info' && notLoaded.text, 'Statuses are not loaded yet. Use Load projects and statuses from Jira.');
  assert.deepEqual(
    selectOf(view, 'scope').options.map((option) => option.value),
    ['@all', 'PAY'],
  );
  assert.equal(selectOf(view, 'scope').value, '@all');
  assert.equal(selectOf(view, 'referenceProject').value, 'PAY');
  assert.equal(selectOf(view, 'scope').refresh, 'change-scope');
  assert.equal(selectOf(view, 'referenceProject').refresh, 'load-from-jira');
});

test('TC-1822 before a load the status options are the texts of the config and of the default map', async (t) => {
  const rig = await makeSection(t, new SettingsJira(), JIRA);
  const story = mappingOf(await rig.section.open(rig.input(), rig.signal), 'story');
  const values = story.options.map((option) => option.value);
  assert.ok(values.includes('@none'));
  assert.ok(values.includes('@text:Code Review'));
  assert.ok(values.includes('@text:In Progress'));
  assert.ok(values.includes('@text:Needs Refinement'));
  assert.equal(story.value.HUMAN_REVIEW, '@text:Code Review');
  assert.equal(story.value.REVIEWED, '@inherit');
});

test('TC-1822 the info about read only transition fields shows only when the config has a list or an object', async (t) => {
  const plain = await makeSection(t, new SettingsJira(), JIRA);
  assert.ok(!topIds(await plain.section.open(plain.input(), plain.signal)).includes('info-readonly'));
  const withList = await makeSection(t, new SettingsJira(), { workflow: { transitionFields: { Done: { labels: ['a', 'b'], resolution: 'Done' } } } });
  const view = await withList.section.open(withList.input(), withList.signal);
  assert.ok(topIds(view).includes('info-readonly'));
  const info = findElement(view, 'info-readonly');
  assert.equal(info.type === 'info' && info.text, 'A list or an object in transitionFields is shown here read-only and is kept as it is.');
  const rows = findElement(view, 'transitionFields');
  assert.equal(rows.type === 'rows' && rows.value.length, 1);
});

test('TC-1823 a row shows its value and its source, and the inherit choice names the layer below', async (t) => {
  const jira = { ...JIRA, workflow: { story: { HUMAN_REVIEW: 'Code Review' }, subTask: { PLANNED: 'To Do' }, answered: 'Reviewed' } };
  const rig = await makeSection(t, new SettingsJira(), jira);
  const sources = {
    'jira.workflow.subTask.PLANNED': { kind: 'preset', name: 'team.yaml' },
    'jira.workflow.answered': { kind: 'env', name: 'RAILHAND__JIRA__WORKFLOW__ANSWERED' },
  } as const;

  const all = await rig.section.open(rig.input(undefined, sources), rig.signal);
  const story = mappingOf(all, 'story');
  const review = story.rows.find((row) => row.key === 'HUMAN_REVIEW');
  assert.equal(review?.effective, 'Code Review');
  assert.equal(review.source, `file ${CONFIG_FILE}`);
  assert.equal(story.value.HUMAN_REVIEW, '@text:Code Review');
  assert.equal(review.extraOptions?.find((option) => option.value === '@inherit')?.label, 'Inherit: Ready for Review (default)');
  const planned = mappingOf(all, 'subTask').rows.find((row) => row.key === 'PLANNED');
  assert.equal(mappingOf(all, 'subTask').value.PLANNED, '@inherit');
  assert.equal(planned?.effective, 'To Do');
  assert.equal(planned.source, 'preset team.yaml');
  assert.equal(planned.extraOptions?.find((option) => option.value === '@inherit')?.label, 'Inherit (from the preset team.yaml: To Do)');
  assert.equal(selectOf(all, 'answered').value, '@inherit');
  assert.equal(
    selectOf(all, 'answered').options.find((option) => option.value === '@inherit')?.label,
    'Inherit (from the variable RAILHAND__JIRA__WORKFLOW__ANSWERED: Reviewed)',
  );

});

test('TC-1823 the scope of a project shows the layer of all projects, a preset and a variable', async (t) => {
  const jira = { ...JIRA, workflow: { story: { HUMAN_REVIEW: 'Code Review' }, subTask: { PLANNED: 'To Do' }, answered: 'Reviewed' } };
  const rig = await makeSection(t, new SettingsJira(), jira);
  const sources = {
    'jira.workflow.subTask.PLANNED': { kind: 'preset', name: 'team.yaml' },
    'jira.workflow.answered': { kind: 'env', name: 'RAILHAND__JIRA__WORKFLOW__ANSWERED' },
  } as const;
  const all = await rig.section.open(rig.input(undefined, sources), rig.signal);
  const pay = await rig.section.run('change-scope', rig.input({ ...draftOfView(all), scope: 'PAY' }, sources), rig.signal);
  assert.equal(rig.server.requests.length, 0);
  assert.equal(selectOf(pay, 'scope').value, 'PAY');
  const payGroup = findElement(pay, 'scope-group');
  assert.deepEqual(payGroup.type === 'group' && payGroup.children.map((child) => child.id), ['scope', 'action-load-from-jira']);
  const payReview = mappingOf(pay, 'story').rows.find((row) => row.key === 'HUMAN_REVIEW');
  assert.equal(mappingOf(pay, 'story').value.HUMAN_REVIEW, '@inherit');
  assert.equal(payReview?.effective, 'Code Review');
  assert.equal(payReview.source, 'all projects');
  assert.equal(payReview.extraOptions?.find((option) => option.value === '@inherit')?.label, 'Inherit: Code Review (all projects)');
  const payPlanned = mappingOf(pay, 'subTask').rows.find((row) => row.key === 'PLANNED');
  assert.equal(payPlanned?.source, 'preset team.yaml');
  assert.equal(
    selectOf(pay, 'answered').options.find((option) => option.value === '@inherit')?.label,
    'Inherit (from the variable RAILHAND__JIRA__WORKFLOW__ANSWERED: Reviewed)',
  );
});

test('TC-1823 a value of the project block shows the source project and a row with an empty value shows no change', async (t) => {
  const jira = { projects: { PAY: { workflow: { story: { REVIEWED: 'Done', SPEC_REVIEW: '' } } } } };
  const rig = await makeSection(t, new SettingsJira(), jira);
  const view = await rig.section.run('change-scope', rig.input({ scope: 'PAY' }), rig.signal);
  const story = mappingOf(view, 'story');
  const reviewed = story.rows.find((row) => row.key === 'REVIEWED');
  assert.equal(reviewed?.effective, 'Done');
  assert.equal(reviewed.source, 'project PAY');
  assert.equal(story.value.SPEC_REVIEW, '@none');
  const spec = story.rows.find((row) => row.key === 'SPEC_REVIEW');
  assert.equal(spec?.effective, 'no change');
  const changed = await rig.section.run('validate', rig.input({ ...draftOfView(view), scope: 'PAY', story: { ...story.value, REVIEWED: '@text:Closed' } }), rig.signal);
  const row = mappingOf(changed, 'story').rows.find((item) => item.key === 'REVIEWED');
  assert.equal(row?.effective, 'Closed');
  assert.equal(row.source, 'your change');
});
