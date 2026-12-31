import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import {
  Client,
  ConstraintViolationError,
  InappropriateAuthError,
  InsufficientAccessError,
  InvalidCredentialsError,
  NoSuchObjectError,
  SizeLimitExceededError,
  UnwillingToPerformError,
  type ClientOptions,
  type SearchOptions,
} from 'ldapts';
import { SearchRefusedError, TooManyEntriesError, type LdapConnection } from '../src/connection.ts';
import { createLdaptsConnect, type LdaptsClient } from '../src/ldapts-client.ts';
import { startLdapServer, type Page } from './ldap-server.ts';

interface Calls {
  options?: ClientOptions;
  binds: [string, string | undefined][];
  searches: [string, SearchOptions | undefined][];
  unbinds: number;
}

function fakeClient(calls: Calls, overrides: Partial<LdaptsClient> = {}): (options: ClientOptions) => LdaptsClient {
  return (options) => {
    calls.options = options;
    return {
      bind: (dn, password) => {
        calls.binds.push([dn, password]);
        return Promise.resolve();
      },
      search: (base, searchOptions) => {
        calls.searches.push([base, searchOptions]);
        return Promise.resolve({ searchEntries: [], searchReferences: [] });
      },
      unbind: () => {
        calls.unbinds++;
        return Promise.resolve();
      },
      ...overrides,
    };
  };
}

const settings = { url: 'ldaps://ldap.yourcompany.example', timeoutMs: 5000 };

function optionsOf(calls: Calls): ClientOptions {
  if (calls.options === undefined) throw new Error('The client was not made');
  return calls.options;
}

function newCalls(): Calls {
  return { binds: [], searches: [], unbinds: 0 };
}

test('TC-1906 the connector refuses a URL that is not ldaps', () => {
  assert.throws(() => createLdaptsConnect({ ...settings, url: 'ldap://x' }, fakeClient(newCalls())), /ldaps/);
});

test('TC-1926 the client always checks the certificate, uses TLS 1.2 or newer and has timeouts', () => {
  const calls = newCalls();
  createLdaptsConnect({ ...settings, ca: ['PEM-TEXT'] }, fakeClient(calls))();
  const options = optionsOf(calls);
  assert.equal(options.url, settings.url);
  assert.equal(options.timeout, 5000);
  assert.equal(options.connectTimeout, 5000);
  const tls = options.tlsOptions;
  assert.ok(tls);
  assert.equal(tls.rejectUnauthorized, true);
  assert.equal(tls.minVersion, 'TLSv1.2');
  assert.deepEqual(tls.ca, ['PEM-TEXT']);
  const plain = newCalls();
  createLdaptsConnect(settings, fakeClient(plain))();
  assert.equal(optionsOf(plain).tlsOptions?.ca, undefined);
});

test('TC-1924 bind is true for a good bind, false for invalid credentials and an error for other problems', async () => {
  const calls = newCalls();
  assert.equal(await createLdaptsConnect(settings, fakeClient(calls))().bind('uid=a', 'pw'), true);
  assert.deepEqual(calls.binds, [['uid=a', 'pw']]);
  const refused = createLdaptsConnect(settings, fakeClient(newCalls(), { bind: () => Promise.reject(new InvalidCredentialsError('no')) }))();
  assert.equal(await refused.bind('uid=a', 'pw'), false);
  const broken = createLdaptsConnect(settings, fakeClient(newCalls(), { bind: () => Promise.reject(new Error('socket closed')) }))();
  await assert.rejects(broken.bind('uid=a', 'pw'), /socket closed/);
});

test('bind with an empty DN or an empty password is false and never sent', async () => {
  const calls = newCalls();
  const connection = createLdaptsConnect(settings, fakeClient(calls))();
  assert.equal(await connection.bind('', 'pw'), false);
  assert.equal(await connection.bind('uid=a', ''), false);
  assert.deepEqual(calls.binds, []);
});

test('search sends a subtree search with limits and turns values into text', async () => {
  const calls = newCalls();
  const client = fakeClient(calls, {
    search: (base, options) => {
      calls.searches.push([base, options]);
      return Promise.resolve({
        searchReferences: [],
        searchEntries: [{ dn: 'uid=a,dc=x', uid: 'a', mail: ['a@x', 'b@x'], cn: Buffer.from('Ann'), photo: [Buffer.from('p1')] }],
      });
    },
  });
  const entries = await createLdaptsConnect(settings, client)().search('dc=x', '(uid=a)', ['uid', 'mail', 'cn'], 2);
  assert.deepEqual(entries, [{ dn: 'uid=a,dc=x', attributes: { uid: ['a'], mail: ['a@x', 'b@x'], cn: ['Ann'], photo: ['p1'] } }]);
  assert.deepEqual(calls.searches[0], ['dc=x', { scope: 'sub', filter: '(uid=a)', attributes: ['uid', 'mail', 'cn'], sizeLimit: 2, timeLimit: 5, derefAliases: 'never' }]);
});

