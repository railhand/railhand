import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ConfigChangeSchema,
  parseSettingsView,
  SETTINGS_FORMAT,
  SettingsDraftSchema,
  type SettingsElement,
  type SettingsView,
} from '../src/index.ts';

const ACTIONS = ['load'];

/** A view with one element of each of the ten types, a nested group, a refresh and an action element. */
function validView(): SettingsView {
  return {
    format: 1,
    sectionId: 'atlassian.jira-workflow',
    elements: [
      { type: 'text', id: 'name', label: 'Name', value: 'abc', help: 'Help', maxLength: 50, refresh: 'load' },
      { type: 'number', id: 'count', label: 'Count', value: 3, min: 0, max: 10, integer: true },
      { type: 'toggle', id: 'enabled', label: 'Enabled', value: true, readOnly: true },
      { type: 'select', id: 'mode', label: 'Mode', value: 'a', options: [{ value: 'a', label: 'A' }, { value: '@inherit', label: 'Inherit' }] },
      { type: 'multiselect', id: 'tags', label: 'Tags', value: ['a'], options: [{ value: 'a', label: 'A' }] },
      {
        type: 'mapping',
        id: 'statuses',
        label: 'Statuses',
        keyLabel: 'State',
        valueLabel: 'Status',
        options: [{ value: '10', label: 'Open' }],
        rows: [
          { key: 'ANALYZING', label: 'Analyzing', effective: 'Open', source: 'default', note: 'Note', extraOptions: [{ value: '11', label: 'Extra' }] },
          { key: 'DONE', label: 'Done' },
        ],
        value: { ANALYZING: '10' },
      },
      {
        type: 'rows',
        id: 'fields',
        label: 'Fields',
        columns: [
          { id: 'name', label: 'Name', kind: 'text' },
          { id: 'size', label: 'Size', kind: 'number' },
          { id: 'on', label: 'On', kind: 'toggle' },
          { id: 'pick', label: 'Pick', kind: 'select', options: [{ value: 'x', label: 'X' }] },
        ],
        value: [{ name: 'n', size: 1, on: false, pick: 'x' }],
        maxRows: 20,
      },
      { type: 'info', id: 'note', level: 'warning', text: 'Be careful' },
      { type: 'action', id: 'loadButton', action: 'load' },
      {
        type: 'group',
        id: 'outer',
        title: 'Outer',
        description: 'The outer group',
        children: [
          { type: 'text', id: 'innerText', label: 'Inner', value: '' },
          { type: 'group', id: 'inner', title: 'Inner group', children: [{ type: 'toggle', id: 'deep', label: 'Deep', value: false }] },
        ],
      },
    ],
    messages: [{ level: 'info', text: 'Loaded', fieldId: 'name' }],
  };
}

function paths(value: unknown, actionIds: readonly string[] = ACTIONS): string[] {
  const result = parseSettingsView(value, actionIds);
  if (result.ok) assert.fail('The view was accepted');
  return result.issues.map((issue) => issue.path);
}

/** Changes a copy of the valid view. The mutation may break the type on purpose. */
function mutated(change: (view: { elements: Record<string, unknown>[] } & Record<string, unknown>) => void): unknown {
  const copy = structuredClone(validView()) as unknown as { elements: Record<string, unknown>[] } & Record<string, unknown>;
  change(copy);
  return copy;
}

function element(view: { elements: Record<string, unknown>[] }, index: number): Record<string, unknown> {
  const found = view.elements[index];
  assert.ok(found);
  return found;
}

test('TC-110 a view with the ten element types and a nested group is accepted and returned equal', () => {
  const input = validView();
  const result = parseSettingsView(input, ACTIONS);
  assert.ok(result.ok);
  assert.deepEqual(result.view, input);
  const types = new Set<string>();
  const walk = (list: SettingsElement[]): void => {
    for (const item of list) {
      types.add(item.type);
      if (item.type === 'group') walk(item.children);
    }
  };
  walk(input.elements);
  assert.equal(types.size, 10);
});

