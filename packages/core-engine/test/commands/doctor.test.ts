import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testModuleContext } from '@railhand/core-testkit';
import { compareVersions, doctorCommand } from '../../src/commands/doctor.ts';
import { pluginListCommand } from '../../src/commands/plugin-list.ts';
import type { ExecFn } from '../../src/plugins/add.ts';
import { startChecks } from '../../src/plugins/start-checks.ts';
import { startModules } from '../../src/plugins/start-modules.ts';
import { moduleManifest, type FakePlugin } from '../plugins/helpers.ts';
import { CONFIG, output, prepare } from './helpers.ts';

function toolExec(versions: { git?: string; gitleaks?: string }): ExecFn {
  return (command) => {
    const text = command === 'git' ? versions.git : versions.gitleaks;
    if (text === undefined) return Promise.reject(new Error(`spawn ${command} ENOENT`));
    const stdout = command === 'git' ? `git version ${text}\n` : `${text}\n`;
    return Promise.resolve({ exitCode: 0, stdout, stderr: '', timedOut: false });
  };
}

async function runDoctor(t: Parameters<typeof prepare>[0], versions: { git?: string; gitleaks?: string }) {
  const { prepared } = await prepare(t, CONFIG);
  const { loaded, registry } = prepared;
  const modules = await startModules({ config: loaded.config, registry, command: 'doctor', platform: 'linux', createContext: (id) => testModuleContext({ moduleId: id }) });
  const out = output();
  const code = await doctorCommand({ prepared, exec: toolExec(versions), startErrors: startChecks(loaded.config, registry, 'local'), modules, env: {} }, out);
  return { code, text: out.lines.join('\n') };
}

test('TC-225 doctor exits 1 and names the minimum when gitleaks is older than 8.19', async (t) => {
  const { code, text } = await runDoctor(t, { git: '2.45.1', gitleaks: '8.18.0' });
  assert.equal(code, 1);
  assert.match(text, /gitleaks: 8\.18\.0 is too old\. The minimum is 8\.19/);
  assert.match(text, /git: 2\.45\.1/);
});

test('TC-225 doctor exits 1 when gitleaks or git is missing', async (t) => {
  const noLeaks = await runDoctor(t, { git: '2.45.1' });
  assert.equal(noLeaks.code, 1);
  assert.match(noLeaks.text, /gitleaks: MISSING/);
  const noGit = await runDoctor(t, { gitleaks: '8.19.2' });
  assert.equal(noGit.code, 1);
  assert.match(noGit.text, /git: MISSING/);
});

test('TC-225 doctor lists plugins with hash, zod version and module checks, and start problems', async (t) => {
  const { code, text } = await runDoctor(t, { git: '2.45.1', gitleaks: '8.19.2' });
  assert.equal(code, 1, 'the module is no agent, so a start problem is printed');
  assert.match(text, /@railhand\/markdown 1\.0\.0 \(module markdown, plugins-dir\)/);
  assert.match(text, /sha256: [0-9a-f]{64}/);
  assert.match(text, /zod: 4\./);
  assert.match(text, /markdown: ok \(fine\)/);
  assert.match(text, /warning: a warning/);
  assert.match(text, /gitleaks: 8\.19\.2/);
  assert.match(text, /Start problem: modules\.agent is "markdown"/);
});

test('TC-225 doctor exits 0 when tools, checks and start rules are fine', async (t) => {
  const { prepared } = await prepare(t, CONFIG);
  const out = output();
  const modules = await startModules({ config: prepared.loaded.config, registry: prepared.registry, command: 'doctor', platform: 'linux', createContext: (id) => testModuleContext({ moduleId: id }) });
  const code = await doctorCommand({ prepared, exec: toolExec({ git: '2.45.1', gitleaks: '8.20.0' }), startErrors: [], modules, env: {} }, out);
  assert.equal(code, 0);
});

test('TC-225 plugin list prints version, hash, contributions and replacements', async (t) => {
  const { prepared } = await prepare(t, CONFIG);
  const out = output();
  assert.equal(pluginListCommand(prepared.registry, out), 0);
  const text = out.lines.join('\n');
  assert.match(text, /team-pack 1\.0\.0 \(content-pack, plugins-dir\)/);
  assert.match(text, /adapters: IssueTracker:markdown/);
  assert.match(text, /commands: hello/);
});

