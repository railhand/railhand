import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPartRecord, buildStartRequest } from '@railhand/core-testkit';
import { readyRecord } from '../builders.ts';
import { makeCli } from './helpers.ts';

// A sub-task key as the markdown tracker makes it, and one as Jira makes it.
const KEYS: readonly (readonly [string, string])[] = [['TASK-0001', 'TASK-0001-01'], ['PAY-123', 'PAY-124']];

test('TC-379 cancel of a sub-task exits with code 2, says that only a whole story can be cancelled, and changes nothing', async (t) => {
  for (const [storyKey, subTaskKey] of KEYS) {
    const cli = await makeCli(t);
    const part = buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'CODING', subTaskKey });
    await cli.tracker.acceptStart(buildStartRequest({ key: storyKey }));
    await cli.state.save(readyRecord('IMPLEMENTING', { key: storyKey, parts: [part] }));
    // The second form is the one of the GitHub Actions workflow, which gives its input `issue` also as `--issue`.
    for (const words of [['cancel', subTaskKey], ['cancel', subTaskKey, '--issue', subTaskKey]]) {
      const { code, io } = await cli.run(words);
      assert.equal(code, 2, words.join(' '));
      assert.ok(io.errors.join('\n').includes(`${subTaskKey} is a sub-task of the story ${storyKey}. Only a whole story can be cancelled`), io.errors.join('\n'));
    }
    const record = await cli.state.load(storyKey);
    assert.deepEqual([record?.state, record?.parts[0]?.state], ['IMPLEMENTING', 'BLOCKED'], subTaskKey);
  }
});
