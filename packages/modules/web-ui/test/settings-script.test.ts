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

test('a late answer of an older settings call does not replace the newer choice', async () => {
  const { choose, release, name } = await openSection();
  await choose('B');
  await choose('C');
  await release('C');
  assert.equal(name(), 'name of C');
  await release('B');
  assert.equal(name(), 'name of C');
});

test('the settings fields are off while a call runs, so no typed value is lost', async () => {
  const { choose, release, fieldsOff } = await openSection();
  assert.equal(fieldsOff(), false);
  await choose('B');
  assert.equal(fieldsOff(), true);
  await release('B');
  assert.equal(fieldsOff(), false);
});
