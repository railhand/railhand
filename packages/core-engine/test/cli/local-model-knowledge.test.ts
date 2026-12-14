import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startFakeHttp } from '@railhand/core-testkit';
import { splashRoutes } from '../local-model/probe-helpers.ts';
import { makeCli } from './helpers.ts';

const ALIVE = { isAlive: () => true };

async function cliWithServer(t: Parameters<typeof makeCli>[0]): Promise<{ cli: Awaited<ReturnType<typeof makeCli>>; paths: () => string[] }> {
  const fake = await startFakeHttp(splashRoutes(), t);
  const cli = await makeCli(t, { yaml: `localModel: { provider: splash, baseUrl: ${fake.url} }` });
  return { cli, paths: () => fake.requests.map((request) => request.path) };
}

test('TC-262 knowledge refresh probes the local server before its first agent run (AC-218.1)', async (t) => {
  const { cli, paths } = await cliWithServer(t);
  await cli.run(['knowledge', 'refresh', 'demo'], ALIVE);
  assert.deepEqual(paths(), ['/health', '/v1/models', '/status']);
});

test('TC-262 knowledge clear and knowledge show start no agent run and send no request to the server', async (t) => {
  const { cli, paths } = await cliWithServer(t);
  await cli.run(['knowledge', 'clear', 'demo'], ALIVE);
  await cli.run(['knowledge', 'show'], ALIVE);
  assert.deepEqual(paths(), []);
});