test('TC-225 compareVersions compares numbers part by part', () => {
  assert.ok(compareVersions('8.18.0', '8.19') < 0);
  assert.equal(compareVersions('8.19.0', '8.19'), 0);
  assert.ok(compareVersions('8.19.1', '8.19') > 0);
  assert.ok(compareVersions('10.0', '9.9') > 0);
});

async function runWith(t: Parameters<typeof prepare>[0], exec: ExecFn): Promise<string> {
  // The config has a full git author, so `doctor` makes no `git config` call and the tests count only the tool calls.
  const { prepared } = await prepare(t, CONFIG.replace('user: { name: jdoe }', 'user: { name: jdoe, email: git@yourcompany.example }'));
  const modules = await startModules({ config: prepared.loaded.config, registry: prepared.registry, command: 'doctor', platform: 'linux', createContext: (id) => testModuleContext({ moduleId: id }) });
  const out = output();
  await doctorCommand({ prepared, exec, startErrors: [], modules, env: {} }, out);
  return out.lines.join('\n');
}

test('doctor gives each tool a time limit and prints the reason when a tool does not answer', async (t) => {
  const limits: (number | undefined)[] = [];
  const text = await runWith(t, (command, _args, options) => {
    limits.push(options?.timeoutMs);
    if (command === 'git') return Promise.resolve({ exitCode: -1, stdout: '', stderr: '', timedOut: true });
    return Promise.reject(new Error('Cannot start gitleaks: permission denied'));
  });
  assert.deepEqual(limits, [10_000, 10_000]);
  assert.match(text, /git: .*time limit/);
  assert.match(text, /gitleaks: .*permission denied/);
  assert.doesNotMatch(text, /MISSING/);
});

test('doctor points a missing gitleaks to its release page, not to a script of this repository', async (t) => {
  const text = await runWith(t, (command) => (command === 'git' ? Promise.resolve({ exitCode: 0, stdout: 'git version 2.45.1', stderr: '', timedOut: false }) : Promise.reject(new Error('Cannot start gitleaks: not found on PATH'))));
  assert.match(text, /gitleaks: MISSING.*github\.com\/gitleaks\/gitleaks\/releases/);
  assert.doesNotMatch(text, /npm run/);
});

async function notifierLines(t: Parameters<typeof prepare>[0], yaml: string) {
  const { prepared } = await prepare(t, yaml);
  const { loaded, registry } = prepared;
  const modules = await startModules({ config: loaded.config, registry, command: 'doctor', platform: 'linux', createContext: (id) => testModuleContext({ moduleId: id }) });
  const out = output();
  const code = await doctorCommand({ prepared, exec: toolExec({ git: '2.45.1', gitleaks: '8.20.0' }), startErrors: [], modules, env: {} }, out);
  return { code, lines: out.lines };
}

test('TC-227 doctor prints the notifiers that are on and adds the one of the tracker', async (t) => {
  const markdown = await notifierLines(t, CONFIG);
  assert.ok(markdown.lines.includes('Notifiers: console, markdown-attention'));
  assert.equal(markdown.lines.some((line) => line.includes('no notifier')), false);
  const named = await notifierLines(t, CONFIG.replace('modules: {', 'modules: { notifiers: [desktop],'));
  assert.ok(named.lines.includes('Notifiers: console, desktop, markdown-attention'));
  assert.equal(named.code, markdown.code);
});

test('TC-227 doctor warns when only console is on and keeps the exit code', async (t) => {
  const quiet = await notifierLines(t, CONFIG.replace('modules: {', 'modules: { tracker: other,'));
  assert.ok(quiet.lines.includes('Notifiers: console'));
  const warning = quiet.lines.find((line) => line.startsWith('warning: '));
  assert.match(warning ?? '', /No notifier except console is on\. Nobody is told about a question, a spec to review or a blocked story\. Name one in modules\.notifiers\./);
  const normal = await notifierLines(t, CONFIG);
  assert.equal(quiet.code, normal.code);
});

