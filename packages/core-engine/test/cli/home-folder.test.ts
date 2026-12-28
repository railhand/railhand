import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { AuthUser } from '@railhand/core-api';
import { tempDir } from '@railhand/core-testkit';
import { createControlApi } from '../../src/engine/control.ts';
import { acquireLock } from '../../src/work/lock.ts';
import { makeEngine } from '../engine/helpers.ts';
import { makeCli } from './helpers.ts';

const LOCAL: AuthUser = { id: 'local', name: 'Local user', groups: [] };

/** `os.homedir()` reads `HOME` on macOS and Linux, and `USERPROFILE` on Windows. */
function useHome(t: TestContext, home: string): void {
  const before = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  Object.assign(process.env, { HOME: home, USERPROFILE: home });
  t.after(() => {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) Reflect.deleteProperty(process.env, name);
      else process.env[name] = value;
    }
  });
  assert.equal(homedir(), home);
}

test('TC-860 start with ~ saves the path inside the home folder in the request', async (t) => {
  const home = await tempDir(t);
  await writeFile(join(home, 'story.md'), '# Story\n');
  const h = await makeCli(t);
  await mkdir(h.workDir, { recursive: true });
  const lock = await acquireLock(h.workDir, 4242, h.clock);
  assert.ok('release' in lock);
  t.after(() => lock.release());
  // The harness runs as Linux by default. This test needs the path form of the system that runs it.
  const result = await h.run(['start', '~/story.md'], { home, isAlive: () => true, platform: process.platform });
  assert.equal(result.code, 0, result.io.errors.join('\n'));
  const [file = ''] = (await readdir(h.paths.requestsDir)).filter((name) => name.endsWith('.json'));
  const request = JSON.parse(await readFile(join(h.paths.requestsDir, file), 'utf8')) as { args: string[] };
  assert.deepEqual(request.args, [join(home, 'story.md')]);
});

test('TC-861 the web page takes a story file path with ~', async (t) => {
  const home = await tempDir(t);
  await writeFile(join(home, 'story.md'), '# Story\n');
  useHome(t, home);
  const h = await makeEngine(t);
  const given: string[] = [];
  Object.assign(h.tracker, { startFromFile: (path: string) => (given.push(path), Promise.resolve(`inbox/${basename(path)}`)) });
  const result = await createControlApi(h.orch).addIssue('~/story.md', LOCAL);
  assert.match(result.message, /Story file saved: inbox\/story\.md/);
  assert.deepEqual(given, [join(home, 'story.md')]);
  await h.orch.stop();
});
