import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import vm from 'node:vm';
import { defaultStaticDir, STATIC_FILES } from '../src/static.ts';

/** The functions of `problem-count.js` in `window.AO`. */
interface TopBar {
  problemCount: (openFailures: number, status: unknown) => number;
  crashText: (crash: { time: string; heartbeat?: string }, formatTime: (time: string) => string) => string;
}

async function loadTopBar(): Promise<TopBar> {
  const code = await readFile(join(defaultStaticDir(), 'js', 'problem-count.js'), 'utf8');
  const context = vm.createContext({ window: {} });
  vm.runInContext(code, context);
  return vm.runInContext('window.AO', context) as TopBar;
}

const OK_CHECK = { module: 'markdown', ok: true, message: 'ready' };
const FAILED_CHECK = { module: 'github', ok: false, message: 'token missing' };

test('TC-1727 an open breaker and a recent crash add nothing to the open failure records', async () => {
  const { problemCount } = await loadTopBar();
  // One open record and the record of the open breaker: the list "Open only" has 2 rows.
  const status = { breakers: [{ system: 'github', open: true, failures: 3 }], moduleChecks: [OK_CHECK], lastCrash: { time: new Date().toISOString(), units: [] } };
  assert.equal(problemCount(2, status), 2);
  assert.equal(problemCount(0, status), 0);
  assert.equal(problemCount(2, { ...status, moduleChecks: [OK_CHECK, FAILED_CHECK] }), 3, 'a failed module check counts');
  assert.equal(problemCount(0, null), 0, 'no status yet');
});

test('TC-1727 the crash banner gives the last heartbeat and the time when the crash was found', async () => {
  const { crashText } = await loadTopBar();
  const format = (time: string): string => `<${time}>`;
  assert.equal(crashText({ time: 'found', heartbeat: 'beat' }, format), 'The orchestrator stopped without a clean exit. Last heartbeat: <beat>. Found: <found>.');
  assert.equal(crashText({ time: 'found' }, format), 'The orchestrator stopped without a clean exit. Found: <found>.');
});

test('TC-1727 the script of the count is in the fixed file list and in index.html, before app.js', async () => {
  const path = '/static/js/problem-count.js';
  assert.deepEqual(STATIC_FILES[path], { file: 'js/problem-count.js', type: 'text/javascript; charset=utf-8' });
  const html = await readFile(join(defaultStaticDir(), 'index.html'), 'utf8');
  const sources = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((match) => match[1]);
  assert.ok(sources.includes(path));
  assert.ok(sources.indexOf(path) < sources.indexOf('/static/js/app.js'));
});
