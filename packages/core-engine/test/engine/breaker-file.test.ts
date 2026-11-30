import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { leadToActions } from '../../src/lead/to-actions.ts';
import { makeEngine } from './helpers.ts';

const OPEN = { system: 'tracker', failures: 5, status: 'open' as const, since: '2026-10-28T10:00:00.000Z' };

test('an open breaker is saved in the work folder with a schema version, and a restart keeps it', async (t) => {
  const h = await makeEngine(t);
  await h.orch.engine.executor.execute(leadToActions([{ type: 'breaker', state: OPEN, event: 'opened' }]));
  const file = JSON.parse(await readFile(join(h.workDir, 'breakers.json'), 'utf8')) as { schemaVersion: number; breakers: unknown[] };
  assert.equal(file.schemaVersion, 1);
  assert.deepEqual(file.breakers, [OPEN]);
  const again = await h.restart();
  assert.deepEqual(again.engine.breakers.states(), [OPEN]);
});

test('a closed breaker removes its entry, and a half-open breaker keeps its test unit', async (t) => {
  const h = await makeEngine(t);
  const half = { system: 'code-host', failures: 5, status: 'half-open' as const, since: OPEN.since, testUnit: 'TASK-0001:x:1', testSince: OPEN.since };
  await h.orch.engine.executor.execute(leadToActions([{ type: 'breaker', state: OPEN, event: 'opened' }, { type: 'breaker', state: half }]));
  assert.deepEqual((await h.restart()).engine.breakers.states().map((state) => state.system).sort(), ['code-host', 'tracker']);
  await h.orch.engine.executor.execute(leadToActions([{ type: 'breaker', state: { system: 'tracker', failures: 0, status: 'closed' }, event: 'closed' }]));
  assert.deepEqual((await h.restart()).engine.breakers.states(), [half]);
});

test('a broken or unknown file is ignored and the breakers start closed', async (t) => {
  const h = await makeEngine(t);
  await writeFile(join(h.workDir, 'breakers.json'), '{ not json');
  assert.deepEqual((await h.restart()).engine.breakers.states(), []);
  await writeFile(join(h.workDir, 'breakers.json'), JSON.stringify({ schemaVersion: 99, breakers: [OPEN] }));
  assert.deepEqual((await h.restart()).engine.breakers.states(), []);
  await writeFile(join(h.workDir, 'breakers.json'), JSON.stringify({ schemaVersion: 1, breakers: [{ system: 'x', failures: 'many', status: 'open' }, OPEN] }));
  assert.deepEqual((await h.restart()).engine.breakers.states(), [OPEN]);
});

test('with a restart the instant writes of a system with an open breaker stay held', async (t) => {
  const h = await makeEngine(t);
  await h.orch.engine.executor.execute(leadToActions([{ type: 'breaker', state: { ...OPEN, since: h.clock.now().toISOString() }, event: 'opened' }]));
  const again = await h.restart();
  const report = await again.engine.executor.execute([{ kind: 'post-message', storyKey: 'TASK-0001', message: { marker: 'm', body: 'x' }, idempotencyKey: 'k' }]);
  assert.equal(report.skipped, 1);
  assert.equal(h.tracker.calls.of('postMessage').length, 0);
});
