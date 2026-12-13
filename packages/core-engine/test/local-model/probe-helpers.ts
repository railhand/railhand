import { isOrchError } from '@railhand/core-api';
import { startFakeHttp, type FakeHttpRoute, type FakeHttpServer } from '@railhand/core-testkit';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { LocalModelSchema, type LocalModelConfig } from '../../src/local-model/config.ts';
import { probeLocalModel, type LocalModelProbe } from '../../src/local-model/probe.ts';

/** The answer of Splash 1.8.0 to `GET /v1/models` (A-06). */
export const SPLASH_MODELS = {
  data: [{ id: 'local-model-1', owned_by: 'splash', context_length: 40960, input_modalities: ['text', 'image', 'pdf'] }],
};

/** The answer of Splash 1.8.0 to `GET /status` (A-06). */
export const SPLASH_STATUS = { capabilities: { max_context_tokens: 40960 }, input_modalities: ['text'], chat_template: { later_system: 'native' } };

/** Routes of a Splash server below `prefix`. */
export function splashRoutes(prefix = '', status: Partial<FakeHttpRoute> = {}): FakeHttpRoute[] {
  return [
    { method: 'GET', path: `${prefix}/health`, status: 200, json: { status: 'ok' } },
    { method: 'GET', path: `${prefix}/v1/models`, json: SPLASH_MODELS },
    { method: 'GET', path: `${prefix}/status`, json: SPLASH_STATUS, ...status },
  ];
}

/** Checks the config block like `loadConfig` does. */
export function block(source: Record<string, unknown>): LocalModelConfig {
  return LocalModelSchema.parse(source);
}

export async function server(t: TestContext, routes: FakeHttpRoute[]): Promise<FakeHttpServer> {
  return startFakeHttp(routes, t);
}

/** Runs the probe with a signal that is never aborted. */
export function probe(config: LocalModelConfig, deps: { apiKey?: string; timeoutMs?: number } = {}): Promise<LocalModelProbe> {
  return probeLocalModel(config, { ...deps, signal: new AbortController().signal });
}

/** The message of the `permanent` error with system `local-model` that the probe throws. */
export async function probeError(config: LocalModelConfig, deps: { apiKey?: string; timeoutMs?: number } = {}): Promise<string> {
  try {
    await probe(config, deps);
  } catch (error) {
    assert.ok(isOrchError(error), 'the probe should throw an OrchError');
    assert.equal(error.kind, 'permanent');
    assert.equal(error.system, 'local-model');
    return error.message;
  }
  return assert.fail('the probe should have failed');
}
