import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dropCredentials, withLocalNoProxy } from '../../src/runs/local-env.ts';

const PROXY = { HTTPS_PROXY: 'http://proxy.yourcompany.example:3128' };

function both(env: Record<string, string>): { NO_PROXY: string | undefined; no_proxy: string | undefined } {
  return { NO_PROXY: env.NO_PROXY, no_proxy: env.no_proxy };
}

test('TC-631 a proxy and a loopback server add the loopback hosts to NO_PROXY and no_proxy', () => {
  const env = withLocalNoProxy({ ...PROXY, NO_PROXY: 'internal.yourcompany.example' }, 'http://127.0.0.1:8000');
  assert.deepEqual(both(env), { NO_PROXY: 'internal.yourcompany.example,127.0.0.1,localhost,::1', no_proxy: 'internal.yourcompany.example,127.0.0.1,localhost,::1' });
});

test('TC-631 another host is added by its name', () => {
  const env = withLocalNoProxy({ ...PROXY, NO_PROXY: 'internal.yourcompany.example' }, 'https://llm.yourcompany.example');
  assert.equal(env.NO_PROXY, 'internal.yourcompany.example,llm.yourcompany.example');
});

test('TC-631 a star stays as it is', () => {
  const env = withLocalNoProxy({ ...PROXY, NO_PROXY: '*' }, 'http://127.0.0.1:8000');
  assert.deepEqual(both(env), { NO_PROXY: '*', no_proxy: '*' });
});

test('TC-631 no_proxy is the start when NO_PROXY is not set, and the entries are trimmed, cleaned and not repeated', () => {
  const env = withLocalNoProxy({ ...PROXY, no_proxy: ' a.yourcompany.example , a.yourcompany.example,,localhost' }, 'http://127.0.0.1:8000');
  assert.deepEqual(both(env), { NO_PROXY: 'a.yourcompany.example,localhost,127.0.0.1,::1', no_proxy: 'a.yourcompany.example,localhost,127.0.0.1,::1' });
});

test('TC-631 an IPv6 host is added without the brackets', () => {
  const env = withLocalNoProxy({ ...PROXY, NO_PROXY: 'a.yourcompany.example' }, 'http://[fd00::5]:8000');
  assert.equal(env.NO_PROXY, 'a.yourcompany.example,fd00::5');
});

test('TC-631 without a proxy variable nothing changes, and a proxy variable in lower case counts', () => {
  const plain = { PATH: '/bin', NO_PROXY: 'x' };
  assert.deepEqual(withLocalNoProxy(plain, 'http://127.0.0.1:8000'), plain);
  assert.deepEqual(withLocalNoProxy({ PATH: '/bin', HTTPS_PROXY: '' }, 'http://127.0.0.1:8000'), { PATH: '/bin', HTTPS_PROXY: '' });
  const lower = withLocalNoProxy({ all_proxy: 'socks5://proxy.yourcompany.example:1080' }, 'http://localhost:8000');
  assert.equal(lower.NO_PROXY, '127.0.0.1,localhost,::1');
  assert.equal(lower.no_proxy, '127.0.0.1,localhost,::1');
});

test('TC-630 dropCredentials removes the names, also in other case on win32 only', () => {
  const env = { PATH: '/bin', ANTHROPIC_API_KEY: 'a', anthropic_api_key: 'b', Claude_Code_OAuth_Token: 'c', NPM_TOKEN: 'n', SPLASH_API_KEY: 's' };
  assert.deepEqual(dropCredentials(env, ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'], 'linux'), { PATH: '/bin', anthropic_api_key: 'b', Claude_Code_OAuth_Token: 'c', NPM_TOKEN: 'n', SPLASH_API_KEY: 's' });
  assert.deepEqual(dropCredentials(env, ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'], 'win32'), { PATH: '/bin', NPM_TOKEN: 'n', SPLASH_API_KEY: 's' });
});

test('TC-630 the model server key is kept when its name is in the drop list by mistake', () => {
  assert.deepEqual(dropCredentials({ SPLASH_API_KEY: 's' }, ['SPLASH_API_KEY'], 'linux', 'SPLASH_API_KEY'), { SPLASH_API_KEY: 's' });
});
