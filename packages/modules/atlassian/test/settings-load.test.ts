import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftOfView, findElement, makeSection, mappingOf, selectOf, SettingsJira, topIds } from './settings-rig.ts';

const JIRA = { workflow: { story: { HUMAN_REVIEW: 'Code Review' } }, projects: { PAY: {} } };

function bigJira(): SettingsJira {
  const jira = new SettingsJira();
  jira.projects = ['OPS', 'PAY', ...Array.from({ length: 118 }, (_, index) => `P${String(index).padStart(3, '0')}`)];
  jira.types.set('PAY', [
    { name: 'Story', statuses: ['In Progress', 'Code Review'] },
    { name: 'Bug', statuses: ['In Progress'] },
    { name: 'Sub-task', subtask: true, statuses: ['To Do', 'Done'] },
  ]);
  jira.types.set('OPS', [
    { name: 'Story', statuses: ['In Progress'] },
    { name: 'Sub-task', subtask: true, statuses: ['To Do', 'Done'] },
  ]);
  return jira;
}

test('TC-1824 load-from-jira reads all pages of projects and the statuses of the reference project', async (t) => {
  const jira = bigJira();
  const rig = await makeSection(t, jira, JIRA);
  const opened = await rig.section.open(rig.input(), rig.signal);
  const view = await rig.section.run('load-from-jira', rig.input(draftOfView(opened)), rig.signal);

  assert.equal(rig.server.requestsTo('GET', '/rest/api/3/project/search').length, 3);
  assert.deepEqual(rig.server.requestsTo('GET', '/rest/api/3/project/search').map((request) => request.query.startAt), ['0', '50', '100']);
  assert.equal(rig.server.requestsTo('GET', '/rest/api/3/project/PAY/statuses').length, 1);
  assert.ok(!topIds(view).includes('info-not-loaded'));
  assert.equal(selectOf(view, 'scope').options.length, 121);
  const story = mappingOf(view, 'story');
  const labels = story.options.map((option) => option.label);
  assert.ok(labels.includes('In Progress'));
  assert.ok(labels.includes('Code Review (not in Bug)'));
  assert.ok(!story.options.some((option) => option.value.startsWith('@text:')));
  assert.deepEqual(mappingOf(view, 'subTask').options.map((option) => option.label), ['Do not change the status', 'To Do', 'Done']);
  assert.equal(story.value.HUMAN_REVIEW, jira.idOf('Code Review'));
  assert.equal(story.rows.find((row) => row.key === 'HUMAN_REVIEW')?.effective, 'Code Review');
});

test('TC-1824 change-scope drops the draft of the old scope and reads the new project after a load', async (t) => {
  const rig = await makeSection(t, bigJira(), JIRA);
  const loaded = await rig.section.run('load-from-jira', rig.input(draftOfView(await rig.section.open(rig.input(), rig.signal))), rig.signal);
  const draft = draftOfView(loaded);
  const changed = { ...draft, scope: 'OPS', story: { ...mappingOf(loaded, 'story').value, REVIEWING: '@none' } };
  const view = await rig.section.run('change-scope', rig.input(changed), rig.signal);

  assert.equal(rig.server.requestsTo('GET', '/rest/api/3/project/OPS/statuses').length, 1);
  assert.equal(rig.server.requestsTo('GET', '/rest/api/3/project/search').length, 3);
  const story = mappingOf(view, 'story');
  assert.equal(story.value.REVIEWING, '@inherit');
  assert.equal(story.value.HUMAN_REVIEW, '@inherit');
  assert.deepEqual(story.options.map((option) => option.label), ['Do not change the status', 'In Progress']);
  assert.equal(selectOf(view, 'scope').value, 'OPS');
});

test('TC-1824 change-scope reads no status before a load, and a second load reads Jira again', async (t) => {
  const rig = await makeSection(t, bigJira(), JIRA);
  await rig.section.run('change-scope', rig.input({ scope: 'OPS' }), rig.signal);
  assert.equal(rig.server.requests.length, 0);
  await rig.section.run('load-from-jira', rig.input({ scope: 'OPS' }), rig.signal);
  await rig.section.run('load-from-jira', rig.input({ scope: 'OPS' }), rig.signal);
  assert.equal(rig.server.requestsTo('GET', '/rest/api/3/project/OPS/statuses').length, 2);
});

test('TC-1824 a project that Jira does not know gives an error and a change of the reference project loads its statuses', async (t) => {
  const rig = await makeSection(t, bigJira(), JIRA);
  const draft = draftOfView(await rig.section.open(rig.input(), rig.signal));
  await assert.rejects(rig.section.run('load-from-jira', rig.input({ ...draft, referenceProject: 'NOPE' }), rig.signal), /404|No project/);
  const view = await rig.section.run('load-from-jira', rig.input({ ...draft, referenceProject: 'OPS' }), rig.signal);
  assert.equal(selectOf(view, 'referenceProject').value, 'OPS');
  assert.equal(rig.server.requestsTo('GET', '/rest/api/3/project/OPS/statuses').length, 1);
});

