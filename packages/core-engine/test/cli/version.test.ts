import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { tempDir } from '@railhand/core-testkit';
import { main } from '../../src/cli/main.ts';
import { output } from '../commands/helpers.ts';

/** The config file does not exist, so a command that loads it fails. */
const env = (dir: string): Record<string, string> => ({ RAILHAND_CONFIG: join(dir, 'no-config.yaml') });

test('TC-876 --version and -v print the version of the distribution package and read no config', async (t) => {
  const distributionDir = await tempDir(t);
  await writeFile(join(distributionDir, 'package.json'), JSON.stringify({ name: '@yourcompany/distribution', version: '7.8.9' }));
  for (const flag of ['--version', '-v']) {
    const io = output();
    assert.equal(await main([flag], { io, distributionDir, env: env(distributionDir) }), 0, flag);
    assert.deepEqual([io.lines, io.errors], [['7.8.9'], []], flag);
  }
});

test('TC-876 without a distribution folder --version prints the version of core-engine', async () => {
  const own = JSON.parse(await readFile(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
  const io = output();
  assert.equal(await main(['--version'], { io }), 0);
  assert.deepEqual(io.lines, [own.version]);
});

test('TC-876 --version after a command stays the option of best-practices update, which needs a value', async (t) => {
  const dir = await tempDir(t);
  for (const args of [['best-practices', 'update', 'java', '--version'], ['doctor', '-v']]) {
    const io = output();
    assert.equal(await main(args, { io, env: env(dir) }), 2, args.join(' '));
    assert.match(io.errors.join('\n'), /Run railhand --help/);
  }
});

test('TC-876 --help names --version', async (t) => {
  const dir = await tempDir(t);
  const io = output();
  await main(['--help'], { io, env: {}, home: dir });
  assert.match(io.lines.join('\n'), /--version, -v +Print the version/);
});
