import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { CoreConfigSchema, type CoreConfig } from '../../src/config/core-schema.ts';
import { loadConfig, loadCoreStage } from '../../src/config/load.ts';
import { formatConfigErrors, type ConfigError, type LoadedConfig, type Result } from '../../src/config/types.ts';
import { input, withFile } from './helpers.ts';

function value(result: Result<LoadedConfig, ConfigError[]>): LoadedConfig {
  assert.ok(result.ok, result.ok ? '' : formatConfigErrors(result.error));
  return result.value;
}

function errors(result: Result<LoadedConfig, ConfigError[]>): ConfigError[] {
  assert.ok(!result.ok, 'the load should have failed');
  return result.error;
}

function sourceOf(loaded: LoadedConfig, path: string): string | undefined {
  return loaded.lines.find((line) => line.path === path)?.source;
}

test('TC-201 no file and no RAILHAND_CONFIG gives the defaults and mode local', () => {
  const loaded = value(loadConfig(input()));
  assert.equal(loaded.config.mode, 'local');
  assert.equal(loaded.config.limits.maxFixRounds, 3);
  assert.equal(loaded.config.workDir, '/home/j/.railhand/work');
  assert.equal(sourceOf(loaded, 'mode'), 'default');
  assert.deepEqual(loaded.configFiles, []);
});

test('TC-201 the default file is read when it exists', () => {
  const files = { '/home/j/.railhand/config.yaml': 'killSwitch: true\n' };
  const loaded = value(loadConfig(input(files)));
  assert.equal(loaded.config.killSwitch, true);
  assert.equal(sourceOf(loaded, 'killSwitch'), 'file:/home/j/.railhand/config.yaml');
});

test('TC-201 --config wins over RAILHAND_CONFIG and a missing named file is an error', () => {
  const files = { '/a.yaml': 'extraContext: a\n', '/b.yaml': 'extraContext: b\n' };
  const loaded = value(loadConfig(input(files, { RAILHAND_CONFIG: '/b.yaml' }, { args: ['--config', '/a.yaml'] })));
  assert.equal(loaded.config.extraContext, 'a');
  const equals = value(loadConfig(input(files, {}, { args: ['--config=/b.yaml'] })));
  assert.equal(equals.config.extraContext, 'b');
  const missing = errors(loadConfig(input({}, { RAILHAND_CONFIG: '/none.yaml' })));
  assert.match(missing[0]?.message ?? '', /not found/);
  assert.match(missing[0]?.path ?? '', /none\.yaml/);
});

test('TC-201 --mode is an argument and wins over the file', () => {
  const loaded = value(loadConfig(withFile('mode: service\n', {}, { args: ['--mode', 'github-actions'] })));
  assert.equal(loaded.config.mode, 'github-actions');
  assert.equal(sourceOf(loaded, 'mode'), 'argument');
});

test('TC-201 a file that is not a map or not valid YAML is an error', () => {
  assert.match(errors(loadConfig(withFile('- a\n- b\n')))[0]?.message ?? '', /map/);
  assert.match(errors(loadConfig(withFile('a: [1\n')))[0]?.message ?? '', /YAML/);
  assert.equal(value(loadConfig(withFile(''))).config.mode, 'local');
});

test('TC-202 the environment wins over the file and the source says so', () => {
  const yaml = 'limits:\n  maxFixRounds: 4\n';
  const loaded = value(loadConfig(withFile(yaml, { RAILHAND__LIMITS__MAX_FIX_ROUNDS: '2' })));
  assert.equal(loaded.config.limits.maxFixRounds, 2);
  assert.equal(sourceOf(loaded, 'limits.maxFixRounds'), 'env:RAILHAND__LIMITS__MAX_FIX_ROUNDS');
  assert.equal(sourceOf(loaded, 'limits.maxRestarts'), 'default');
});

test('TC-203 ~ and / in path values become the paths of the system', () => {
  const win = value(loadConfig(withFile('workDir: ~/w/x\n', {}, { platform: 'win32', home: 'C:\\Users\\j' })));
  assert.equal(win.config.workDir, 'C:\\Users\\j\\w\\x');
  const roots = value(loadConfig(withFile('repositories:\n  roots: [~/projects/]\n')));
  assert.deepEqual(roots.config.repositories.roots, ['/home/j/projects/']);
});

