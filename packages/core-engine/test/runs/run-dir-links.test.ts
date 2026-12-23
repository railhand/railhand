import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { directoryLinkType, tempDir } from '@railhand/core-testkit';
import { z } from 'zod';
import { readResult } from '../../src/runs/result.ts';
import { makeRunner, VALID_AGENT_RESULT } from './helpers.ts';
import type { Behavior } from './helpers.ts';

const windows = process.platform === 'win32';

test('TC-602 a result.json that is a link is missing', async (t) => {
  const dir = await tempDir(t);
  const outside = await tempDir(t);
  await writeFile(join(outside, 'secret.json'), '{"secret":"top"}');
  await symlink(windows ? outside : join(outside, 'secret.json'), join(dir, 'result.json'), windows ? directoryLinkType() : 'file');
  const linked = await readResult(dir, z.object({ secret: z.string() }));
  assert.deepEqual(linked, { ok: false, reason: 'missing', errors: ['The file result.json does not exist in the run directory'], text: '' });
});

test('TC-602 a result over the size cap is invalid', async (t) => {
  const big = await tempDir(t);
  await writeFile(join(big, 'result.json'), `{"a":"${'x'.repeat(5_100_000)}"}`);
  const result = await readResult(big, z.object({ a: z.string() }));
  assert.deepEqual(result, { ok: false, reason: 'invalid', errors: ['result.json is bigger than 5000000 bytes'], text: '' });
});

test('TC-610 agent.log that is a link is replaced, and the target of the link is never written', async (t) => {
  const outside = await tempDir(t);
  const target = join(outside, 'target.txt');
  await writeFile(target, 'keep supersecretvalue');
  const behavior: Behavior = async (input) => {
    await rm(join(input.runDir, 'agent.log'));
    await symlink(windows ? outside : target, join(input.runDir, 'agent.log'), windows ? directoryLinkType() : 'file');
    await writeFile(join(input.runDir, 'result.json'), VALID_AGENT_RESULT);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  kit.masker.register('supersecretvalue');
  const result = await kit.runner.run(kit.input());
  assert.ok(result.ok);
  assert.equal(await readFile(target, 'utf8'), 'keep supersecretvalue');
  assert.doesNotMatch(await readFile(join(result.runDir, 'agent.log'), 'utf8'), /supersecretvalue/);
});
