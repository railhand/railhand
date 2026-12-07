import assert from 'node:assert/strict';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import type { TestContext } from 'node:test';
import type { AdapterInstance } from '@railhand/core-api';
import { FakeAdvisor, FakeAuthProvider, FakeWebUi } from '@railhand/core-testkit';
import { FakeGates, FakeProfiles } from '../actions/fakes.ts';
import type { CliOptions } from '../../src/cli/context.ts';
import { makeCli } from '../cli/helpers.ts';
import type { CliHarness } from '../cli/helpers.ts';
import { moduleManifest, providerCode, writePlugin } from '../plugins/helpers.ts';
import { writeRequest } from '../../src/work/requests.ts';

const START_LINE = 'Setup mode: only the web page runs. No story is handled.';
const NEEDS_WEB = 'serve --setup needs the web page. Add a web block and the web-ui module';
const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

async function until(condition: () => boolean | Promise<boolean>): Promise<void> {
  for (let turn = 0; turn < 2000 && !(await condition()); turn += 1) await pause(5);
  assert.ok(await condition(), 'the condition did not become true');
}

const WEB_UI_CODE = `import { z } from 'zod';
export default {
  id: 'web-ui',
  configSchema: z.strictObject({ web: z.looseObject({}).optional() }),
  create: async (config) => ({ adapters: [], config }),
  check: async () => ({ ok: true, message: 'fine' }),
};
`;

/** The module `web-ui` with the key `web`, so the config may have a web block. */
async function withWebModule(cli: CliHarness): Promise<void> {
  await writePlugin(`${cli.root}/plugins`, 'web-ui', { name: '@railhand/web-ui', manifest: moduleManifest('web-ui', { configKeys: ['web'], provides: { adapters: [{ port: 'WebUi', id: 'web-ui' }, { port: 'AuthProvider', id: 'none' }] } }), linkZod: true, code: WEB_UI_CODE });
}

function liveOf(cli: CliHarness, ui: FakeWebUi | undefined): AdapterInstance[] {
  return [
    { port: 'IssueTracker', id: 'markdown', adapter: cli.tracker },
    { port: 'StateStore', id: 'markdown', adapter: cli.state },
    { port: 'DocsStore', id: 'markdown', adapter: cli.docs },
    ...(ui === undefined ? [] : [{ port: 'WebUi', id: 'web-ui', adapter: ui } satisfies AdapterInstance, { port: 'AuthProvider', id: 'none', adapter: new FakeAuthProvider() } satisfies AdapterInstance]),
  ];
}

function optionsOf(cli: CliHarness, ui: FakeWebUi | undefined): CliOptions {
  return { orchestrator: { adapters: liveOf(cli, ui), services: { units: cli.units, gates: new FakeGates(), knowledge: cli.knowledge, profiles: new FakeProfiles() }, advisor: new FakeAdvisor() } };
}

/** Runs `serve --setup`, waits for the page, and stops it with a signal. Gives the exit code, the output and the page. */
async function runSetup(cli: CliHarness, ui: FakeWebUi, signal: 'SIGINT' | 'SIGTERM' = 'SIGTERM'): Promise<{ code: number; text: string }> {
  const done = cli.run(['serve', '--setup'], optionsOf(cli, ui));
  await until(() => ui.running);
  cli.proc.emit(signal);
  const { code, io } = await done;
  return { code, text: [...io.lines, ...io.errors].join('\n') };
}

const WEB = 'web: { auth: none }';

test('TC-841 a check() that fails is a warning, the page starts, and status has the failed check', async (t: TestContext) => {
  const check = "async () => ({ ok: false, message: 'status Code Review not found' })";
  const cli = await makeCli(t, { yaml: WEB, withBadCheck: true, badCode: providerCode('badmod', { check }) });
  await withWebModule(cli);
  const ui = new FakeWebUi();
  const done = cli.run(['serve', '--setup'], optionsOf(cli, ui));
  await until(() => ui.running);
  const status = await ui.control?.status();
  cli.proc.emit('SIGTERM');
  const { code, io } = await done;
  assert.equal(code, 0);
  assert.ok(io.errors.concat(io.lines).includes('warning: Module badmod: status Code Review not found'), [...io.errors, ...io.lines].join('\n'));
  assert.equal(status?.setupMode, true);
  assert.deepEqual(status.moduleChecks.filter((entry) => !entry.ok).map((entry) => [entry.module, entry.message]), [['badmod', 'status Code Review not found']]);
});

test('TC-841 a check() that throws is a warning too', async (t: TestContext) => {
  const check = "async () => { throw new Error('Jira is not reachable'); }";
  const cli = await makeCli(t, { yaml: WEB, withBadCheck: true, badCode: providerCode('badmod', { check }) });
  await withWebModule(cli);
  const { code, text } = await runSetup(cli, new FakeWebUi());
  assert.equal(code, 0);
  assert.match(text, /warning: Module badmod: Jira is not reachable/);
});

test('TC-841 a module block that its configSchema refuses stops the start with exit code 2', async (t: TestContext) => {
  const schema = '{ safeParse: (value) => (value.jira ? { success: true, data: value } : { success: false, error: { issues: [{ path: ["jira"], message: "required" }] } }) }';
  const cli = await makeCli(t, { yaml: WEB, withBadCheck: true, badCode: providerCode('badmod', { schema }) });
  await withWebModule(cli);
  const ui = new FakeWebUi();
  const { code, io } = await cli.run(['serve', '--setup'], optionsOf(cli, ui));
  assert.equal(code, 2);
  assert.match(io.errors.join('\n'), /Module badmod: its config is not valid/);
  assert.equal(ui.calls.of('start').length, 0);
  assert.equal(await exists(cli.paths.lockFile), false);
});