test('TC-204 an unknown key stops the start and names the key path and the file', () => {
  const result = loadConfig(withFile('limits:\n  maxFixRound: 3\n'));
  const [error] = errors(result);
  assert.equal(error?.path, 'limits.maxFixRound');
  assert.equal(error.source, 'file:/c.yaml');
  assert.match(formatConfigErrors(errors(result)), /limits\.maxFixRound.*file:\/c\.yaml/);
});

test('TC-204 a wrong type names the key path', () => {
  const [error] = errors(loadConfig(withFile('limits:\n  maxFixRounds: many\n')));
  assert.equal(error?.path, 'limits.maxFixRounds');
  assert.equal(error.step, 4);
});

test('TC-204 the TypeScript type of the core config comes from the schema', () => {
  const sample: CoreConfig = CoreConfigSchema.parse({});
  const same: z.infer<typeof CoreConfigSchema> = sample;
  assert.equal(same.mode, 'local');
});

test('TC-205 a module block of a module that is not installed fails in step 9, step 4 passes', () => {
  const yaml = 'markdown:\n  dir: ~/m\n';
  const stage = loadCoreStage(withFile(yaml));
  assert.ok(stage.ok);
  const [error] = errors(loadConfig(withFile(yaml)));
  assert.equal(error?.step, 9);
  assert.match(error.message, /unknown key markdown/);
});

test('TC-205 with the module installed the block is checked, its defaults are set and its paths expanded', () => {
  const blocks = { markdown: z.strictObject({ dir: z.string().default('~/railhand'), pollSeconds: z.number().default(60) }) };
  const loaded = value(loadConfig(withFile('markdown:\n  dir: ~/m\n', {}, { modules: { blocks } })));
  assert.deepEqual(loaded.config.markdown, { dir: '/home/j/m', pollSeconds: 60 });
  const bad = errors(loadConfig(withFile('markdown:\n  pollSeconds: x\n', {}, { modules: { blocks } })));
  assert.equal(bad[0]?.path, 'markdown.pollSeconds');
});

test('TC-206 a secret value in a key that ends with Env is refused', () => {
  const yaml = 'codeHosts:\n  - id: p\n    type: github\n    apiUrl: https://api.github.com\n    auth: { tokenEnv: ghp_abc }\n';
  const [error] = errors(loadConfig(withFile(yaml)));
  assert.equal(error?.path, 'codeHosts[0].auth.tokenEnv');
  assert.match(error.message, /variable name/);
});

test('TC-206 a module block key that ends with Env is checked too, and good code hosts pass', () => {
  const blocks = { jira: z.strictObject({ tokenEnv: z.string() }) };
  const [error] = errors(loadConfig(withFile('jira:\n  tokenEnv: ghp_x\n', {}, { modules: { blocks } })));
  assert.equal(error?.path, 'jira.tokenEnv');
  const good = 'codeHosts:\n  - id: p\n    type: github\n    apiUrl: https://api.github.com\n    auth: { appIdEnv: APP_ID, privateKeyEnv: APP_KEY }\n';
  assert.equal(value(loadConfig(withFile(good))).config.codeHosts[0]?.botReviewer, 'none');
  const both = good.replace('auth: {', 'auth: { tokenEnv: T,');
  assert.match(errors(loadConfig(withFile(both)))[0]?.message ?? '', /not both/);
  const none = good.replace('{ appIdEnv: APP_ID, privateKeyEnv: APP_KEY }', '{ appIdEnv: APP_ID }');
  assert.match(errors(loadConfig(withFile(none)))[0]?.message ?? '', /needs tokenEnv/);
});

test('TC-207 a role model comes from the environment', () => {
  const modules = { roleIds: ['quality-engineer'] };
  const loaded = value(loadConfig(input({}, { RAILHAND__ROLES__QUALITY_ENGINEER__MODEL: 'm2' }, { modules })));
  assert.equal(loaded.config.roles['quality-engineer']?.model, 'm2');
  assert.deepEqual(loaded.config.roles['quality-engineer'].skills, []);
});

