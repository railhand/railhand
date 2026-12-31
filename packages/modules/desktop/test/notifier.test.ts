import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { buildNotification, describeNotifierContract } from '@railhand/core-testkit';
import { POWERSHELL_APP_ID, probeCommand, TOAST_SCRIPT } from '../src/commands.ts';
import { createDesktopNotifier } from '../src/notifier.ts';
import { envOf, fakeExecContext, firstCall, OK, type ExecCall } from './helpers.ts';

const BASE_ENV = { PATH: '/usr/bin', DISPLAY: ':0' };
const EVIL = 'a"; rm -rf ~; "b';
/** The nine variables of AC-1602.4. */
const ALLOWED = ['PATH', 'HOME', 'DISPLAY', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR', 'WAYLAND_DISPLAY', 'SystemRoot', 'USERPROFILE', 'LANG'];

async function notifyOn(platform: NodeJS.Platform, overrides = {}): Promise<ExecCall> {
  const { ctx, calls } = await fakeExecContext();
  const notifier = createDesktopNotifier({ ctx, platform, env: BASE_ENV });
  await notifier.notify(buildNotification({ title: EVIL, ...overrides }));
  assert.equal(calls.length, 1);
  return firstCall(calls);
}

describeNotifierContract('desktop notifier contract', async () => {
  const { ctx } = await fakeExecContext();
  return createDesktopNotifier({ ctx, platform: 'linux', env: BASE_ENV });
});

describe('desktop notifier command lines', () => {
  test('TC-1604 macOS calls osascript with an argument list and the text as arguments', async () => {
    const call = await notifyOn('darwin');
    assert.equal(call.command, 'osascript');
    assert.deepEqual(call.args, [
      '-e',
      'on run argv',
      '-e',
      'display notification (item 2 of argv) with title (item 1 of argv)',
      '-e',
      'end run',
      'railhand TASK-0001',
      `${EVIL}: Answer the questions`,
    ]);
    assert.equal(call.args.filter((arg) => arg.includes(EVIL)).length, 1);
  });

  test('TC-1604 Linux calls notify-send with title and text', async () => {
    const call = await notifyOn('linux');
    assert.equal(call.command, 'notify-send');
    assert.deepEqual(call.args, ['railhand TASK-0001', `${EVIL}: Answer the questions`]);
    assert.equal(call.args.filter((arg) => arg.includes(EVIL)).length, 1);
  });

  test('TC-1604 Windows calls powershell.exe with a fixed script and the texts in the environment', async () => {
    const call = await notifyOn('win32');
    assert.equal(call.command, 'powershell.exe');
    assert.deepEqual(call.args, ['-NoProfile', '-NonInteractive', '-Command', TOAST_SCRIPT]);
    assert.ok(!call.args.join('\n').includes('TASK-0001'));
    assert.ok(!call.args.join('\n').includes('rm -rf'));
    const env = envOf(call);
    assert.equal(env.RAILHAND_NOTIFY_TITLE, 'railhand TASK-0001');
    assert.equal(env.RAILHAND_NOTIFY_TEXT, `${EVIL}: Answer the questions`);
    assert.equal(env.PATH, '/usr/bin');
  });

  test('TC-1604 the Windows script reads the environment and has no text of the notification', () => {
    assert.ok(TOAST_SCRIPT.includes('$env:RAILHAND_NOTIFY_TITLE'));
    assert.ok(TOAST_SCRIPT.includes('$env:RAILHAND_NOTIFY_TEXT'));
    assert.ok(TOAST_SCRIPT.includes('CreateTextNode'));
  });

  test('TC-1604 the Windows toast uses the registered AppUserModelID of PowerShell and not an unknown name', () => {
    assert.equal(POWERSHELL_APP_ID, '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe');
    assert.ok(TOAST_SCRIPT.includes(`CreateToastNotifier("${POWERSHELL_APP_ID}")`));
    assert.ok(!TOAST_SCRIPT.includes('CreateToastNotifier("railhand")'));
  });

  test('TC-1604 the text is never in the environment on macOS and Linux', async () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const call = await notifyOn(platform);
      assert.ok(!JSON.stringify(envOf(call)).includes('rm -rf'));
    }
  });

});