test('TC-841 a module whose create throws stops the start with exit code 2', async (t: TestContext) => {
  const code = "export default { id: 'badmod', configSchema: { safeParse: (value) => ({ success: true, data: value }) }, create: async () => { throw new Error('cannot create'); }, check: async () => ({ ok: true, message: 'fine' }) };\n";
  const cli = await makeCli(t, { yaml: WEB, withBadCheck: true, badCode: code });
  await withWebModule(cli);
  const ui = new FakeWebUi();
  const result = await cli.run(['serve', '--setup'], optionsOf(cli, ui));
  assert.equal(result.code, 2);
  assert.match(result.io.errors.join('\n'), /Module badmod: cannot create/);
  assert.equal(ui.calls.of('start').length, 0);
});

test('TC-841 serve without --setup still stops with exit code 2 when a check() fails', async (t: TestContext) => {
  const check = "async () => ({ ok: false, message: 'status Code Review not found' })";
  const cli = await makeCli(t, { yaml: WEB, withBadCheck: true, badCode: providerCode('badmod', { check }) });
  await withWebModule(cli);
  const result = await cli.run(['serve'], optionsOf(cli, new FakeWebUi()));
  assert.equal(result.code, 2);
  assert.match(result.io.errors.join('\n'), /Module badmod: status Code Review not found/);
});

test('TC-842 a config without a web block stops serve --setup with exit code 2 and the plain text', async (t: TestContext) => {
  const cli = await makeCli(t);
  const { code, io } = await cli.run(['serve', '--setup'], optionsOf(cli, undefined));
  assert.equal(code, 2);
  assert.ok(io.errors.includes(NEEDS_WEB), io.errors.join('\n'));
  assert.equal(await exists(cli.paths.lockFile), false);
});

test('TC-842 a web block whose web-ui module is not live gives the same text', async (t: TestContext) => {
  const cli = await makeCli(t, { yaml: WEB });
  await withWebModule(cli);
  const { code, io } = await cli.run(['serve', '--setup'], optionsOf(cli, undefined));
  assert.equal(code, 2);
  assert.ok(io.errors.includes(NEEDS_WEB), io.errors.join('\n'));
});

test('TC-842 --setup with another command gives exit code 2 and the usage line', async (t: TestContext) => {
  const cli = await makeCli(t, { yaml: WEB });
  await withWebModule(cli);
  for (const command of [['run-once'], ['check'], ['doctor']]) {
    const { code, io } = await cli.run([...command, '--setup'], optionsOf(cli, new FakeWebUi()));
    assert.equal(code, 2, command.join(' '));
    assert.ok(io.errors.some((line) => line.includes('Usage: railhand serve [--setup]')), io.errors.join('\n'));
  }
  assert.equal(cli.tracker.calls.of('findStarts').length, 0);
});

test('TC-843 serve --setup only runs the web page: no poll, no request file, no unit, and the lock is gone at the end', async (t: TestContext) => {
  const cli = await makeCli(t, { yaml: WEB });
  await withWebModule(cli);
  await writeRequest(cli.workDir, { schemaVersion: 1, command: 'check', args: [], user: 'jdoe', time: cli.clock.now().toISOString() });
  const ui = new FakeWebUi();
  const done = cli.run(['serve', '--setup'], optionsOf(cli, ui));
  await until(() => ui.running);
  assert.equal(await exists(cli.paths.lockFile), true);
  cli.clock.advance(3_600_000);
  await pause(50);
  cli.proc.emit('SIGTERM');
  const { code, io } = await done;
  assert.equal(code, 0);
  assert.ok(io.lines.includes(START_LINE), io.lines.join('\n'));
  assert.deepEqual(cli.tracker.calls.methods, []);
  assert.equal((await readdir(cli.paths.requestsDir)).filter((name) => name.endsWith('.json')).length, 1);
  assert.equal(await exists(join(cli.paths.logsDir, 'agents')), false);
  assert.deepEqual(ui.calls.methods, ['start', 'stop']);
  assert.equal(await exists(cli.paths.lockFile), false);
});

test('TC-843 SIGINT ends serve --setup with exit code 130', async (t: TestContext) => {
  const cli = await makeCli(t, { yaml: WEB });
  await withWebModule(cli);
  const { code } = await runSetup(cli, new FakeWebUi(), 'SIGINT');
  assert.equal(code, 130);
  assert.equal(await exists(cli.paths.lockFile), false);
});

test('TC-843 a second serve --setup gets the lock message while the first runs', async (t: TestContext) => {
  const cli = await makeCli(t, { yaml: WEB });
  await withWebModule(cli);
  const ui = new FakeWebUi();
  const first = cli.run(['serve', '--setup'], { ...optionsOf(cli, ui), pid: process.pid, isAlive: () => true });
  await until(() => ui.running);
  const second = await cli.run(['serve', '--setup'], { ...optionsOf(cli, new FakeWebUi()), pid: process.pid + 1, isAlive: () => true });
  assert.equal(second.code, 1);
  cli.proc.emit('SIGTERM');
  assert.equal((await first).code, 0);
});

test('TC-843 a page that does not start ends serve --setup with exit code 1 and releases the lock', async (t: TestContext) => {
  const cli = await makeCli(t, { yaml: WEB });
  await withWebModule(cli);
  const ui = new FakeWebUi();
  ui.start = () => Promise.reject(new Error('port is busy'));
  const { code, io } = await cli.run(['serve', '--setup'], optionsOf(cli, ui));
  assert.equal(code, 1);
  assert.match(io.errors.join('\n'), /port is busy/);
  assert.equal(await exists(cli.paths.lockFile), false);
});
