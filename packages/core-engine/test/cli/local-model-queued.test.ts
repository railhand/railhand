import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { test, type TestContext } from 'node:test';
import { startFakeHttp } from '@railhand/core-testkit';
import { splashRoutes } from '../local-model/probe-helpers.ts';
import { makeCli, type CliHarness } from './helpers.ts';

const ALIVE = { isAlive: () => true };

/** The queued commands that run a tick in their own process, so a tick can start an agent run (AC-218.9). */
const RUNNING: readonly (readonly string[])[] = [['check'], ['start', 'TASK-0001'], ['resume', 'TASK-0001'], ['cancel', 'TASK-0001']];

async function cliWithServer(t: TestContext): Promise<{ cli: CliHarness; paths: () => string[] }> {
  const fake = await startFakeHttp(splashRoutes(), t);
  const cli = await makeCli(t, { yaml: `localModel: { provider: splash, baseUrl: ${fake.url} }` });
  return { cli, paths: () => fake.requests.map((request) => request.path) };
}

async function cliWithClosedPort(t: TestContext): Promise<CliHarness> {
  const fake = await startFakeHttp([]);
  const { url } = fake;
  await fake.close();
  return makeCli(t, { yaml: `localModel: { provider: splash, baseUrl: ${url} }` });
}

for (const command of RUNNING) {
  test(`TC-263 ${command.join(' ')} probes the local server before its tick (AC-218.9)`, async (t) => {
    const { cli, paths } = await cliWithServer(t);
    await cli.run([...command], ALIVE);
    assert.deepEqual(paths(), ['/health', '/v1/models', '/status']);
  });

  test(`TC-263 ${command.join(' ')} exits 2 with the probe error and runs no tick when the server does not answer (AC-218.3)`, async (t) => {
    const cli = await cliWithClosedPort(t);
    const { code, io } = await cli.run([...command], ALIVE);
    assert.equal(code, 2, io.errors.join('\n'));
    assert.match(io.errors.join('\n'), /Start problem: No local model server answers at http:\/\/127\.0\.0\.1:/);
    assert.equal(cli.tracker.calls.of('findStarts').length, 0);
  });
}

test('TC-263 check without localModel sends no probe and runs its tick', async (t) => {
  const cli = await makeCli(t);
  const { code, io } = await cli.run(['check'], ALIVE);
  assert.equal(code, 0, io.errors.join('\n'));
  assert.ok(cli.tracker.calls.of('findStarts').length > 0);
});

test('TC-263 start with a story file only copies the file, so it sends no request to the server', async (t) => {
  const { cli, paths } = await cliWithServer(t);
  const file = `${cli.root}/story.md`;
  await writeFile(file, '---\nstatus: ready\ntype: feature\ntitle: Demo\n---\nText\n');
  const { io } = await cli.run(['start', file], ALIVE);
  assert.deepEqual(paths(), []);
  assert.doesNotMatch(io.errors.join('\n'), /Start problem/);
});

test('TC-263 review and lead status start no agent run and send no request to the server', async (t) => {
  const { cli, paths } = await cliWithServer(t);
  await cli.run(['review', 'https://github.yourcompany.example/yourcompany/demo/pull/1'], ALIVE);
  await cli.run(['lead', 'status'], ALIVE);
  assert.deepEqual(paths(), []);
});
