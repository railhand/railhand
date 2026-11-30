import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { ManifestSchema, OrchError } from '@railhand/core-api';
import type { AdapterInstance, AuthUser, SettingsProvider, SettingsView } from '@railhand/core-api';
import { FakeAuthProvider, FakeWebUi } from '@railhand/core-testkit';
import { loadConfig } from '../../src/config/load.ts';
import { nodeFileReader } from '../../src/config/node-files.ts';
import type { Config, LoadConfigInput } from '../../src/config/types.ts';
import { readRunLog } from '../../src/log/run-log.ts';
import { recheckOf } from '../../src/plugins/start.ts';
import type { LiveModule } from '../../src/plugins/start-modules.ts';
import { webHookOf } from '../../src/serve/web.ts';
import type { WebSettingsStart } from '../../src/serve/web.ts';
import { makeEngine } from '../engine/helpers.ts';
import type { EngineHarness } from '../engine/helpers.ts';
import { BLOCKS, emptyView, fakeProvider } from '../settings/helpers.ts';

const USER: AuthUser = { id: 'u-17', name: 'Una User', groups: [] };
const LOGGER = { info: () => undefined, warn: () => undefined };

function liveModule(settings: SettingsProvider[]): LiveModule {
  const manifest = ManifestSchema.parse({ kind: 'module', id: 'example', coreApi: 1, modes: ['local'], configKeys: ['example'], provides: { adapters: [] } });
  return { plugin: { packageName: 'pkg-example', version: '1.0.0', dir: '/plugins/example', origin: 'plugins-dir', manifest }, instance: { adapters: [], settings } };
}

function startOf(live: LiveModule[]): WebSettingsStart {
  const base: LoadConfigInput = { args: [], env: {}, platform: 'linux', home: '/nowhere', files: nodeFileReader, modules: { blocks: BLOCKS } };
  const loaded = loadConfig(base);
  assert.ok(loaded.ok);
  return { live, loaded: loaded.value, recheck: recheckOf(base, base.modules) };
}

function withWeb(h: EngineHarness, web?: Record<string, unknown>): Config {
  return web === undefined ? h.options.config : { ...h.options.config, web };
}

const live = (ui: FakeWebUi): AdapterInstance[] => [{ port: 'WebUi', id: 'web-ui', adapter: ui }, { port: 'AuthProvider', id: 'none', adapter: new FakeAuthProvider() }];

test('TC-232 serve collects the sections of the live modules and gives the control API a settings part', async (t) => {
  const h = await makeEngine(t);
  const ui = new FakeWebUi();
  const provider = fakeProvider('example.limits');
  const web = webHookOf({ config: withWeb(h, { auth: 'none' }), adapters: live(ui), orch: h.orch, logger: LOGGER, settings: startOf([liveModule([provider])]) });
  assert.ok(web !== undefined);
  await web.start();
  const settings = ui.control?.settings;
  assert.ok(settings);
  assert.deepEqual((await settings.list(USER)).map((entry) => entry.id), ['example.limits']);
  const opened = await settings.open('example.limits', USER);
  assert.ok(opened.ok);
  assert.equal(opened.target.exists, false);
  const ran = await settings.run('example.limits', 'load', {}, USER);
  assert.ok(ran.ok);
  const events = await readRunLog(h.paths.processLog);
  const audit = events.filter((event) => event.tool === 'settings');
  assert.equal(audit.length, 1);
  assert.equal(audit[0]?.user, USER.id);
  await web.stop();
});

test('TC-232 a module without settings gives an empty list, and a control API without settings has no settings part', async (t) => {
  const h = await makeEngine(t);
  const ui = new FakeWebUi();
  const web = webHookOf({ config: withWeb(h, { auth: 'none' }), adapters: live(ui), orch: h.orch, logger: LOGGER, settings: startOf([]) });
  await web?.start();
  assert.deepEqual(await ui.control?.settings?.list(USER), []);
  const plain = new FakeWebUi();
  const without = webHookOf({ config: withWeb(h, { auth: 'none' }), adapters: live(plain), orch: h.orch, logger: LOGGER });
  await without?.start();
  assert.ok(plain.control);
  assert.equal(plain.control.settings, undefined);
});

test('TC-232 a wrong section stops the start with exit code 2 and the name of the module', async (t) => {
  const h = await makeEngine(t);
  const ui = new FakeWebUi();
  const bad = fakeProvider('examplex.a');
  assert.throws(
    () => webHookOf({ config: withWeb(h, { auth: 'none' }), adapters: live(ui), orch: h.orch, logger: LOGGER, settings: startOf([liveModule([bad])]) }),
    (error: unknown) => error instanceof OrchError && error.details?.exitCode === 2 && error.message.includes('Module example') && error.message.includes('examplex.a'),
  );
});

test('TC-232 without a web block no section is collected, so a wrong section does not stop the start', async (t) => {
  const h = await makeEngine(t);
  const bad = fakeProvider('examplex.a');
  const web = webHookOf({ config: withWeb(h), adapters: live(new FakeWebUi()), orch: h.orch, logger: LOGGER, settings: startOf([liveModule([bad])]) });
  assert.equal(web, undefined);
});

test('TC-234 the signal of a running call is aborted when the web hook stops', async (t) => {
  const h = await makeEngine(t);
  const ui = new FakeWebUi();
  const waiting = fakeProvider('example.wait', {
    open: (_input, signal) => {
      waiting.signals.push(signal);
      return new Promise<SettingsView>((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('stopped')); }); });
    },
  });
  const web = webHookOf({ config: withWeb(h, { auth: 'none' }), adapters: live(ui), orch: h.orch, logger: LOGGER, settings: startOf([liveModule([waiting])]) });
  await web?.start();
  const answer = ui.control?.settings?.open('example.wait', USER);
  for (let turn = 0; turn < 200 && waiting.signals.length === 0; turn += 1) await pause(5);
  await web?.stop();
  const result = await answer;
  assert.ok(result && !result.ok);
  assert.equal(waiting.signals[0]?.aborted, true);
  assert.equal(emptyView('x').format, 1);
});
