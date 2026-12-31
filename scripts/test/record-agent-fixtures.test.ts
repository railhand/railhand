import assert from 'node:assert/strict';
import { chmod, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { exists } from '../lib/files.ts';
import { main } from '../record-agent-fixtures.ts';
import { makeTree } from './helpers.ts';

// Built at run time so that no scanner sees a real-looking token in this file.
const TOKEN = `ghp_${'A1b2C3d4'.repeat(5)}`;

/**
 * A fake agent CLI. It never starts a model. `--version` prints `1.2.3`. A run notes that it ran, and prints a hook event,
 * an `init` event and a `result` event with its stdin, arguments and folder.
 */
const FAKE_CLI = `
const fs = require('node:fs');
const path = require('node:path');
const args = process.argv.slice(2);
if (args[0] === '--version') {
  process.stdout.write('1.2.3 (Fake Agent)\\nRun update to check for updates.\\n');
  process.exit(0);
}
fs.writeFileSync(path.join(__dirname, 'ran'), 'yes');
const input = fs.readFileSync(0, 'utf8');
const id = '3f2b9c1e-7a4d-4e8b-9f10-2c6d5a7b8e90';
const emit = (event) => process.stdout.write(JSON.stringify(event) + '\\n');
if (args.includes('--silent')) {
  process.stderr.write('wrong key of jdoe@corp.example in ' + process.cwd() + '\\n');
  process.exit(1);
}
emit({ type: 'system', subtype: 'hook_started', session_id: id });
emit({ type: 'system', subtype: 'init', session_id: id, cwd: process.cwd(), skills: ['verify'], mcp_servers: [{ name: 'own-server' }], plugins: [{ name: 'own-plugin' }], memory_paths: { auto: 'x' }, messaging_socket_path: '/tmp/s' });
emit({ type: 'assistant', request_id: 'req_011CSHoEeqs5C35K2UUqR7Fy', message: { id: 'msg_01XFDUDYJgAACzvnptvVoYEL' }, session_id: id });
emit({ type: 'result', result: 'mail jdoe@corp.example token ${TOKEN}', input, args, file: fs.readFileSync('notes.txt', 'utf8'), session_id: id });
process.exit(args.includes('--fail') ? 1 : 0);
`;

/** Installs the fake CLI in a temp folder. On Windows it is a `.cmd` file, as the real CLIs are there. */
async function setup(t: TestContext, files: Record<string, string> = {}): Promise<{ root: string; cli: string; out: string; logs: string[]; log: (line: string) => void }> {
  const root = await makeTree(t, { 'fake.cjs': FAKE_CLI, ...files });
  const windows = process.platform === 'win32';
  const cli = join(root, windows ? 'fake.cmd' : 'fake');
  await writeFile(cli, windows ? `@"${process.execPath}" "%~dp0fake.cjs" %*\r\n` : `#!/bin/sh\nexec "${process.execPath}" "\${0%/*}/fake.cjs" "$@"\n`);
  await chmod(cli, 0o755);
  const logs: string[] = [];
  return { root, cli, out: join(root, 'fixtures', '1.2.3', 'success.jsonl'), logs, log: (line) => logs.push(line) };
}

test('TC-1349 record-agent-fixtures writes the scrubbed output and the version of one CLI run', async (t) => {
  const { cli, out, root, logs, log } = await setup(t);
  assert.equal(await main(['--out', out, '--prompt', 'Say OK.', '--', cli, '-p', '--fail'], log), 0);
  const text = await readFile(out, 'utf8');
  const events = text.trimEnd().split('\n').map((line) => JSON.parse(line) as Record<string, unknown>);
  assert.deepEqual(events.map((event) => event.type), ['system', 'assistant', 'result'], 'the hook event is cut');
  assert.deepEqual(events[0], { type: 'system', subtype: 'init', session_id: '00000000-0000-7000-8000-000000000001', cwd: '/work/checkout', skills: ['verify'] });
  assert.deepEqual(events[1], { type: 'assistant', request_id: 'req_fixture_0002', message: { id: 'msg_fixture_0003' }, session_id: '00000000-0000-7000-8000-000000000001' });
  assert.equal(events[2]?.result, 'mail user@example.com token REDACTED_TOKEN');
  assert.equal(events[2].input, 'Say OK.');
  assert.deepEqual(events[2].args, ['-p', '--fail']);
  assert.equal(events[2].file, 'hello from file\n', 'the CLI runs in a scratch folder with one small file');
  assert.equal(await readFile(join(root, 'fixtures', '1.2.3', 'version.txt'), 'utf8'), '1.2.3 (Fake Agent)\n');
  assert.match(logs.join('\n'), /exit code of the CLI: 1/);
});

test('TC-1349 record-agent-fixtures does not run the CLI for a folder of another CLI version', async (t) => {
  const { cli, out, root, logs, log } = await setup(t, { 'fixtures/1.2.3/version.txt': '1.2.2 (Fake Agent)\n' });
  assert.equal(await main(['--out', out, '--', cli, '-p'], log), 1);
  assert.equal(await exists(join(root, 'ran')), false, 'no run, so no cost');
  assert.equal(await exists(out), false);
  assert.match(logs.join('\n'), /1\.2\.2.*1\.2\.3/);
});

test('TC-1349 record-agent-fixtures records again into a folder of the same version, also with an update hint in version.txt', async (t) => {
  const { cli, out, log } = await setup(t, { 'fixtures/1.2.3/version.txt': '1.2.3 (Fake Agent)\nRun update to check for updates.\n' });
  assert.equal(await main(['--out', out, '--', cli, '-p'], log), 0);
  assert.equal(await exists(out), true);
});

test('TC-1349 record-agent-fixtures writes no file without stdout, and prints the scrubbed stderr', async (t) => {
  const { cli, out, logs, log } = await setup(t);
  assert.equal(await main(['--out', out, '--', cli, '--silent'], log), 1);
  assert.equal(await exists(out), false);
  assert.match(logs.join('\n'), /wrong key of user@example\.com in \/work\/checkout/);
});

test('TC-1349 record-agent-fixtures prints its usage, and fails for a program that cannot start', async (t) => {
  const { out, root, logs, log } = await setup(t);
  assert.equal(await main([], log), 2);
  assert.equal(await main(['--out', out], log), 2);
  assert.equal(await main(['--', 'claude'], log), 2);
  assert.equal(await main(['--out', out, 'claude', '-p'], log), 2, 'the arguments of the CLI come after --');
  assert.match(logs.join('\n'), /Usage/);
  assert.equal(await main(['--out', out, '--', join(root, 'no-such-program')], log), 1);
  assert.match(logs.join('\n'), /Cannot run/);
});
