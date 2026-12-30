import assert from 'node:assert/strict';
import { createServer, type AddressInfo, type Socket } from 'node:net';
import { test, type TestContext } from 'node:test';
import { testModuleContext } from '@railhand/core-testkit';
import { AtlassianClient } from '../src/client.ts';

type Failure = Error & { kind?: string };

/**
 * A client of a server on 127.0.0.1 that writes a raw HTTP answer to each request. The fake server of the testkit
 * cannot cut a body.
 */
async function clientOf(t: TestContext, answer: (socket: Socket) => void): Promise<AtlassianClient> {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.once('data', () => {
      answer(socket);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  const url = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  const ctx = await testModuleContext({ moduleId: 'atlassian' });
  return new AtlassianClient(ctx, { method: 'api-token', header: () => Promise.resolve('Basic x'), sites: () => Promise.resolve({ jira: url, confluence: url }) });
}

/** The start of a 200 answer that promises `length` bytes. */
const head = (type: string, length: number): string => `HTTP/1.1 200 OK\r\ncontent-type: ${type}\r\ncontent-length: ${String(length)}\r\nconnection: close\r\n\r\n`;

/** Sends only a part of the promised body and closes the connection. */
function cut(socket: Socket): void {
  socket.end(`${head('application/json', 100)}{"a":`);
}

const transient = (error: Failure): boolean => error.name === 'OrchError' && error.kind === 'transient';

test('a connection that drops in the body of a JSON answer is a transient error', async (t) => {
  const client = await clientOf(t, cut);
  await assert.rejects(client.json('jira', 'GET', '/x'), transient);
});

test('a connection that drops in the body of a download is a transient error', async (t) => {
  const client = await clientOf(t, cut);
  await assert.rejects(client.download('/x'), transient);
});

test('an answer that is not JSON is a permanent error that does not quote the body', async (t) => {
  const page = '<html><body>Sign in here</body></html>';
  const client = await clientOf(t, (socket) => {
    socket.end(`${head('text/html', page.length)}${page}`);
  });
  await assert.rejects(client.json('jira', 'GET', '/x'), (error: Failure) => error.name === 'OrchError' && error.kind === 'permanent' && !/Sign in|<html/.test(error.message));
});

test('a caller that stops the call while the body arrives gets the abort and not a transient error', async (t) => {
  const controller = new AbortController();
  const client = await clientOf(t, (socket) => {
    socket.write(`${head('application/json', 100)}{`, () => {
      setTimeout(() => {
        controller.abort();
      }, 50);
    });
  });
  await assert.rejects(client.json('jira', 'GET', '/x', { signal: controller.signal }), (error: Failure) => error.name === 'AbortError');
});
