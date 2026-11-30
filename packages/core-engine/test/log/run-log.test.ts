import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import { Masker } from '../../src/log/mask.ts';
import { readRunLog, RunLog } from '../../src/log/run-log.ts';

test('TC-813 run log lines are masked and written in call order, and readRunLog skips broken lines', async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, 'run-log.jsonl');
  const masker = new Masker();
  masker.register('top-secret-1');
  const log = new RunLog(file, { clock: fixedClock('2026-10-28T10:00:00Z'), masker });
  await Promise.all(
    ['one', 'two', 'three'].map((n) =>
      log.append({ kind: 'note', n, text: `top-secret-1 and jdoe@example.com ${n}` }),
    ),
  );
  await writeFile(file, (await readFile(file, 'utf8')) + 'not json\n\n');
  const events = await readRunLog(file);
  assert.deepEqual(events.map((e) => e.n), ['one', 'two', 'three']);
  assert.equal(events[0]?.text, '*** and j***@example.com one');
  assert.deepEqual(await readRunLog(join(dir, 'missing.jsonl')), []);
});