test('TC-110 the format constant is 1 and a view without elements and messages is accepted', () => {
  assert.equal(SETTINGS_FORMAT, 1);
  const result = parseSettingsView({ format: 1, sectionId: 'a.b', elements: [], messages: [] }, []);
  assert.equal(result.ok, true);
});

test('TC-111 a format other than 1 is rejected with the path format', () => {
  assert.deepEqual(paths(mutated((view) => (view.format = 2))), ['format']);
});

test('TC-111 an unknown key is rejected with the path of the key', () => {
  assert.deepEqual(paths(mutated((view) => (element(view, 0).html = '<b>x</b>'))), ['elements.0.html']);
  assert.deepEqual(paths(mutated((view) => (view.url = 'x'))), ['url']);
  const nested = mutated((view) => {
    const group = element(view, 9) as { children: Record<string, unknown>[] };
    const inner = group.children[1] as { children: Record<string, unknown>[] };
    const deep = inner.children[0];
    assert.ok(deep);
    deep.script = 'x';
  });
  assert.deepEqual(paths(nested), ['elements.9.children.1.children.0.script']);
});

test('TC-111 an unknown element type is rejected with the path of the element', () => {
  const found = paths(mutated((view) => (element(view, 0).type = 'script')));
  assert.equal(found.length, 1);
  assert.ok(found[0]?.startsWith('elements.0'), found.join());
});

test('TC-111 two elements with the same ID in one view are rejected, also across groups', () => {
  assert.deepEqual(paths(mutated((view) => (element(view, 1).id = 'name'))), ['elements.1.id']);
  const across = mutated((view) => {
    const group = element(view, 9) as { children: Record<string, unknown>[] };
    const first = group.children[0];
    assert.ok(first);
    first.id = 'count';
  });
  assert.deepEqual(paths(across), ['elements.9.children.0.id']);
});

test('TC-111 a refresh or an action that is not a declared action ID is rejected', () => {
  assert.deepEqual(paths(mutated((view) => (element(view, 0).refresh = 'other'))), ['elements.0.refresh']);
  assert.deepEqual(paths(mutated((view) => (element(view, 8).action = 'other'))), ['elements.8.action']);
  assert.deepEqual(paths(validView(), []), ['elements.0.refresh', 'elements.8.action']);
});

test('TC-111 a mapping value for a key that is not a row key is rejected with the path of the key', () => {
  const found = paths(
    mutated((view) => {
      const mapping = element(view, 5) as { value: Record<string, string> };
      mapping.value.NOPE = '10';
    }),
  );
  assert.deepEqual(found, ['elements.5.value.NOPE']);
});

test('TC-111 more than 2000 options in one element are rejected', () => {
  const options = (count: number): { value: string; label: string }[] =>
    Array.from({ length: count }, (_, index) => ({ value: `v${String(index)}`, label: 'x' }));
  assert.deepEqual(paths(mutated((view) => (element(view, 3).options = options(2001)))), ['elements.3.options']);
  assert.equal(parseSettingsView(mutated((view) => (element(view, 3).options = options(2000))), ACTIONS).ok, true);
});

test('TC-111 a text of 2001 characters is rejected and 2000 characters pass', () => {
  assert.deepEqual(paths(mutated((view) => (element(view, 7).text = 'x'.repeat(2001)))), ['elements.7.text']);
  assert.equal(parseSettingsView(mutated((view) => (element(view, 7).text = 'x'.repeat(2000))), ACTIONS).ok, true);
  assert.deepEqual(paths(mutated((view) => (element(view, 0).value = 'x'.repeat(2001)))), ['elements.0.value']);
});

test('TC-111 an ID outside the pattern or over 100 characters is rejected', () => {
  assert.deepEqual(paths(mutated((view) => (element(view, 0).id = 'a b'))), ['elements.0.id']);
  assert.deepEqual(paths(mutated((view) => (element(view, 0).id = 'a'.repeat(101)))), ['elements.0.id']);
  assert.deepEqual(paths(mutated((view) => (view.sectionId = '<x>'))), ['sectionId']);
  assert.equal(parseSettingsView(mutated((view) => (element(view, 0).id = '@a:b_c.d-e')), ACTIONS).ok, true);
});

