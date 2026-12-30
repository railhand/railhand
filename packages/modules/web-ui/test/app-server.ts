// The page with all scripts of `index.html` and a fake server, for the tests of the page scripts.
import { openPage, type FakePage, type PageAnswer, type PageRequest } from './fake-page.ts';

const SCRIPTS = ['dom.js', 'stories.js', 'problems.js', 'problem-count.js', 'settings-model.js', 'settings-fields.js', 'settings.js', 'app.js'];

export const STATUS = {
  csrfToken: 'csrf-1',
  user: { id: 'anna', name: 'Anna Example' },
  role: 'admin',
  authKind: 'none',
  local: true,
  killSwitch: false,
  startedAt: '2026-10-28T09:00:00Z',
  uptimeSeconds: 60,
  breakers: [],
  moduleChecks: [],
  lastPolls: [],
  notifications: [],
};

export const STORY = { key: 'PROJ-1', title: 'First story', owner: 'anna', state: 'SPEC_REVIEW', actsNext: 'You', updated: '2026-10-28T09:00:00Z' };

export const FAILURE = { id: 'f-1', time: '2026-10-28T09:30:00Z', storyKey: 'PROJ-1', step: 's', what: 'error', message: 'Timeout', attempt: 1, status: 'retrying' };

/** Gives the answer of one request, or `undefined` for the good default answer. */
export type Override = (request: PageRequest) => PageAnswer | Promise<PageAnswer> | undefined;

function answer(request: PageRequest): PageAnswer {
  if (request.path === '/api/status') return { body: STATUS };
  if (request.path.startsWith('/api/issues')) return { body: request.method === 'GET' ? { issues: [STORY] } : { ok: true } };
  if (request.path.startsWith('/api/failures/')) return { body: { ...FAILURE, logExcerpt: 'line 1', history: [] } };
  if (request.path.startsWith('/api/failures')) return { body: { failures: [FAILURE] } };
  return { body: { ok: true } };
}

/** Opens the page. `override` may change between the refreshes of one test. */
export async function openApp(override: Override = () => undefined, hash = ''): Promise<FakePage & { refresh(): Promise<void> }> {
  const page = await openPage(SCRIPTS, (request) => override(request) ?? answer(request), hash);
  await page.settle();
  const refresh = async (): Promise<void> => {
    page.run('window.AO.refresh()');
    await page.settle();
  };
  return { ...page, refresh };
}
