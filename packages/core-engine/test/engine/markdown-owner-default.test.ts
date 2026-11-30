import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import type { Config } from '../../src/config/types.ts';
import { prepareEngineConfig } from '../../src/engine/config-defaults.ts';

function configOf(input: Record<string, unknown>): Config {
  return { ...CoreConfigSchema.parse(input) };
}

test('user.name becomes markdown.owner when the tracker is markdown and the config has no markdown block', () => {
  const prepared = prepareEngineConfig(configOf({ user: { name: 'jdoe' } }));
  assert.deepEqual(prepared.markdown, { owner: 'jdoe' });
});

test('an explicit markdown.owner is kept and other markdown keys stay', () => {
  const prepared = prepareEngineConfig({ ...configOf({ user: { name: 'jdoe' } }), markdown: { dir: 'x', owner: 'sam' } });
  assert.deepEqual(prepared.markdown, { dir: 'x', owner: 'sam' });
});

test('no markdown block is added for another tracker or without user.name', () => {
  assert.equal(prepareEngineConfig(configOf({ user: { name: 'jdoe' }, modules: { tracker: 'jira' } })).markdown, undefined);
  assert.equal(prepareEngineConfig(configOf({})).markdown, undefined);
});