test('TC-227 doctor prints console once when modules.notifiers names it, and still warns when it is the only one', async (t) => {
  const named = await notifierLines(t, CONFIG.replace('modules: {', 'modules: { notifiers: [console],'));
  assert.ok(named.lines.includes('Notifiers: console, markdown-attention'));
  const quiet = await notifierLines(t, CONFIG.replace('modules: {', 'modules: { tracker: other, notifiers: [console],'));
  assert.ok(quiet.lines.includes('Notifiers: console'));
  assert.ok(quiet.lines.some((line) => line.startsWith('warning: No notifier except console is on.')));
});

/** An exec fake: `git --version`, `gitleaks version` and `git config user.name|user.email` with the given global identity. */
function identityExec(identity: { name?: string; email?: string }): ExecFn {
  return (command, args) => {
    if (command === 'git' && args[0] === 'config') {
      const value = args.at(-1) === 'user.name' ? identity.name : identity.email;
      return Promise.resolve({ exitCode: value === undefined ? 1 : 0, stdout: value === undefined ? '' : `${value}\n`, stderr: '', timedOut: false });
    }
    return toolExec({ git: '2.45.1', gitleaks: '8.20.0' })(command, args, { env: {}, timeoutMs: 1 });
  };
}

async function authorLines(t: Parameters<typeof prepare>[0], yaml: string, identity: { name?: string; email?: string }) {
  const { prepared } = await prepare(t, yaml);
  const { loaded, registry } = prepared;
  const modules = await startModules({ config: loaded.config, registry, command: 'doctor', platform: 'linux', createContext: (id) => testModuleContext({ moduleId: id }) });
  const out = output();
  const code = await doctorCommand({ prepared, exec: identityExec(identity), startErrors: [], modules, env: {} }, out);
  return { code, lines: out.lines };
}

const BOTH = CONFIG.replace('user: { name: jdoe }', 'user: { name: jdoe, email: git@yourcompany.example }');

test('TC-230 doctor says that the git author comes from the config, and prints no value of it', async (t) => {
  const { lines } = await authorLines(t, BOTH, {});
  assert.ok(lines.includes('Git author: user.name and user.email of the config'));
  assert.equal(lines.some((line) => line.includes('Author identity unknown')), false);
  assert.equal(lines.some((line) => line.includes('git@yourcompany.example')), false);
});

test('TC-230 doctor says that the git author comes from the git config when the config has none', async (t) => {
  const { lines } = await authorLines(t, CONFIG, { name: 'Jane Doe', email: 'jane@yourcompany.example' });
  assert.ok(lines.includes('Git author: the git config of this machine'));
  assert.equal(lines.some((line) => line.includes('Jane Doe') || line.includes('jane@yourcompany.example')), false);
});

test('TC-230 doctor warns when neither the config nor git has a full identity, and keeps the exit code', async (t) => {
  const ok = await authorLines(t, BOTH, {});
  const none = await authorLines(t, CONFIG, {});
  const half = await authorLines(t, CONFIG, { name: 'Jane Doe' });
  for (const result of [none, half]) {
    const warning = result.lines.find((line) => line.startsWith('warning: ') && line.includes('Author identity unknown'));
    assert.match(warning ?? '', /user\.name and user\.email .* first commit fails with Author identity unknown/);
    assert.equal(result.code, ok.code);
  }
  assert.equal(none.lines.some((line) => line.startsWith('Git author:')), false);
});

/** A module with the block `key`. `adapters` is the source of the adapters that `create` gives for its config. */
function loginModule(id: string, key: string, provides: string, adapters: string): FakePlugin {
  const code = `import { z } from 'zod';
export default {
  id: '${id}',
  configSchema: z.strictObject({ ${key}: z.looseObject({}).optional() }),
  create: async (config) => ({ adapters: ${adapters} }),
  check: async () => ({ ok: true, message: 'fine' }),
};
`;
  const manifest = moduleManifest(id, { configKeys: [key], provides: { adapters: [{ port: 'AuthProvider', id: provides }] } });
  return { name: `pkg-${id}`, manifest, linkZod: true, code };
}