test('TC-1824 after a load, open still takes the first key of jira.projects as the reference project', async (t) => {
  const rig = await makeSection(t, bigJira(), JIRA);
  const opened = await rig.section.open(rig.input(), rig.signal);
  await rig.section.run('load-from-jira', rig.input(draftOfView(opened)), rig.signal);
  const again = await rig.section.open(rig.input(), rig.signal);
  assert.equal(selectOf(again, 'referenceProject').value, 'PAY');
});

test('TC-1824 a load without a reference project takes the first project of Jira', async (t) => {
  const rig = await makeSection(t, bigJira(), {});
  const view = await rig.section.run('load-from-jira', rig.input({ scope: '@all', referenceProject: '' }), rig.signal);
  assert.equal(selectOf(view, 'referenceProject').value, 'OPS');
  assert.equal(rig.server.requestsTo('GET', '/rest/api/3/project/OPS/statuses').length, 1);
});

test('TC-1824 a status of a text value that the list has becomes its ID, and a name of another project is found again by its name', async (t) => {
  const jira = bigJira();
  jira.types.set('OPS', [{ name: 'Story', statuses: [{ name: 'In Progress', id: '777' }] }, { name: 'Sub-task', subtask: true, statuses: ['To Do'] }]);
  const rig = await makeSection(t, jira, JIRA);
  const opened = draftOfView(await rig.section.open(rig.input(), rig.signal));
  const view = await rig.section.run('load-from-jira', rig.input({ ...opened, story: { HUMAN_REVIEW: '@text:in progress', REVIEWED: '@text:Nowhere' } }), rig.signal);
  const story = mappingOf(view, 'story');
  assert.equal(story.value.HUMAN_REVIEW, jira.idOf('In Progress'));
  assert.equal(story.value.REVIEWED, '@raw:Nowhere');
  const other = await rig.section.run('load-from-jira', rig.input({ ...draftOfView(view), referenceProject: 'OPS' }), rig.signal);
  assert.equal(mappingOf(other, 'story').value.HUMAN_REVIEW, '777');
  assert.equal(mappingOf(other, 'story').value.REVIEWED, '@raw:Nowhere');
});

test('TC-1825 a configured status that the workflow lacks stays as a raw choice and the check reports it', async (t) => {
  const jira = new SettingsJira();
  jira.types.set('PAY', [
    { name: 'Story', statuses: ['In Progress', 'Done'] },
    { name: 'Sub-task', subtask: true, statuses: ['To Do', 'Done'] },
  ]);
  const rig = await makeSection(t, jira, JIRA);
  const opened = draftOfView(await rig.section.open(rig.input(), rig.signal));
  const loaded = await rig.section.run('load-from-jira', rig.input(opened), rig.signal);
  const story = mappingOf(loaded, 'story');
  assert.equal(story.value.HUMAN_REVIEW, '@raw:Code Review');
  const row = story.rows.find((item) => item.key === 'HUMAN_REVIEW');
  assert.deepEqual(row?.extraOptions?.find((option) => option.value === '@raw:Code Review'), {
    value: '@raw:Code Review',
    label: 'Code Review (not found in the workflow)',
  });

  const checked = await rig.section.run('validate', rig.input(draftOfView(loaded)), rig.signal);
  const errors = checked.messages.filter((message) => message.level === 'error');
  assert.ok(errors.some((message) => message.text.includes('"Code Review"') && message.text.includes('Story')), JSON.stringify(checked.messages));
  assert.equal(findElement(checked, 'story').type, 'mapping');
  assert.equal(mappingOf(checked, 'story').value.HUMAN_REVIEW, '@raw:Code Review');
});

test('TC-1824 a site with more than 2000 projects keeps every list at 2000 options and keeps the projects of the config', async (t) => {
  const jira = bigJira();
  // The 40 pages of AC-1811.6 give 2000 projects. Together with the entry "All projects" the select would have 2001 options.
  jira.projects = ['PAY', ...Array.from({ length: 2199 }, (_, index) => `P${String(index).padStart(4, '0')}`)];
  const rig = await makeSection(t, jira, { projects: { PAY: {}, ZZZ: {} } });
  const opened = await rig.section.open(rig.input(), rig.signal);
  const view = await rig.section.run('load-from-jira', rig.input(draftOfView(opened)), rig.signal);

  assert.equal(rig.server.requestsTo('GET', '/rest/api/3/project/search').length, 40);
  const scope = selectOf(view, 'scope').options;
  assert.equal(scope.length, 1999);
  assert.equal(scope[0]?.value, '@all');
  assert.ok(scope.some((option) => option.value === 'PAY'));
  assert.ok(scope.some((option) => option.value === 'ZZZ'), 'a project of the config is never cut');
  assert.ok(selectOf(view, 'referenceProject').options.length <= 2000);
  assert.ok(JSON.stringify(view).length < 256 * 1024, 'the view stays under the core limit of 256 KB');
  assert.ok(topIds(view).includes('info-projects-cut'));
});
