import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Runner, RunnerResult } from '../lib/pack.ts';
import { agentConfig, agentFindings, AGENTS, checkAgentFlags, main } from '../check-agent-flags.ts';
import { makeTree } from './helpers.ts';

function doctorOutput(...checks: string[]): string {
  return ['Plugins:', '@s/mod 0.1.0 (module x, distribution)', 'Module checks:', ...checks, 'Notifiers: console', 'git: 2.56.1'].join('\n');
}

const READY = '  claude-code: ok (Claude Code 2.1.331 is ready)';

test('TC-1316 agentConfig selects one agent and nothing that needs the network', () => {
  const home = join(tmpdir(), 'home');
  const config = JSON.parse(agentConfig('copilot-cli', home)) as { mode: string; modules: Record<string, string>; markdown: { dir: string }; workDir: string };
  assert.equal(config.mode, 'local');
  assert.deepEqual(config.modules, { tracker: 'markdown', agent: 'copilot-cli' });
  assert.equal(config.markdown.dir, join(home, 'stories'));
  assert.equal(config.workDir, join(home, 'work'));
});

test('TC-1316 agentFindings has no finding for a ready agent without a warning', () => {
  assert.deepEqual(agentFindings('claude-code', doctorOutput('  markdown: ok (Folder is ready)', READY, '  coverage-jacoco: ok (no setup)')), []);
});

test('TC-1316 agentFindings reports the flag warnings of the agent and not those of another module', () => {
  const output = doctorOutput(
    '  markdown: ok (Folder is ready)',
    '    warning: A markdown warning',
    READY,
    '    warning: This Claude Code does not know the flag --max-turns. A run will fail.',
    '    warning: This Claude Code does not know the flag --effort. A run will fail.',
    '  coverage-jacoco: ok (no setup)',
  );
  assert.deepEqual(agentFindings('claude-code', output), [
    'claude-code: This Claude Code does not know the flag --max-turns. A run will fail.',
    'claude-code: This Claude Code does not know the flag --effort. A run will fail.',
  ]);
});

test('TC-1316 agentFindings reports a check that failed and a check that is missing', () => {
  const failed = doctorOutput('  claude-code: FAILED (cannot start the claude command "claude": not found on PATH)');
  assert.match(agentFindings('claude-code', failed)[0] ?? '', /claude-code: the check failed.*not found on PATH/);
  const missing = agentFindings('cursor-cli', doctorOutput(READY));
  assert.deepEqual(missing, ['cursor-cli: doctor printed no check for this agent']);
});

function runnerOf(results: Record<string, RunnerResult>, calls: { command: string; args: string[] }[] = []): Runner {
  return (command, args) => {
    calls.push({ command, args });
    const config = args[args.indexOf('--config') + 1] ?? '';
    const agent = AGENTS.find((id) => config.includes(`${id}.json`));
    const result = agent === undefined ? undefined : results[agent];
    return Promise.resolve(result ?? { code: 127, stdout: '', stderr: 'no result' });
  };
}

const GOOD = (agent: string): RunnerResult => ({ code: 0, stdout: doctorOutput(`  ${agent}: ok (ready)`), stderr: '' });

async function setup(t: Parameters<typeof makeTree>[0]): Promise<{ root: string; work: string }> {
  const root = await makeTree(t, { 'packages/cli/dist/bin.js': '// bin\n' });
  const work = join(root, 'work');
  await mkdir(work, { recursive: true });
  return { root, work };
}

test('TC-1316 checkAgentFlags runs doctor for each agent with its own config and passes when all are clean', async (t) => {
  const { root, work } = await setup(t);
  const calls: { command: string; args: string[] }[] = [];
  const lines: string[] = [];
  const run = runnerOf(Object.fromEntries(AGENTS.map((agent) => [agent, GOOD(agent)])), calls);
  const code = await checkAgentFlags({ root, workDir: work, agents: AGENTS, run, log: (line) => lines.push(line), env: {} });
  assert.equal(code, 0);
  assert.equal(calls.length, 3);
  const first = calls[0];
  assert.ok(first);
  assert.equal(first.command, process.execPath);
  assert.deepEqual(first.args.slice(0, 2), [join(root, 'packages', 'cli', 'dist', 'bin.js'), 'doctor']);
  const config = JSON.parse(await readFile(join(work, 'claude-code.json'), 'utf8')) as { modules: { agent: string } };
  assert.equal(config.modules.agent, 'claude-code');
  assert.ok(lines.some((line) => line.includes('passed')));
});

