import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepareStart, startChecks } from '@railhand/core-engine';
import { parse, stringify } from 'yaml';

// The empty Settings view of `web-ui` shows a config fragment (AC-1706.15). A person copies it, so the
// test takes the fragment from the page script and runs it through the same checks as `railhand serve`.

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const settingsFile = join(dirname(fileURLToPath(import.meta.resolve('@railhand/web-ui/package.json'))), 'static', 'js', 'settings.js');
/** The one value of the fragment that only the person knows. */
const PLACEHOLDER = '<https address of your Jira site>';

async function shownFragment(): Promise<string> {
  const source = await readFile(settingsFile, 'utf8');
  const literal = /el\('pre', \{ text: '(modules:[^']*)' \}\)/.exec(source)?.[1];
  assert.ok(literal !== undefined, 'settings.js shows a pre block that starts with "modules:"');
  return literal.replaceAll('\\n', '\n');
}

/** The Markdown example config, changed as the page says: `modules.tracker` is replaced and the other blocks are added. */
async function changedExample(fragment: string): Promise<string> {
  const base = parse(await readFile(join(packageDir, 'examples', 'config', 'local-markdown.yaml'), 'utf8')) as Record<string, Record<string, unknown>>;
  const { modules, ...blocks } = parse(fragment) as Record<string, Record<string, unknown>>;
  return stringify({ ...base, ...blocks, modules: { ...base.modules, ...modules } });
}

/** The errors that stop `railhand serve` for a config text. */
async function startErrors(t: TestContext, yaml: string): Promise<string[]> {
  const home = await mkdtemp(join(tmpdir(), 'railhand-hint-'));
  t.after(() => rm(home, { recursive: true, force: true }));
  const file = join(home, 'config.yaml');
  await writeFile(file, yaml);
  const env = { PATH: process.env.PATH ?? '', RAILHAND_GITHUB_TOKEN: 'dummy-token', RAILHAND_ATLASSIAN_EMAIL: 'jdoe@yourcompany.example', RAILHAND_ATLASSIAN_TOKEN: 'dummy-token' };
  const start = await prepareStart({ args: ['--config', file], env, platform: process.platform, home, distributionDir: packageDir });
  if (!start.ok) return start.error;
  const { config } = start.value.loaded;
  return startChecks(config, start.value.registry, config.mode).map((error) => error.message);
}

test('TC-1728 the config fragment of the empty Settings view starts with the Markdown example config', async (t) => {
  const fragment = await shownFragment();
  assert.ok(fragment.includes(PLACEHOLDER), 'the fragment names the value that the person must write');
  const yaml = await changedExample(fragment.replace(PLACEHOLDER, 'https://yourcompany.atlassian.net'));
  assert.deepEqual(await startErrors(t, yaml), []);
});

test('TC-1728 the text next to the fragment warns about a second modules block and about the change of the tracker', async () => {
  const source = await readFile(settingsFile, 'utf8');
  assert.match(source, /Do not add a second modules block/);
  assert.match(source, /the stories come from Jira and not from your Markdown files/);
});
