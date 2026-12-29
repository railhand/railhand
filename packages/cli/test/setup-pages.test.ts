import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepareStart, startChecks } from '@railhand/core-engine';
import { parse, stringify } from 'yaml';

// These tests read the pages that a new user follows, and compare them with what the code does.

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const repoRoot = join(packageDir, '..', '..');
const temp = mkdtempSync(join(tmpdir(), 'railhand-cli-setup-pages-'));

after(() => {
  rmSync(temp, { recursive: true, force: true });
});

function read(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8');
}

/** The text under a heading, up to the next heading of the same or a higher level. */
function section(path: string, heading: string): string {
  const level = heading.indexOf(' ');
  const after = read(path).split(`\n${heading}\n`)[1];
  assert.ok(after !== undefined, `${path} has the heading "${heading}"`);
  return after.split(new RegExp(`\n#{1,${String(level)}} `))[0] ?? '';
}

/** The bodies of the YAML blocks of a text, without the indent of a list item. */
function yamlBlocks(text: string): string[] {
  return [...text.matchAll(/^( *)```yaml\n([\s\S]*?)^ *```$/gm)].map((match) => (match[2] ?? '').replace(new RegExp(`^ {0,${String((match[1] ?? '').length)}}`, 'gm'), ''));
}

const ACTIONS_PAGE = 'packages/cli/docs/github-actions.md';

test('TC-1002 the DeepSeek steps of the GitHub Actions page change the example config to the agent pi', async () => {
  const steps = section(ACTIONS_PAGE, '### DeepSeek key in GitHub Actions');
  const block = yamlBlocks(steps).find((text) => text.startsWith('modules:'));
  assert.ok(block !== undefined, 'the section has a config block that selects the module');
  assert.match(steps, /delete the whole block `claudeCode`/);
  const example = parse(read('packages/cli/examples/config/github-actions.yaml')) as Record<string, unknown>;
  delete example.claudeCode;
  const file = join(temp, 'railhand.yaml');
  writeFileSync(file, stringify({ ...example, ...(parse(block) as Record<string, unknown>) }));
  const env = { PATH: process.env.PATH ?? '' };
  const start = await prepareStart({ args: ['--config', file], env, platform: process.platform, home: temp, distributionDir: packageDir });
  assert.ok(start.ok, start.ok ? '' : start.error.join('\n'));
  const { loaded, registry } = start.value;
  assert.equal(loaded.config.modules.agent, 'pi');
  assert.deepEqual(startChecks(loaded.config, registry, loaded.config.mode), []);
});

test('TC-1003 the DeepSeek steps replace the install of Claude Code with a pinned pi', () => {
  const steps = section(ACTIONS_PAGE, '### DeepSeek key in GitHub Actions');
  const install = yamlBlocks(steps).find((text) => text.includes('name: Install railhand and the agent'));
  assert.ok(install !== undefined, 'the section has the whole install step');
  assert.match(install, /"@earendil-works\/pi-coding-agent@\$\{RAILHAND_PI_VERSION\}"/);
  assert.doesNotMatch(install, /claude/);
  assert.match(steps, /`RAILHAND_PI_VERSION: "\d+\.\d+\.\d+"`/);
  assert.match(steps, /`RAILHAND_CLAUDE_CODE_VERSION`/);
});

test('TC-1003 the page and the workflow name every right of the GitHub App, also Commit statuses', () => {
  assert.match(section(ACTIONS_PAGE, '## Set up the workflow'), /Commit statuses \(read\)/);
  assert.match(read('packages/cli/examples/github-actions/railhand.yml'), /# .*GitHub App needs .*commit statuses \(read\)/);
});

test('TC-1005 no page says that the packages are not on the npm registry', () => {
  const pages = [
    ACTIONS_PAGE,
    'packages/cli/docs/install.md',
    'packages/cli/docs/docker.md',
    'packages/cli/README.md',
    'packages/core-api/README.md',
    'packages/core-testkit/README.md',
    'packages/packs/best-practices/README.md',
    'packages/packs/prompts/README.md',
    'packages/core-engine/docs/guide/getting-started-local.md',
  ];
  const stale = /not on the npm registry|there is no such package|no release yet|when a release exists|before release 1\.0|`E404`/i;
  assert.deepEqual(pages.filter((path) => stale.test(read(path))), []);
});

test('TC-1005 the steps that install the pinned gitleaks and set PATH use the same folder', () => {
  const steps = section('packages/cli/docs/install.md', '### Install the pinned gitleaks and set PATH');
  const installs = [...steps.matchAll(/install-gitleaks -- --dest (\S+)/g)].map((match) => (match[1] ?? '').replaceAll('"', '').replaceAll('\\', '/'));
  assert.ok(installs.length > 0);
  for (const folder of installs) assert.equal(folder, '$HOME/.local/bin');
});

test('TC-2310 getting started says where a fine-grained token is not enough and which credential a job needs', () => {
  const page = 'packages/core-engine/docs/guide/getting-started-local.md';
  const tokens = section(page, '## Provide the GitHub and Claude Code tokens');
  assert.match(tokens, /fine-grained [^.]*public/i);
  assert.match(tokens, /private repository[^.]*classic token with the `repo` scope/i);
  const oauth = section(page, '## Get a Claude Code OAuth token');
  assert.match(oauth, /need an API key or an OAuth token/);
  assert.doesNotMatch(oauth, /It is required for GitHub Actions/);
});
