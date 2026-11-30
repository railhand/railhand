import assert from 'node:assert/strict';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkoutsOption } from '../../src/work/layout.ts';

test('TC-836 the checkouts folder is railhand-checkouts inside the first root, and it is announced only with the tracker markdown', () => {
  const folder = join('/dev/projects', 'railhand-checkouts');
  assert.deepEqual(checkoutsOption(['/dev/projects', '/dev/other'], 'markdown'), { checkoutsDir: folder, announceCheckouts: true });
  assert.deepEqual(checkoutsOption(['/dev/projects'], 'atlassian'), { checkoutsDir: folder });
  assert.deepEqual(checkoutsOption([], 'markdown'), {});
});