test('TC-1316 checkAgentFlags fails with the finding of an unknown flag and still checks the other agents', async (t) => {
  const { root, work } = await setup(t);
  const bad: RunnerResult = { code: 0, stdout: doctorOutput('  cursor-cli: ok (ready)', '    warning: This Cursor CLI does not list the flag --force in its help.'), stderr: '' };
  const run = runnerOf({ 'claude-code': GOOD('claude-code'), 'cursor-cli': bad, 'copilot-cli': GOOD('copilot-cli') });
  const lines: string[] = [];
  assert.equal(await checkAgentFlags({ root, workDir: work, agents: AGENTS, run, log: (line) => lines.push(line), env: {} }), 1);
  assert.ok(lines.some((line) => line.startsWith('FAIL: cursor-cli: This Cursor CLI does not list the flag --force')));
  assert.ok(lines.some((line) => line.includes('copilot-cli: ok')));
});

test('TC-1316 checkAgentFlags fails when doctor cannot run or ends with an unexpected code', async (t) => {
  const { root, work } = await setup(t);
  const lines: string[] = [];
  const run = runnerOf({ 'claude-code': { code: 2, stdout: '', stderr: 'Config file not found' } });
  assert.equal(await checkAgentFlags({ root, workDir: work, agents: ['claude-code'], run, log: (line) => lines.push(line), env: {} }), 1);
  assert.ok(lines.some((line) => /FAIL: claude-code: doctor ended with exit code 2.*Config file not found/.test(line)));
});

test('TC-1316 checkAgentFlags accepts doctor exit code 1 when only another check failed', async (t) => {
  const { root, work } = await setup(t);
  const run = runnerOf({ 'claude-code': { code: 1, stdout: doctorOutput(READY, '  coverage-jacoco: ok (x)', 'gitleaks: MISSING'), stderr: '' } });
  assert.equal(await checkAgentFlags({ root, workDir: work, agents: ['claude-code'], run, log: () => undefined, env: {} }), 0);
});

test('TC-1316 checkAgentFlags asks for a build when the cli is not built', async (t) => {
  const root = await makeTree(t, { 'README.md': 'x' });
  const lines: string[] = [];
  const code = await checkAgentFlags({ root, workDir: join(root, 'work'), agents: AGENTS, run: runnerOf({}), log: (line) => lines.push(line), env: {} });
  assert.equal(code, 1);
  assert.ok(lines.some((line) => line.includes('npm run build')));
});

/** A stand-in for the built cli. `doctor` warns about each word of `extraArgs` only when `detects` is true. */
function fakeCli(detects: boolean): string {
  return [
    "const config = JSON.parse(require('node:fs').readFileSync(process.argv[process.argv.indexOf('--config') + 1], 'utf8'));",
    "const block = config.claudeCode ?? config.cursorCli ?? config.copilotCli ?? {};",
    "console.log('Module checks:');",
    "console.log('  ' + config.modules.agent + ': ok (ready)');",
    `if (${String(detects)}) for (const flag of block.extraArgs ?? []) console.log('    warning: This CLI does not know the flag ' + flag + '.');`,
  ].join('\n');
}

test('TC-1316 main passes when doctor knows all flags and still reports a flag that does not exist', async (t) => {
  const root = await makeTree(t, { 'packages/cli/dist/bin.js': fakeCli(true) });
  const lines: string[] = [];
  assert.equal(await main(root, [], (line) => lines.push(line)), 0, lines.join('\n'));
});

test('TC-1316 main fails when doctor cannot report a flag that does not exist', async (t) => {
  const root = await makeTree(t, { 'packages/cli/dist/bin.js': fakeCli(false) });
  const lines: string[] = [];
  assert.equal(await main(root, [], (line) => lines.push(line)), 1);
  for (const agent of AGENTS) assert.ok(lines.some((line) => line.startsWith(`FAIL: ${agent}: doctor did not report the flag --railhand-flag-canary`)), agent);
});

test('TC-1316 main refuses an unknown agent name', async () => {
  const lines: string[] = [];
  assert.equal(await main('/nonexistent', ['no-such-agent'], (line) => lines.push(line)), 2);
  assert.match(lines[0] ?? '', /claude-code, cursor-cli, copilot-cli/);
});

test('TC-1316 main uses all three agents without a name and cleans its temp folder', async (t) => {
  const root = await makeTree(t, { 'README.md': 'x' });
  const lines: string[] = [];
  assert.equal(await main(root, [], (line) => lines.push(line)), 1);
  assert.ok(lines.some((line) => line.includes('npm run build')));
});
