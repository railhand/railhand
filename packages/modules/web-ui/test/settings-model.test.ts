import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { defaultStaticDir } from '../src/static.ts';

/** The functions of `window.AO.settingsModel`. Results are copied to plain objects, because `vm` makes its own `Object`. */
interface Model {
  TYPES: string[];
  FORMAT: number;
  formatText(view: unknown): string;
  unsupportedTypes(view: unknown): string[];
  draftFromView(view: unknown): Record<string, unknown>;
  hasChanges(view: unknown, draft: unknown): boolean;
  buttonState(view: unknown, target: unknown): { generate: boolean; save: boolean };
  effectLabel(effect: unknown): string;
  refreshLabel(field: unknown, actions: unknown): string;
  needsDiscardQuestion(action: unknown, view: unknown, draft: unknown): boolean;
  saveQuestion(file: string): string;
  restoreRefresh(oldView: unknown, oldDraft: unknown, newView: unknown, newDraft: unknown): { draft: Record<string, unknown>; action: string } | null;
  DISCARD_QUESTION: string;
  CONFLICT_TEXT: string;
}

async function loadModel(): Promise<Model> {
  const code = await readFile(join(defaultStaticDir(), 'js', 'settings-model.js'), 'utf8');
  const context = vm.createContext({ window: {} });
  vm.runInContext(code, context);
  const model = vm.runInContext('window.AO.settingsModel', context) as Model;
  return model;
}

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const OPTIONS = [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }];

const FULL_VIEW = {
  format: 1,
  sectionId: 'example.all-types',
  messages: [],
  elements: [
    { type: 'info', id: 'intro', level: 'info', text: 'Hello' },
    {
      type: 'group',
      id: 'g1',
      title: 'Group',
      children: [
        { type: 'text', id: 'name', label: 'Name', value: 'Anna' },
        { type: 'number', id: 'count', label: 'Count', value: 3 },
        { type: 'toggle', id: 'on', label: 'On', value: true },
        { type: 'select', id: 'pick', label: 'Pick', value: 'a', options: OPTIONS, refresh: 'load' },
        { type: 'multiselect', id: 'many', label: 'Many', value: ['a', 'b'], options: OPTIONS },
        {
          type: 'group',
          id: 'g2',
          title: 'Inner',
          children: [
            { type: 'mapping', id: 'map', label: 'Map', keyLabel: 'Key', valueLabel: 'Value', options: OPTIONS, rows: [{ key: 'k1', label: 'K1' }], value: { k1: 'a' } },
            { type: 'rows', id: 'table', label: 'Table', columns: [{ id: 'c1', label: 'C1', kind: 'text' }], value: [{ c1: 'x' }], maxRows: 5 },
            { type: 'action', id: 'btn', action: 'load' },
          ],
        },
      ],
    },
  ],
};

const ACTIONS = [
  { id: 'load', label: 'Load statuses', effect: { kind: 'reads-external', label: 'Reads Jira' }, discardsDraft: true },
  { id: 'plain', label: 'Plain', effect: { kind: 'none' }, discardsDraft: false },
  { id: 'reset', label: 'Reset', effect: { kind: 'none' }, discardsDraft: true },
];

test('TC-1723 the model lists the ten types of format 1', async () => {
  const model = await loadModel();
  assert.deepEqual(plain(model.TYPES).sort(), ['action', 'group', 'info', 'mapping', 'multiselect', 'number', 'rows', 'select', 'text', 'toggle']);
  assert.equal(model.FORMAT, 1);
});

test('TC-1723 a view of format 2 gives the format card and no other part is drawn', async () => {
  const model = await loadModel();
  assert.equal(model.formatText({ format: 2, elements: [] }), 'This section uses format 2. This web page shows only format 1');
  assert.equal(model.formatText({ format: 1, elements: [] }), '');
  assert.deepEqual(plain(model.buttonState({ format: 2, elements: [] }, { save: { available: true } })), { generate: false, save: false });
});

test('TC-1723 an element of an unknown type is listed, and Generate and Save are off', async () => {
  const model = await loadModel();
  const chart = { format: 1, sectionId: 'example.a', messages: [], elements: [{ type: 'chart', id: 'c', data: [] }, { type: 'group', id: 'g', title: 'G', children: [{ type: 'pie', id: 'p' }] }] };
  assert.deepEqual(plain(model.unsupportedTypes(chart)), ['chart', 'pie']);
  assert.deepEqual(plain(model.unsupportedTypes(FULL_VIEW)), []);
  const target = { save: { available: true } };
  assert.deepEqual(plain(model.buttonState(chart, target)), { generate: false, save: false });
  assert.deepEqual(plain(model.buttonState(FULL_VIEW, target)), { generate: true, save: true });
  assert.deepEqual(plain(model.buttonState(FULL_VIEW, { save: { available: false, reason: 'No' } })), { generate: true, save: false });
  assert.deepEqual(plain(model.buttonState(FULL_VIEW, undefined)), { generate: true, save: false });
});

test('TC-1723 the draft has one value per field of the view and is a copy', async () => {
  const model = await loadModel();
  const draft = plain(model.draftFromView(FULL_VIEW));
  assert.deepEqual(draft, {
    name: 'Anna',
    count: 3,
    on: true,
    pick: 'a',
    many: ['a', 'b'],
    map: { k1: 'a' },
    table: [{ c1: 'x' }],
  });
  const live = model.draftFromView(FULL_VIEW) as { many: string[]; map: Record<string, string>; table: { c1: string }[] };
  live.many.push('c');
  live.map.k2 = 'b';
  const [firstRow] = live.table;
  assert.ok(firstRow);
  firstRow.c1 = 'changed';
  assert.deepEqual(plain(model.draftFromView(FULL_VIEW)), draft, 'the view did not change');
  assert.deepEqual(plain(model.draftFromView({ format: 1, sectionId: 's', messages: [], elements: [] })), {});
});

