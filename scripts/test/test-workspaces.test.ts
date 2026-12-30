import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultLimit, main, testWorkspaces } from '../test-workspaces.ts';
import { makeTree, pkg } from './helpers.ts';

const DIRS = ['packages/a', 'packages/b', 'packages/core-engine', 'packages/c'];

interface FakeRun {
  readonly started: string[];
  readonly log: string[];
  readonly code: number;
  readonly most: number;
}

/** Runs `testWorkspaces` with fake test runs. `failing` names the folders whose tests fail. */
async function fakeRun(limit: number, failing: string[] = []): Promise<FakeRun> {
  const started: string[] = [];
  const log: string[] = [];
  let running = 0;
  let most = 0;
  const run = async (dir: string): Promise<{ code: number; output: string }> => {
    started.push(dir);
    running += 1;
    most = Math.max(most, running);
    await new Promise((resolve) => setImmediate(resolve));
    running -= 1;
    return { code: failing.includes(dir) ? 1 : 0, output: `output of ${dir}\n` };
  };
  const code = await testWorkspaces({ dirs: DIRS, limit, run, log: (line) => log.push(line) });
  return { started, log, code, most };
}

test('test-workspaces starts core-engine first and never runs more than the limit at the same time', async () => {
  const two = await fakeRun(2);
  assert.equal(two.code, 0);
  assert.deepEqual(two.started, ['packages/core-engine', 'packages/a', 'packages/b', 'packages/c']);
  assert.equal(two.most, 2);
  assert.equal((await fakeRun(1)).most, 1);
  assert.equal((await fakeRun(9)).most, DIRS.length);
});

test('test-workspaces runs every package after a failure, prints each output as one block and names the failed ones', async () => {
  const result = await fakeRun(2, ['packages/a', 'packages/c']);
  assert.equal(result.code, 1);
  assert.equal(result.started.length, DIRS.length);
  for (const dir of DIRS) {
    const block = result.log.find((line) => line.endsWith(`output of ${dir}`));
    assert.match(block ?? '', new RegExp(`^=== ${dir}: (passed|failed with exit code 1) \\(\\d+ s\\) ===\\noutput of ${dir}$`));
  }
  assert.equal(result.log.at(-1), 'The tests failed in: packages/a, packages/c');
});

test('test-workspaces uses one run for 2 cores, two for the 3 or 4 cores of CI and at most four', () => {
  assert.deepEqual([1, 2, 3, 4, 8, 14, 64].map(defaultLimit), [1, 1, 2, 2, 4, 4, 4]);
});

test('test-workspaces refuses a limit that is not a positive whole number', async () => {
  for (const value of ['0', '-1', '1.5', 'many']) {
    const log: string[] = [];
    assert.equal(await main('/nonexistent', [`--limit=${value}`], (line) => log.push(line)), 2, value);
    assert.match(log.join('\n'), /Usage/);
  }
});

test('test-workspaces runs the test script of each workspace with npm and fails when one of them fails', async (t) => {
  const workspace = (name: string, code: number): Record<string, string> => ({
    [`packages/${name}/package.json`]: pkg({ name: `@s/${name}`, scripts: { test: 'node check.js' } }),
    [`packages/${name}/check.js`]: `console.log('ran the tests of ${name}');\nprocess.exitCode = ${String(code)};\n`,
  });
  const root = await makeTree(t, {
    'package.json': pkg({ name: 'root', private: true, workspaces: ['packages/*'] }),
    ...workspace('good', 0),
    ...workspace('bad', 3),
    'packages/none/package.json': pkg({ name: '@s/none' }),
  });
  const log: string[] = [];
  assert.equal(await main(root, ['--limit', '2'], (line) => log.push(line)), 1);
  const text = log.join('\n');
  assert.match(text, /ran the tests of good/);
  assert.match(text, /ran the tests of bad/);
  assert.equal(log.at(-1), 'The tests failed in: packages/bad');
});
