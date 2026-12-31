import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { z } from 'zod';
import { readReports } from '../../src/actions/code-gates.ts';
import { readDelivery, readPlanTasks, saveDelivery } from '../../src/actions/delivery.ts';
import { readJsonFile, readTextOr } from '../../src/actions/json-file.ts';
import { outcomesDir, readOutcomes, saveOutcome } from '../../src/actions/outcomes.ts';
import { readSpec, readSpecLinks } from '../../src/actions/spec-files.ts';
import { discardFailedOutcome } from '../../src/engine/discard.ts';

const NUMBERS = z.object({ n: z.number() });

test('readTextOr gives the text, or the fallback for a missing file only', async (t) => {
  const dir = await tempDir(t);
  await writeFile(join(dir, 'a.txt'), 'text');
  assert.equal(await readTextOr(join(dir, 'a.txt'), 'none'), 'text');
  assert.equal(await readTextOr(join(dir, 'missing.txt'), 'none'), 'none');
  await assert.rejects(readTextOr(dir, 'none'));
});

test('readJsonFile gives undefined for a missing file and a permanent error with the file name for a broken one', async (t) => {
  const dir = await tempDir(t);
  assert.equal(await readJsonFile(join(dir, 'missing.json'), NUMBERS), undefined);
  await writeFile(join(dir, 'ok.json'), '{"n":1}');
  assert.deepEqual(await readJsonFile(join(dir, 'ok.json'), NUMBERS), { n: 1 });
  await writeFile(join(dir, 'broken.json'), '{"n":');
  await writeFile(join(dir, 'shape.json'), '{"n":"x"}');
  for (const name of ['broken.json', 'shape.json']) {
    await assert.rejects(readJsonFile(join(dir, name), NUMBERS), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes(name));
  }
});

test('a corrupt delivery.json is a permanent error and is not taken for an empty delivery', async (t) => {
  const dir = await tempDir(t);
  assert.deepEqual(await readDelivery(dir), {});
  await saveDelivery(dir, () => ({ headSha: 'abc' }));
  assert.deepEqual(await readDelivery(dir), { headSha: 'abc' });
  await writeFile(join(dir, 'delivery.json'), '{"headSha":');
  await assert.rejects(readDelivery(dir), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes('delivery.json'));
  await assert.rejects(saveDelivery(dir, (old) => old), /delivery\.json/);
});

test('a broken outcome file or one without an ID is a permanent error with the file name, not a skipped outcome', async (t) => {
  const dir = await tempDir(t);
  await saveOutcome(dir, { id: 'u:1', step: 'unit', ok: true, promptId: 'u', round: 1, result: {}, runDir: 'r', costUsd: 0 }, new Date('2026-10-28T10:00:00Z'));
  assert.equal((await readOutcomes(dir)).length, 1);
  const folder = outcomesDir(dir);
  await writeFile(join(folder, '000002-broken.json'), '{"id":');
  await assert.rejects(readOutcomes(dir), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes('000002-broken.json'));
  await writeFile(join(folder, '000002-broken.json'), '{"step":"unit"}');
  await assert.rejects(readOutcomes(dir), /000002-broken\.json/);
  await assert.rejects(discardFailedOutcome(dir, 'u:1'), /000002-broken\.json/);
});

test('a broken tasks.json is a permanent error with the file name', async (t) => {
  const dir = await tempDir(t);
  assert.deepEqual(await readPlanTasks(dir), []);
  await writeFile(join(dir, 'tasks.json'), '[{"id":');
  await assert.rejects(readPlanTasks(dir), /tasks\.json/);
});

test('TC-367 a broken spec.json, links.json or gate-reports.json is a permanent error with the file name, a missing one is empty', async (t) => {
  const dir = await tempDir(t);
  assert.equal(await readSpec(dir), undefined);
  assert.equal(await readSpecLinks(dir), undefined);
  assert.deepEqual(await readReports(dir), []);
  await mkdir(join(dir, 'spec'));
  await writeFile(join(dir, 'spec', 'spec.json'), '{"index":');
  await writeFile(join(dir, 'spec', 'links.json'), '[]');
  await writeFile(join(dir, 'gate-reports.json'), '{"gate":1}');
  for (const [name, read] of [['spec.json', readSpec], ['links.json', readSpecLinks], ['gate-reports.json', readReports]] as const) {
    await assert.rejects(read(dir), (error: Error & { kind?: string }) => error.kind === 'permanent' && error.message.includes(name));
  }
});