test('TC-231 the effort and the model of all roles come from the agent block, and a role can have its own effort from a file or from the environment', () => {
  const modules = { roleIds: ['developer', 'quality-engineer'] };
  const fromFile = value(loadConfig(withFile('agent:\n  effort: medium\n  model: m1\nroles:\n  developer:\n    effort: high\n', {}, { modules })));
  assert.equal(fromFile.config.agent.effort, 'medium');
  assert.equal(fromFile.config.agent.model, 'm1');
  assert.equal(fromFile.config.roles.developer?.effort, 'high');
  const fromEnv = value(loadConfig(input({}, { RAILHAND__AGENT__EFFORT: 'low', RAILHAND__ROLES__QUALITY_ENGINEER__EFFORT: 'default' }, { modules })));
  assert.equal(fromEnv.config.agent.effort, 'low');
  assert.equal(fromEnv.config.roles['quality-engineer']?.effort, 'default');
  const none = value(loadConfig(input({}, {}, { modules })));
  assert.equal(none.config.agent.effort, '');
  assert.equal(none.config.agent.model, '');
});

test('TC-207 a role that the registry does not know is an error', () => {
  const yaml = 'roles:\n  nobody:\n    model: x\n';
  const [error] = errors(loadConfig(withFile(yaml, {}, { modules: { roleIds: ['developer'] } })));
  assert.equal(error?.path, 'roles.nobody');
  assert.match(error.message, /unknown role/);
});

test('TC-208 an environment value is parsed as YAML', () => {
  const loaded = value(loadConfig(input({}, { RAILHAND__MODULES__NOTIFIERS: '[desktop, slack-webhook]', RAILHAND__KILL_SWITCH: 'true' })));
  assert.deepEqual(loaded.config.modules.notifiers, ['desktop', 'slack-webhook']);
  assert.equal(loaded.config.killSwitch, true);
  const bad = errors(loadConfig(input({}, { RAILHAND__LIMITS__MAX_FIX_ROUNDS: 'x' })));
  assert.equal(bad[0]?.path, 'limits.maxFixRounds');
  assert.equal(bad[0].source, 'env:RAILHAND__LIMITS__MAX_FIX_ROUNDS');
});

test('TC-209 an unknown environment variable stops the start and is named', () => {
  const [error] = errors(loadConfig(input({}, { RAILHAND__LIMITS__NOPE: '1' })));
  assert.equal(error?.path, 'RAILHAND__LIMITS__NOPE');
  assert.equal(error.step, 3);
  const [late] = errors(loadConfig(input({}, { RAILHAND__MARKDOWN__DIR: 'x' })));
  assert.equal(late?.path, 'RAILHAND__MARKDOWN__DIR');
  assert.equal(late.step, 8);
});

test('TC-210 an empty environment variable is not set', () => {
  const loaded = value(loadConfig(withFile('killSwitch: true\n', { RAILHAND__KILL_SWITCH: '' })));
  assert.equal(loaded.config.killSwitch, true);
});

test('TC-211 a free map is merged key by key with the file, a list replaces', () => {
  const yaml = 'repositories:\n  catalog: { a: "public:o/x" }\n  roots: [/r1]\n';
  const env = { RAILHAND__REPOSITORIES__CATALOG: '{b: "public:o/y"}', RAILHAND__REPOSITORIES__ROOTS: '[/r2]' };
  const loaded = value(loadConfig(withFile(yaml, env)));
  assert.deepEqual(loaded.config.repositories.catalog, { a: 'public:o/x', b: 'public:o/y' });
  assert.deepEqual(loaded.config.repositories.roots, ['/r2']);
});

test('TC-212 the prefix is compared without case on Windows only', () => {
  const env = { railhand__kill_switch: 'true' };
  assert.equal(value(loadConfig(input({}, env, { platform: 'win32', home: 'C:\\h' }))).config.killSwitch, true);
  assert.equal(value(loadConfig(input({}, env))).config.killSwitch, false);
});

