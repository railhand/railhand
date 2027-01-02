import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import { buildStartRequest } from '@railhand/core-testkit';
import { runOnce } from '../../src/serve/run-once.ts';
import type { RunOnceDeps } from '../../src/serve/run-once.ts';
import type { SignalSource } from '../../src/serve/loop.ts';
import { question, readyRecord, review } from '../builders.ts';
import { output } from '../commands/helpers.ts';
import { makeEngine } from '../engine/helpers.ts';
import type { EngineHarness } from '../engine/helpers.ts';

type Options = RunOnceDeps & { io: ReturnType<typeof output>; signals: SignalSource & EventEmitter };

function deps(h: EngineHarness, patch: Partial<RunOnceDeps> = {}): Options {
  const signals = new EventEmitter() as SignalSource & EventEmitter;
  return { orch: h.orch, signals, io: output(), logger: { error: () => undefined }, ...patch } as Options;
}

function prepareUnits(h: EngineHarness, count: number): void {
  for (let index = 0; index < count; index += 1) {
    h.knowledge.queuePrepare({ status: 'ready', versions: {} });
    h.units.queue('analyze-requirements', review({ questions: [question('Q1')] }));
  }
}

test('TC-826 run-once accepts the start of an inbox file, runs the due units of both stories, saves the state and ends with code 0', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0001' }));
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0002' }));
  h.tracker.addStart(buildStartRequest({ ref: 'inbox/story-3.md', title: 'A new story from a file' }));
  prepareUnits(h, 3);
  const options = deps(h);
  const code = await runOnce(options);
  assert.equal(code, 0);
  const active = await h.state.listActive();
  assert.equal(active.length, 3, 'the start was accepted');
  for (const key of active) assert.equal((await h.state.load(key))?.state, 'NEEDS_REFINEMENT', key);
  assert.equal(h.units.calls.of('run').length, 3);
  assert.match(options.io.lines.join('\n'), /run-once done after \d+ tick\(s\)\. Stories: .*New starts: 1/);
  assert.equal(h.orch.engine.running.size, 0);
});

test('TC-826 with an issue key only that story runs, also in the ticks after a unit ended', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0001' }));
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0002' }));
  prepareUnits(h, 1);
  const code = await runOnce(deps(h, { issue: 'TASK-0002' }));
  assert.equal(code, 0);
  assert.equal((await h.state.load('TASK-0002'))?.state, 'NEEDS_REFINEMENT');
  assert.equal((await h.state.load('TASK-0001'))?.state, 'ANALYZING');
  assert.equal(h.units.calls.of('run').length, 1);
});

test('TC-826 a dry run prints the actions as JSON lines, starts no unit and skips the retention', async (t) => {
  const lines: string[] = [];
  const h = await makeEngine(t, { dryRun: true, out: lines });
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0001' }));
  let retention = 0;
  const code = await runOnce(deps(h, { dryRun: true, retention: () => Promise.resolve(void (retention += 1)) }));
  assert.equal(code, 0);
  assert.ok(lines.length > 0);
  assert.equal(h.units.calls.of('run').length, 0);
  assert.equal(retention, 0);
});

test('run-once runs the retention after the units and ends with 130 after SIGINT', async (t) => {
  const h = await makeEngine(t);
  let retention = 0;
  assert.equal(await runOnce(deps(h, { retention: () => Promise.resolve(void (retention += 1)) })), 0);
  assert.equal(retention, 1);
  const options = deps(h);
  const original = h.orch.tick.bind(h.orch);
  h.orch.tick = async (tickOptions) => {
    options.signals.emit('SIGINT');
    return original(tickOptions);
  };
  assert.equal(await runOnce(options), 130);
  assert.equal(options.signals.listenerCount('SIGINT'), 0);
});

test('run-once reports a failed tick with exit code 1', async (t) => {
  const h = await makeEngine(t);
  h.orch.tick = () => Promise.reject(new Error('the tracker is down'));
  const options = deps(h);
  assert.equal(await runOnce(options), 1);
  assert.match(options.io.errors.join('\n'), /the tracker is down/);
});