describe('desktop notifier texts', () => {
  test('TC-1604 the title is the story key, else the project key, else the kind', async () => {
    const withProject = await notifyOn('linux', { storyKey: undefined, projectKey: 'PROJ' });
    assert.equal(withProject.args[0], 'railhand PROJ');
    const withKind = await notifyOn('linux', { storyKey: undefined, kind: 'process-crash' });
    assert.equal(withKind.args[0], 'railhand process-crash');
  });

  test('TC-1604 line breaks and control characters become spaces', async () => {
    const call = await notifyOn('linux', { title: 'one\ntwo\u001b[31m', action: 'a\r\nb' });
    assert.deepEqual(call.args, ['railhand TASK-0001', 'one two [31m: a  b']);
  });

  test('TC-1604 a text that starts with a dash is not read as an option', async () => {
    const call = await notifyOn('linux', { title: '--help', action: 'x' });
    assert.equal(call.args[1], ' --help: x');
  });

  test('TC-1604 an unknown system uses notify-send', async () => {
    const call = await notifyOn('freebsd');
    assert.equal(call.command, 'notify-send');
  });

  test('TC-1604 the call has a timeout and a full environment', async () => {
    const call = await notifyOn('darwin');
    assert.equal(call.options?.timeoutMs, 10_000);
    assert.deepEqual(envOf(call), BASE_ENV);
  });

  test('TC-1604 the default environment comes from process.env without undefined values', async () => {
    const { ctx, calls } = await fakeExecContext();
    await createDesktopNotifier({ ctx, platform: 'linux' }).notify(buildNotification());
    const env = envOf(firstCall(calls));
    assert.equal(env.PATH, process.env.PATH);
    assert.ok(Object.values(env).every((value) => typeof value === 'string'));
  });
});

describe('desktop notifier environment', () => {
  test('TC-1604 the program gets only the allowed variables and never a token', async () => {
    const { ctx, calls } = await fakeExecContext();
    const env = { PATH: '/usr/bin', HOME: '/home/u', LANG: 'C', GITHUB_TOKEN: 'ghp_secret', RAILHAND_TOKEN: 'x', DISPLAY: ':0' };
    await createDesktopNotifier({ ctx, platform: 'linux', env }).notify(buildNotification());
    assert.deepEqual(envOf(firstCall(calls)), { PATH: '/usr/bin', HOME: '/home/u', LANG: 'C', DISPLAY: ':0' });
  });

  test('TC-1604 all allowed variables reach the program', async () => {
    const { ctx, calls } = await fakeExecContext();
    const allowed = Object.fromEntries(ALLOWED.map((name) => [name, `v-${name}`]));
    await createDesktopNotifier({ ctx, platform: 'linux', env: { ...allowed, GITHUB_TOKEN: 'fake' } }).notify(buildNotification());
    assert.deepEqual(envOf(firstCall(calls)), allowed);
  });

  test('TC-1604 the default environment has no other variable of the process', async (t) => {
    process.env.RAILHAND_TEST_TOKEN = 'fake';
    t.after(() => {
      delete process.env.RAILHAND_TEST_TOKEN;
    });
    const { ctx, calls } = await fakeExecContext();
    await createDesktopNotifier({ ctx, platform: 'linux' }).notify(buildNotification());
    const others = Object.keys(envOf(firstCall(calls))).filter((name) => !ALLOWED.includes(name));
    assert.deepEqual(others, []);
  });
});

describe('desktop notifier probe', () => {
  test('TC-1605 the probe of each system shows nothing and waits for nothing', () => {
    assert.deepEqual(probeCommand('linux'), { command: 'notify-send', args: ['--version'] });
    assert.deepEqual(probeCommand('darwin'), { command: 'osascript', args: ['-e', 'return 1'] });
    assert.deepEqual(probeCommand('win32'), { command: 'powershell.exe', args: ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'] });
  });
});

describe('desktop notifier failures', () => {
  test('TC-1604 FR-1602 notify rejects when the program is missing, so the dispatcher can warn', async () => {
    const { ctx } = await fakeExecContext(() => new Error('spawn notify-send ENOENT'));
    const notifier = createDesktopNotifier({ ctx, platform: 'linux', env: BASE_ENV });
    await assert.rejects(notifier.notify(buildNotification()), /ENOENT/);
  });

  test('TC-1604 FR-1602 notify rejects with the error text when the program fails', async () => {
    const { ctx } = await fakeExecContext(() => ({ exitCode: 1, stdout: '', stderr: 'no bus', timedOut: false }));
    const notifier = createDesktopNotifier({ ctx, platform: 'linux', env: BASE_ENV });
    await assert.rejects(notifier.notify(buildNotification()), /notify-send.*1.*no bus/s);
  });

  test('TC-1604 FR-1602 notify rejects when the program times out', async () => {
    const { ctx } = await fakeExecContext(() => ({ exitCode: -1, stdout: '', stderr: '', timedOut: true }));
    const notifier = createDesktopNotifier({ ctx, platform: 'linux', env: BASE_ENV });
    await assert.rejects(notifier.notify(buildNotification()), /timed out/);
  });

  test('FR-1602 the notification id is desktop', async () => {
    const { ctx } = await fakeExecContext();
    assert.equal(createDesktopNotifier({ ctx, platform: 'linux', env: BASE_ENV }).id, 'desktop');
    assert.equal(OK.exitCode, 0);
  });
});
