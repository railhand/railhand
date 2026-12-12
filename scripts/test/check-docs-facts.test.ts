import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { checkDocs, type DocsFacts } from '../check-docs.ts';
import { keyPaths } from '../lib/docs-keys.ts';
import { loadDocsFacts } from '../lib/docs-facts.ts';
import { page } from './docs-helpers.ts';
import { APACHE_TEXT, makeTree, pkg } from './helpers.ts';

const CORE = 'packages/core-engine';
const GUIDE = `${CORE}/docs/guide`;
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const FACTS: DocsFacts = {
  coreKeys: () => Promise.resolve(['mode', 'modules.tracker']),
  commands: () => Promise.resolve(['serve', 'knowledge refresh']),
  moduleKeys: (id) => Promise.resolve(id === 'markdown' ? ['markdown', 'markdown.retry.max'] : []),
  checkConfig: () => Promise.resolve([]),
};

const WITH_CODE = (items: readonly string[]): string => page({ extra: items.map((item) => `- \`${item}\``).join('\n') });

/** A repository with `core-engine`, the module `markdown` and the pages that the facts check reads. */
function repo(pages: Record<string, string>): Record<string, string> {
  return {
    'package.json': pkg({ name: 'root', workspaces: ['packages/*', 'packages/modules/*'] }),
    [`${CORE}/package.json`]: pkg({ name: '@x/core-engine', files: ['dist', 'docs'] }),
    [`${CORE}/LICENSE`]: APACHE_TEXT,
    'packages/modules/markdown/package.json': pkg({ name: '@x/markdown', files: ['dist', 'docs'] }),
    ...pages,
  };
}

const KEY_FINDING = /^[^ ]+ \([^)]+\): the (config key|command|module) /;

async function factFindings(files: Record<string, string>, t: Parameters<typeof makeTree>[0], tasks = ['T-39', 'T-42']): Promise<string[]> {
  const root = await makeTree(t, files);
  const findings = await checkDocs(root, { tasksDone: tasks, facts: FACTS });
  return findings.filter((finding) => KEY_FINDING.test(finding));
}

test('TC-2307 a config key of a module that configuration.md does not show is a finding with the key path', async (t) => {
  const path = 'packages/modules/markdown/docs/configuration.md';
  const missing = await factFindings(repo({ [path]: WITH_CODE(['markdown']) }), t);
  assert.deepEqual(missing, [`${path} (@x/markdown): the config key \`markdown.retry.max\` is not in code format on this page`]);
});

test('TC-2307 a config page that shows every key has no finding', async (t) => {
  const path = 'packages/modules/markdown/docs/configuration.md';
  assert.deepEqual(await factFindings(repo({ [path]: WITH_CODE(['markdown', 'markdown.retry.max']) }), t), []);
});

test('TC-2307 a key in plain text and not in code format does not count', async (t) => {
  const path = 'packages/modules/markdown/docs/configuration.md';
  const text = page({ extra: 'The `markdown` block has the key markdown.retry.max in plain text.' });
  assert.equal((await factFindings(repo({ [path]: text }), t)).length, 1);
});

test('TC-2307 every core key must be in guide/configuration.md', async (t) => {
  const path = `${GUIDE}/configuration.md`;
  assert.deepEqual(await factFindings(repo({ [path]: WITH_CODE(['mode']) }), t), [
    `${path} (@x/core-engine): the config key \`modules.tracker\` is not in code format on this page`,
  ]);
});

test('TC-2307 a command that cli-reference.md does not show is a finding, also a command in a code block counts', async (t) => {
  const path = `${GUIDE}/cli-reference.md`;
  const block = page({ extra: '```bash\nrailhand serve --setup\n```' });
  assert.deepEqual(await factFindings(repo({ [path]: block }), t), [
    `${path} (@x/core-engine): the command \`knowledge refresh\` is not in code format on this page`,
  ]);
  const spans = page({ extra: '`railhand serve` and `knowledge refresh <repo>`' });
  assert.deepEqual(await factFindings(repo({ [path]: spans }), t), []);
});