test('TC-213 a child map is merged with the parent map and a child list replaces the parent list', () => {
  const files = {
    '/parent.yaml': 'modules:\n  notifiers: [a, b]\nlimits:\n  maxFixRounds: 2\n',
    '/c.yaml': 'extends: parent.yaml\nmodules:\n  notifiers: [c]\nlimits:\n  maxRestarts: 1\n',
  };
  const loaded = value(loadConfig(input(files, { RAILHAND_CONFIG: '/c.yaml' })));
  assert.deepEqual(loaded.config.modules.notifiers, ['c']);
  assert.equal(loaded.config.limits.maxFixRounds, 2);
  assert.equal(loaded.config.limits.maxRestarts, 1);
  assert.equal(sourceOf(loaded, 'limits.maxFixRounds'), 'file:/parent.yaml');
  assert.deepEqual(loaded.configFiles, ['/c.yaml', '/parent.yaml']);
});

test('TC-214 a cycle of extends lists the files of the cycle', () => {
  const files = { '/c.yaml': 'extends: /b.yaml\n', '/b.yaml': 'extends: /c.yaml\n' };
  const [error] = errors(loadConfig(input(files, { RAILHAND_CONFIG: '/c.yaml' })));
  assert.match(error?.message ?? '', /cycle/);
  assert.match(error?.message ?? '', /c\.yaml/);
  assert.match(error?.message ?? '', /b\.yaml/);
});

test('TC-214 a missing parent file is an error', () => {
  const [error] = errors(loadConfig(withFile('extends: nope.yaml\n')));
  assert.match(error?.message ?? '', /not found/);
});

test('TC-215 a preset ID resolves to a file of a content pack, below the file values', () => {
  const files = {
    '/c.yaml': 'extends: team\nlimits:\n  maxRestarts: 1\n',
    '/pack/presets/team.yaml': 'limits:\n  maxFixRounds: 5\n  maxRestarts: 9\nextraContext: from team\n',
  };
  const modules = { presets: { team: '/pack/presets/team.yaml' } };
  const loaded = value(loadConfig(input(files, { RAILHAND_CONFIG: '/c.yaml' }, { modules })));
  assert.equal(loaded.config.limits.maxFixRounds, 5);
  assert.equal(loaded.config.limits.maxRestarts, 1);
  assert.equal(loaded.config.extraContext, 'from team');
  assert.equal(sourceOf(loaded, 'extraContext'), 'file:/pack/presets/team.yaml');
});

test('TC-215 an unknown preset ID, and a preset that sets modules or plugins.dir, are errors', () => {
  assert.match(errors(loadConfig(withFile('extends: team\n')))[0]?.message ?? '', /unknown preset team/);
  const files = { '/c.yaml': 'extends: team\n', '/p.yaml': 'modules:\n  agent: x\n' };
  const modules = { presets: { team: '/p.yaml' } };
  const [error] = errors(loadConfig(input(files, { RAILHAND_CONFIG: '/c.yaml' }, { modules })));
  assert.match(error?.message ?? '', /cannot set modules/);
  const dirFiles = { '/c.yaml': 'extends: team\n', '/p.yaml': 'plugins:\n  dir: /x\n' };
  const [dirError] = errors(loadConfig(input(dirFiles, { RAILHAND_CONFIG: '/c.yaml' }, { modules })));
  assert.match(dirError?.message ?? '', /cannot set plugins\.dir/);
});

test('TC-288 extends takes a path relative to the file that names it, and an empty map of the child replaces the map of the parent', () => {
  for (const reference of ['base.yml', './base.yml', '../etc/base.yml']) {
    const files = {
      '/etc/c.yaml': `extends: ${reference}\nrepositories:\n  catalog: {}\n`,
      '/etc/base.yml': 'repositories:\n  catalog: { api: "github:yourcompany/api" }\nextraContext: from base\n',
    };
    const loaded = value(loadConfig(input(files, { RAILHAND_CONFIG: '/etc/c.yaml' })));
    assert.equal(loaded.config.extraContext, 'from base', reference);
    assert.deepEqual(loaded.config.repositories.catalog, {}, reference);
  }
});

