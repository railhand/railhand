import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main } from '@railhand/core-engine';

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const home = mkdtempSync(join(tmpdir(), 'railhand-cli-local-model-'));

after(() => {
  rmSync(home, { recursive: true, force: true });
});

test('TC-1007 config show passes for the local model example without any variable and sends no HTTP request', async (t) => {
  const requests: string[] = [];
  const original = globalThis.fetch;
  globalThis.fetch = (input) => {
    requests.push(typeof input === 'string' ? input : 'request');
    return Promise.reject(new Error('This test allows no HTTP request'));
  };
  t.after(() => {
    globalThis.fetch = original;
  });
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (text: string) => void out.push(text), err: (text: string) => void err.push(text) };
  const code = await main(['config', 'show', '--config', join(packageDir, 'examples', 'config', 'local-model.yaml')], { io, env: { PATH: process.env.PATH ?? '' }, home, platform: process.platform, distributionDir: packageDir });
  assert.equal(code, 0, err.join('\n'));
  assert.deepEqual(requests, []);
  assert.ok(out.some((line) => line.startsWith('modules.agent: pi')), out.join('\n'));
  assert.ok(out.some((line) => line.startsWith('localModel.provider: splash')), out.join('\n'));
});

test('TC-1007 the package has @railhand/pi in its dependencies', () => {
  const manifest = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8')) as { dependencies: Record<string, string> };
  assert.ok('@railhand/pi' in manifest.dependencies);
});
