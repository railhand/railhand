// A very small LDAP server on 127.0.0.1 that answers search requests only, so that a test can run the real `ldapts`
// client. It speaks plain LDAP, because a test cannot make a trusted certificate without a tool of the system.
import { createServer, type Socket } from 'node:net';
import type { TestContext } from 'node:test';

/** The answer to one search request. */
export interface Page {
  /** The `cn` of each entry. */
  names: string[];
  /** The result code of the answer. 0 is success and 4 is "size limit exceeded". */
  code?: number;
  /** With a cookie the answer says that there is another page. */
  cookie?: string;
}

const PAGED_RESULTS = '1.2.840.113556.1.4.319';

/** One BER element: tag, length and content. */
function element(tag: number, ...parts: Buffer[]): Buffer {
  const body = Buffer.concat(parts);
  const length = body.length < 128 ? [body.length] : [0x82, body.length >> 8, body.length & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), body]);
}

const text = (value: string): Buffer => element(0x04, Buffer.from(value));

/** The sizes of the element that starts at the beginning of `data`. */
function sizes(data: Buffer): { head: number; total: number } {
  const first = data[1] ?? 0;
  if (first < 128) return { head: 2, total: 2 + first };
  const count = first & 127;
  return { head: 2 + count, total: 2 + count + data.readUIntBE(2, count) };
}

/** The messages that answer one search request with the message ID element `id`. */
function answer(id: Buffer, page: Page): Buffer {
  const entries = page.names.map((name) => {
    const attribute = element(0x30, text('cn'), element(0x31, text(name)));
    return element(0x30, id, element(0x64, text(`cn=${name},dc=x`), element(0x30, attribute)));
  });
  const done = element(0x65, element(0x0a, Buffer.from([page.code ?? 0])), text(''), text(''));
  const paged = element(0x30, element(0x02, Buffer.from([0])), text(page.cookie ?? ''));
  const controls = page.cookie === undefined ? [] : [element(0xa0, element(0x30, text(PAGED_RESULTS), element(0x04, paged)))];
  return Buffer.concat([...entries, element(0x30, id, done, ...controls)]);
}

/** Starts the server and gives its port. The nth search request gets the nth page. It stops when the test ends. */
export async function startLdapServer(t: TestContext, pages: Page[]): Promise<number> {
  const sockets = new Set<Socket>();
  let searches = 0;
  const server = createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => undefined);
    socket.on('data', (chunk: Buffer) => {
      // The client waits for each answer, so one chunk holds whole messages.
      for (let data = chunk; data.length > 0; data = data.subarray(sizes(data).total)) {
        const inner = data.subarray(sizes(data).head);
        const id = inner.subarray(0, sizes(inner).total);
        const isSearch = inner[id.length] === 0x63;
        if (isSearch) socket.write(answer(id, pages[searches++] ?? { names: [] }));
      }
    });
  });
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    server.close();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (typeof address !== 'object' || address === null) throw new Error('The test server has no port');
  return address.port;
}
