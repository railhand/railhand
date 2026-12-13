import type { TestContext } from 'node:test';
import { startFakeHttp } from '@railhand/core-testkit';
import type { FakeHttpServer } from '@railhand/core-testkit';

/** The answer of Splash 1.8.0 to `GET /v1/models` (config-and-plugins section 3.6). The model name is `local-model-1`. */
const MODELS = { data: [{ id: 'local-model-1', owned_by: 'splash', context_length: 40960, input_modalities: ['text', 'image', 'pdf'] }] };

/** The answer of Splash 1.8.0 to `GET /status`. */
const STATUS = { capabilities: { max_context_tokens: 40960 }, input_modalities: ['text'], chat_template: { later_system: 'native' } };

/**
 * Starts a fake Splash server on `127.0.0.1` that answers the three probe requests of the engine (FR-218).
 * It answers nothing else, so a request to another path is recorded as unmatched.
 */
export function startFakeLocalModel(t: TestContext): Promise<FakeHttpServer> {
  return startFakeHttp(
    [
      { method: 'GET', path: '/health', json: { status: 'ok' } },
      { method: 'GET', path: '/v1/models', json: MODELS },
      { method: 'GET', path: '/status', json: STATUS },
    ],
    t,
  );
}
