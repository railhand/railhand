import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { main, prepareStart, startChecks } from '@railhand/core-engine';

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = join(here, '..');
const configDir = join(packageDir, 'examples', 'config');
const EXPECTED = ['github-actions.yaml', 'local-atlassian.yaml', 'local-markdown.yaml', 'local-model.yaml', 'service.yaml'];
const home = mkdtempSync(join(tmpdir(), 'railhand-cli-examples-'));

after(() => {
  rmSync(home, { recursive: true, force: true });
});

/** Dummy values for every variable that the example configs name. */
const DUMMY_ENV: Record<string, string> = {
  PATH: process.env.PATH ?? '',
  RAILHAND_GITHUB_TOKEN: 'dummy-token',
  RAILHAND_GITHUB_APP_ID: '12345',
  RAILHAND_GITHUB_APP_KEY: 'dummy-key',
  RAILHAND_ATLASSIAN_EMAIL: 'jdoe@yourcompany.example',
  RAILHAND_ATLASSIAN_TOKEN: 'dummy-token',
  ANTHROPIC_API_KEY: 'dummy-key',
  SLACK_WEBHOOK_URL: 'https://hooks.example/dummy',
  RAILHAND_WEB_SECRET: 'dummy-secret-of-at-least-32-characters',
};

interface Output {
  out: string[];
  err: string[];
}

async function show(file: string): Promise<{ code: number; output: Output }> {
  const output: Output = { out: [], err: [] };
  const io = { out: (text: string) => void output.out.push(text), err: (text: string) => void output.err.push(text) };
  const code = await main(['config', 'show', '--config', join(configDir, file)], { io, env: DUMMY_ENV, home, platform: process.platform, distributionDir: packageDir });
  return { code, output };
}

test('TC-1002 the package ships the example configs', () => {
  assert.deepEqual(readdirSync(configDir).filter((name) => name.endsWith('.yaml')).sort(), EXPECTED);
});

for (const file of EXPECTED) {
  test(`TC-1002 config show passes for ${file}`, async () => {
    const { code, output } = await show(file);
    assert.equal(code, 0, output.err.join('\n'));
    assert.deepEqual(output.err, []);
    assert.ok(output.out.some((line) => line.startsWith('mode: ')), 'the output has the mode line');
  });

  test(`TC-1002 start checks pass for ${file}`, async () => {
    const start = await prepareStart({
      args: ['--config', join(configDir, file)],
      env: DUMMY_ENV,
      platform: process.platform,
      home,
      distributionDir: packageDir,
    });
    assert.ok(start.ok, start.ok ? '' : start.error.join('\n'));
    const { loaded, registry } = start.value;
    assert.deepEqual(startChecks(loaded.config, registry, loaded.config.mode), []);
  });

  test(`TC-1002 ${file} holds placeholder values only`, () => {
    const text = readFileSync(join(configDir, file), 'utf8');
    const hosts = [...text.matchAll(/https?:\/\/([^/\s"'#]+)/g)].map((match) => match[1] ?? '');
    const allowed = /^(api\.github\.com|github\.com|127\.0\.0\.1|localhost|[\w.-]*yourcompany[\w.-]*)$/;
    for (const host of hosts) assert.match(host, allowed, `host ${host} is not a placeholder`);
    assert.doesNotMatch(text, /(ghp_|github_pat_|xox[bp]-|sk-ant-)/, 'no token');
    assert.doesNotMatch(text, /—/, 'no long dash');
  });
}

test('TC-1002 the modes of the example files', async () => {
  const modes = new Map<string, string>();
  for (const file of EXPECTED) {
    const { output } = await show(file);
    modes.set(file, output.out.find((line) => line.startsWith('mode: '))?.split(' ')[1] ?? '');
  }
  assert.deepEqual(Object.fromEntries(modes), {
    'github-actions.yaml': 'github-actions',
    'local-atlassian.yaml': 'local',
    'local-markdown.yaml': 'local',
    'local-model.yaml': 'local',
    'service.yaml': 'service',
  });
});
