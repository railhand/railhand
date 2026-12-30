import { test } from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { createServer } from 'node:net';
import type { Socket } from 'node:net';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { NULL_DEVICE, runGit, tempDir } from '@railhand/core-testkit';
import { createSourceGit } from '../../src/knowledge/source-git.ts';
import type { RepoRef } from '../../src/knowledge/types.ts';

const GIT_ENV = { GIT_CONFIG_GLOBAL: NULL_DEVICE, GIT_CONFIG_NOSYSTEM: '1' };

interface Hanging {
  url: string;
  hit: Promise<undefined>;
}

/** A server on 127.0.0.1 that takes a connection and never answers it. It stands for a Git server that waits. */
async function hangingServer(t: TestContext): Promise<Hanging> {
  const hit = Promise.withResolvers<undefined>();
  const sockets: Socket[] = [];
  const server = createServer((socket) => {
    sockets.push(socket);
    socket.on('error', () => undefined);
    hit.resolve(undefined);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return { url: `http://127.0.0.1:${String(port)}/demo.git`, hit: hit.promise };
}

async function within<T>(work: Promise<T>): Promise<T | 'hung'> {
  // The timer does not keep the process alive after the test, so the file ends at once.
  return Promise.race([work, delay(5000, 'hung' as const, { ref: false })]);
}

test('TC-526 a stop ends a clone that waits for the server and leaves no folder behind', async (t) => {
  const root = await tempDir(t);
  const server = await hangingServer(t);
  const source = join(root, 'work', 'repos', 'demo', 'source');
  const repo: RepoRef = { name: 'demo', sourceUrl: server.url, defaultBranch: 'main', gitEnv: GIT_ENV };
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
  });
  const sync = createSourceGit().sync(repo, source, controller.signal).then(
    () => 'done',
    (error: unknown) => (error instanceof Error ? error.message : 'failed'),
  );
  await within(server.hit);
  controller.abort();
  const result = await within(sync);
  assert.notEqual(result, 'hung', 'the clone ends when the signal aborts');
  assert.match(result, /aborted/);
  assert.deepEqual(await readdir(join(root, 'work', 'repos', 'demo')), []);
});

test('TC-526 a stop ends a fetch that waits for the server', async (t) => {
  const root = await tempDir(t);
  const origin = join(root, 'origin');
  await runGit(['init', '-b', 'main', origin]);
  await runGit(['-c', 'user.name=t', '-c', 'user.email=t@example.test', 'commit', '--allow-empty', '-m', 'first'], { cwd: origin });
  const source = join(root, 'work', 'source');
  const first: RepoRef = { name: 'demo', sourceUrl: origin, defaultBranch: 'main', gitEnv: GIT_ENV };
  await createSourceGit().sync(first, source);
  const server = await hangingServer(t);
  await runGit(['remote', 'set-url', 'origin', server.url], { cwd: source });
  const controller = new AbortController();
  t.after(() => {
    controller.abort();
  });
  // The repository has the same URL as the clone, else the clone counts as one of another repository and is made again.
  const sync = createSourceGit().sync({ ...first, remoteUrl: server.url }, source, controller.signal).then(
    () => 'done',
    (error: unknown) => (error instanceof Error ? error.message : 'failed'),
  );
  await within(server.hit);
  controller.abort();
  const result = await within(sync);
  assert.notEqual(result, 'hung', 'the fetch ends when the signal aborts');
  assert.match(result, /aborted/);
});
