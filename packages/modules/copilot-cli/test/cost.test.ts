import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectOrchError, tempDir } from '@railhand/core-testkit';
import { readUsage } from '../src/usage.ts';
import { NEVER, setupRun } from './helpers/setup.ts';

// The files of `1.0.125` were recorded with the real CLI 1.0.125 on 2026-12-13 (one `Reply OK` run and one run with an unknown model).
const REAL = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', '1.0.125');
const WARNING = 'AI credits';

test('TC-1318 the recorded run reports its cost in USD from the usage file, and costReport is true', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: join(REAL, 'success.jsonl'), usageFile: join(REAL, 'success.usage.json') } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.costUsd, 0.00103068);
  assert.ok(!(await readFile(outcome.logFile, 'utf8')).includes(WARNING));
  assert.equal(setup.runner.capabilities.costReport, true);
});

test('TC-1318 a run that ends in an error keeps its cost in the details of the error, and a run with no model call costs 0', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: join(REAL, 'model-unavailable.jsonl'), exitCode: 1, usageFile: join(REAL, 'model-unavailable.usage.json') } });
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.equal(error.details?.costUsd, 0);
  assert.ok(!(await readFile(join(setup.runDir, 'agent.log'), 'utf8')).includes(WARNING));
});

test('TC-1318 a partial sum is reported with one warning', async (t) => {
  const usageText = JSON.stringify({ totalNanoAiu: 500_000_000, aiCreditsStatus: 'partial' });
  const setup = await setupRun(t, { fake: { fixture: join(REAL, 'success.jsonl'), usageText } });
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.costUsd, 0.005);
  const warnings = (await readFile(outcome.logFile, 'utf8')).split('\n').filter((line) => line.includes(WARNING));
  assert.equal(warnings.length, 1);
  assert.match(warnings[0] ?? '', /partial/);
});

test('TC-1318 a usage file with no number, a broken file and no file give no cost and one warning', async (t) => {
  for (const usageText of [JSON.stringify({ aiCreditsStatus: 'complete' }), 'not json', undefined]) {
    const setup = await setupRun(t, { fake: { fixture: join(REAL, 'success.jsonl'), ...(usageText === undefined ? {} : { usageText }) } });
    const outcome = await setup.runner.run(setup.input, NEVER);
    assert.equal(outcome.status, 'completed');
    assert.equal(outcome.costUsd, undefined);
    assert.equal((await readFile(outcome.logFile, 'utf8')).split('\n').filter((line) => line.includes(WARNING)).length, 1, String(usageText));
  }
});

// The read-only guard of the engine refuses each new file of a run folder that is not the result or a log.
test('TC-1318 a run leaves no usage file in the run folder, also when it ends in an error', async (t) => {
  const usageFile = join(REAL, 'success.usage.json');
  const good = await setupRun(t, { fake: { fixture: join(REAL, 'success.jsonl'), usageFile } });
  assert.equal((await good.runner.run(good.input, NEVER)).costUsd, 0.00103068);
  assert.deepEqual((await readdir(good.runDir)).sort(), ['agent.log', 'prompt.md']);
  const bad = await setupRun(t, { fake: { fixture: join(REAL, 'model-unavailable.jsonl'), exitCode: 1, usageFile } });
  assert.equal((await expectOrchError(() => bad.runner.run(bad.input, NEVER))).details?.costUsd, 0.00103068);
  assert.deepEqual((await readdir(bad.runDir)).sort(), ['agent.log', 'prompt.md']);
});

test('TC-1318 a usage file of an earlier try is not counted', async (t) => {
  const setup = await setupRun(t, { fake: { fixture: join(REAL, 'success.jsonl') } });
  await writeFile(join(setup.runDir, 'copilot-usage.json'), JSON.stringify({ totalNanoAiu: 500_000_000_000, aiCreditsStatus: 'complete' }));
  const outcome = await setup.runner.run(setup.input, NEVER);
  assert.equal(outcome.costUsd, undefined);
  assert.equal((await readFile(outcome.logFile, 'utf8')).split('\n').filter((line) => line.includes(WARNING)).length, 1);
});

test('TC-1318 a link at the usage path is not read', { skip: process.platform === 'win32' && 'a link to a file needs extra rights on Windows' }, async (t) => {
  const dir = await tempDir(t);
  const target = join(dir, 'other.json');
  await writeFile(target, JSON.stringify({ totalNanoAiu: 500_000_000, aiCreditsStatus: 'complete' }));
  await symlink(target, join(dir, 'copilot-usage.json'));
  const usage = await readUsage(dir);
  assert.equal(usage.costUsd, undefined);
  assert.match(usage.warning ?? '', /not a regular file/);
});
