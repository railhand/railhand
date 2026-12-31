import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp } from './app-server.ts';
import type { PageAnswer, PageRequest } from './fake-page.ts';

const SECTION = {
  id: 'example.a',
  moduleId: 'example',
  title: 'Example',
  actions: [{ id: 'load', label: 'Load', effect: { kind: 'reads-external', label: 'Reads Jira' }, discardsDraft: false }],
  changesEffect: { kind: 'none' },
};

function viewOf(project: string): PageAnswer {
  const options = ['A', 'B', 'C'].map((value) => ({ value, label: value }));
  const elements = [
    { type: 'select', id: 'project', label: 'Project', value: project, options, refresh: 'load' },
    { type: 'text', id: 'name', label: 'Name', value: `name of ${project}` },
  ];
  const target = { file: 'config.yaml', exists: true, fileHash: 'abc', save: { available: true } };
  return { body: { ok: true, view: { format: 1, sectionId: 'example.a', messages: [], elements }, target } };
}

/** Opens the section. Each "load" action waits until the test releases it with the name of the project. */
async function openSection() {
  const waiting = new Map<string, () => void>();
  const server = (request: PageRequest) => {
    if (request.path === '/api/settings') return { body: { sections: [SECTION] } };
    if (request.path.endsWith('/open')) return viewOf('A');
    if (!request.path.endsWith('/actions/load')) return undefined;
    const { draft } = request.body as { draft: { project: string } };
    return new Promise<PageAnswer>((resolve) => {
      waiting.set(draft.project, () => {
        resolve(viewOf(draft.project));
      });
    });
  };
  const page = await openApp(server, '#settings');
  const choose = async (project: string): Promise<void> => {
    const select = page.document.byId('settings-field-project');
    select.value = project;
    select.dispatch('change');
    await page.settle();
  };
  const release = async (project: string): Promise<void> => {
    waiting.get(project)?.();
    await page.settle();
  };
  const name = (): string => page.document.byId('settings-field-name').value;
  const fieldsOff = (): boolean | undefined => page.document.querySelector('#settings-section fieldset.settings-fields')?.disabled;
  return { page, choose, release, name, fieldsOff };
}

test('TC-1723 a late answer of an older settings call does not replace the newer choice', async () => {
  const { choose, release, name } = await openSection();
  await choose('B');
  await choose('C');
  await release('C');
  assert.equal(name(), 'name of C');
  await release('B');
  assert.equal(name(), 'name of C');
});

test('TC-1723 the settings fields are off while a call runs, so no typed value is lost', async () => {
  const { choose, release, fieldsOff } = await openSection();
  assert.equal(fieldsOff(), false);
  await choose('B');
  assert.equal(fieldsOff(), true);
  await release('B');
  assert.equal(fieldsOff(), false);
});

test('TC-1723 a changed field removes the result of Generate', async () => {
  const page = await openApp((request: PageRequest) => {
    if (request.path === '/api/settings') return { body: { sections: [SECTION] } };
    if (request.path.endsWith('/open')) return viewOf('A');
    if (!request.path.endsWith('/generate')) return undefined;
    return { body: { ok: true, blocks: [], messages: [], note: 'Copy the blocks', target: { file: 'config.yaml', exists: true } } };
  }, '#settings');
  page.document.byId('settings-section').buttons('Generate')[0]?.click();
  await page.settle();
  assert.match(page.document.byId('settings-result').textContent, /Copy the blocks/);
  const name = page.document.byId('settings-field-name');
  name.value = 'other';
  name.dispatch('change');
  assert.equal(page.document.byId('settings-result').textContent, '');
});

/** A section whose `refresh` action discards the draft, like the scope of the Jira section. */
async function openDiscarding() {
  const state = { fail: false };
  const section = { ...SECTION, actions: [{ ...SECTION.actions[0], discardsDraft: true }] };
  const server = (request: PageRequest): PageAnswer | undefined => {
    if (request.path === '/api/settings') return { body: { sections: [section] } };
    if (request.path.endsWith('/open')) return viewOf('A');
    if (request.path.endsWith('/generate')) return { body: { ok: false, messages: [], error: { code: 'x', message: 'stop here' } } };
    if (!request.path.endsWith('/actions/load')) return undefined;
    if (state.fail) return { status: 502, body: { error: 'The settings call failed' } };
    return viewOf((request.body as { draft: { project: string } }).draft.project);
  };
  const page = await openApp(server, '#settings');
  /** Every `confirm` of the page is counted and gets this answer. */
  const answer = (yes: boolean): void => {
    page.run(`window.asked = 0; window.confirm = () => { window.asked += 1; return ${String(yes)}; }`);
  };
  const change = async (id: string, value: string): Promise<void> => {
    const field = page.document.byId(`settings-field-${id}`);
    field.value = value;
    field.dispatch('change');
    await page.settle();
  };
  const press = async (text: string): Promise<void> => {
    page.document.byId('settings-section').buttons(text)[0]?.click();
    await page.settle();
  };
  /** What the select shows: the value that the person picked, or the selected option after the page drew it again. */
  const chosen = (): string | undefined => {
    const field = page.document.byId('settings-field-project');
    return field.value === '' ? field.children.find((option) => option.selected)?.value : field.value;
  };
  /** The draft that Generate sends. */
  const draft = async (): Promise<unknown> => {
    await press('Generate');
    return (page.requests.findLast((request) => request.path.endsWith('/generate'))?.body as { draft: unknown }).draft;
  };
  const loads = (): number => page.requests.filter((request) => request.path.endsWith('/actions/load')).length;
  const asked = (): unknown => page.run('window.asked');
  return { state, answer, change, press, chosen, draft, loads, asked };
}

test('TC-1730 the change of a field with refresh is no change for the discard question', async () => {
  const { answer, change, chosen, asked, loads } = await openDiscarding();
  answer(false);
  await change('project', 'B');
  assert.equal(asked(), 0);
  assert.equal(loads(), 1);
  assert.equal(chosen(), 'B');
});

test('TC-1730 after "Cancel" of the discard question the field has its old value again', async () => {
  const { answer, change, chosen, draft, asked, loads } = await openDiscarding();
  await change('name', 'edited');
  answer(false);
  await change('project', 'B');
  assert.equal(asked(), 1);
  assert.equal(loads(), 0);
  assert.equal(chosen(), 'A');
  assert.deepEqual(await draft(), { project: 'A', name: 'edited' });
});

test('TC-1730 after a failed refresh action the field has its old value again, also after "Open again"', async () => {
  const { state, answer, change, press, chosen, draft } = await openDiscarding();
  answer(true);
  state.fail = true;
  await change('project', 'B');
  assert.equal(chosen(), 'A');
  assert.deepEqual(await draft(), { project: 'A', name: 'name of A' });

  state.fail = false;
  await change('project', 'C');
  state.fail = true;
  await press('Open again');
  // The file has the project A. The restore of C failed, so the form shows the values of the file.
  assert.equal(chosen(), 'A');
  assert.deepEqual(await draft(), { project: 'A', name: 'name of A' });
});