test('TC-2307 a command that only starts with the name of another command does not count', async (t) => {
  const path = `${GUIDE}/cli-reference.md`;
  const text = page({ extra: '`serve-all` and `knowledge refresh`' });
  assert.equal((await factFindings(repo({ [path]: text }), t)).length, 1);
});

test('TC-2307 architecture.md must link the overview.md of each module folder', async (t) => {
  const path = `${GUIDE}/architecture.md`;
  const finding = `${path} (@x/core-engine): the module \`markdown\` has no link to ../../../modules/markdown/docs/overview.md`;
  assert.deepEqual(await factFindings(repo({ [path]: page({ extra: 'The module markdown has no link.' }) }), t), [finding]);
  assert.deepEqual(await factFindings(repo({ [path]: page({ extra: '[other](../../../modules/other/docs/overview.md)' }) }), t), [finding]);
  const good = page({ extra: 'The module [`markdown`](../../../modules/markdown/docs/overview.md) reads files.' });
  assert.deepEqual(await factFindings(repo({ [path]: good }), t), []);
});

test('TC-2307 the facts are not read and no finding is made when the page or the task is missing', async (t) => {
  const root = await makeTree(t, repo({}));
  const failing: DocsFacts = {
    coreKeys: () => Promise.reject(new Error('must not be read')),
    commands: () => Promise.reject(new Error('must not be read')),
    moduleKeys: () => Promise.reject(new Error('must not be read')),
    checkConfig: () => Promise.reject(new Error('must not be read')),
  };
  const findings = await checkDocs(root, { tasksDone: ['T-42'], facts: failing });
  assert.deepEqual(findings.filter((finding) => KEY_FINDING.test(finding)), []);
  const later = await checkDocs(root, { tasksDone: ['T-39', 'T-42'], facts: failing });
  assert.deepEqual(later.filter((finding) => KEY_FINDING.test(finding)), []);
});

test('TC-2307 keyPaths lists blocks and keys of a schema, also inside arrays, records, unions and references', () => {
  const Item = z.strictObject({ id: z.string() });
  const schema = z.strictObject({
    retry: z.strictObject({ max: z.number(), delay: z.strictObject({ ms: z.number() }) }),
    hosts: z.array(Item),
    byName: z.record(z.string(), Item),
    either: z.union([z.strictObject({ a: z.string() }), z.strictObject({ b: z.string() })]),
    plain: z.string().optional(),
    first: Item,
    second: Item,
  });
  const json = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any', reused: 'ref' });
  assert.deepEqual(keyPaths(json), [
    'byName',
    'byName.id',
    'either',
    'either.a',
    'either.b',
    'first',
    'first.id',
    'hosts',
    'hosts.id',
    'plain',
    'retry',
    'retry.delay',
    'retry.delay.ms',
    'retry.max',
    'second',
    'second.id',
  ]);
});

test('TC-2307 keyPaths stops at a recursive reference', () => {
  const json = { $defs: { node: { type: 'object', properties: { child: { $ref: '#/$defs/node' } } } }, type: 'object', properties: { tree: { $ref: '#/$defs/node' } } };
  assert.deepEqual(keyPaths(json), ['tree', 'tree.child']);
});

test('TC-2307 the real facts: core keys, modules and the commands of railhand --help', async () => {
  const facts = loadDocsFacts(REPO_ROOT);
  const commands = await facts.commands();
  assert.ok(commands.includes('serve'));
  assert.ok(commands.includes('knowledge refresh'));
  assert.ok(commands.includes('best-practices update'));
  assert.ok((await facts.coreKeys()).includes('modules.tracker'));
  assert.ok((await facts.moduleKeys('slack-webhook')).includes('slackWebhook.webhooks'));
  assert.deepEqual(await facts.moduleKeys('desktop'), []);
});
