import assert from 'node:assert/strict';
import { test } from 'node:test';
import { JiraBlockSchema } from '../src/config.ts';
import { newDraft, type TransitionRow, type WorkflowDraft } from '../src/settings/draft.ts';
import { changesOf } from '../src/settings/changes.ts';
import { validateDraft } from '../src/settings/validate.ts';
import type { JiraStatus } from '../src/jira/workflow.ts';

const PAY = ['jira', 'projects', 'PAY', 'workflow'];

function payConfig(workflow: unknown = {}): ReturnType<typeof JiraBlockSchema.parse> {
  return JiraBlockSchema.parse({ projects: { PAY: { workflow } } });
}

function draftOf(change: Partial<WorkflowDraft>): WorkflowDraft {
  return { ...newDraft('PAY'), ...change };
}

function valueOf(model: WorkflowDraft, config = payConfig(), statuses: JiraStatus[] = []): unknown {
  const changes = changesOf(model, config, statuses);
  assert.equal(changes.length, 1);
  return changes[0]?.value;
}

test('TC-1828 a draft that inherits everything removes the block and gives no value', () => {
  const changes = changesOf(newDraft('PAY'), payConfig(), []);
  assert.deepEqual(changes, [{ path: PAY }]);
  assert.ok(!('value' in (changes[0] ?? {})));
  assert.deepEqual(changesOf(newDraft('@all'), payConfig(), []), [{ path: ['jira', 'workflow'] }]);
});

test('TC-1828 the choice none gives an empty text and the whole block is replaced', () => {
  assert.deepEqual(valueOf(draftOf({ story: { REVIEWED: '@none' } })), { story: { REVIEWED: '' } });
  assert.deepEqual(valueOf(draftOf({ subTask: { PLANNED: '@none', DONE: '@inherit' } })), { subTask: { PLANNED: '' } });
});

test('TC-1828 a status gives its name, an ID that the config uses stays an ID, and two statuses with one name give the ID', () => {
  const statuses = [{ id: '10', name: 'Code Review' }];
  assert.deepEqual(valueOf(draftOf({ story: { HUMAN_REVIEW: '10' } }), payConfig(), statuses), { story: { HUMAN_REVIEW: 'Code Review' } });

  const named = payConfig({ story: { HUMAN_REVIEW: '10001' } });
  assert.deepEqual(valueOf(draftOf({ story: { HUMAN_REVIEW: '10001' } }), named, [{ id: '10001', name: 'Code Review' }]), { story: { HUMAN_REVIEW: '10001' } });

  const twins = [
    { id: '20001', name: 'Review' },
    { id: '20002', name: 'Review' },
  ];
  assert.deepEqual(valueOf(draftOf({ story: { HUMAN_REVIEW: '20001' } }), payConfig(), twins), { story: { HUMAN_REVIEW: '20001' } });
  assert.deepEqual(valueOf(draftOf({ subTask: { DONE: '20002' } }), payConfig(), twins), { subTask: { DONE: '20002' } });
});

test('TC-1828 a raw value and a text value give the text, and an ID that no list has stays as it is', () => {
  assert.deepEqual(valueOf(draftOf({ story: { REVIEWED: '@raw:Old' } })), { story: { REVIEWED: 'Old' } });
  assert.deepEqual(valueOf(draftOf({ story: { HUMAN_REVIEW: '@text:Code Review' } })), { story: { HUMAN_REVIEW: 'Code Review' } });
  assert.deepEqual(valueOf(draftOf({ story: { HUMAN_REVIEW: '99' } })), { story: { HUMAN_REVIEW: '99' } });
});

test('TC-1828 answered and final are in the block only when they are set', () => {
  const statuses = [
    { id: '30', name: 'Refined' },
    { id: '31', name: 'Done' },
  ];
  assert.equal(valueOf(draftOf({ finalInherit: false, final: [] }), payConfig(), statuses) !== undefined, true);
  assert.deepEqual(valueOf(draftOf({ answered: '30' }), payConfig(), statuses), { answered: 'Refined' });
  assert.deepEqual(valueOf(draftOf({ finalInherit: true, final: ['31'] }), payConfig(), statuses), undefined);
  assert.deepEqual(valueOf(draftOf({ finalInherit: false, final: ['31', '@text:Closed', '@raw:Old'] }), payConfig(), statuses), { final: ['Done', 'Closed', 'Old'] });
  assert.deepEqual(valueOf(draftOf({ answered: '@raw:Checked', finalInherit: false, final: [] }), payConfig(), statuses), { answered: 'Checked', final: [] });
});

