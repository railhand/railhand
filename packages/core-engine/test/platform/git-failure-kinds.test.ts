import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import type { AddressInfo, Socket } from 'node:net';
import { existsSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import { NULL_DEVICE, tempDir } from '@railhand/core-testkit';
import { OrchError } from '@railhand/core-api';
import { classifyGitFailure, defaultGitTimeoutMs, gitEnv, runGit } from '../../src/platform/git.ts';

/**
 * `git` of these tests reads no system and no global config of this computer (RV-054, RV-055). A credential helper there,
 * for example `osxkeychain`, is asked after a 401 answer and can wait for minutes. `gitEnv` keeps both configs for real users.
 */
const NO_COMPUTER_CONFIG = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: NULL_DEVICE };

/** A tiny HTTP answer on a plain TCP socket (node:http is only for web-ui). `undefined` never answers. */
async function serve(t: TestContext, answer: string | undefined): Promise<string> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('data', () => {
      if (answer !== undefined) socket.end(answer);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  return `http://127.0.0.1:${String((server.address() as AddressInfo).port)}/org/lib.git`;
}

async function failureOf(args: string[], options: Parameters<typeof runGit>[1]): Promise<OrchError> {
  try {
    await runGit(args, { ...options, env: { ...options?.env, ...NO_COMPUTER_CONFIG } });
  } catch (error) {
    assert.ok(error instanceof OrchError);
    return error;
  }
  assert.fail('git did not fail');
}

test('TC-738 a git server error 503 is transient', async (t) => {
  const url = await serve(t, 'HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
  const error = await failureOf(['clone', url, join(await tempDir(t), 'x')], {});
  assert.equal(error.kind, 'transient');
});

test('TC-738 a refused connection is transient', async (t) => {
  const error = await failureOf(['clone', 'http://127.0.0.1:1/org/lib.git', join(await tempDir(t), 'x')], {});
  assert.equal(error.kind, 'transient');
});

const UNAUTHORIZED = 'HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic realm="x"\r\nContent-Length: 0\r\nConnection: close\r\n\r\n';

test('TC-738 an authentication failure stays permanent', async (t) => {
  const url = await serve(t, UNAUTHORIZED);
  const error = await failureOf(['clone', url, join(await tempDir(t), 'x')], {});
  assert.equal(error.kind, 'permanent');
});

test('TC-738 an authentication failure asks no credential helper of the system or global git config', async (t) => {
  const url = await serve(t, UNAUTHORIZED);
  // A planted computer: each git config has a helper that leaves a file behind when git asks it.
  const home = await tempDir(t);
  const helper = (name: string): string => `\thelper = "!f() { : > \\"$HOME/${name}\\"; }; f"\n`;
  // The empty `helper =` drops helpers of configs that are read earlier, for example the one of the git of Xcode.
  await writeFile(join(home, 'system.gitconfig'), `[credential]\n\thelper =\n${helper('system-ran')}`);
  await writeFile(join(home, '.gitconfig'), `[credential]\n${helper('global-ran')}`);
  const env = { HOME: home, GIT_CONFIG_SYSTEM: join(home, 'system.gitconfig') };
  const ran = (): boolean[] => ['system-ran', 'global-ran'].map((name) => existsSync(join(home, name)));

  // Control: without the isolation git asks both helpers, so the check below cannot pass by accident.
  await assert.rejects(runGit(['clone', url, join(home, 'control')], { env }));
  assert.deepEqual(ran(), [true, true]);
  for (const name of ['system-ran', 'global-ran']) await rm(join(home, name));

  const error = await failureOf(['clone', url, join(home, 'x')], { env });
  assert.equal(error.kind, 'permanent');
  assert.deepEqual(ran(), [false, false]);
});

test('TC-738 a git call that hangs stops at the time limit and is transient', async (t) => {
  const url = await serve(t, undefined);
  const started = Date.now();
  const error = await failureOf(['ls-remote', url], { timeoutMs: 400 });
  assert.ok(Date.now() - started < 10_000);
  assert.equal(error.kind, 'transient');
  assert.match(error.message, /timeout/);
});

test('TC-738 an aborted git call stops and is reported', async (t) => {
  const url = await serve(t, undefined);
  const controller = new AbortController();
  setTimeout(() => {
    controller.abort();
  }, 300);
  const error = await failureOf(['ls-remote', url], { signal: controller.signal });
  assert.match(error.message, /abort/);
});

test('TC-738 the git env turns off every prompt, also the one of Git Credential Manager on Windows', () => {
  const env = gitEnv({ EXTRA: 'x' });
  assert.equal(env.GIT_TERMINAL_PROMPT, '0');
  assert.equal(env.GIT_ASKPASS, '');
  assert.equal(env.GCM_INTERACTIVE, 'never');
  assert.equal(env.EXTRA, 'x');
});

test('TC-738 network commands get a long default limit and local commands a short one', () => {
  assert.equal(defaultGitTimeoutMs(['clone', 'x']), 600_000);
  assert.equal(defaultGitTimeoutMs(['-c', 'a=b', 'fetch', 'origin']), 600_000);
  assert.equal(defaultGitTimeoutMs(['status']), 60_000);
});

test('TC-882 the network commands of git get 10 minutes and every other command 1 minute, also after -C and -c', () => {
  for (const command of ['clone', 'fetch', 'pull', 'push', 'ls-remote', 'remote', 'submodule']) {
    assert.equal(defaultGitTimeoutMs(['-C', 'dir', '-c', 'a=b', command]), 600_000, command);
  }
  for (const command of ['status', 'commit', 'rev-parse', 'checkout', 'diff']) assert.equal(defaultGitTimeoutMs([command]), 60_000, command);
});

test('TC-738 classifyGitFailure maps the typical texts', () => {
  for (const text of ['fatal: unable to access: Could not resolve host: x', 'Connection timed out', 'early EOF', 'error: RPC failed; HTTP 502', 'The requested URL returned error: 429', 'Connection reset by peer', 'rate limit exceeded']) {
    assert.equal(classifyGitFailure(text, false), 'transient', text);
  }
  for (const text of ['fatal: Authentication failed for x', 'Permission denied (publickey).', 'The requested URL returned error: 403', 'remote: Repository not found.']) {
    assert.equal(classifyGitFailure(text, false), 'permanent', text);
  }
  assert.equal(classifyGitFailure('anything', true), 'transient');
});
