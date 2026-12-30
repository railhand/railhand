import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startFakeHttp, type FakeHttpRoute } from '@railhand/core-testkit';
import { probeLocalModel } from '../../src/local-model/probe.ts';
import { block, probe, probeError, server, splashRoutes, SPLASH_MODELS, SPLASH_STATUS } from './probe-helpers.ts';

test('TC-255 the probe reads Splash below a path prefix with 3 GET requests and both auth headers', async (t) => {
  const models = { data: [...SPLASH_MODELS.data, { id: 'local-model-1', owned_by: 'splash', context_length: 40960 }] };
  const routes = splashRoutes('/proxy');
  routes[1] = { method: 'GET', path: '/proxy/v1/models', json: models };
  const fake = await server(t, routes);
  const config = block({ provider: 'splash', baseUrl: `${fake.url}/proxy/`, apiKeyEnv: 'SPLASH_API_KEY' });
  const result = await probe(config, { apiKey: 'test-key-1' });
  assert.equal(result.target.contextWindow, 40960);
  assert.deepEqual(result.target.inputModalities, ['text', 'image']);
  assert.equal(result.target.laterSystem, true);
  assert.equal(result.target.baseUrl, `${fake.url}/proxy`);
  assert.equal(result.target.apiKeyEnv, 'SPLASH_API_KEY');
  assert.equal(result.target.maxOutputTokens, 32768);
  assert.equal(result.defaultModel, 'local-model-1');
  assert.deepEqual(result.servedModels, ['local-model-1']);
  assert.deepEqual(
    fake.requests.map((request) => `${request.method} ${request.path}`),
    ['GET /proxy/health', 'GET /proxy/v1/models', 'GET /proxy/status'],
  );
  for (const request of fake.requests) {
    assert.equal(request.headers.authorization, 'Bearer test-key-1');
    assert.equal(request.headers['x-api-key'], 'test-key-1');
  }
  assert.ok(!JSON.stringify(result).includes('test-key-1'));
});

test('TC-255 without apiKeyEnv the requests have no auth header, and the config values win over the server', async (t) => {
  const fake = await server(t, splashRoutes());
  const config = block({ provider: 'splash', baseUrl: fake.url, contextWindow: 8192, inputModalities: ['text'], laterSystem: false });
  const result = await probe(config);
  assert.equal(result.target.contextWindow, 8192);
  assert.deepEqual(result.target.inputModalities, ['text']);
  assert.equal(result.target.laterSystem, false);
  for (const request of fake.requests) {
    assert.equal(request.headers.authorization, undefined);
    assert.equal(request.headers['x-api-key'], undefined);
  }
});

async function closedUrl(): Promise<string> {
  const fake = await startFakeHttp([]);
  const { url } = fake;
  await fake.close();
  return url;
}

test('TC-256 a closed port gives the text with the Splash example only for splash', async () => {
  const url = await closedUrl();
  const splash = await probeError(block({ provider: 'splash', baseUrl: url }));
  assert.equal(splash, `No local model server answers at ${url}. Start it first. For example: splash serve --model <Hugging Face repo ID>`);
  const other = await probeError(block({ provider: 'openai-compatible', baseUrl: url }));
  assert.equal(other, `No local model server answers at ${url}. Start it first.`);
});

