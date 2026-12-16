import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectOrchError } from '@railhand/core-testkit';
import { parseStream } from '../src/stream.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

// The success file was recorded with the real CLI 2026.12.10-878bda3 on 2026-12-12 (one small run, paths scrubbed).
// The two error texts are the real stderr of the same CLI. Both runs ended with exit code 1 and wrote nothing to stdout.
const REAL = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', '2026.12.10-878bda3');
const ESC = String.fromCharCode(27);
const WRONG_KEY_STDERR = `${ESC}[33m⚠ Warning: The provided API key is invalid.${ESC}[0m\nPlease check you have the right key, create a new one, or authenticate without it.`;
const WRONG_MODEL_STDERR = 'Cannot use this model: no-such-model-xyz. Available models: auto, composer-2.5, gpt-5.6-sol-high';

test('TC-1302 the recorded success run gives session and result', async () => {
  const text = await readFile(join(REAL, 'success.jsonl'), 'utf8');
  const summary = parseStream(text.split('\n').filter((line) => line !== ''));
  assert.equal(summary.hasResult, true);
  assert.equal(summary.isError, false);
  assert.equal(summary.sessionId, '00000000-0000-7000-8000-000000000042');
});

test('TC-1305 the real text of a wrong API key is a permanent login error', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: join(REAL, 'success.jsonl'), exitCode: 1, stderr: WRONG_KEY_STDERR } });
  await setup.fake.configure({ exitCode: 1, stderr: WRONG_KEY_STDERR });
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /API key is invalid/);
});

test('TC-1305 the real text of an unknown model is a permanent error', async (t) => {
  const setup = await setupRun(t);
  await setup.fake.configure({ exitCode: 1, stderr: WRONG_MODEL_STDERR });
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /no-such-model-xyz/);
});