/** Like `web-ui` with `none`, and like a login plugin that makes no adapter without its block. */
const LOGIN_PLUGINS = [
  loginModule('web-ui', 'web', 'none', `[{ port: 'AuthProvider', id: 'none', adapter: {} }]`),
  loginModule('oidc', 'oidc', 'oidc', `config.oidc === undefined || config.oidc.off ? [] : config.oidc.broken ? (() => { throw new Error('broken block'); })() : [{ port: 'AuthProvider', id: 'oidc', adapter: {} }]`),
];

async function loginDoctor(t: Parameters<typeof prepare>[0], blocks: string) {
  const { prepared } = await prepare(t, `${CONFIG}${blocks}`, {}, { plugins: LOGIN_PLUGINS });
  const { loaded, registry } = prepared;
  const modules = await startModules({ config: loaded.config, registry, command: 'doctor', platform: 'linux', createContext: (id) => testModuleContext({ moduleId: id }) });
  const out = output();
  const code = await doctorCommand({ prepared, exec: toolExec({ git: '2.45.1', gitleaks: '8.20.0' }), startErrors: [], modules, env: {} }, out);
  return { code, problems: out.lines.filter((line) => line.startsWith('Web page problem: ')), text: out.lines.join('\n') };
}

test('TC-286 doctor fails when web.auth names a login method and the config has no block for it', async (t) => {
  const { code, problems } = await loginDoctor(t, 'web: { auth: oidc }\n');
  assert.equal(code, 1);
  assert.deepEqual(problems, ['Web page problem: web.auth is "oidc", but the config has no block "oidc", so serve starts without the web page. Add the block or change web.auth']);
});

test('TC-286 doctor fails when the login module has its block and still offers no login method', async (t) => {
  const { code, problems } = await loginDoctor(t, 'web: { auth: oidc }\noidc: { off: true }\n');
  assert.equal(code, 1);
  assert.deepEqual(problems, ['Web page problem: web.auth is "oidc", but the module of this login method does not offer it, so serve starts without the web page. Check its config or change web.auth']);
});

test('TC-286 doctor names no web page problem when the login method runs, is none or there is no web block', async (t) => {
  for (const blocks of ['web: { auth: oidc }\noidc: { issuer: x }\n', 'web: {}\n', 'web: { auth: none }\n', '']) {
    const { code, problems } = await loginDoctor(t, blocks);
    assert.deepEqual(problems, [], blocks);
    assert.equal(code, 0, blocks);
  }
});

test('TC-286 doctor reports a login module that does not start only as its failed check', async (t) => {
  const { code, problems, text } = await loginDoctor(t, 'web: { auth: oidc }\noidc: { broken: true }\n');
  assert.equal(code, 1);
  assert.match(text, /oidc: FAILED \(broken block\)/);
  assert.deepEqual(problems, []);
});

test('TC-290 doctor says that agent runs do not load the settings of the user, and warns when agent.loadUserSettings is on', async (t) => {
  const off = await doctorText(t, CONFIG);
  assert.match(off, /^User settings of agent runs: agent\.loadUserSettings is false\. A warning of the agent module above/m);
  assert.doesNotMatch(off, /loadUserSettings is true/);
  const on = await doctorText(t, `${CONFIG}\nagent: { loadUserSettings: true }\n`);
  assert.match(on, /^warning: agent\.loadUserSettings is true\. Agent runs load your own settings, plugins, skills and MCP servers/m);
  assert.match(on, /A review request stays isolated/);
});

/** The output of `doctor` with this config. */
async function doctorText(t: Parameters<typeof prepare>[0], config: string): Promise<string> {
  const { prepared } = await prepare(t, config);
  const modules = await startModules({ config: prepared.loaded.config, registry: prepared.registry, command: 'doctor', platform: 'linux', createContext: (id) => testModuleContext({ moduleId: id }) });
  const out = output();
  await doctorCommand({ prepared, exec: toolExec({ git: '2.45.1', gitleaks: '8.20.0' }), startErrors: [], modules, env: {} }, out);
  return out.lines.join('\n');
}
