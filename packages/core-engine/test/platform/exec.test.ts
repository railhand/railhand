import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { delimiter, join, posix } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ExecResult } from '@railhand/core-api';
import { tempDir } from '@railhand/core-testkit';
import { exec } from '../../src/platform/exec.ts';
import { buildSpawnPlan, escapeCmdArgument, resolveExecutable } from '../../src/platform/exec-resolve.ts';
import { killTree } from '../../src/platform/kill-tree.ts';

const ENV = { PATH: process.env.PATH ?? '', ...(process.env.SystemRoot === undefined ? {} : { SystemRoot: process.env.SystemRoot }) };

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitDead(pids: number[], ms: number): Promise<void> {
  const end = Date.now() + ms;
  while (pids.some(alive) && Date.now() < end) await delay(50);
  assert.deepEqual(pids.filter(alive), [], 'processes still run');
}

test('TC-815 exec runs a program with an argument list and no shell', async () => {
  const script = 'process.stdout.write(JSON.stringify(process.argv.slice(1)))';
  const args = ['a & b', 'two words', '$HOME', '"quoted"', ';rm'];
  const result = await exec(process.execPath, ['-e', script, ...args], { env: ENV });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(JSON.parse(result.stdout), args);
});

test('TC-815 exec passes input, env and cwd, and reports exit code, stderr and lines', async (t) => {
  const dir = await tempDir(t);
  const script = 'process.stdin.on("data",d=>{process.stdout.write(d+"|"+process.env.FOO+"|"+process.cwd()+"\\n");console.error("err1\\r\\nerr2")})';
  const lines: string[] = [];
  const result = await exec(process.execPath, ['-e', script], {
    env: { ...ENV, FOO: 'bar' },
    cwd: dir,
    input: 'in',
    onLine: (line, stream) => lines.push(`${stream}:${line}`),
  });
  assert.equal(result.stdout, `in|bar|${dir}\n`);
  assert.deepEqual(lines, [`stdout:in|bar|${dir}`, 'stderr:err1', 'stderr:err2']);
  const failing = await exec(process.execPath, ['-e', 'process.exit(3)'], { env: ENV });
  assert.equal(failing.exitCode, 3);
  assert.equal(failing.timedOut, false);
});

test('TC-815 exec never adds process.env and rejects a missing program with an OrchError', async () => {
  const printed = await exec(process.execPath, ['-e', 'process.stdout.write(String(process.env.RAILHAND_SECRET_X))'], {
    env: ENV,
  });
  process.env.RAILHAND_SECRET_X = 'leak';
  const after = await exec(process.execPath, ['-e', 'process.stdout.write(String(process.env.RAILHAND_SECRET_X))'], { env: ENV });
  delete process.env.RAILHAND_SECRET_X;
  assert.equal(printed.stdout, 'undefined');
  assert.equal(after.stdout, 'undefined');
  await assert.rejects(exec('railhand-no-such-program', [], { env: ENV }), { name: 'OrchError', kind: 'permanent' });
});

