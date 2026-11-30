import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { main } from '../../src/cli/main.ts';
import { COMMANDS } from '../../src/cli/commands.ts';
import { output } from '../commands/helpers.ts';
import { makeCli } from './helpers.ts';

test('TC-801 an unknown command gives exit code 2 and the usage', async (t) => {
  const cli = await makeCli(t);
  const { code, io } = await cli.run(['foo']);
  assert.equal(code, 2);
  assert.match(io.errors.join('\n'), /Unknown command "foo"/);
  assert.match(io.errors.join('\n'), /Usage: railhand <command>/);
});

test('TC-801 an unknown option and a missing command give exit code 2', async (t) => {
  const cli = await makeCli(t);
  const bad = await cli.run(['serve', '--nope']);
  assert.equal(bad.code, 2);
  assert.match(bad.io.errors.join('\n'), /Run railhand --help/);
  const none = await cli.run([]);
  assert.equal(none.code, 2);
  assert.match(none.io.errors.join('\n'), /No command given/);
  const result = output();
  assert.equal(await main(['--bad-option'], { io: result }), 2);
});

test('TC-801 --help lists every command of the table, the global options and the exit codes', async (t) => {
  const cli = await makeCli(t);
  const { code, io } = await cli.run(['--help']);
  assert.equal(code, 0);
  const text = io.lines.join('\n');
  for (const spec of COMMANDS) assert.ok(text.includes(spec.usage), spec.usage);
  for (const name of ['serve', 'run-once', 'check', 'start', 'review', 'resume', 'cancel', 'knowledge', 'best-practices', 'lead status', 'config', 'plugin', 'doctor', 'health']) assert.match(text, new RegExp(`\\b${name}`));
  for (const option of ['--config', '--mode', '--dry-run', '--issue', '--fresh-work-dir', '--help']) assert.ok(text.includes(option), option);
  assert.match(text, /0 success, 1 a check or the command failed, 2 usage or config error, 130 stopped by SIGINT/);
  assert.equal((await cli.run(['serve', '-h'])).code, 0);
});

test('TC-802 a command of a module is listed in --help under its module ID and runs', async (t) => {
  const cli = await makeCli(t, { withCommand: true });
  const help = await cli.run(['--help']);
  assert.match(help.io.lines.join('\n'), /^ {2}atlassian check-workflow$/m);
  const run = await cli.run(['atlassian', 'check-workflow', 'a', 'b']);
  assert.equal(run.code, 0);
  assert.deepEqual(run.io.lines, ['workflow ok a,b']);
});

test('TC-802 a module command of a module that the config does not select, and an unknown one, give exit code 2', async (t) => {
  const cli = await makeCli(t, { withCommand: true });
  const missing = await cli.run(['atlassian', 'nope']);
  assert.equal(missing.code, 2);
  const plain = await makeCli(t);
  assert.equal((await plain.run(['atlassian', 'check-workflow'])).code, 2);
  const broken = await makeCli(t, { yaml: 'limits: { maxFixRound: 3 }' });
  const result = await broken.run(['atlassian', 'check-workflow']);
  assert.equal(result.code, 2);
  assert.match(result.io.errors.join('\n'), /limits\.maxFixRound/);
});

test('TC-802 a module command obeys the start checks: a module that modules.allowed does not list does not run', async (t) => {
  const cli = await makeCli(t, { withCommand: true, allowed: ['markdown'] });
  const result = await cli.run(['atlassian', 'check-workflow', 'a']);
  assert.equal(result.code, 2);
  assert.match(result.io.errors.join('\n'), /not in modules\.allowed/);
  assert.deepEqual(result.io.lines, []);
});

