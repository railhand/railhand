import assert from 'node:assert/strict';
import { test } from 'node:test';
import { InvalidCredentialsError, SizeLimitExceededError, type ClientOptions, type SearchOptions } from 'ldapts';
import { TooManyEntriesError } from '../src/connection.ts';
import { createLdaptsConnect, type LdaptsClient } from '../src/ldapts-client.ts';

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

test('the client always checks the certificate, uses TLS 1.2 or newer and has timeouts', () => {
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

test('bind is true for a good bind, false for invalid credentials and an error for other problems', async () => {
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
