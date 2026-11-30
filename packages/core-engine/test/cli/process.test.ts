import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { tempDir } from '@railhand/core-testkit';
import { exec } from '../../src/platform/exec.ts';
import { COMMANDS } from '../../src/cli/commands.ts';

const FIXTURE = fileURLToPath(new URL('./bin-fixture.ts', import.meta.url));

async function cli(home: string, args: string[]): Promise<{ code: number; out: string; err: string }> {
  const env = { PATH: process.env.PATH ?? '', HOME: home, USERPROFILE: home, RAILHAND_TEST_DIST: home };
  const result = await exec(process.execPath, ['--conditions=source', FIXTURE, ...args], { env, cwd: home, timeoutMs: 60_000 });
  return { code: result.exitCode, out: result.stdout, err: result.stderr };
}

test('TC-801 a real process: railhand foo exits with 2 and prints the usage, --help exits with 0 and lists all commands', async (t) => {
  const home = await tempDir(t);
  const unknown = await cli(home, ['foo']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.err, /Unknown command "foo"/);
  assert.match(unknown.err, /Usage: railhand <command>/);
  const help = await cli(home, ['--help']);
  assert.equal(help.code, 0);
  for (const spec of COMMANDS) assert.ok(help.out.includes(spec.usage), spec.usage);
});

test('TC-801 a real process: health without a heartbeat exits with 1 and config show works without a file', async (t) => {
  const home = await tempDir(t);
  const health = await cli(home, ['health']);
  assert.equal(health.code, 1);
  assert.match(health.err, /No heartbeat/);
  const show = await cli(home, ['config', 'show']);
  assert.equal(show.code, 0);
  assert.match(show.out, /mode: local {2}# default/);
});
