import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { KeyedMutex } from '../../src/work/keyed-mutex.ts';

test('AC-802.6 keyed mutex: tasks of one key run one after the other, other keys run at the same time', async () => {
  const mutex = new KeyedMutex();
  const events: string[] = [];
  const task = (name: string, ms: number) => async (): Promise<string> => {
    events.push(`start ${name}`);
    await delay(ms);
    events.push(`end ${name}`);
    return name;
  };
  const results = await Promise.all([
    mutex.run('repo-a', task('a1', 30)),
    mutex.run('repo-a', task('a2', 5)),
    mutex.run('repo-b', task('b1', 5)),
  ]);
  assert.deepEqual(results, ['a1', 'a2', 'b1']);
  assert.ok(events.indexOf('end a1') < events.indexOf('start a2'));
  assert.ok(events.indexOf('start b1') < events.indexOf('end a1'));
});

test('AC-802.6 keyed mutex: a failed task does not block the next task of the key', async () => {
  const mutex = new KeyedMutex();
  const failing = mutex.run('k', () => Promise.reject(new Error('first failed')));
  const next = mutex.run('k', () => Promise.resolve('second'));
  await assert.rejects(failing, /first failed/);
  assert.equal(await next, 'second');
});
