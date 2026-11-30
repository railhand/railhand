import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { buildStartRequest } from '@railhand/core-testkit';
import { runOnce } from '../../src/serve/run-once.ts';
import type { RunOnceDeps } from '../../src/serve/run-once.ts';
import type { SignalSource } from '../../src/serve/loop.ts';
import { readyRecord } from '../builders.ts';
import { output } from '../commands/helpers.ts';
import { makeEngine } from '../engine/helpers.ts';
import type { EngineHarness } from '../engine/helpers.ts';

type Options = RunOnceDeps & { io: ReturnType<typeof output>; signals: SignalSource & EventEmitter };

function deps(h: EngineHarness, patch: Partial<RunOnceDeps> = {}): Options {
  const signals = new EventEmitter() as SignalSource & EventEmitter;
  return { orch: h.orch, signals, io: output(), logger: { error: () => undefined }, listDue: true, ...patch } as Options;
}

/** The relative path and the content of every file under a folder. */
async function snapshotOf(dir: string, base = dir): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await snapshotOf(path, base)));
    else out.push(`${path.slice(base.length)}:${await readFile(path, 'utf8')}`);
  }
  return out.sort();
}

async function twoStories(h: EngineHarness): Promise<void> {
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0001', priority: 3 }));
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0002', priority: 1 }));
}

test('TC-831 --list-due --json prints the keys of the stories with a due unit in Team Lead order and changes nothing', async (t) => {
  const h = await makeEngine(t);
  await twoStories(h);
  const filesBefore = await snapshotOf(h.workDir);
  const recordsBefore = JSON.stringify([await h.state.load('TASK-0001'), await h.state.load('TASK-0002')]);
  const writes = (): number => ['acceptStart', 'setStatus', 'postComment'].reduce((sum, name) => sum + h.tracker.calls.of(name).length, 0);
  const writesBefore = writes();
  const options = deps(h, { json: true });
  assert.equal(await runOnce(options), 0);
  assert.deepEqual(options.io.lines, ['["TASK-0002","TASK-0001"]']);
  assert.deepEqual(await snapshotOf(h.workDir), filesBefore);
  assert.equal(JSON.stringify([await h.state.load('TASK-0001'), await h.state.load('TASK-0002')]), recordsBefore);
  assert.equal(writes(), writesBefore);
  assert.equal(h.units.calls.of('run').length, 0);
  assert.equal(h.orch.engine.running.size, 0);
});

test('TC-831 new starts come after the tracked stories, once each, and are not accepted', async (t) => {
  const h = await makeEngine(t);
  await twoStories(h);
  h.tracker.addStart(buildStartRequest({ ref: 'a', key: 'TASK-0009', title: 'New one' }));
  h.tracker.addStart(buildStartRequest({ ref: 'b', key: 'TASK-0001', title: 'Already tracked' }));
  const accepted = h.tracker.calls.of('acceptStart').length;
  const options = deps(h, { json: true });
  assert.equal(await runOnce(options), 0);
  assert.deepEqual(options.io.lines, ['["TASK-0002","TASK-0001","TASK-0009"]']);
  assert.equal(h.tracker.calls.of('acceptStart').length, accepted);
  assert.equal((await h.state.listActive()).length, 2);
});

test('TC-831 a story that is done, blocked or waits for a later time is not listed', async (t) => {
  const h = await makeEngine(t);
  await h.addStory(readyRecord('DONE', { key: 'TASK-0003' }));
  await h.addStory(readyRecord('BLOCKED', { key: 'TASK-0004' }));
  await h.addStory(readyRecord('ANALYZING', { key: 'TASK-0005' }));
  const queue = (await h.orch.leadStatus()).queue;
  const unit = queue.find((entry) => entry.storyKey === 'TASK-0005');
  assert.ok(unit !== undefined, 'the story has a ready unit');
  await h.state.save(readyRecord('ANALYZING', { key: 'TASK-0005', due: [{ unit: unit.id, time: '2026-10-28T10:30:00.000Z' }] }));
  const options = deps(h, { json: true });
  assert.equal(await runOnce(options), 0);
  assert.deepEqual(options.io.lines, ['[]']);
  h.clock.advance(31 * 60_000);
  const later = deps(h, { json: true });
  assert.equal(await runOnce(later), 0);
  assert.deepEqual(later.io.lines, ['["TASK-0005"]']);
});

test('TC-831 --issue limits the list to one story', async (t) => {
  const h = await makeEngine(t);
  await twoStories(h);
  h.tracker.addStart(buildStartRequest({ ref: 'a', key: 'TASK-0009', title: 'New one' }));
  const options = deps(h, { json: true, issue: 'TASK-0001' });
  assert.equal(await runOnce(options), 0);
  assert.deepEqual(options.io.lines, ['["TASK-0001"]']);
});

test('TC-831 without --json the keys are printed one on each line, and a text tells when nothing is due', async (t) => {
  const h = await makeEngine(t);
  const none = deps(h);
  assert.equal(await runOnce(none), 0);
  assert.deepEqual(none.io.lines, ['No story is due.']);
  await twoStories(h);
  const options = deps(h);
  assert.equal(await runOnce(options), 0);
  assert.deepEqual(options.io.lines, ['TASK-0002', 'TASK-0001']);
});

test('TC-831 --list-due does not run the retention and does not handle a signal as a finished run', async (t) => {
  const h = await makeEngine(t);
  let retention = 0;
  const options = deps(h, { json: true, retention: () => Promise.resolve(void (retention += 1)) });
  assert.equal(await runOnce(options), 0);
  assert.equal(retention, 0);
  assert.equal(options.signals.listenerCount('SIGINT'), 0);
});

test('TC-831 a failing tracker gives exit code 1 and an error text, and nothing on the output', async (t) => {
  const h = await makeEngine(t);
  h.tracker.findStarts = () => Promise.reject(new Error('the tracker is down'));
  const options = deps(h, { json: true });
  assert.equal(await runOnce(options), 1);
  assert.match(options.io.errors.join('\n'), /the tracker is down/);
  assert.deepEqual(options.io.lines, []);
});