test('TC-1723 the draft has changes only when a value differs from the view', async () => {
  const model = await loadModel();
  const draft = plain(model.draftFromView(FULL_VIEW));
  assert.equal(model.hasChanges(FULL_VIEW, draft), false);
  assert.equal(model.hasChanges(FULL_VIEW, { ...draft, map: { k1: 'a' } }), false);
  assert.equal(model.hasChanges(FULL_VIEW, { ...draft, name: 'Berta' }), true);
  assert.equal(model.hasChanges(FULL_VIEW, { ...draft, many: ['b', 'a'] }), true);
  assert.equal(model.hasChanges(FULL_VIEW, { ...draft, map: { k1: 'b' } }), true);
  assert.equal(model.hasChanges(FULL_VIEW, { ...draft, map: { k1: 'a', k2: 'b' } }), true);
  assert.equal(model.hasChanges(FULL_VIEW, { ...draft, table: [{ c1: 'x' }, { c1: 'y' }] }), true);
  assert.equal(model.hasChanges(FULL_VIEW, { ...draft, table: [{ c1: 'z' }] }), true);
  assert.equal(model.hasChanges(FULL_VIEW, { ...draft, count: '3' }), true);
});

test('TC-1723 the label of an effect is shown for the action, the field and Generate', async () => {
  const model = await loadModel();
  assert.equal(model.effectLabel({ kind: 'reads-external', label: 'Reads Jira' }), 'Reads Jira');
  assert.equal(model.effectLabel({ kind: 'none' }), '');
  assert.equal(model.effectLabel(undefined), '');
  assert.equal(model.refreshLabel({ id: 'pick', refresh: 'load' }, ACTIONS), 'Reads Jira');
  assert.equal(model.refreshLabel({ id: 'pick', refresh: 'plain' }, ACTIONS), '');
  assert.equal(model.refreshLabel({ id: 'pick' }, ACTIONS), '');
  assert.equal(model.refreshLabel({ id: 'pick', refresh: 'missing' }, ACTIONS), '');
});

test('TC-1723 an action that discards the draft asks first, and only when the draft has changes', async () => {
  const model = await loadModel();
  const draft = plain(model.draftFromView(FULL_VIEW));
  const changed = { ...draft, name: 'Berta' };
  const [load, plainAction, reset] = ACTIONS;
  assert.equal(model.needsDiscardQuestion(load, FULL_VIEW, changed), true);
  assert.equal(model.needsDiscardQuestion(load, FULL_VIEW, draft), false);
  assert.equal(model.needsDiscardQuestion(reset, FULL_VIEW, changed), true);
  assert.equal(model.needsDiscardQuestion(plainAction, FULL_VIEW, changed), false);
  assert.equal(model.DISCARD_QUESTION, 'Discard your changes in this section?');
});

test('TC-1723 the texts of Save are fixed', async () => {
  const model = await loadModel();
  assert.equal(model.saveQuestion('/home/user/config.yaml'), 'Write these blocks to /home/user/config.yaml? Comments inside a replaced block may be lost.');
  assert.equal(model.CONFLICT_TEXT, 'The file changed after you opened this section. Open the section again.');
});

const SCOPE_OPTIONS = [{ value: '@all', label: 'All' }, { value: 'AIRD', label: 'AIRD' }];

function scopeView(scope: string, reference?: string): unknown {
  const children: unknown[] = [{ type: 'select', id: 'scope', label: 'Scope', value: scope, options: SCOPE_OPTIONS, refresh: 'change-scope' }];
  if (reference !== undefined) children.push({ type: 'select', id: 'referenceProject', label: 'Project', value: reference, options: SCOPE_OPTIONS, refresh: 'load-from-jira' });
  return { format: 1, sectionId: 'example.scoped', messages: [], elements: [{ type: 'group', id: 'g', title: 'Scope', children }, { type: 'text', id: 'name', label: 'Name', value: 'file' }] };
}

test('TC-1726 after a reopen the page sets back the scope and runs its refresh action', async () => {
  const model = await loadModel();
  const before = { scope: 'AIRD', name: 'edited' };
  const restore = model.restoreRefresh(scopeView('AIRD'), before, scopeView('@all', 'A11Y'), { scope: '@all', referenceProject: 'A11Y', name: 'file' });
  assert.deepEqual(plain(restore), { draft: { scope: 'AIRD', referenceProject: 'A11Y', name: 'file' }, action: 'change-scope' });
});

test('TC-1726 the page sets back a reference project, and does nothing when no field with refresh changed', async () => {
  const model = await loadModel();
  const restore = model.restoreRefresh(scopeView('@all', 'AIRD'), { scope: '@all', referenceProject: 'AIRD', name: 'x' }, scopeView('@all', 'A11Y'), { scope: '@all', referenceProject: 'A11Y', name: 'file' });
  assert.deepEqual(plain(restore), { draft: { scope: '@all', referenceProject: 'AIRD', name: 'file' }, action: 'load-from-jira' });
  assert.equal(model.restoreRefresh(scopeView('@all', 'A11Y'), { scope: '@all', referenceProject: 'A11Y', name: 'x' }, scopeView('@all', 'A11Y'), { scope: '@all', referenceProject: 'A11Y', name: 'file' }), null);
  assert.equal(model.restoreRefresh(scopeView('@all', 'A11Y'), {}, scopeView('@all', 'A11Y'), { scope: '@all', referenceProject: 'A11Y' }), null);
});
