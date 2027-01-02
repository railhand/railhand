import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { DocsFacts } from '../check-docs.ts';
import { checkDocs } from '../check-docs.ts';
import { dummyEnv, envNamesOf } from '../lib/docs-example.ts';
import { loadDocsFacts } from '../lib/docs-facts.ts';
import { goodRepo, lineOf, page } from './docs-helpers.ts';
import { makeTree } from './helpers.ts';

const DONE = ['T-39', 'T-42'];
const PAGE = 'packages/modules/markdown/docs/configuration.md';
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

interface Call {
  readonly yaml: string;
  readonly envNames: readonly string[];
}

/** Facts whose `checkConfig` records the calls and fails for a config that has the key `wrong`. */
function fakeFacts(calls: Call[]): DocsFacts {
  return {
    coreKeys: () => Promise.resolve([]),
    commands: () => Promise.resolve([]),
    moduleKeys: () => Promise.resolve([]),
    checkConfig: (yaml, envNames) => {
      calls.push({ yaml, envNames });
      return Promise.resolve(yaml.includes('wrong:') ? ['markdown.wrong: Unrecognized key'] : []);
    },
  };
}

function withBlock(block: string): Record<string, string> {
  const files = goodRepo();
  const text = page({ h2: ['Minimal example', 'All keys', 'Environment variables and secrets', 'Full example'] });
  files[PAGE] = text.replace('## All keys', `${block}\n\n## All keys`);
  return files;
}

test('TC-2308 a block "# example-config" with a wrong key is a finding with the page, the line and the key path', async (t) => {
  const files = withBlock('```yaml\n# example-config\nmode: local\nmarkdown:\n  wrong: 1\n```');
  const root = await makeTree(t, files);
  const line = lineOf(files[PAGE] ?? '', '```yaml');
  const findings = await checkDocs(root, { tasksDone: DONE, facts: fakeFacts([]) });
  assert.deepEqual(findings, [`${PAGE}:${String(line)}: the example config does not pass "config show": markdown.wrong: Unrecognized key`]);
});

test('TC-2308 a block "# example-config" with a correct config passes and the check gets the text and the variables', async (t) => {
  const calls: Call[] = [];
  const root = await makeTree(t, withBlock('```yaml\n# example-config\nmode: local\nclaudeCode:\n  authEnv: ANTHROPIC_API_KEY   # a name\n```'));
  assert.deepEqual(await checkDocs(root, { tasksDone: DONE, facts: fakeFacts(calls) }), []);
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.yaml, '# example-config\nmode: local\nclaudeCode:\n  authEnv: ANTHROPIC_API_KEY   # a name');
  assert.deepEqual(calls[0].envNames, ['ANTHROPIC_API_KEY']);
});

test('TC-2308 only a yaml block whose first line is "# example-config" is checked, also inside a list', async (t) => {
  const calls: Call[] = [];
  const blocks = [
    '```yaml\nmode: local\nwrong: 1\n```',
    '```yaml\n# another comment\nwrong: 1\n```',
    '```bash\n# example-config\nwrong: 1\n```',
    '1. Write the file:\n\n   ```yml\n   # example-config\n   mode: local\n   ```',
  ];
  const root = await makeTree(t, withBlock(blocks.join('\n\n')));
  assert.deepEqual(await checkDocs(root, { tasksDone: DONE, facts: fakeFacts(calls) }), []);
  assert.deepEqual(calls.map((call) => call.yaml), ['# example-config\nmode: local']);
});

test('TC-2308 without facts the example blocks are not checked', async (t) => {
  const root = await makeTree(t, withBlock('```yaml\n# example-config\nwrong: 1\n```'));
  assert.deepEqual(await checkDocs(root, { tasksDone: DONE }), []);
});

test('TC-2308 envNamesOf finds the names of variables in values and ignores comments and RAILHAND__ keys', () => {
  const yaml = [
    '# example-config',
    '# RAILHAND_IN_COMMENT is only a comment',
    'mode: local',
    'a:',
    '  tokenEnv: RAILHAND_GITHUB_TOKEN',
    '  list: [SLACK_WEBHOOK_URL, "ANTHROPIC_API_KEY"]',
    '  same: RAILHAND_GITHUB_TOKEN   # RAILHAND_NOT_HERE',
    '  pre: RAILHAND__MODE',
    '  plain: LOCAL',
  ].join('\n');
  assert.deepEqual(envNamesOf(yaml), ['ANTHROPIC_API_KEY', 'RAILHAND_GITHUB_TOKEN', 'SLACK_WEBHOOK_URL']);
});

test('TC-2308 dummyEnv gives a value that fits the kind of the variable', () => {
  const env = dummyEnv(['RAILHAND_GITHUB_APP_ID', 'SLACK_WEBHOOK_URL', 'RAILHAND_GITHUB_TOKEN']);
  assert.equal(env.RAILHAND_GITHUB_APP_ID, '12345');
  assert.match(env.SLACK_WEBHOOK_URL ?? '', /^https:\/\/hooks\.example\//);
  assert.ok((env.RAILHAND_GITHUB_TOKEN ?? '').length >= 32);
});

test('TC-2308 the real check: a wrong key fails with its key path and a correct config passes', async () => {
  const facts = loadDocsFacts(REPO_ROOT);
  const good = '# example-config\nmode: local\nmodules:\n  tracker: markdown\n  agent: claude-code\nuser:\n  name: jdoe\n  email: jdoe@yourcompany.example\n';
  assert.deepEqual(await facts.checkConfig(good, []), []);
  const wrong = await facts.checkConfig(`${good}markdown:\n  wrongKey: 1\n`, []);
  assert.ok(wrong.length > 0);
  assert.match(wrong.join('\n'), /wrongKey/);
});

test('TC-2308 the real check makes the override folders below ~ that an example names, and still fails for another missing folder', async () => {
  const facts = loadDocsFacts(REPO_ROOT);
  const head = '# example-config\nmode: local\nmodules:\n  tracker: markdown\n  agent: claude-code\nuser:\n  name: jdoe\n';
  assert.deepEqual(await facts.checkConfig(`${head}prompts:\n  overrideDir: ~/team/prompts # a comment\nskills: { overrideDir: "~/team/skills" }\n`, []), []);
  const missing = await facts.checkConfig(`${head}prompts:\n  overrideDir: /yourcompany/no-such-folder\n`, []);
  assert.match(missing.join('\n'), /prompts\.overrideDir: The folder .* does not exist/);
});