test('TC-845 run-once runs the due units when findStarts fails, then prints the error and ends with code 1', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0001' }));
  prepareUnits(h, 1);
  h.tracker.findStarts = () => Promise.reject(new Error('The tracker is down'));
  const options = deps(h);
  const code = await runOnce(options);
  assert.equal(code, 1);
  assert.equal((await h.state.load('TASK-0001'))?.state, 'NEEDS_REFINEMENT');
  assert.equal(h.units.calls.of('run').length, 1);
  assert.match(options.io.errors.join('\n'), /run-once: the poll of the tracker failed: The tracker is down/);
  assert.match(options.io.lines.join('\n'), /run-once done/);
});

/** Makes the load of one story fail, as a state store does for a broken or unreachable state. */
function failLoad(h: EngineHarness, key: string, error: Error): void {
  const load = h.state.load.bind(h.state);
  h.state.load = (wanted) => (wanted === key ? Promise.reject(error) : load(wanted));
}

test('TC-381 run-once handles the other stories, names a story whose state it cannot read and ends with code 1', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0001' }));
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0002' }));
  failLoad(h, 'TASK-0001', new OrchError('permanent', 'state.json is not valid JSON', { system: 'state' }));
  prepareUnits(h, 1);
  const options = deps(h, { failOnBroken: true });
  assert.equal(await runOnce(options), 1);
  assert.equal((await h.state.load('TASK-0002'))?.state, 'NEEDS_REFINEMENT');
  assert.match(options.io.errors.join('\n'), /run-once: the state of these stories cannot be read: TASK-0001\./);
  assert.match(options.io.lines.join('\n'), /run-once done/);
});

test('TC-381 a transient error of the state, another read error, another story of --issue and a command without failOnBroken keep code 0', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0001' }));
  await h.addStory(readyRecord('BLOCKED', { key: 'TASK-0002', stateBefore: 'ANALYZING' }));
  prepareUnits(h, 1);
  failLoad(h, 'TASK-0001', new OrchError('transient', 'Jira is busy', { system: 'jira' }));
  assert.equal(await runOnce(deps(h, { failOnBroken: true })), 0);
  failLoad(h, 'TASK-0001', new Error('not valid'));
  assert.equal(await runOnce(deps(h, { failOnBroken: true, issue: 'TASK-0002' })), 0);
  assert.equal(await runOnce(deps(h)), 0);
});

test('TC-381 a story whose state loads but whose issue cannot be read keeps code 0', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0001' }));
  h.tracker.readIssue = () => Promise.reject(new OrchError('permanent', 'The issue is gone', { system: 'jira' }));
  assert.equal(await runOnce(deps(h, { failOnBroken: true })), 0);
});

test('TC-855 run-once runs the cleanup once after the units, not in a dry run and not after a stop signal', async (t) => {
  const h = await makeEngine(t);
  let cleanups = 0;
  const cleanup = (): Promise<void> => Promise.resolve(void (cleanups += 1));
  assert.equal(await runOnce(deps(h, { cleanup })), 0);
  assert.equal(cleanups, 1);
  await runOnce(deps(h, { cleanup, dryRun: true }));
  assert.equal(cleanups, 1);
  const options = deps(h, { cleanup });
  const original = h.orch.tick.bind(h.orch);
  h.orch.tick = async (tickOptions) => {
    options.signals.emit('SIGINT');
    return original(tickOptions);
  };
  assert.equal(await runOnce(options), 130);
  assert.equal(cleanups, 1);
});

test('TC-2017 run-once blocks a story with a broken state file, runs the other story and ends with code 0', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0001' }));
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0002' }));
  const dir = join(h.paths.storyDir('TASK-0001'), 'outcomes');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, '000001-broken.json'), '{"id":');
  prepareUnits(h, 1);
  const options = deps(h, { failOnBroken: true });
  assert.equal(await runOnce(options), 0);
  assert.equal((await h.state.load('TASK-0001'))?.state, 'BLOCKED');
  assert.equal((await h.state.load('TASK-0002'))?.state, 'NEEDS_REFINEMENT');
  assert.deepEqual(options.io.errors, []);
});
