import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openApp, STATUS, type Override } from './app-server.ts';

/** Clicks the kill switch and gives the token that the page sent. */
async function killSwitchToken(page: Awaited<ReturnType<typeof openApp>>): Promise<string | undefined> {
  page.document.byId('kill').click();
  await page.settle();
  return page.requests.find((request) => request.method === 'POST' && request.path === '/api/kill-switch')?.headers['X-CSRF-Token'];
}

test('TC-1731 a failed read call does not stop the status, so the kill switch still works', async () => {
  const page = await openApp((request) => (request.path.startsWith('/api/issues') ? { status: 502, body: { error: 'The orchestrator does not answer' } } : undefined));
  assert.match(page.document.byId('offline').textContent, /^The orchestrator does not answer since /);
  assert.equal(page.document.byId('offline').hidden, false);
  assert.equal(page.document.byId('user').textContent, 'Anna Example');
  assert.equal(await killSwitchToken(page), 'csrf-1');
});

test('TC-1731 a slow read call does not delay the status and the kill switch', async () => {
  const never = new Promise<never>(() => undefined);
  const page = await openApp((request) => (request.path.startsWith('/api/issues') ? never : undefined));
  assert.equal(page.document.byId('user').textContent, 'Anna Example');
  assert.equal(await killSwitchToken(page), 'csrf-1');
});

test('TC-1731 a refused filter shows the message of the server, keeps the old list and applies the status', async () => {
  let override: Override = () => undefined;
  const page = await openApp((request) => override(request), '#problems');
  override = (request) => {
    if (request.path === '/api/status') return { body: { ...STATUS, killSwitch: true } };
    return request.path.includes('story=') ? { status: 400, body: { error: 'The story key is not valid' } } : undefined;
  };
  page.document.byId('filter-story').value = '#12';
  await page.refresh();
  assert.equal(page.document.byId('offline').textContent, 'The story key is not valid');
  assert.equal(page.document.byId('offline').hidden, false);
  assert.equal(page.document.querySelector('main')?.classList.contains('old'), true, 'the failed list is old data');
  assert.equal(page.document.byId('killed').hidden, false);
  assert.equal(page.document.byId('problems-body').children.length, 1, 'the old list stays');

  override = () => undefined;
  await page.refresh();
  assert.equal(page.document.byId('offline').hidden, true);
  assert.equal(page.document.querySelector('main')?.classList.contains('old'), false);
});

test('TC-1731 an expired session reloads the page once and then says that the login does not work', async () => {
  const page = await openApp((request) => (request.method === 'GET' ? { status: 401, body: { error: 'not logged in' } } : undefined));
  await page.refresh();
  assert.match(page.document.byId('offline').textContent, /^Your login does not work/);
});