test('TC-256 the status of /health and the form of /v1/models give the texts of the table', async (t) => {
  const cases: { name: string; routes: ReturnType<typeof splashRoutes>; want: (url: string) => string }[] = [
    { name: 'health 503', routes: [{ method: 'GET', path: '/health', status: 503 }], want: (url) => `The local model server at ${url} is not ready (HTTP 503). Wait until it has loaded the model, then start railhand again` },
    { name: 'health 401', routes: [{ method: 'GET', path: '/health', status: 401 }], want: (url) => `The local model server at ${url} refused the key (HTTP 401). Check the variable of localModel.apiKeyEnv` },
    { name: 'health 404 for splash', routes: [{ method: 'GET', path: '/health', status: 404 }], want: (url) => `The local model server at ${url} answered HTTP 404 for GET /health` },
    { name: 'models 403', routes: [{ method: 'GET', path: '/health' }, { method: 'GET', path: '/v1/models', status: 403 }], want: (url) => `The local model server at ${url} refused the key (HTTP 403). Check the variable of localModel.apiKeyEnv` },
    { name: 'models 500', routes: [{ method: 'GET', path: '/health' }, { method: 'GET', path: '/v1/models', status: 500 }], want: (url) => `The local model server at ${url} answered HTTP 500 for GET /v1/models` },
    { name: 'models empty', routes: [{ method: 'GET', path: '/health' }, { method: 'GET', path: '/v1/models', json: { data: [] } }], want: (url) => `The local model server at ${url} serves no model` },
    { name: 'models not JSON', routes: [{ method: 'GET', path: '/health' }, { method: 'GET', path: '/v1/models', body: 'nope' }], want: (url) => `The local model server at ${url} gave an answer to GET /v1/models that railhand cannot read` },
    { name: 'no data list', routes: [{ method: 'GET', path: '/health' }, { method: 'GET', path: '/v1/models', json: { models: [] } }], want: (url) => `The local model server at ${url} gave an answer to GET /v1/models that railhand cannot read` },
    { name: 'item without id', routes: [{ method: 'GET', path: '/health' }, { method: 'GET', path: '/v1/models', json: { data: [{ owned_by: 'splash' }] } }], want: (url) => `The local model server at ${url} gave an answer to GET /v1/models that railhand cannot read` },
    { name: 'item with empty id', routes: [{ method: 'GET', path: '/health' }, { method: 'GET', path: '/v1/models', json: { data: [{ id: '' }] } }], want: (url) => `The local model server at ${url} gave an answer to GET /v1/models that railhand cannot read` },
    { name: 'owned_by other', routes: [{ method: 'GET', path: '/health' }, { method: 'GET', path: '/v1/models', json: { data: [{ id: 'x', owned_by: 'other', context_length: 10 }] } }], want: (url) => `The server at ${url} is not a Splash server. Set localModel.provider to openai-compatible or anthropic-compatible` },
    { name: 'no context_length', routes: [{ method: 'GET', path: '/health' }, { method: 'GET', path: '/v1/models', json: { data: [{ id: 'x', owned_by: 'splash' }] } }], want: (url) => `The server at ${url} is not a Splash server. Set localModel.provider to openai-compatible or anthropic-compatible` },
  ];
  for (const item of cases) {
    const fake = await startFakeHttp(item.routes);
    t.after(() => fake.close().catch(() => undefined));
    assert.equal(await probeError(block({ provider: 'splash', baseUrl: fake.url })), item.want(fake.url), item.name);
  }
});

test('TC-256 a server that answers after the time limit gives the "no answer" text', async (t) => {
  const fake = await server(t, [{ method: 'GET', path: '/health', delayMs: 300 }]);
  const text = await probeError(block({ provider: 'openai-compatible', baseUrl: fake.url }), { timeoutMs: 200 });
  assert.match(text, /^No local model server answers at /);
});

test('TC-257 later_system is true for a text and for a map of native or patched, false for the others', async (t) => {
  const cases: [unknown, boolean][] = [['native', true], [{ a: 'native', b: 'patched' }, true], [{ a: 'native', b: 'unsupported' }, false], ['', false]];
  for (const [later, want] of cases) {
    const fake = await startFakeHttp(splashRoutes('', { json: { chat_template: { later_system: later } } }), t);
    const result = await probe(block({ provider: 'splash', baseUrl: fake.url }));
    assert.equal(result.target.laterSystem, want, JSON.stringify(later));
  }
});

test('TC-275 laterSystem follows the rule of Splash 1.8.0: only native and patched are true, an empty map is true', async (t) => {
  const missing = { chat_template: {} };
  const cases: [string, unknown, boolean][] = [
    ['native', { chat_template: { later_system: 'native' } }, true],
    ['patched', { chat_template: { later_system: 'patched' } }, true],
    ['unsupported', { chat_template: { later_system: 'unsupported' } }, false],
    ['empty text', { chat_template: { later_system: '' } }, false],
    ['missing', missing, false],
    ['empty map', { chat_template: { later_system: {} } }, true],
    ['map of native and patched', { chat_template: { later_system: { a: 'native', b: 'patched' } } }, true],
    ['map with unsupported', { chat_template: { later_system: { a: 'native', b: 'unsupported' } } }, false],
    ['map with a number', { chat_template: { later_system: { a: 'native', b: 1 } } }, false],
    ['number', { chat_template: { later_system: 1 } }, false],
    ['null', { chat_template: { later_system: null } }, false],
  ];
  for (const [name, status, want] of cases) {
    const fake = await startFakeHttp(splashRoutes('', { json: status }), t);
    const result = await probe(block({ provider: 'splash', baseUrl: fake.url }));
    assert.equal(result.target.laterSystem, want, name);
  }
});