test('TC-253 a preset ID cannot add localModel in github-actions, because the core rules run again after the merge', () => {
  const files = { '/c.yaml': 'extends: team\nmode: github-actions\n', '/p.yaml': 'localModel: { provider: splash }\n' };
  const modules = { presets: { team: '/p.yaml' } };
  const [error] = errors(loadConfig(input(files, { RAILHAND_CONFIG: '/c.yaml' }, { modules })));
  assert.equal(error?.path, 'localModel');
  assert.match(error.message, /localModel is not allowed in mode github-actions/);
});

test('TC-201 a default config file that cannot be read is a config error, not an exception', () => {
  const files = {
    read(): string {
      throw new Error('EACCES: permission denied');
    },
  };
  const [error] = errors(loadConfig(input({}, {}, { files })));
  assert.equal(error?.step, 2);
  assert.match(error.message, /EACCES/);
  assert.match(error.path, /config\.yaml$/);
});

test('TC-214 the cycle message has a space after the colon', () => {
  const [error] = errors(loadConfig(input({ '/a.yaml': 'extends: /b.yaml\n', '/b.yaml': 'extends: /a.yaml\n' }, { RAILHAND_CONFIG: '/a.yaml' })));
  assert.match(error?.message ?? '', /^extends cycle: \/a\.yaml -> \/b\.yaml/);
});

const HOST = 'codeHosts:\n  - id: p\n    type: github\n    apiUrl: https://api.github.com\n';

test('TC-206 an installationId must be a positive integer, so core and the github module agree', () => {
  const bad = errors(loadConfig(withFile(`${HOST}    auth: { appIdEnv: APP_ID, privateKeyEnv: APP_KEY, installationId: "123" }\n`)));
  assert.equal(bad[0]?.path, 'codeHosts[0].auth.installationId');
  const good = value(loadConfig(withFile(`${HOST}    auth: { appIdEnv: APP_ID, privateKeyEnv: APP_KEY, installationId: 123 }\n`)));
  assert.equal(good.config.codeHosts[0]?.auth.installationId, 123);
});

test('TC-206 a code host URL with user info is refused', () => {
  const yaml = 'codeHosts:\n  - id: p\n    type: github\n    apiUrl: https://user:secret@api.github.com\n    auth: { tokenEnv: GH_TOKEN }\n';
  const [error] = errors(loadConfig(withFile(yaml)));
  assert.equal(error?.path, 'codeHosts[0].apiUrl');
  assert.doesNotMatch(error.message, /secret/);
});

test('TC-206 agent.buildCredentials holds names of variables, not values', () => {
  const [error] = errors(loadConfig(withFile('agent:\n  buildCredentials: [ghp_abcdef123456]\n')));
  assert.equal(error?.path, 'agent.buildCredentials[0]');
  assert.match(error.message, /variable name/);
  assert.deepEqual(value(loadConfig(withFile('agent:\n  buildCredentials: [NEXUS_TOKEN]\n'))).config.agent.buildCredentials, ['NEXUS_TOKEN']);
});

test('TC-206 agent.buildCredentials accepts a Gradle project property name with lower case letters', () => {
  const yaml = 'agent:\n  buildCredentials: [NEXUS_TOKEN, ORG_GRADLE_PROJECT_artifactorycloud_user, ORG_GRADLE_PROJECT_artifactorycloud_password]\n';
  assert.deepEqual(value(loadConfig(withFile(yaml))).config.agent.buildCredentials, ['NEXUS_TOKEN', 'ORG_GRADLE_PROJECT_artifactorycloud_user', 'ORG_GRADLE_PROJECT_artifactorycloud_password']);
});

