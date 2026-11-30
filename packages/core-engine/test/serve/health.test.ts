import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import type { Config } from '../../src/config/types.ts';
import { ensureWorkDir } from '../../src/work/layout.ts';
import { checkHealth, healthCommand, healthLimitSeconds, pollSecondsOf } from '../../src/serve/health.ts';
import { output } from '../commands/helpers.ts';

const NOW = '2026-10-28T10:00:00.000Z';

function minutesAgo(minutes: number): string {
  return new Date(Date.parse(NOW) - minutes * 60_000).toISOString();
}

async function withHeartbeat(t: Parameters<typeof tempDir>[0], minutes: number | undefined): Promise<string> {
  const workDir = await tempDir(t);
  const paths = await ensureWorkDir(workDir);
  if (minutes !== undefined) await writeFile(paths.heartbeatFile, minutesAgo(minutes) + '\n');
  return workDir;
}

test('TC-820 a heartbeat that is 4 minutes old is healthy with a poll of 60 seconds, 6 minutes old is not', async (t) => {
  const young = await withHeartbeat(t, 4);
  const old = await withHeartbeat(t, 6);
  const clock = fixedClock(NOW);
  const okOut = output();
  assert.equal(await healthCommand({ workDir: young, pollSeconds: 60, clock }, okOut), 0);
  assert.match(okOut.lines.join('\n'), /healthy/);
  const badOut = output();
  assert.equal(await healthCommand({ workDir: old, pollSeconds: 60, clock }, badOut), 1);
  assert.match(badOut.errors.join('\n'), /older than 300 seconds/);
});

test('TC-820 the limit is 3 poll intervals and at least 5 minutes', () => {
  assert.equal(healthLimitSeconds(60), 300);
  assert.equal(healthLimitSeconds(120), 360);
  assert.equal(healthLimitSeconds(600), 1800);
});

test('TC-820 a missing or broken heartbeat file is not healthy', async (t) => {
  const clock = fixedClock(NOW);
  const missing = await withHeartbeat(t, undefined);
  assert.equal((await checkHealth({ workDir: missing, pollSeconds: 60, clock })).ok, false);
  const broken = await withHeartbeat(t, undefined);
  await writeFile(`${broken}/heartbeat`, 'yesterday\n');
  const result = await checkHealth({ workDir: broken, pollSeconds: 60, clock });
  assert.equal(result.ok, false);
  assert.match(result.message, /not a time/);
});

test('TC-820 the poll interval comes from the tracker block of the config', () => {
  const make = (patch: Record<string, unknown>): Config => ({ ...CoreConfigSchema.parse({ user: { name: 'jdoe' } }), ...patch });
  assert.equal(pollSecondsOf(make({})), 60);
  assert.equal(pollSecondsOf(make({ markdown: { pollSeconds: 30 } })), 30);
  assert.equal(pollSecondsOf(make({ modules: { ...CoreConfigSchema.parse({}).modules, tracker: 'atlassian' } })), 600);
  assert.equal(pollSecondsOf(make({ modules: { ...CoreConfigSchema.parse({}).modules, tracker: 'atlassian' }, jira: { pollIntervalMinutes: 5 } })), 300);
});