test('TC-257 any failure of /status gives laterSystem false and no error', async (t) => {
  const failures: Partial<FakeHttpRoute>[] = [{ status: 500 }, { status: 404 }, { status: 401 }, { delayMs: 300 }, { body: 'not json' }, { json: { other: 1 } }];
  for (const failure of failures) {
    const fake = await startFakeHttp(splashRoutes('', { json: undefined, ...failure }), t);
    const result = await probe(block({ provider: 'splash', baseUrl: fake.url }), { timeoutMs: 200 });
    assert.equal(result.target.laterSystem, false, JSON.stringify(failure));
    assert.equal(result.defaultModel, 'local-model-1');
  }
});

const OPENAI_ONE = { data: [{ id: 'm1', context_length: 4096 }] };

test('TC-258 openai-compatible continues after a 404 on /health and uses the only model', async (t) => {
  const fake = await server(t, [
    { method: 'GET', path: '/health', status: 404 },
    { method: 'GET', path: '/v1/models', json: OPENAI_ONE },
  ]);
  const result = await probe(block({ provider: 'openai-compatible', baseUrl: fake.url }));
  assert.equal(result.defaultModel, 'm1');
  assert.equal(result.target.contextWindow, 4096);
  assert.deepEqual(result.target.inputModalities, ['text']);
  assert.equal(result.target.laterSystem, false);
  assert.equal(fake.requestsTo('GET', '/status').length, 0);
});

test('TC-258 two models need localModel.model, and a model that is not served is refused', async (t) => {
  const two = { data: [{ id: 'm1', context_length: 100 }, { id: 'm2', context_length: 200 }] };
  const fake = await server(t, [
    { method: 'GET', path: '/health', status: 404 },
    { method: 'GET', path: '/v1/models', json: two },
  ]);
  const base = { provider: 'openai-compatible', baseUrl: fake.url };
  assert.equal(await probeError(block(base)), `Set localModel.model. The server at ${fake.url} serves 2 models: m1, m2`);
  assert.equal(await probeError(block({ ...base, model: 'm3' })), `The model m3 of localModel.model is not served at ${fake.url}. Served: m1, m2`);
  const chosen = await probe(block({ ...base, model: 'm2' }));
  assert.equal(chosen.defaultModel, 'm2');
  assert.equal(chosen.target.contextWindow, 200);
});

test('TC-258 a missing context_length needs contextWindow in the config', async (t) => {
  const fake = await server(t, [
    { method: 'GET', path: '/health', status: 404 },
    { method: 'GET', path: '/v1/models', json: { data: [{ id: 'm1' }] } },
  ]);
  const base = { provider: 'anthropic-compatible', baseUrl: fake.url };
  assert.equal(await probeError(block(base)), `Set localModel.contextWindow. The server at ${fake.url} does not report the context size of m1`);
  assert.equal((await probe(block({ ...base, contextWindow: 8192 }))).target.contextWindow, 8192);
});

test('TC-259 an empty key variable stops the probe without a request', async (t) => {
  const fake = await server(t, splashRoutes());
  const config = block({ provider: 'splash', baseUrl: fake.url, apiKeyEnv: 'SPLASH_API_KEY' });
  const expected = 'The variable SPLASH_API_KEY of localModel.apiKeyEnv is empty';
  assert.equal(await probeError(config, { apiKey: '' }), expected);
  assert.equal(await probeError(config), expected);
  assert.equal(fake.requests.length, 0);
});

test('TC-257 an abort signal during /status rejects instead of finishing the probe', async (t) => {
  const controller = new AbortController();
  // The signal aborts when the /status request arrives, so it is always during /status and the answer can be short.
  const status = { reply: () => { controller.abort(); return { json: SPLASH_STATUS, delayMs: 100 }; } };
  const fake = await startFakeHttp(splashRoutes('', status), t);
  const running = probeLocalModel(block({ provider: 'splash', baseUrl: fake.url }), { signal: controller.signal });
  await assert.rejects(running, (error: unknown) => error instanceof Error && error.name === 'AbortError');
  assert.equal(fake.requestsTo('GET', '/status').length, 1);
});

for (const path of ['/health', '/v1/models']) {
  test(`the probe follows no redirect of ${path}, so the key never goes to another server`, async (t) => {
    const other = await server(t, splashRoutes());
    const routes = splashRoutes();
    routes.unshift({ method: 'GET', path, status: 302, headers: { location: `${other.url}${path}` } });
    const fake = await server(t, routes);
    const config = block({ provider: 'splash', baseUrl: fake.url, apiKeyEnv: 'SPLASH_API_KEY' });
    assert.equal(await probeError(config, { apiKey: 'test-key-1' }), `The local model server at ${fake.url} answered HTTP 302 for GET ${path}`);
    assert.equal(other.requests.length, 0);
  });
}
