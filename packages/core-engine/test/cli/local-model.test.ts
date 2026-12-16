import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { AdapterInstance, AgentCapabilities, AgentRunner } from '@railhand/core-api';
import { startFakeHttp, type FakeHttpServer } from '@railhand/core-testkit';
import { splashRoutes } from '../local-model/probe-helpers.ts';
import { writePlugin } from '../plugins/helpers.ts';
import { makeCli, type CliHarness } from './helpers.ts';

const ALIVE = { isAlive: () => true };

async function withServer(t: TestContext, extra = ''): Promise<{ cli: CliHarness; fake: FakeHttpServer }> {
  const fake = await startFakeHttp(splashRoutes(), t);
  const cli = await makeCli(t, { yaml: `localModel: { provider: splash, baseUrl: ${fake.url}${extra} }` });
  return { cli, fake };
}

async function closedPortCli(t: TestContext): Promise<CliHarness> {
  const fake = await startFakeHttp([]);
  const { url } = fake;
  await fake.close();
  return makeCli(t, { yaml: `localModel: { provider: splash, baseUrl: ${url} }` });
}

test('TC-262 doctor prints the local model line with the model, the context and the modalities', async (t) => {
  const { cli, fake } = await withServer(t);
  const { code, io } = await cli.run(['doctor']);
  assert.equal(code, 0, io.lines.join('\n'));
  assert.ok(io.lines.includes(`Local model: splash at ${fake.url}, model local-model-1, 40960 context tokens, input text, image`), io.lines.join('\n'));
  assert.equal(fake.requests.length, 3);
});

test('TC-262 doctor exits 1 with an error line when the server does not answer', async (t) => {
  const cli = await closedPortCli(t);
  const { code, io } = await cli.run(['doctor']);
  assert.equal(code, 1);
  assert.ok(io.lines.some((line) => line.startsWith('error: local model: No local model server answers at http://127.0.0.1:')), io.lines.join('\n'));
});

test('TC-262 doctor prints no local model line without the block', async (t) => {
  const cli = await makeCli(t);
  const { io } = await cli.run(['doctor']);
  assert.ok(!io.lines.some((line) => /local model/i.test(line)), io.lines.join('\n'));
});

test('TC-262 serve exits 2 with the probe error and runs no tick when the server does not answer', async (t) => {
  const cli = await closedPortCli(t);
  const { code, io } = await cli.run(['serve'], ALIVE);
  assert.equal(code, 2);
  assert.match(io.errors.join('\n'), /Start problem: No local model server answers at/);
  assert.equal(cli.tracker.calls.of('findStarts').length, 0);
});

test('TC-262 run-once probes the server once and goes on', async (t) => {
  const { cli, fake } = await withServer(t);
  const { code } = await cli.run(['run-once'], ALIVE);
  assert.equal(code, 0);
  assert.deepEqual(fake.requests.map((request) => request.path), ['/health', '/v1/models', '/status']);
});

test('TC-262 the commands that start no agent run send no request to the server', async (t) => {
  const { cli, fake } = await withServer(t);
  for (const command of [['serve', '--setup'], ['config', 'show'], ['run-once', '--list-due'], ['run-once', '--dry-run'], ['plugin', 'list'], ['best-practices', 'status']]) {
    await cli.run(command, ALIVE);
  }
  assert.equal(fake.requests.length, 0);
});

const AGENT_CAPABILITIES: AgentCapabilities = { webSearch: false, model: true, skills: false, costReport: false };

function agentWith(capabilities: AgentCapabilities): AdapterInstance {
  const runner: AgentRunner = { capabilities, version: () => Promise.resolve('1.0.0'), run: () => Promise.reject(new Error('no run in this test')) };
  return { port: 'AgentRunner', id: 'markdown', adapter: runner };
}

test('TC-262 serve names an agent module that cannot use the provider (AC-219.1) and exits 2', async (t) => {
  const { cli, fake } = await withServer(t);
  const live = cli.adapters.concat(agentWith(AGENT_CAPABILITIES));
  const { code, io } = await cli.run(['run-once'], { ...ALIVE, orchestrator: { adapters: live } });
  assert.equal(code, 2);
  assert.match(io.errors.join('\n'), /Start problem: The agent module markdown cannot use a local model of provider splash\./);
  assert.equal(fake.requests.length, 3);
});

test('TC-262 an agent module with a matching API passes the start checks', async (t) => {
  const { cli } = await withServer(t);
  const live = cli.adapters.concat(agentWith({ ...AGENT_CAPABILITIES, localModelApis: ['openai-completions'] }));
  const { code } = await cli.run(['run-once'], { ...ALIVE, orchestrator: { adapters: live, services: cli.services, advisor: cli.advisor } });
  assert.equal(code, 0);
});

const ROLE_FILE = '---\nid: writer\ntitle: Writer\ndescription: Writes the text.\nskills: []\n---\nYou write the text.\n';

test('TC-262 a role model that the server does not serve stops the start with the key (AC-219.2)', async (t) => {
  const fake = await startFakeHttp(splashRoutes(), t);
  const cli = await makeCli(t, { yaml: `localModel: { provider: splash, baseUrl: ${fake.url} }\nagent: { model: opus }` });
  await writePlugin(`${cli.root}/plugins`, 'prompts', { name: '@railhand/prompts', manifest: { kind: 'prompt-pack', coreApi: 1 }, files: { 'roles/writer.md': ROLE_FILE } });
  const live = cli.adapters.concat(agentWith({ ...AGENT_CAPABILITIES, localModelApis: ['openai-completions'] }));
  const { code, io } = await cli.run(['run-once'], { ...ALIVE, orchestrator: { adapters: live } });
  assert.equal(code, 2, io.errors.join('\n'));
  assert.match(io.errors.join('\n'), /The model opus of agent\.model is not served at .*Served: local-model-1/);
});

test('TC-633 best-practices update prints the local model refusal even when the local server is stopped', async (t) => {
  const cli = await closedPortCli(t);
  const { code, io } = await cli.run(['best-practices', 'update', 'java'], ALIVE);
  assert.equal(code, 2);
  assert.match(io.errors.join('\n'), /best-practices update needs web search\. A local model has no web search/);
});