test('TC-206 agent.buildCredentials refuses a mixed case name without the Gradle prefix and a bad character after it', () => {
  for (const name of ['ghp_AbC123', 'artifactorycloud_user', 'org_gradle_project_x', 'ORG_GRADLE_PROJECT_a-b', 'ORG_GRADLE_PROJECT_a b']) {
    const [error] = errors(loadConfig(withFile(`agent:\n  buildCredentials: ["${name}"]\n`)));
    assert.equal(error?.path, 'agent.buildCredentials[0]', name);
    assert.match(error.message, /variable name/);
    assert.doesNotMatch(error.message, new RegExp(name.slice(0, 8)));
  }
});

test('TC-206 a Env key still refuses a mixed case token and the Gradle name, only buildCredentials takes the Gradle name', () => {
  for (const name of ['ghp_AbC123', 'ORG_GRADLE_PROJECT_artifactorycloud_user']) {
    const yaml = `codeHosts:\n  - id: p\n    type: github\n    apiUrl: https://api.github.com\n    auth: { tokenEnv: ${name} }\n`;
    const found = errors(loadConfig(withFile(yaml))).find((error) => error.path === 'codeHosts[0].auth.tokenEnv');
    assert.match(found?.message ?? '', /variable name/, name);
    assert.doesNotMatch(found?.message ?? '', /AbC123|artifactorycloud/);
  }
});

test('TC-229 the git e-mail and the Jira e-mail come from two variables and are never copied into each other', () => {
  const blocks = { atlassian: z.strictObject({ userEmail: z.string().optional() }).prefault({}) };
  const env = { RAILHAND__USER__NAME: 'jdoe', RAILHAND__USER__EMAIL: 'git@yourcompany.example', RAILHAND__ATLASSIAN__USER_EMAIL: 'jane@yourcompany.example' };
  const both = value(loadConfig(input({}, env, { modules: { blocks } })));
  assert.equal(both.config.user.email, 'git@yourcompany.example');
  assert.equal((both.config as Record<string, unknown> & { atlassian?: { userEmail?: string } }).atlassian?.userEmail, 'jane@yourcompany.example');
  assert.equal(sourceOf(both, 'user.email'), 'env:RAILHAND__USER__EMAIL');
  const gitOnly = value(loadConfig(input({}, { RAILHAND__USER__EMAIL: 'git@yourcompany.example' }, { modules: { blocks } })));
  assert.equal((gitOnly.config as Record<string, unknown> & { atlassian?: { userEmail?: string } }).atlassian?.userEmail, undefined);
});

test('the loaded config names the path of the main file, also when the default file does not exist', () => {
  assert.equal(value(loadConfig(input({ '/c.yaml': 'user: { name: j }\n' }, { RAILHAND_CONFIG: '/c.yaml' }))).configPath, '/c.yaml');
  assert.equal(value(loadConfig(input({ '/a.yaml': 'user: { name: j }\n' }, {}, { args: ['--config', '/a.yaml'] }))).configPath, '/a.yaml');
  assert.equal(value(loadConfig(input())).configPath, '/home/j/.railhand/config.yaml');
});

test('TC-277 cleanup is on by default with no waiting days, and a variable can set the days', () => {
  assert.deepEqual(value(loadConfig(input())).config.cleanup, { enabled: true, afterDays: 0 });
  assert.deepEqual(value(loadConfig(input({}, { RAILHAND__CLEANUP__AFTER_DAYS: '7' }))).config.cleanup, { enabled: true, afterDays: 7 });
  assert.match(errors(loadConfig(withFile('cleanup: { afterDays: -1 }\n')))[0]?.path ?? '', /cleanup\.afterDays/);
});

test('TC-289 agent.loadUserSettings is off by default, and a file or the environment can set it', () => {
  assert.equal(value(loadConfig(input())).config.agent.loadUserSettings, false);
  assert.equal(value(loadConfig(withFile('agent:\n  loadUserSettings: true\n'))).config.agent.loadUserSettings, true);
  assert.equal(value(loadConfig(input({}, { RAILHAND__AGENT__LOAD_USER_SETTINGS: 'true' }))).config.agent.loadUserSettings, true);
  const [error] = errors(loadConfig(withFile('agent:\n  loadUserSettings: please\n')));
  assert.equal(error?.path, 'agent.loadUserSettings');
});
