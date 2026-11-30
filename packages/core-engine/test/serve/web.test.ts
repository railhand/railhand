import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { setTimeout as pause } from 'node:timers/promises';
import type { AdapterInstance, AuthProvider, AuthUser } from '@railhand/core-api';
import { FakeAuthProvider, FakeWebUi } from '@railhand/core-testkit';
import { readRunLog } from '../../src/log/run-log.ts';
import { runServe } from '../../src/serve/loop.ts';
import type { SignalSource } from '../../src/serve/loop.ts';
import { createWebHook, webHookOf } from '../../src/serve/web.ts';
import type { Config } from '../../src/config/types.ts';
import { buildRecord, makeEngine } from '../engine/helpers.ts';
import type { EngineHarness } from '../engine/helpers.ts';

const USER: AuthUser = { id: 'u-17', name: 'Una User', groups: [] };
const LOGGER = { info: () => undefined, warn: () => undefined, error: () => undefined };

class NamedAuth implements AuthProvider {
  readonly kind = 'none';
  readonly #inner = new FakeAuthProvider();
  readonly id: string;
  constructor(id: string) {
    this.id = id;
  }

  begin(): ReturnType<AuthProvider['begin']> {
    return this.#inner.begin();
  }

  complete(): ReturnType<AuthProvider['complete']> {
    return this.#inner.complete();
  }
}

/** The config of the harness with a `web` block (the core schema is strict, so the block is added after the parse). */
function withWeb(h: EngineHarness, web?: Record<string, unknown>): Config {
  return web === undefined ? h.options.config : { ...h.options.config, web };
}

function live(ui: FakeWebUi, ...auth: AuthProvider[]): AdapterInstance[] {
  return [{ port: 'WebUi', id: 'web-ui', adapter: ui }, ...auth.map((adapter): AdapterInstance => ({ port: 'AuthProvider', id: adapter.id, adapter }))];
}

async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let turn = 0; turn < 1000 && !(await condition()); turn += 1) await pause(5);
  assert.ok(await condition(), 'the condition did not become true');
}

test('TC-834 serve starts the web page once with the control API, a cancel from the page is handled at the next tick, and the audit event has the user', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(buildRecord('BLOCKED', { stateBefore: 'ANALYZING' }));
  const ui = new FakeWebUi();
  const web = webHookOf({ config: withWeb(h, { auth: 'none' }), adapters: live(ui, new FakeAuthProvider()), orch: h.orch, logger: LOGGER });
  assert.ok(web !== undefined);
  const signals = new EventEmitter() as SignalSource & EventEmitter;
  const done = runServe({
    orch: h.orch,
    lock: { heartbeat: () => Promise.resolve(), release: () => Promise.resolve() },
    clock: h.clock,
    workDir: h.workDir,
    pollSeconds: 60,
    signals,
    logger: LOGGER,
    watch: () => Promise.resolve(() => undefined),
    web,
  });
  await until(() => ui.running && h.clock.pendingSleeps() === 1);
  assert.deepEqual(ui.calls.of('start').map((call) => call.args), [['none']]);
  assert.ok(ui.control !== undefined);
  await ui.control.act('TASK-0001', 'cancel', USER);
  await until(() => h.state.load('TASK-0001').then((record) => record?.state === 'CANCELLED'));
  const events = (await readRunLog(h.paths.runLog('TASK-0001'))).filter((event) => event.kind === 'audit');
  assert.deepEqual(events.map((event) => [event.user, event.action]), [['u-17', 'cancel']]);
  signals.emit('SIGTERM');
  assert.equal(await done, 0);
  assert.equal(ui.calls.of('start').length, 1);
  assert.equal(ui.calls.of('stop').length, 1);
  assert.equal(ui.running, false);
});

test('the AuthProvider that web.auth names is the one that start gets', async (t) => {
  for (const auth of ['none', 'oidc', 'ldap']) {
    const h = await makeEngine(t);
    const ui = new FakeWebUi();
    const web = webHookOf({ config: withWeb(h, { auth }), adapters: live(ui, new NamedAuth('none'), new NamedAuth('oidc'), new NamedAuth('ldap')), orch: h.orch, logger: LOGGER });
    await web?.start();
    assert.deepEqual(ui.calls.of('start').map((call) => call.args), [[auth]]);
    await web?.stop();
    await h.orch.stop();
  }
});

test('a web block without auth means none, and no web block means no hook', async (t) => {
  const h = await makeEngine(t);
  const ui = new FakeWebUi();
  const web = webHookOf({ config: withWeb(h, { port: 8787 }), adapters: live(ui, new NamedAuth('none')), orch: h.orch, logger: LOGGER });
  await web?.start();
  assert.deepEqual(ui.calls.of('start').map((call) => call.args), [['none']]);
  const plain = await makeEngine(t);
  assert.equal(webHookOf({ config: withWeb(plain), adapters: live(ui), orch: plain.orch, logger: LOGGER }), undefined);
  await h.orch.stop();
  await plain.orch.stop();
});

test('a web block without the module or the login method fails the start of the page with a plain message', async (t) => {
  const h = await makeEngine(t);
  const noUi = webHookOf({ config: withWeb(h, { auth: 'oidc' }), adapters: [], orch: h.orch, logger: LOGGER });
  await assert.rejects(() => noUi?.start() ?? Promise.resolve(), /web-ui module is not running/);
  const noAuth = webHookOf({ config: withWeb(h, { auth: 'oidc' }), adapters: live(new FakeWebUi(), new NamedAuth('none')), orch: h.orch, logger: LOGGER });
  await assert.rejects(() => noAuth?.start() ?? Promise.resolve(), /login method "oidc" is not running/);
  await h.orch.stop();
});

test('the hook logs the address, stops only after a start, and a stop twice is safe', async () => {
  const lines: string[] = [];
  const ui = new FakeWebUi();
  const hook = createWebHook({ ui, auth: new FakeAuthProvider(), control: {} as never, logger: { info: (message) => lines.push(message), warn: () => undefined } });
  await hook.stop();
  assert.equal(ui.calls.of('stop').length, 0);
  await hook.start();
  assert.ok(lines.some((line) => line.includes('127.0.0.1:8787')));
  await hook.stop();
  await hook.stop();
  assert.equal(ui.calls.of('stop').length, 1);
});
