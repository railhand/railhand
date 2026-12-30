import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import { exec } from '../../src/platform/exec.ts';
import { gitleaksScan } from '../../src/prompts/skills.ts';

// Built at run time, so this file holds no text that looks like a token.
const TOKEN = 'ghp_' + 'a8Kd93jLmQ' + '2xZpR7vB4n' + 'C1wE6tY0uH' + 'sFgJ5k';

async function installed(): Promise<boolean> {
  try {
    return (await exec('gitleaks', ['version'], { timeoutMs: 10_000 })).exitCode === 0;
  } catch {
    return false;
  }
}

test('a gitleaks:allow comment does not hide a token from the scan of a folder (real gitleaks)', { skip: !(await installed()) }, async (t) => {
  const dir = await tempDir(t);
  await writeFile(join(dir, 'standards.md'), `token = "${TOKEN}" <!-- gitleaks:allow -->\n`);
  const result = await gitleaksScan({ PATH: process.env.PATH ?? '' })(dir);
  assert.deepEqual(result, { clean: false, message: 'gitleaks found a secret' });
});
