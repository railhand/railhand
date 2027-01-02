import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AgentRunInput, LocalModelTarget } from '@railhand/core-api';
import { buildAgentRunInput } from '@railhand/core-testkit';
import { buildArgs, type PiArgsConfig } from '../src/index.ts';

const BASE = ['--mode', 'json', '-p', '--no-session', '--no-extensions', '--no-mcp', '--no-skills', '--no-prompt-templates', '--no-themes', '--no-context-files', '--no-approve'];

const TARGET: LocalModelTarget = {
  provider: 'splash',
  baseUrl: 'http://127.0.0.1:8000',
  contextWindow: 40960,
  maxOutputTokens: 32768,
  inputModalities: ['text'],
  laterSystem: false,
};

function input(overrides: Partial<AgentRunInput> = {}): AgentRunInput {
  return buildAgentRunInput({ runDir: '/r', cwd: '/work/checkout', toolProfile: 'read-only', ...overrides });
}

function args(run: AgentRunInput, config: PiArgsConfig = {}, platform: NodeJS.Platform = 'linux'): string[] {
  return buildArgs(run, config, platform);
}

test('TC-1323 a read-only call has the exact isolation flags and the tools, and nothing else', () => {
  assert.deepEqual(args(input()), [...BASE, '--tools', 'read,grep,find,ls,write']);
});

test('TC-1323 a skills folder adds --skill directly after the tools', () => {
  assert.deepEqual(args(input(), { hasSkills: true }), [...BASE, '--tools', 'read,grep,find,ls,write', '--skill', '/r/skills']);
});

test('TC-1323 a trailing slash of runDir is cut, the model and the effort come after the agent folder part, extraArgs are last', () => {
  const run = input({ runDir: '/r/', model: 'm1', effort: 'medium' });
  assert.deepEqual(args(run, { extraArgs: ['--verbose'] }), [...BASE, '--tools', 'read,grep,find,ls,write', '--model', 'm1', '--thinking', 'medium', '--verbose']);
});

test('TC-1324 edit-build has bash, and powershell on win32', () => {
  const run = input({ toolProfile: 'edit-build' });
  assert.equal(args(run, {}, 'linux')[args(run).indexOf('--tools') + 1], 'read,grep,find,ls,edit,write,bash');
  assert.equal(args(run, {}, 'win32')[args(run).indexOf('--tools') + 1], 'read,grep,find,ls,edit,write,bash,powershell');
});

test('TC-1324 a replaced read-only list gets write, and a missing key keeps the built-in list', () => {
  assert.equal(args(input(), { tools: { 'read-only': ['read', 'ls'] } }).at(args(input()).indexOf('--tools') + 1), 'read,ls,write');
  assert.equal(args(input(), { tools: { 'read-only': ['read', 'write'] } }).at(args(input()).indexOf('--tools') + 1), 'read,write');
  const edit = input({ toolProfile: 'edit-build' });
  assert.equal(args(edit, { tools: { 'read-only': ['read'] } }).at(args(edit).indexOf('--tools') + 1), 'read,grep,find,ls,edit,write,bash');
  assert.equal(args(edit, { tools: { 'edit-build': ['read', 'bash'] } }).at(args(edit).indexOf('--tools') + 1), 'read,bash');
});

test('TC-1327 a local model uses the agent folder, offline and the local provider', () => {
  const run = input({ localModel: TARGET, model: 'local-model-1', effort: 'low' });
  assert.deepEqual(args(run, { hasSkills: true }), [
    ...BASE, '--tools', 'read,grep,find,ls,write', '--skill', '/r/skills',
    '--agent-dir', '/r/pi-agent', '--offline', '--provider', 'railhand-local', '--model', 'local-model-1', '--thinking', 'low',
  ]);
});

test('TC-1327 authEnv without a local model uses the agent folder and the provider of the config, with no --offline', () => {
  const list = args(input({ model: 'm' }), { authEnv: 'ANTHROPIC_API_KEY', provider: 'anthropic' });
  assert.deepEqual(list.slice(list.indexOf('--agent-dir')), ['--agent-dir', '/r/pi-agent', '--provider', 'anthropic', '--model', 'm']);
  assert.ok(!list.includes('--offline'));
});

test('TC-1327 with neither, there is no --agent-dir, and --provider only when the config has one', () => {
  assert.ok(!args(input()).includes('--agent-dir'));
  assert.ok(!args(input()).includes('--provider'));
  const list = args(input({ model: 'm' }), { provider: 'openai' });
  assert.ok(!list.includes('--agent-dir'));
  assert.deepEqual(list.slice(list.indexOf('--provider')), ['--provider', 'openai', '--model', 'm']);
});

test('TC-1324 a web-research profile has no list of tools', () => {
  assert.throws(() => args(input({ toolProfile: 'web-research' })), /no web search tool/);
});

test('TC-1366 with loadUserSettings pi loads the extensions, MCP servers, skills and prompt templates of the user, and no file of the checkout', () => {
  assert.deepEqual(args(input({ loadUserSettings: true })), ['--mode', 'json', '-p', '--no-session', '--no-themes', '--no-context-files', '--no-approve', '--tools', 'read,grep,find,ls,write']);
});
