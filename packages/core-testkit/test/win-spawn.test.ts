import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { NULL_DEVICE, testModuleContext } from '../src/index.ts';
import { killTestChild, resolveTestCommand, testSpawnPlan } from '../src/util/win-spawn.ts';

test('TC-906 a .cmd file on Windows runs through cmd.exe with escaped arguments', () => {
  const plan = testSpawnPlan('C:\\bin\\claude.cmd', ['a b', 'x&y'], { ComSpec: 'C:\\Windows\\System32\\cmd.exe' }, 'win32');
  assert.equal(plan.file, 'C:\\Windows\\System32\\cmd.exe');
  assert.equal(plan.windowsVerbatimArguments, true);
  assert.deepEqual(plan.args.slice(0, 3), ['/d', '/s', '/c']);
  assert.equal(plan.args[3], '"C:\\bin\\claude.cmd ^"a^ b^" ^"x^&y^""');
});

test('TC-906 a .bat file without ComSpec uses the ComSpec of this process or cmd.exe, and an .exe or another system starts directly', () => {
  assert.equal(testSpawnPlan('run.BAT', [], {}, 'win32').file, process.env.ComSpec ?? 'cmd.exe');
  assert.deepEqual(testSpawnPlan('git.exe', ['status'], {}, 'win32'), { file: 'git.exe', args: ['status'], windowsVerbatimArguments: false });
  assert.deepEqual(testSpawnPlan('claude.cmd', ['a'], {}, 'linux'), { file: 'claude.cmd', args: ['a'], windowsVerbatimArguments: false });
});

test('TC-906 the null device is a name that git reads on every system', () => {
  assert.equal(NULL_DEVICE, process.platform === 'win32' ? 'NUL' : '/dev/null');
});

test('TC-906 killTestChild stops a running program', async () => {
  const child = spawn(process.execPath, ['-e', 'setInterval(() => undefined, 1000)'], { stdio: 'ignore' });
  const closed = new Promise<void>((resolve) => {
    child.on('close', () => {
      resolve();
    });
  });
  killTestChild(child);
  await closed;
  assert.ok(child.killed || child.exitCode !== null || child.signalCode !== null);
});

test('TC-906 the home folder of a test context is inside its data folder, and ~ uses it', async () => {
  const ctx = await testModuleContext();
  assert.equal(ctx.paths.home, join(ctx.dataDir, 'home'));
  assert.equal(ctx.paths.expand('~'), ctx.paths.home);
  const own = await testModuleContext({ home: join(ctx.dataDir, 'other') });
  assert.equal(own.paths.home, join(ctx.dataDir, 'other'));
});

test('TC-906 on Windows a bare program name is looked up in PATH with the extensions of PATHEXT', () => {
  const files = new Set(['C:\\bin\\cursor-agent.CMD', 'C:\\bin\\node.EXE']);
  const isFile = (path: string): boolean => files.has(path);
  const env = { Path: 'C:\\other;C:\\bin', PATHEXT: '.COM;.EXE;.BAT;.CMD' };
  assert.equal(resolveTestCommand('cursor-agent', env, 'win32', isFile), 'C:\\bin\\cursor-agent.CMD');
  assert.equal(resolveTestCommand('node.EXE', env, 'win32', isFile), 'C:\\bin\\node.EXE');
  assert.equal(resolveTestCommand('missing', env, 'win32', isFile), 'missing');
  assert.equal(resolveTestCommand('C:\\bin\\tool', env, 'win32', isFile), 'C:\\bin\\tool');
  assert.equal(resolveTestCommand('cursor-agent', env, 'linux', isFile), 'cursor-agent');
});

test('TC-906 a .cmd file runs with the ComSpec of this process when the env of the call has none', () => {
  const before = process.env.ComSpec;
  process.env.ComSpec = 'D:\\sys\\cmd.exe';
  try {
    assert.equal(testSpawnPlan('a.cmd', [], { PATH: 'D:\\bin' }, 'win32').file, 'D:\\sys\\cmd.exe');
  } finally {
    if (before === undefined) delete process.env.ComSpec;
    else process.env.ComSpec = before;
  }
});