test('TC-111 an option value may have spaces and other printable characters, but no control character and no more than 100 characters', () => {
  const withValue = (value: string) => mutated((view) => (element(view, 3).options = [{ value, label: 'x' }]));
  assert.equal(parseSettingsView(withValue('@text:Code Review'), ACTIONS).ok, true);
  assert.equal(parseSettingsView(withValue('@raw:Fertig (geprüft)'), ACTIONS).ok, true);
  assert.equal(parseSettingsView(withValue('x'.repeat(100)), ACTIONS).ok, true);
  assert.deepEqual(paths(withValue('x'.repeat(101))), ['elements.3.options.0.value']);
  assert.deepEqual(paths(withValue('')), ['elements.3.options.0.value']);
  assert.deepEqual(paths(withValue('a\nb')), ['elements.3.options.0.value']);
  assert.deepEqual(paths(withValue('a\u0000b')), ['elements.3.options.0.value']);
});

test('TC-111 more than 500 elements and more than 200 rows are rejected', () => {
  const many = Array.from({ length: 501 }, (_, index) => ({ type: 'toggle', id: `t${String(index)}`, label: 'T', value: false }));
  const tooMany = paths({ format: 1, sectionId: 'a.b', elements: many, messages: [] });
  assert.equal(tooMany.length, 1);
  assert.equal(tooMany[0], 'elements');
  const rows = Array.from({ length: 201 }, () => ({ name: 'n' }));
  assert.deepEqual(paths(mutated((view) => (element(view, 6).value = rows))), ['elements.6.value']);
  assert.deepEqual(paths(mutated((view) => (element(view, 6).maxRows = 201))), ['elements.6.maxRows']);
});

test('TC-111 a value of the wrong type and a non-object are rejected', () => {
  assert.deepEqual(paths(mutated((view) => (element(view, 1).value = 'three'))), ['elements.1.value']);
  assert.ok(paths(null).length > 0);
  assert.ok(paths('text').length > 0);
});

test('TC-112 drafts with each allowed value type pass', () => {
  const draft = {
    text: 'a',
    count: 2,
    flag: false,
    list: ['a', 'b'],
    empty: [],
    map: { a: 'b' },
    rows: [{ name: 'n', size: 1, on: true }],
  };
  assert.equal(SettingsDraftSchema.safeParse(draft).success, true);
  assert.equal(SettingsDraftSchema.safeParse({}).success, true);
});

test('TC-112 a draft with a nested map or a null value fails', () => {
  assert.equal(SettingsDraftSchema.safeParse({ a: { b: { c: 1 } } }).success, false);
  assert.equal(SettingsDraftSchema.safeParse({ a: null }).success, false);
  assert.equal(SettingsDraftSchema.safeParse({ a: [1, 2] }).success, false);
  assert.equal(SettingsDraftSchema.safeParse({ a: [{ x: ['y'] }] }).success, false);
  assert.equal(SettingsDraftSchema.safeParse({ 'a b': 'x' }).success, false);
});

test('TC-112 a config change path has 1 to 8 segments of safe characters', () => {
  const parse = (path: unknown, extra: Record<string, unknown> = {}): boolean => ConfigChangeSchema.safeParse({ path, ...extra }).success;
  assert.equal(parse(['jira', 'workflow'], { value: { story: {} } }), true);
  assert.equal(parse(['jira', 'workflow']), true);
  assert.equal(parse(['a']), true);
  assert.equal(parse(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']), true);
  assert.equal(parse([]), false);
  assert.equal(parse(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']), false);
  assert.equal(parse(['jira', 'a.b']), false);
  assert.equal(parse(['']), false);
  assert.equal(parse(['a'.repeat(101)]), false);
  assert.equal(parse(['A_b-1']), true);
  assert.equal(parse(['a'], { other: 1 }), false);
});