test('TC-815 resolveExecutable finds programs on PATH and uses PATHEXT on Windows', async (t) => {
  const dir = await tempDir(t);
  const file = join(dir, 'tool-x');
  const found = posix.join(dir, 'tool-x');
  await writeFile(file, '#!/bin/sh\n', { mode: 0o755 });
  assert.equal(await resolveExecutable('tool-x', { PATH: dir }, 'linux'), found);
  assert.equal(await resolveExecutable('tool-x', { PATH: `/nonexistent${delimiter}${dir}` }, 'linux'), found);
  assert.equal(await resolveExecutable('nothing', { PATH: dir }, 'linux'), undefined);
  const known = new Set(['C:\\bin\\npm.CMD', 'C:\\bin\\node.EXE', 'C:\\bin\\node.exe', 'C:\\bin\\npm']);
  const isFile = (path: string): Promise<boolean> => Promise.resolve(known.has(path));
  const env = { Path: 'C:\\other;C:\\bin', PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  assert.equal(await resolveExecutable('npm', env, 'win32', isFile), 'C:\\bin\\npm.CMD');
  assert.equal(await resolveExecutable('node', env, 'win32', isFile), 'C:\\bin\\node.EXE');
  assert.equal(await resolveExecutable('node.exe', env, 'win32', isFile), 'C:\\bin\\node.exe');
  assert.equal(await resolveExecutable('C:\\bin\\npm.CMD', env, 'win32', isFile), 'C:\\bin\\npm.CMD');
  assert.equal(await resolveExecutable('missing', env, 'win32', isFile), undefined);
});

test('TC-815 buildSpawnPlan runs .cmd and .bat through cmd.exe /d /s /c with escaped arguments', () => {
  const plan = buildSpawnPlan('C:\\bin\\npm.cmd', ['--version', 'a & b', '50%'], { ComSpec: 'C:\\Windows\\cmd.exe' }, 'win32');
  assert.equal(plan.file, 'C:\\Windows\\cmd.exe');
  assert.equal(plan.windowsVerbatimArguments, true);
  assert.deepEqual(plan.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(plan.args[3], '"C:\\bin\\npm.cmd ^"--version^" ^"a^ ^&^ b^" ^"50^%^""');
  assert.equal(buildSpawnPlan('x.BAT', [], {}, 'win32').file, 'cmd.exe');
  const direct = buildSpawnPlan('C:\\bin\\node.exe', ['a & b'], {}, 'win32');
  assert.deepEqual([direct.file, direct.args, direct.windowsVerbatimArguments], ['C:\\bin\\node.exe', ['a & b'], false]);
  const posix = buildSpawnPlan('/bin/x.cmd', ['a & b'], {}, 'linux');
  assert.deepEqual([posix.file, posix.args], ['/bin/x.cmd', ['a & b']]);
  assert.equal(escapeCmdArgument('plain'), '^"plain^"');
  assert.equal(escapeCmdArgument('a\\"b'), '^"a\\\\\\^"b^"');
  assert.equal(escapeCmdArgument('end\\'), '^"end\\\\^"');
});

test('TC-815 on Windows a .cmd file gets an argument with & and spaces unchanged', { skip: process.platform === 'win32' ? false : 'Windows only (cmd.exe handling)' }, async (t) => {
  const npm = await exec('npm.cmd', ['--version'], { env: process.env as Record<string, string> });
  assert.equal(npm.exitCode, 0);
  assert.match(npm.stdout.trim(), /^\d+\.\d+\.\d+/);
  const dir = await tempDir(t);
  await writeFile(join(dir, 'show.js'), 'process.stdout.write(JSON.stringify(process.argv.slice(2)))');
  await writeFile(join(dir, 'show.cmd'), `@echo off\r\n"${process.execPath}" "%~dp0show.js" %*\r\n`);
  const args = ['a & b', 'two words', 'x|y'];
  const result = await exec(join(dir, 'show.cmd'), args, { env: process.env as Record<string, string> });
  assert.deepEqual(JSON.parse(result.stdout), args);
});

const PARENT = `
const { spawn } = require('node:child_process');
const { writeFileSync } = require('node:fs');
const child = spawn(process.execPath, ['-e', 'setInterval(()=>{},1000)'], { stdio: 'ignore' });
writeFileSync(process.argv[2], JSON.stringify({ parent: process.pid, child: child.pid }));
setInterval(() => {}, 1000);
`;

test('TC-816 exec stops the parent and its child after the timeout', async (t) => {
  const dir = await tempDir(t);
  await writeFile(join(dir, 'parent.js'), PARENT);
  const pidFile = join(dir, 'pids.json');
  const started = Date.now();
  const result = await exec(process.execPath, [join(dir, 'parent.js'), pidFile], { env: ENV, timeoutMs: 1000 });
  assert.equal(result.timedOut, true);
  assert.ok(Date.now() - started < 5000, 'stopped within 5 s');
  const pids = JSON.parse(await readFile(pidFile, 'utf8')) as { parent: number; child: number };
  await waitDead([pids.parent, pids.child], 4000);
});

test('exec stops the whole tree of a program that writes nothing for stallMs and sets stalled', async (t) => {
  const dir = await tempDir(t);
  await writeFile(join(dir, 'parent.js'), PARENT);
  const pidFile = join(dir, 'pids.json');
  const started = Date.now();
  const result = await exec(process.execPath, [join(dir, 'parent.js'), pidFile], { env: ENV, stallMs: 1500, timeoutMs: 20_000 });
  assert.equal(result.stalled, true);
  assert.equal(result.timedOut, false);
  assert.notEqual(result.exitCode, 0);
  assert.ok(Date.now() - started < 10_000, 'stopped long before the timeout');
  const pids = JSON.parse(await readFile(pidFile, 'utf8')) as { parent: number; child: number };
  await waitDead([pids.parent, pids.child], 4000);
});

test('exec does not stop a program that keeps writing, on stdout or on stderr', async () => {
  const script = 'let n=0;const t=setInterval(()=>{(n%2?process.stderr:process.stdout).write("x\\n");if(++n===12){clearInterval(t)}},100)';
  const result = await exec(process.execPath, ['-e', script], { env: ENV, stallMs: 1500 });
  assert.equal(result.exitCode, 0);
  assert.equal(result.stalled, false);
  assert.equal(result.timedOut, false);
});

test('TC-816 exec stops the whole tree when the AbortSignal fires and when it is already aborted', async (t) => {
  const dir = await tempDir(t);
  await writeFile(join(dir, 'parent.js'), PARENT);
  const pidFile = join(dir, 'pids.json');
  const controller = new AbortController();
  const running = exec(process.execPath, [join(dir, 'parent.js'), pidFile], { env: ENV, signal: controller.signal });
  for (let i = 0; i < 100 && !(await readFile(pidFile, 'utf8').then(Boolean, () => false)); i += 1) await delay(50);
  await delay(100);
  controller.abort();
  const result = await running;
  assert.equal(result.timedOut, false);
  assert.notEqual(result.exitCode, 0);
  const pids = JSON.parse(await readFile(pidFile, 'utf8')) as { parent: number; child: number };
  await waitDead([pids.parent, pids.child], 4000);
  const never = await exec(process.execPath, ['-e', 'process.exit(0)'], { env: ENV, signal: AbortSignal.abort() });
  assert.equal(never.exitCode, -1);
});

test('TC-816 an abort while the program is looked up still stops the program', async () => {
  const controller = new AbortController();
  const running = exec(process.execPath, ['-e', 'setTimeout(() => undefined, 20000)'], { env: ENV, signal: controller.signal, timeoutMs: 8000 });
  controller.abort();
  const result = await running;
  assert.equal(result.timedOut, false);
  assert.notEqual(result.exitCode, 0);
});

test('TC-816 killTree uses taskkill /T /F /PID on win32 and refuses unsafe process IDs', async () => {
  const calls: string[][] = [];
  await killTree(4242, { platform: 'win32', taskkill: (args) => (calls.push(args), Promise.resolve()) });
  assert.deepEqual(calls, [['/T', '/F', '/PID', '4242']]);
  for (const pid of [0, 1, -5, 1.5, Number.NaN]) await assert.rejects(killTree(pid), { name: 'OrchError' });
  await killTree(2_000_000_000); // a process that does not exist is not an error
});

test('exec does not count the stall time while stallPaused returns true, and the time limit still applies', async () => {
  const silent = ['-e', 'setTimeout(() => {}, 120000)'];
  const paused = await exec(process.execPath, silent, { env: ENV, stallMs: 300, timeoutMs: 1500, stallPaused: () => true });
  assert.deepEqual([paused.stalled, paused.timedOut], [false, true]);
  let asked = 0;
  const ended = await exec(process.execPath, silent, { env: ENV, stallMs: 300, timeoutMs: 20_000, stallPaused: () => ++asked < 3 });
  assert.deepEqual([ended.stalled, ended.timedOut, asked], [true, false, 3]);
});

/** Starts a child that runs for 30 s, prints its process ID and ends. `argv[1]`: `held` or `own` keep the output open. */
const LEAVE_A_CHILD = `
const { spawn } = require('node:child_process');
const mode = process.argv[1];
const stdio = mode === 'quiet' ? 'ignore' : ['ignore', 'inherit', 'inherit'];
const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)'], { stdio, detached: mode === 'own' });
child.unref();
process.stdout.write(String(child.pid));
`;

/** Runs `LEAVE_A_CHILD` and gives the result and the process ID of the child. The child is stopped after the test. */
async function leaveChild(t: TestContext, mode: 'held' | 'own' | 'quiet'): Promise<{ result: ExecResult; pid: number; ms: number }> {
  const started = Date.now();
  const result = await exec(process.execPath, ['-e', LEAVE_A_CHILD, mode], { env: ENV, timeoutMs: 15_000 });
  const pid = Number(result.stdout);
  t.after(() => {
    if (alive(pid)) process.kill(pid);
  });
  return { result, pid, ms: Date.now() - started };
}

test('exec ends with the program, also while a program that it started holds the output open', async (t) => {
  for (const mode of ['held', 'own'] as const) {
    const { result, ms } = await leaveChild(t, mode);
    assert.deepEqual([result.exitCode, result.timedOut], [0, false], mode);
    assert.ok(ms < 10_000, `${mode}: ${String(ms)} ms`);
  }
});

test('TC-881 exec stops what the program leaves in its process group', { skip: process.platform === 'win32' ? 'Windows has no process group' : false }, async (t) => {
  const { pid } = await leaveChild(t, 'quiet');
  await waitDead([pid], 4000);
});

test('TC-881 exec stops a program that writes more than the output limit, and never cuts the output silently', async () => {
  for (const stream of ['stdout', 'stderr']) {
    const flood = `setInterval(() => process.${stream}.write('x'.repeat(4000)), 5)`;
    await assert.rejects(exec(process.execPath, ['-e', flood], { env: ENV, maxOutputBytes: 10_000, timeoutMs: 30_000 }), {
      name: 'OrchError',
      kind: 'permanent',
      message: /wrote more than 10000 bytes of output/,
    });
  }
  const lines: string[] = [];
  const full = await exec(process.execPath, ['-e', `process.stdout.write('x'.repeat(10000))`], { env: ENV, maxOutputBytes: 10_000, onLine: (line) => lines.push(line) });
  assert.deepEqual([full.stdout.length, lines.length, lines[0]?.length], [10_000, 1, 10_000]);
});