test('TC-1828 the block of a project and the block of all projects use their own paths', () => {
  const all = changesOf({ ...newDraft('@all'), subTask: { PLANNED: '@text:To Do' } }, JiraBlockSchema.parse({}), []);
  assert.deepEqual(all, [{ path: ['jira', 'workflow'], value: { subTask: { PLANNED: 'To Do' } } }]);
});

test('TC-1828 a value that a preset or a variable gives stays out of the block', () => {
  const model = { ...newDraft('@all'), outside: { story: { REVIEWED: 'Done' }, subTask: {}, variables: {} } };
  assert.deepEqual(changesOf(model, JiraBlockSchema.parse({ workflow: { story: { REVIEWED: 'Done' } } }), []), [{ path: ['jira', 'workflow'] }]);
});

const ROWS: TransitionRow[] = [
  { status: '@text:Done', field: 'resolution', type: 'text', value: 'Done' },
  { status: '@text:Done', field: 'storyPoints', type: 'number', value: '3' },
  { status: '@text:Done', field: 'flag', type: 'boolean', value: 'true' },
];

const FACTS_CONFIG = JiraBlockSchema.parse({});

test('TC-1829 rows of transition fields become typed values and a list of the config is copied unchanged', () => {
  const config = payConfig({ transitionFields: { Done: { labels: ['a', 'b'] }, Closed: { meta: { x: 1 } } } });
  const value = valueOf(draftOf({ transitionFields: ROWS }), config) as { transitionFields: unknown };
  assert.deepEqual(value.transitionFields, {
    Done: { labels: ['a', 'b'], resolution: 'Done', storyPoints: 3, flag: true },
    Closed: { meta: { x: 1 } },
  });
  const model = draftOf({ transitionFields: [{ status: '@text:Done', field: 'flag', type: 'boolean', value: 'false' }] });
  assert.deepEqual((valueOf(model, config) as { transitionFields: unknown }).transitionFields, { Done: { labels: ['a', 'b'], flag: false }, Closed: { meta: { x: 1 } } });
});

test('TC-1829 a number that is not finite, another boolean text, an empty field and two rows with one status and field are errors', () => {
  const bad: TransitionRow[] = [
    ...ROWS,
    { status: '@text:Done', field: 'x', type: 'number', value: 'abc' },
    { status: '@text:Done', field: 'y', type: 'boolean', value: 'yes' },
    { status: '@text:Done', field: '', type: 'text', value: 'a' },
    { status: '@text:Closed', field: 'resolution', type: 'text', value: 'a' },
    { status: '@text:done', field: 'resolution', type: 'text', value: 'b' },
  ];
  const messages = validateDraft(draftOf({ transitionFields: bad }), { config: FACTS_CONFIG, statuses: [], targets: [], projects: [] });
  const errors = messages.filter((message) => message.level === 'error');
  assert.equal(errors.length, 5, JSON.stringify(errors));
  assert.ok(errors.every((message) => message.fieldId === 'transitionFields'));
  assert.ok(errors.some((message) => message.text.includes('Row 4') && message.text.includes('number')));
  assert.ok(errors.some((message) => message.text.includes('Row 5') && message.text.includes('true or false')));
  assert.ok(errors.some((message) => message.text.includes('Row 6') && message.text.includes('field name')));
  assert.ok(errors.some((message) => message.text.includes('Row 1') && message.text.includes('Row 8')));
  assert.ok(errors.some((message) => message.text.includes('Row 8') && message.text.includes('Row 1')));
  assert.equal(messages.filter((message) => message.level === 'error' && message.fieldId !== 'transitionFields').length, 0);
});

test('TC-1829 a row without a status is an error and good rows give no error', () => {
  const none = validateDraft(draftOf({ transitionFields: [{ status: '', field: 'a', type: 'text', value: 'b' }] }), { config: FACTS_CONFIG, statuses: [], targets: [], projects: [] });
  assert.equal(none.filter((message) => message.level === 'error').length, 1);
  const good = validateDraft(draftOf({ transitionFields: ROWS }), { config: FACTS_CONFIG, statuses: [], targets: [], projects: [] });
  assert.equal(good.filter((message) => message.level === 'error').length, 0);
});

test('TC-1829 a null value of the config, which clears a field, stays in the block', () => {
  const config = payConfig({ transitionFields: { Done: { resolution: 'Done' }, Closed: { resolution: null } } });
  const model = draftOf({ transitionFields: [{ status: '@text:Done', field: 'resolution', type: 'text', value: 'Done' }] });
  assert.deepEqual(valueOf(model, config), { transitionFields: { Done: { resolution: 'Done' }, Closed: { resolution: null } } });
});