test('a size limit error becomes TooManyEntriesError and other errors stay', async () => {
  const limited = createLdaptsConnect(settings, fakeClient(newCalls(), { search: () => Promise.reject(new SizeLimitExceededError('big')) }))();
  await assert.rejects(limited.search('dc=x', '(uid=a)', [], 2), TooManyEntriesError);
  const broken = createLdaptsConnect(settings, fakeClient(newCalls(), { search: () => Promise.reject(new Error('timeout')) }))();
  await assert.rejects(broken.search('dc=x', '(uid=a)', [], 2), /timeout/);
});

test('close unbinds and ignores an error of the unbind', async () => {
  const calls = newCalls();
  await createLdaptsConnect(settings, fakeClient(calls))().close();
  assert.equal(calls.unbinds, 1);
  await createLdaptsConnect(settings, fakeClient(newCalls(), { unbind: () => Promise.reject(new Error('gone')) }))().close();
});

/** A connection with the real `ldapts` client to the small test server. It is closed when the test ends. */
async function realConnection(t: TestContext, pages: Page[]): Promise<LdapConnection> {
  const port = await startLdapServer(t, pages);
  const connection = createLdaptsConnect(settings, () => new Client({ url: `ldap://127.0.0.1:${String(port)}`, timeout: 5000, connectTimeout: 5000 }))();
  t.after(() => connection.close());
  return connection;
}

const namesOf = async (connection: LdapConnection, limit: number): Promise<(string | undefined)[]> =>
  (await connection.search('dc=x', '(member=uid=a)', ['cn'], limit)).map((entry) => entry.attributes.cn?.[0]);

test('TC-1908 a group list that the server cuts at its size limit is an error and not a short list', async (t) => {
  const connection = await realConnection(t, [{ names: ['a', 'b'], code: 4 }]);
  await assert.rejects(namesOf(connection, 1000), TooManyEntriesError);
});

test('TC-1925 all pages of a long group list are read', async (t) => {
  const connection = await realConnection(t, [{ names: ['a', 'b'], cookie: 'next' }, { names: ['c'] }]);
  assert.deepEqual(await namesOf(connection, 1000), ['a', 'b', 'c']);
});

test('TC-1925 more entries than the limit are an error', async (t) => {
  const connection = await realConnection(t, [{ names: ['a', 'b'], cookie: 'next' }, { names: ['c', 'd'] }]);
  await assert.rejects(namesOf(connection, 3), TooManyEntriesError);
});

test('the user search with its limit of 2 still gets a cut answer, so the filter is seen as not unique', async (t) => {
  const connection = await realConnection(t, [{ names: ['a', 'b'], code: 4 }]);
  assert.deepEqual(await namesOf(connection, 2), ['a', 'b']);
});

test('a filter that the library cannot read fails with a text without the filter and the typed name', async (t) => {
  const connection = await realConnection(t, []);
  await assert.rejects(connection.search('dc=x', '(&(objectClass=person) (uid=MyTypedSecret-99))', [], 2), (error: Error) => {
    assert.equal(error.message, 'The search filter cannot be read');
    return true;
  });
});

test('TC-1924 a bind that the directory refuses with another result code is false, so the try counts', async () => {
  for (const refusal of [new InappropriateAuthError('48'), new UnwillingToPerformError('53'), new ConstraintViolationError('19')]) {
    const connection = createLdaptsConnect(settings, fakeClient(newCalls(), { bind: () => Promise.reject(refusal) }))();
    assert.equal(await connection.bind('uid=a', 'pw'), false, refusal.name);
  }
});

test('TC-1924 a search with a wrong base DN or without read rights is a SearchRefusedError', async () => {
  for (const refusal of [new NoSuchObjectError('32'), new InsufficientAccessError('50')]) {
    const connection = createLdaptsConnect(settings, fakeClient(newCalls(), { search: () => Promise.reject(refusal) }))();
    await assert.rejects(connection.search('dc=x', '(uid=a)', [], 2), SearchRefusedError, refusal.name);
  }
});
