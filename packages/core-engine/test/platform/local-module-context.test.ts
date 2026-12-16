import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { contextFactory } from '../../src/cli/runtime.ts';
import { createLogger } from '../../src/log/logger.ts';
import { Masker } from '../../src/log/mask.ts';
import { createModuleContext } from '../../src/platform/module-context.ts';

test('TC-629 createModuleContext gives localModel only when the deps have it', async (t) => {
  const workDir = await tempDir(t);
  const clock = fixedClock('2026-10-29T08:00:00Z');
  const masker = new Masker();
  const logger = createLogger({ clock, masker, stdout: false });
  const base = { mode: 'local' as const, workDir, clock, logger, masker, env: {}, platform: 'linux' as const };
  assert.equal('localModel' in (await createModuleContext('claude-code', base)), false);
  const ctx = await createModuleContext('claude-code', { ...base, localModel: { provider: 'splash', baseUrl: 'http://127.0.0.1:8000' } });
  assert.deepEqual(ctx.localModel, { provider: 'splash', baseUrl: 'http://127.0.0.1:8000' });
});

test('TC-629 only the context of the module named in modules.agent has localModel', async (t) => {
  const workDir = await tempDir(t);
  const clock = fixedClock('2026-10-29T08:00:00Z');
  const masker = new Masker();
  const logger = createLogger({ clock, masker, stdout: false });
  const config = { ...CoreConfigSchema.parse({ workDir, modules: { agent: 'claude-code' }, localModel: { provider: 'splash', baseUrl: 'http://127.0.0.1:8000/' } }) };
  const factory = contextFactory({ clock, env: {}, platform: 'linux' }, config, logger, masker);
  assert.deepEqual((await factory('claude-code')).localModel, { provider: 'splash', baseUrl: 'http://127.0.0.1:8000' });
  assert.equal('localModel' in (await factory('markdown')), false);
  const plain = contextFactory({ clock, env: {}, platform: 'linux' }, { ...config, localModel: undefined }, logger, masker);
  assert.equal('localModel' in (await plain('claude-code')), false);
  const mixed = contextFactory(
    { clock, env: {}, platform: 'linux' },
    { ...CoreConfigSchema.parse({ workDir, modules: { agent: 'claude-code' }, localModel: { provider: 'splash', roles: ['developer'] } }) },
    logger,
    masker,
  );
  assert.deepEqual((await mixed('claude-code')).localModel, { provider: 'splash', baseUrl: 'http://127.0.0.1:8000', roles: ['developer'] });
});
