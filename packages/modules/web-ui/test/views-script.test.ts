import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FAILURE, openApp, type Override } from './app-server.ts';
import type { FakeElement } from './fake-page.ts';

type App = Awaited<ReturnType<typeof openApp>>;

/** The first button with this text in the table with this ID. */
function button(page: App, table: string, text: string): FakeElement {
  const [found] = page.document.byId(table).buttons(text);
  assert.ok(found, `a button "${text}" in ${table}`);
  return found;
}

/** `assert.equal` of two elements would print both trees, which takes very long. */
function assertFocus(page: App, expected: FakeElement): void {
  const active = page.document.activeElement;
  assert.ok(active === expected, `the focus is on <${active.tag}> "${active.textContent.slice(0, 40)}" and not on "${expected.textContent.slice(0, 40)}"`);
}

async function press(page: App, target: FakeElement): Promise<void> {
  target.focus();
  target.click();
  await page.settle();
}

test('the focus stays on the same story button after a refresh and after "Details"', async () => {
  const page = await openApp();
  const cancel = button(page, 'stories-body', 'Cancel');
  cancel.focus();
  await page.refresh();
  assert.ok(button(page, 'stories-body', 'Cancel') !== cancel, 'the table was drawn again');
  assertFocus(page, button(page, 'stories-body', 'Cancel'));

  await press(page, button(page, 'stories-body', 'Details'));
  assertFocus(page, button(page, 'stories-body', 'Hide'));
});

test('the focus comes back to a story button after its action, and it does not jump back when the person moved on', async () => {
  const page = await openApp();
  await press(page, button(page, 'stories-body', 'Check now'));
  assertFocus(page, button(page, 'stories-body', 'Check now'));

  button(page, 'stories-body', 'Resume').focus();
  button(page, 'stories-body', 'Resume').click();
  page.document.byId('add-input').focus();
  await page.settle();
  assertFocus(page, page.document.byId('add-input'));
});

test('the focus stays on the same failure row after a refresh', async () => {
  const page = await openApp(undefined, '#problems');
  const toggle = (): FakeElement => {
    const found = page.document.byId('problems-body').querySelector('button.link-button');
    assert.ok(found);
    return found;
  };
  await press(page, toggle());
  assertFocus(page, toggle());
  await page.refresh();
  assertFocus(page, toggle());
});

/** The page with one failure whose details come from `detail`, and the helpers of its row. */
async function problems(detail: () => { status?: number; message: string }) {
  const override: Override = (request) => {
    if (request.path !== '/api/failures/f-1') return undefined;
    const { status, message } = detail();
    return status === undefined ? { body: { ...FAILURE, message, logExcerpt: '', history: [] } } : { status, body: { error: message } };
  };
  const page = await openApp(override, '#problems');
  const toggle = async (): Promise<void> => {
    page.document.byId('problems-body').querySelector('button.link-button')?.click();
    await page.settle();
  };
  const shown = (): string | undefined => page.document.byId('problems-body').querySelector('.detail-box pre')?.textContent;
  return { page, toggle, shown };
}

test('the details of a failure are loaded again when the row is opened and at each refresh', async () => {
  let message = 'first answer';
  const { page, toggle, shown } = await problems(() => ({ message }));
  await toggle();
  assert.equal(shown(), 'first answer');
  message = 'second answer';
  await page.refresh();
  assert.equal(shown(), 'second answer');
  await toggle();
  message = 'third answer';
  await toggle();
  assert.equal(shown(), 'third answer');
});

test('a failed load of the details is tried again, and a failed reload keeps the text', async () => {
  let status: number | undefined = 502;
  const { page, toggle, shown } = await problems(() => (status === undefined ? { message: 'the record' } : { status, message: 'no answer' }));
  await toggle();
  assert.equal(shown(), 'no answer');
  status = undefined;
  await page.refresh();
  assert.equal(shown(), 'the record');
  status = 502;
  await page.refresh();
  assert.equal(shown(), 'the record');
});

test('"My issues" without a tracker user says why the list is empty', async () => {
  let note: string | undefined = 'No tracker user was found for you';
  const page = await openApp((request) => (request.path.startsWith('/api/issues') ? { body: { issues: [], ...(note === undefined ? {} : { note }) } } : undefined));
  const empty = page.document.byId('stories-empty');
  assert.equal(empty.hidden, false);
  assert.equal(empty.textContent, 'No tracker user was found for you');
  note = undefined;
  await page.refresh();
  assert.equal(empty.textContent, 'No stories to show.');
});
