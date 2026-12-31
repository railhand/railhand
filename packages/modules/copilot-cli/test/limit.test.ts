import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expectOrchError } from '@railhand/core-testkit';
import { parseStream } from '../src/index.ts';
import { NEVER, setupRun, type SetupOptions } from './helpers/setup.ts';

// `credit-limit.jsonl` is the run of the real CLI 1.0.129 that reached `--max-ai-credits 30` (2026-12-31, trimmed). The CLI turns the
// tools off near the limit, ends with exit code 0 and says so only in the event `session.warning`.
const REAL = join(import.meta.dirname, 'fixtures', '1.0.129');
const LIMIT_RUN: SetupOptions['fake'] = { fixture: join(REAL, 'credit-limit.jsonl'), usageFile: join(REAL, 'credit-limit.usage.json') };

test('TC-1348 a run that reached the credit limit and wrote no result is a permanent error that names the limit and keeps the cost', async (t) => {
  const setup = await setupRun(t, { fake: LIMIT_RUN });
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /AI credit limit/);
  assert.match(error.message, /33\.21\/30 AI credits used/);
  assert.match(error.message, /agent\.maxCostUsd/);
  assert.equal(error.details?.costUsd, 0.33211724);
});

test('TC-1348 a run that reached the credit limit after it wrote result.json is completed and says so', async (t) => {
  const setup = await setupRun(t, { fake: { ...LIMIT_RUN, resultJson: { summary: 'ok' } } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.match(outcome.message ?? '', /AI credit limit/);
  assert.equal(outcome.costUsd, 0.33211724);
});

test('TC-1348 a link at result.json is no result, because the agent can write the run folder', { skip: process.platform === 'win32' && 'a link to a file needs extra rights on Windows' }, async (t) => {
  const setup = await setupRun(t, { fake: LIMIT_RUN });
  const target = join(setup.root, 'elsewhere.json');
  await writeFile(target, '{"summary": "ok"}');
  await symlink(target, join(setup.runDir, 'result.json'));
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /AI credit limit/);
});

test('TC-1348 only the warning of the session limit is the limit, not another warning or a note about the usage', async () => {
  const lines = (await readFile(join(REAL, 'credit-limit.jsonl'), 'utf8')).split('\n').filter((line) => line !== '');
  assert.match(parseStream(lines).creditLimit ?? '', /Session limit reached/);
  assert.equal(parseStream(lines.filter((line) => !line.includes('"session.warning"'))).creditLimit, undefined);
  const other = JSON.stringify({ type: 'session.warning', data: { warningType: 'folder_not_trusted', message: 'Skipped repository hooks' } });
  assert.equal(parseStream([other]).creditLimit, undefined);
});
