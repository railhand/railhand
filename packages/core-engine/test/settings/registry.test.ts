import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ManifestSchema } from '@railhand/core-api';
import type { ModuleInstance, SettingsProvider } from '@railhand/core-api';
import type { LiveModule } from '../../src/plugins/start-modules.ts';
import { collectSettings } from '../../src/settings/registry.ts';
import { fakeProvider } from './helpers.ts';

function liveModule(id: string, configKeys: string[], settings?: SettingsProvider[]): LiveModule {
  const manifest = ManifestSchema.parse({ kind: 'module', id, coreApi: 1, modes: ['local'], configKeys, provides: { adapters: [] } });
  const instance: ModuleInstance = { adapters: [], ...(settings === undefined ? {} : { settings }) };
  return { plugin: { packageName: `pkg-${id}`, version: '1.0.0', dir: `/plugins/${id}`, origin: 'plugins-dir', manifest }, instance };
}

const action = (id: string): SettingsProvider['actions'][number] => ({ id, label: id, effect: { kind: 'none' }, discardsDraft: false });

test('TC-232 a wrong section gives one error that names the module, and the good sections are kept', () => {
  const good = fakeProvider('example.limits');
  const items = fakeProvider('example.items', { configPaths: ['example.items.*.limit'] });
  const wrongModule = fakeProvider('examplex.a');
  const wrongCase = fakeProvider('example.Bad');
  const duplicate = fakeProvider('example.limits');
  const twoActions = fakeProvider('example.actions', { actions: [action('load'), action('load')] });
  const shared = fakeProvider('example.hosts', { configPaths: ['codeHosts'] });
  const core = fakeProvider('example.core', { configPaths: ['limits.maxFixRounds'] });
  const foreign = fakeProvider('example.foreign', { configPaths: ['other.x'] });
  const result = collectSettings([
    liveModule('example', ['example', 'codeHosts'], [good, items, wrongModule, wrongCase, duplicate, twoActions, shared, core, foreign]),
    liveModule('other', ['other']),
  ]);
  assert.deepEqual(result.sections.map((entry) => entry.provider.id), ['example.limits', 'example.items']);
  assert.equal(result.errors.length, 7);
  for (const error of result.errors) assert.match(error.message, /Module example\b/);
  const text = result.errors.map((error) => error.message).join('\n');
  for (const word of ['examplex.a', 'example.Bad', 'example.limits', 'example.actions', 'example.hosts', 'example.core', 'example.foreign']) assert.ok(text.includes(word), word);
  assert.equal(result.errors[0]?.package, 'pkg-example');
  assert.equal(result.sections[0]?.moduleId, 'example');
  assert.deepEqual(result.sections[0].configKeys, ['example', 'codeHosts']);
});

test('TC-232 no modules and modules without settings give no sections and no errors', () => {
  assert.deepEqual(collectSettings([]), { sections: [], errors: [] });
  assert.deepEqual(collectSettings([liveModule('other', ['other']), liveModule('empty', ['empty'], [])]), { sections: [], errors: [] });
});

test('TC-232 a section without a path pattern and a pattern with an empty segment are errors', () => {
  const none = fakeProvider('example.none', { configPaths: [] });
  const empty = fakeProvider('example.empty', { configPaths: ['example..x'] });
  const result = collectSettings([liveModule('example', ['example'], [none, empty])]);
  assert.equal(result.errors.length, 2);
  assert.deepEqual(result.sections, []);
});

test('TC-232 a shared core key is refused even when the module lists it', () => {
  const shared = fakeProvider('github.hosts', { configPaths: ['codeHosts.0'] });
  const result = collectSettings([liveModule('github', ['codeHosts'], [shared])]);
  assert.equal(result.errors.length, 1);
  assert.match(result.errors[0]?.message ?? '', /codeHosts/);
});
