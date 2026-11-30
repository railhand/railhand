import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startChecks } from '../../src/plugins/start-checks.ts';
import { selectModules } from '../../src/plugins/selection.ts';
import { moduleManifest, NEEDS_JIRA, providerCode } from './helpers.ts';
import { AGENT, BASE_YAML, portModule, setup, TRACKER } from './start-helpers.ts';

async function errorsOf(t: Parameters<typeof setup>[0], plugins: Parameters<typeof setup>[1], yaml: string, mode: 'local' | 'service' = 'local') {
  const { config, registry } = await setup(t, plugins, yaml);
  return startChecks(config, registry, mode);
}

test('TC-220 a valid setup has no start error', async (t) => {
  assert.deepEqual(await errorsOf(t, [TRACKER, AGENT], BASE_YAML), []);
});

test('TC-220 an unknown module ID in modules', async (t) => {
  const errors = await errorsOf(t, [TRACKER, AGENT], BASE_YAML.replace('coverage: []', 'coverage: []\n  tracker: nope'));
  assert.equal(errors.length, 1);
  assert.equal(errors[0]?.code, 'unknown-module');
  assert.match(errors[0].message, /modules\.tracker names "nope"/);
});

test('TC-220 a missing config block of a selected module with required keys', async (t) => {
  const jira = portModule('jira-mod', [], { configKeys: ['jira'] });
  const withSchema = { ...jira, code: providerCode('jira-mod', { schema: NEEDS_JIRA }) };
  const yaml = BASE_YAML.replace('coverage: []', 'coverage: []\n  extensions: [jira-mod]');
  const errors = await errorsOf(t, [TRACKER, AGENT, withSchema], yaml);
  assert.equal(errors.length, 1);
  assert.equal(errors[0]?.code, 'missing-block');
  assert.match(errors[0].message, /"jira"/);
  const present = await errorsOf(t, [TRACKER, AGENT, withSchema], `${yaml}jira: { a: 1 }\n`);
  assert.deepEqual(present, []);
});

test('TC-220 a plugin with another coreApi major version', async (t) => {
  const old = { name: 'old-pack', manifest: { kind: 'content-pack', coreApi: 2 } };
  const errors = await errorsOf(t, [TRACKER, AGENT, old], BASE_YAML);
  assert.equal(errors.length, 1);
  assert.equal(errors[0]?.code, 'core-api');
  assert.equal(errors[0].package, 'old-pack');
});

test('TC-220 a module that does not list the current mode, and a module that is not allowed', async (t) => {
  const serviceOnly = portModule('markdown', [['IssueTracker', 'markdown']], { modes: ['service'] });
  const errors = await errorsOf(t, [serviceOnly, AGENT], BASE_YAML);
  assert.deepEqual(errors.map((error) => error.code), ['wrong-mode']);
  assert.match(errors[0]?.message ?? '', /mode local/);
  const allowed = BASE_YAML.replace('coverage: []', 'coverage: []\n  allowed: [markdown]');
  const notAllowed = await errorsOf(t, [TRACKER, AGENT], allowed);
  assert.deepEqual(notAllowed.map((error) => error.code), ['not-allowed']);
});

test('TC-220 a web block without the web-ui module, and web.auth without its plugin', async (t) => {
  const withWeb = `${BASE_YAML}web: { auth: none }\n`;
  const noModule = await errorsOf(t, [TRACKER, AGENT], withWeb);
  assert.ok(noModule.some((error) => error.code === 'web-without-module'));
  const ui = portModule('web-ui', [['WebUi', 'web-ui'], ['AuthProvider', 'none']], { configKeys: ['web'] });
  assert.deepEqual(await errorsOf(t, [TRACKER, AGENT, ui], withWeb), []);
  const oidc = await errorsOf(t, [TRACKER, AGENT, ui], `${BASE_YAML}web: { auth: oidc }\n`);
  assert.equal(oidc.length, 1);
  assert.match(oidc[0]?.message ?? '', /@railhand\/auth-oidc/);
  const odd = await errorsOf(t, [TRACKER, AGENT, ui], `${BASE_YAML}web: { auth: saml }\n`);
  assert.match(odd[0]?.message ?? '', /No installed plugin/);
});

test('TC-220 more than one agent module or tracker setup', async (t) => {
  const other = portModule('cursor-cli', [['AgentRunner', 'cursor-cli']]);
  const second = portModule('atlassian', [['IssueTracker', 'atlassian']]);
  const yaml = BASE_YAML.replace('coverage: []', 'coverage: []\n  extensions: [cursor-cli, atlassian]');
  const errors = await errorsOf(t, [TRACKER, AGENT, other, second], yaml);
  assert.deepEqual(errors.map((error) => error.code), ['too-many', 'too-many']);
  assert.match(errors[0]?.message ?? '', /agent module/);
});

test('TC-220 a tracker without the IssueTracker port, and user.name in local mode', async (t) => {
  const wrong = portModule('markdown', [['Notifier', 'markdown']]);
  assert.deepEqual((await errorsOf(t, [wrong, AGENT], BASE_YAML)).map((error) => error.code), ['wrong-port']);
  const noUser = await errorsOf(t, [TRACKER, AGENT], BASE_YAML.replace('user: { name: jdoe }', 'mode: service'), 'local');
  assert.deepEqual(noUser.map((error) => error.code), ['user-name']);
  assert.deepEqual(await errorsOf(t, [TRACKER, AGENT], BASE_YAML.replace('user: { name: jdoe }', ''), 'service'), []);
});

test('TC-220 selection finds notifiers, coverage readers, best practices and code hosts by module or adapter ID', async (t) => {
  const notifier = portModule('slack-webhook', [['Notifier', 'slack-webhook']]);
  const coverage = portModule('coverage-jacoco', [['CoverageReader', 'jacoco']]);
  const library = portModule('best-practices-library', [['BestPracticesProvider', 'library']]);
  const github = portModule('github', [['CodeHost', 'github']]);
  const yaml = [
    'modules: { notifiers: [console, slack-webhook], coverage: [jacoco], bestPractices: library }',
    'user: { name: j }',
    'codeHosts:',
    '  - { id: p, type: github, apiUrl: "https://api.github.com", auth: { tokenEnv: GH_TOKEN } }',
  ].join('\n');
  const { config, registry } = await setup(t, [TRACKER, AGENT, notifier, coverage, library, github], yaml);
  const ids = selectModules(config, registry).modules.map((plugin) => plugin.manifest.id).sort();
  assert.deepEqual(ids, ['best-practices-library', 'claude-code', 'coverage-jacoco', 'github', 'markdown', 'slack-webhook']);
  assert.deepEqual(selectModules(config, registry).errors, []);
  assert.equal(moduleManifest('x').kind, 'module');
});
