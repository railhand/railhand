import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testModuleContext } from '@railhand/core-testkit';
import { startModules } from '../../src/plugins/start-modules.ts';
import { moduleConfigOf } from '../../src/plugins/start-checks.ts';
import { providerCode } from './helpers.ts';
import { AGENT, BASE_YAML, portModule, setup } from './start-helpers.ts';

const THROWS = "async () => { throw Object.assign(new Error('token refused'), { kind: 'permanent' }); }";

function tracker(check: string) {
  const base = portModule('markdown', [['IssueTracker', 'markdown']], { configKeys: ['markdown'] });
  return { ...base, code: providerCode('markdown', { check }) };
}

test('TC-221 serve and doctor stop on a failed check(), run-once does not run check()', async (t) => {
  const { config, registry } = await setup(t, [tracker(THROWS), AGENT], `${BASE_YAML}markdown: { dir: x }\n`);
  const createContext = async (id: string) => testModuleContext({ moduleId: id });
  const serve = await startModules({ config, registry, command: 'serve', platform: 'linux', createContext });
  assert.equal(serve.errors.length, 1);
  assert.match(serve.errors[0]?.message ?? '', /Module markdown: token refused/);
  assert.equal(serve.checks.find((check) => check.moduleId === 'markdown')?.ok, false);
  const doctor = await startModules({ config, registry, command: 'doctor', platform: 'linux', createContext });
  assert.equal(doctor.errors.length, 1);
  const once = await startModules({ config, registry, command: 'run-once', platform: 'linux', createContext });
  assert.deepEqual(once.errors, []);
  assert.deepEqual(once.checks, []);
  assert.equal(once.live.length, 2);
});

test('TC-221 a check that returns ok false, warnings, and the config block that create gets', async (t) => {
  const failing = tracker("async () => ({ ok: false, message: 'no access', warnings: ['w'] })");
  const { config, registry } = await setup(t, [failing, AGENT], `${BASE_YAML}markdown: { dir: x }\n`);
  const createContext = async (id: string) => testModuleContext({ moduleId: id });
  const result = await startModules({ config, registry, command: 'serve', platform: 'linux', createContext });
  assert.match(result.errors[0]?.message ?? '', /no access/);
  assert.deepEqual(result.checks.find((check) => check.moduleId === 'markdown')?.warnings, ['w']);
  const plugin = registry.find('markdown');
  assert.ok(plugin);
  assert.deepEqual(moduleConfigOf(config, plugin), { markdown: { dir: 'x' } });
  assert.deepEqual(result.live.find((live) => live.plugin === plugin)?.instance, { adapters: [], config: { markdown: { dir: 'x' } } });
});

test('TC-221 a module whose config is not valid or whose create fails is an error and the others still start', async (t) => {
  const picky = { ...tracker('async () => ({ ok: true, message: "fine" })'), code: providerCode('markdown', { schema: '{ safeParse: () => ({ success: false, error: { issues: [{ path: ["markdown", "dir"], message: "bad" }] } }) }' }) };
  const { config, registry } = await setup(t, [picky, AGENT], `${BASE_YAML}markdown: { dir: x }\n`);
  const result = await startModules({ config, registry, command: 'serve', platform: 'linux', createContext: async (id) => testModuleContext({ moduleId: id }) });
  assert.match(result.errors[0]?.message ?? '', /markdown\.dir: bad/);
  assert.equal(result.live.length, 1);
  const broken = await startModules({ config, registry, command: 'serve', platform: 'linux', createContext: () => Promise.reject(new Error('no context')) });
  assert.ok(broken.errors.some((error) => error.message.includes('no context')));
});