test('TC-801 --dry-run is only for run-once: every other command, also a module command, stops with exit code 2 and does nothing', async (t) => {
  const cli = await makeCli(t, { withCommand: true });
  for (const words of [['cancel', 'TASK-0001'], ['check'], ['plugin', 'list'], ['doctor'], ['atlassian', 'check-workflow', 'a']]) {
    const result = await cli.run([...words, '--dry-run']);
    assert.equal(result.code, 2, words.join(' '));
    assert.match(result.io.errors.join('\n'), /--dry-run/, words.join(' '));
    assert.deepEqual(result.io.lines, [], words.join(' '));
  }
});

test('read only commands: config show, config schema and plugin list', async (t) => {
  const cli = await makeCli(t, { withCommand: true });
  const show = await cli.run(['config', 'show']);
  assert.equal(show.code, 0);
  assert.match(show.io.lines.join('\n'), /^workDir: .*# file:/m);
  const schema = await cli.run(['config', 'schema']);
  assert.equal(schema.code, 0);
  assert.ok(JSON.parse(schema.io.lines.join('\n')) !== null);
  const list = await cli.run(['plugin', 'list']);
  assert.match(list.io.lines.join('\n'), /@railhand\/atlassian 1\.0\.0/);
});

test('plugin add checks its argument and passes the tools to the fake exec', async (t) => {
  const cli = await makeCli(t);
  assert.equal((await cli.run(['plugin', 'add'])).code, 2);
  cli.execResults.npm = { exitCode: 1, stdout: '', stderr: 'not found' };
  const failed = await cli.run(['plugin', 'add', 'some-plugin@1.0.0']);
  assert.equal(failed.code, 1);
  assert.match(failed.io.errors.join('\n'), /npm pack failed/);
  const broken = await makeCli(t, { yaml: 'limits: { maxFixRound: 3 }' });
  assert.equal((await broken.run(['plugin', 'add', 'x@1.0.0'])).code, 2);
});

test('TC-820 health reads only the heartbeat file and exits 0 or 1', async (t) => {
  const cli = await makeCli(t);
  assert.equal((await cli.run(['health'])).code, 1);
  await mkdir(cli.workDir, { recursive: true });
  await writeFile(`${cli.workDir}/heartbeat`, new Date(cli.clock.now().getTime() - 4 * 60_000).toISOString());
  assert.equal((await cli.run(['health'])).code, 0);
  cli.clock.advance(2 * 60_000);
  assert.equal((await cli.run(['health'])).code, 1);
});

test('doctor prints the module checks and the tools, and exits 1 for an old gitleaks or a failed check', async (t) => {
  const cli = await makeCli(t);
  const ok = await cli.run(['doctor']);
  assert.equal(ok.code, 0);
  assert.match(ok.io.lines.join('\n'), /gitleaks: 9\.9\.9/);
  cli.execResults.gitleaks = { stdout: 'gitleaks 8.18.0' };
  assert.equal((await cli.run(['doctor'])).code, 1);
  const bad = await makeCli(t, { withBadCheck: true });
  const result = await bad.run(['doctor']);
  assert.equal(result.code, 1);
  assert.match(result.io.lines.join('\n'), /badmod: FAILED \(no access\)/);
});

test('a module whose command is listed but missing, or throws, or whose create fails, gives a clear exit code', async (t) => {
  const none = await makeCli(t, { withCommand: true, commandCode: "export default { id: 'atlassian', configSchema: { safeParse: (v) => ({ success: true, data: v }) }, create: async () => ({ adapters: [] }), check: async () => ({ ok: true, message: 'x' }) };\n" });
  const missing = await none.run(['atlassian', 'check-workflow']);
  assert.equal(missing.code, 2);
  assert.match(missing.io.errors.join('\n'), /its instance has none/);
  const throwing = await makeCli(t, { withCommand: true, commandCode: "export default { id: 'atlassian', configSchema: { safeParse: (v) => ({ success: true, data: v }) }, create: async () => ({ adapters: [], commands: [{ name: 'check-workflow', description: 'd', run: async () => { throw new Error('boom'); } }] }), check: async () => ({ ok: true, message: 'x' }) };\n" });
  const failed = await throwing.run(['atlassian', 'check-workflow']);
  assert.equal(failed.code, 1);
  assert.match(failed.io.errors.join('\n'), /boom/);
  const broken = await makeCli(t, { withCommand: true, commandCode: "export default { id: 'atlassian', configSchema: { safeParse: (v) => ({ success: true, data: v }) }, create: async () => { throw new Error('no network'); }, check: async () => ({ ok: true, message: 'x' }) };\n" });
  const start = await broken.run(['atlassian', 'check-workflow']);
  assert.equal(start.code, 2);
  assert.match(start.io.errors.join('\n'), /no network/);
});

test('commands that need the config give exit code 2 and the config error when the config is wrong', async (t) => {
  const cli = await makeCli(t, { yaml: 'limits: { maxFixRound: 3 }' });
  for (const command of [['config', 'show'], ['plugin', 'list'], ['health'], ['doctor'], ['knowledge', 'show'], ['lead', 'status'], ['best-practices', 'status'], ['run-once'], ['serve'], ['check'], ['resume', 'TASK-0001']]) {
    const result = await cli.run(command);
    assert.equal(result.code, 2, command.join(' '));
    assert.match(result.io.errors.join('\n'), /limits\.maxFixRound/, command.join(' '));
  }
});


const SECRET = 'sup3r-secret-value-123';
const LEAKING_MODULE = `export default {
  id: 'badmod',
  configSchema: { safeParse: (value) => ({ success: true, data: value }) },
  create: async (config, ctx) => ({ adapters: [], token: await ctx.secrets.get('RAILHAND_TEST_TOKEN') }),
  check: async (instance) => ({ ok: false, message: 'denied for ' + instance.token, warnings: ['token ' + instance.token] }),
};
`;

test('TC-216 a secret that a module read is masked in what doctor prints, and config show prints only the variable name', async (t) => {
  const env = { RAILHAND_TEST_TOKEN: SECRET };
  const doctor = await makeCli(t, { withBadCheck: true, badCode: LEAKING_MODULE });
  const result = await doctor.run(['doctor'], { env });
  assert.equal(result.code, 1);
  const text = [...result.io.lines, ...result.io.errors].join('\n');
  assert.match(text, /badmod: FAILED \(denied for \*\*\*\)/);
  assert.equal(text.includes(SECRET), false);
  const shown = await makeCli(t, { yaml: 'codeHosts:\n  - { id: p, type: github, apiUrl: "https://api.github.com", auth: { tokenEnv: RAILHAND_TEST_TOKEN } }' });
  const config = await shown.run(['config', 'show'], { env });
  assert.equal(config.code, 0);
  assert.match(config.io.lines.join('\n'), /codeHosts\[0\]\.auth\.tokenEnv: RAILHAND_TEST_TOKEN/);
  assert.equal(config.io.lines.join('\n').includes(SECRET), false);
});

test('FR-804 a start problem of a module that quotes a secret is masked on the error output', async (t) => {
  const cli = await makeCli(t, { withBadCheck: true, badCode: LEAKING_MODULE });
  const result = await cli.run(['serve'], { env: { RAILHAND_TEST_TOKEN: SECRET } });
  assert.equal(result.code, 2);
  const text = [...result.io.lines, ...result.io.errors].join('\n');
  assert.match(text, /denied for \*\*\*/);
  assert.equal(text.includes(SECRET), false);
});

test('TC-801 a command that takes no words gives exit code 2 and its usage when it gets one', async (t) => {
  const cli = await makeCli(t);
  for (const command of [['serve', 'foo'], ['doctor', 'foo'], ['config', 'show', 'foo'], ['plugin', 'list', 'foo'], ['lead', 'status', 'foo'], ['health', 'foo']]) {
    const result = await cli.run(command);
    assert.equal(result.code, 2, command.join(' '));
    assert.match(result.io.errors.join('\n'), /^Usage: railhand /);
  }
});
