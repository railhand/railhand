import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openPage, type FakeElement, type FakePage } from './fake-page.ts';

interface Row {
  name: string;
}

const TABLE = { type: 'rows', id: 'table', label: 'Table', columns: [{ id: 'name', label: 'Name', kind: 'text' }], maxRows: 5 };

/** Draws the table of rows like the view does: a change goes into the draft, and only Add and Remove draw it again. */
async function drawTable(rows: Row[]): Promise<{ page: FakePage; box: () => FakeElement; draft: () => Row[] }> {
  const page = await openPage(['dom.js', 'settings-model.js', 'settings-fields.js'], () => ({ body: {} }));
  const box = page.document.createElement('div');
  page.document.body.appendChild(box);
  const state = { draft: { table: rows } as Record<string, unknown>, messages: [] };
  const render = page.run('window.AO.settingsFields.render') as (ctx: unknown, element: unknown) => FakeElement;
  const redraw = (): void => {
    box.textContent = '';
    box.appendChild(render(ctx, TABLE));
  };
  const ctx = {
    state,
    actions: [],
    changed: (element: { id: string }, value: unknown) => {
      state.draft[element.id] = value;
    },
    redraw,
  };
  redraw();
  return { page, box: () => box, draft: () => JSON.parse(JSON.stringify(state.draft.table)) as Row[] };
}

function edit(box: FakeElement, row: number, value: string): void {
  const input = box.querySelectorAll('tbody input')[row];
  assert.ok(input, `row ${String(row)} exists`);
  input.value = value;
  input.dispatch('change');
}

test('"Add row" keeps the cells that were edited since the last redraw', async () => {
  const { box, draft } = await drawTable([{ name: 'first' }]);
  edit(box(), 0, 'EDITED');
  box().buttons('Add row')[0]?.click();
  assert.deepEqual(draft(), [{ name: 'EDITED' }, { name: '' }]);
});

test('"Remove" keeps the cells that were edited since the last redraw', async () => {
  const { box, draft } = await drawTable([{ name: 'first' }, { name: 'second' }]);
  edit(box(), 0, 'EDITED');
  box().buttons('Remove')[1]?.click();
  assert.deepEqual(draft(), [{ name: 'EDITED' }]);
});
