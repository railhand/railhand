import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { isOrchError, type AuthUser } from '@railhand/core-api';
import { describeAuthProviderContract } from '@railhand/core-testkit';
import { SearchRefusedError, TooManyEntriesError } from '../src/connection.ts';
import { ALICE, BOB, SERVICE_DN, SERVICE_PASSWORD, sampleDirectory } from './fake-ldap.ts';
import { form, formFrom, setup } from './helpers.ts';

describeAuthProviderContract('TC-1909 ldap AuthProvider', async () => (await setup()).provider);

async function failure(promise: Promise<AuthUser>): Promise<{ kind: string; message: string }> {
  try {
    await promise;
  } catch (error) {
    assert.ok(isOrchError(error), 'the plugin must throw an OrchError');
    return { kind: error.kind, message: error.message };
  }
  throw new Error('The login must fail');
}

describe('begin', () => {
  test('gives a form with a user name and a password field', async () => {
    const { provider } = await setup();
    assert.equal(provider.id, 'ldap');
    assert.equal(provider.kind, 'form');
    const step = await provider.begin(form('', ''));
    assert.deepEqual(step, {
      kind: 'form',
      fields: [
        { name: 'username', label: 'User name', type: 'text' },
        { name: 'password', label: 'Password', type: 'password' },
      ],
      saved: {},
    });
  });
});

describe('complete, good login', () => {
  test('TC-1909 binds the service account, searches, binds the user and reads the groups', async () => {
    const { provider, directory } = await setup();
    const user = await provider.complete(form('Alice', ALICE.password), {});
    assert.deepEqual(user, { id: 'alice', name: 'Alice Example', email: 'alice@yourcompany.example', groups: ['orch-users', 'staff'] });
    assert.deepEqual(directory.binds, [SERVICE_DN, ALICE.dn]);
    assert.deepEqual(directory.searches, [
      { base: 'dc=yourcompany,dc=example', filter: '(uid=Alice)', attributes: ['uid', 'cn', 'mail'] },
      { base: 'dc=yourcompany,dc=example', filter: `(&(objectClass=groupOfNames)(member=${ALICE.dn}))`, attributes: ['cn'] },
    ]);
    assert.equal(directory.connections, 2);
    assert.equal(directory.closed, 2);
  });

  test('a user without a name or email gets the ID as name and no email', async () => {
    const { provider } = await setup();
    const user = await provider.complete(form('bob', BOB.password), {});
    assert.deepEqual(user, { id: 'bob', name: 'bob', groups: ['staff'] });
  });

  test('without a groupFilter the user has no groups and no group search runs', async () => {
    const { provider, directory } = await setup({ groupFilter: undefined });
    const user = await provider.complete(form('alice', ALICE.password), {});
    assert.deepEqual(user.groups, []);
    assert.equal(directory.searches.length, 1);
  });

  test('a user in an allowed group may log in, the check ignores case', async () => {
    const { provider } = await setup({ allowedGroups: ['ORCH-USERS'] });
    assert.equal((await provider.complete(form('alice', ALICE.password), {})).id, 'alice');
  });

  test('a group can be allowed by its DN', async () => {
    const { provider } = await setup({ allowedGroups: ['cn=orch-users,ou=groups,dc=yourcompany,dc=example'] });
    assert.equal((await provider.complete(form('alice', ALICE.password), {})).id, 'alice');
  });
});

describe('complete, refused', () => {
  test('a user outside the allowed groups gets Access denied after a good password', async () => {
    const { provider } = await setup({ allowedGroups: ['orch-users'] });
    const result = await failure(provider.complete(form('bob', BOB.password), {}));
    assert.deepEqual(result, { kind: 'permanent', message: 'Access denied' });
  });

  test('a wrong password and an unknown user give the same message', async () => {
    const { provider } = await setup();
    const wrong = await failure(provider.complete(form('alice', 'not-the-password'), {}));
    const unknown = await failure(provider.complete(form('nobody', 'whatever-123'), {}));
    assert.deepEqual(wrong, { kind: 'permanent', message: 'Wrong user name or password' });
    assert.deepEqual(unknown, wrong);
  });

  test('TC-1905 an injection in the user name finds nobody and the filter is escaped', async () => {
    const { provider, directory } = await setup();
    const result = await failure(provider.complete(form('a*)(uid=*', 'x'), {}));
    assert.equal(result.message, 'Wrong user name or password');
    assert.equal(directory.searches[0]?.filter, '(uid=a\\2a\\29\\28uid=\\2a)');
    assert.deepEqual(directory.binds, [SERVICE_DN]);
  });

  test('TC-1923 an empty password never reaches the directory', async () => {
    const { provider, directory } = await setup();
    const result = await failure(provider.complete(form('alice', ''), {}));
    assert.equal(result.kind, 'permanent');
    assert.equal(directory.connections, 0);
  });

  test('TC-1923 bad input is refused before any call: empty name, control characters, very long values, missing fields', async () => {
    const { provider, directory } = await setup();
    for (const request of [form('', 'secret-1'), form('   ', 'secret-1'), form('al\u0000ice', 'secret-1'), form('a'.repeat(300), 'secret-1'), form('alice', 'p'.repeat(2000))]) {
      assert.equal((await failure(provider.complete(request, {}))).kind, 'permanent');
    }
    assert.equal((await failure(provider.complete({ query: {}, form: {}, origin: 'https://x.yourcompany.example' }, {}))).kind, 'permanent');
    assert.equal(directory.connections, 0);
  });

  test('TC-1925 two users with the same name give a refusal and no user bind', async () => {
    const directory = sampleDirectory();
    directory.users.push({ ...BOB, uid: 'alice', dn: 'uid=alice,ou=other,dc=yourcompany,dc=example' });
    const { provider } = await setup({}, directory);
    const result = await failure(provider.complete(form('alice', ALICE.password), {}));
    assert.equal(result.message, 'Wrong user name or password');
    assert.deepEqual(directory.binds, [SERVICE_DN]);
  });

  test('an entry without a DN is refused', async () => {
    const directory = sampleDirectory();
    directory.users = [{ ...ALICE, dn: '' }];
    const { provider } = await setup({}, directory);
    assert.equal((await failure(provider.complete(form('alice', ALICE.password), {}))).message, 'Wrong user name or password');
    assert.deepEqual(directory.binds, [SERVICE_DN]);
  });
});

describe('complete, problems of the directory', () => {
  test('TC-1924 a refused service account is a permanent setup error and does not count as a failed login', async () => {
    const directory = sampleDirectory();
    directory.serviceAccepted = false;
    const { provider } = await setup({}, directory);
    for (let index = 0; index < 7; index++) {
      const result = await failure(provider.complete(form('alice', ALICE.password), {}));
      assert.deepEqual(result, { kind: 'permanent', message: 'The login service is not set up correctly' });
    }
    assert.equal(directory.closed, directory.connections);
  });

  test('TC-1924 a directory that cannot be reached is a transient error and does not count as a failed login', async () => {
    const directory = sampleDirectory();
    directory.failConnect = new Error('connect ECONNREFUSED');
    const { provider, ctx } = await setup({}, directory);
    for (let index = 0; index < 7; index++) {
      assert.deepEqual(await failure(provider.complete(form('alice', ALICE.password), {})), { kind: 'transient', message: 'The directory is not reachable, try again later' });
    }
    directory.failConnect = undefined;
    assert.equal((await provider.complete(form('alice', ALICE.password), {})).id, 'alice');
    assert.ok(ctx.logs.some((entry) => entry.level === 'warn'));
  });

  test('a missing service password is a permanent setup error', async () => {
    const { provider, ctx } = await setup();
    ctx.secrets.get = () => Promise.resolve(undefined);
    const result = await failure(provider.complete(form('alice', ALICE.password), {}));
    assert.equal(result.message, 'The login service is not set up correctly');
  });

  test('TC-1924 a search that the directory refuses is a setup error and does not count as a failed login', async () => {
    const directory = sampleDirectory();
    const base = directory.connect;
    directory.connect = () => ({ ...base(), search: () => Promise.reject(new SearchRefusedError()) });
    const { provider, ctx } = await setup({}, directory);
    for (let index = 0; index < 7; index++) {
      assert.deepEqual(await failure(provider.complete(form('alice', ALICE.password), {})), { kind: 'permanent', message: 'The login service is not set up correctly' });
    }
    assert.ok(ctx.logs.some((entry) => entry.level === 'error' && String(entry.fields?.reason).includes('ldap.baseDn')));
  });

  test('connections are closed when a search fails', async () => {
    const directory = sampleDirectory();
    const base = directory.connect;
    let closed = 0;
    directory.connect = () => {
      const connection = base();
      return {
        bind: (dn, password) => connection.bind(dn, password),
        search: () => Promise.reject(new Error('search failed')),
        close: async () => {
          closed++;
          await connection.close();
        },
      };
    };
    const { provider } = await setup({}, directory);
    assert.equal((await failure(provider.complete(form('alice', ALICE.password), {}))).kind, 'transient');
    assert.equal(closed, 1);
  });

  test('TC-1925 a failed group search after a good password is a transient error', async () => {
    const directory = sampleDirectory();
    const base = directory.connect;
    directory.connect = () => {
      const connection = base();
      return { ...connection, search: (b, f, a, l) => (f.includes('member=') ? Promise.reject(new Error('no rights')) : connection.search(b, f, a, l)) };
    };
    const { provider } = await setup({}, directory);
    assert.equal((await failure(provider.complete(form('alice', ALICE.password), {}))).kind, 'transient');
  });
});

const GROUP_DN = 'CN=railhand-users,OU=Groups,DC=corp,DC=example,DC=com';
const AND_USER = '(&(objectClass=user)(uid={username}))';

function groupDirectory(): ReturnType<typeof sampleDirectory> {
  const directory = sampleDirectory();
  directory.users = [{ ...ALICE, memberOf: [GROUP_DN] }, { ...BOB }];
  return directory;
}

describe('complete, groupFilter without placeholder (AND form)', () => {
  const FILTERS = [`(memberOf=${GROUP_DN})`, `(memberOf:1.2.840.113556.1.4.1941:=${GROUP_DN})`];

  for (const groupFilter of FILTERS) {
    test(`TC-1910 a member can log in and the search is (&userFilter groupFilter) for ${groupFilter.slice(0, 20)}`, async () => {
      const { provider, directory } = await setup({ userFilter: AND_USER, groupFilter }, groupDirectory());
      const user = await provider.complete(form('Alice', ALICE.password), {});
      assert.deepEqual(user, { id: 'alice', name: 'Alice Example', email: 'alice@yourcompany.example', groups: [] });
      assert.deepEqual(directory.searches, [{ base: 'dc=yourcompany,dc=example', filter: `(&(&(objectClass=user)(uid=Alice))${groupFilter})`, attributes: ['uid', 'cn', 'mail'] }]);
      assert.deepEqual(directory.binds, [SERVICE_DN, ALICE.dn]);
    });
  }

  test('TC-1910 a user with a good password outside the group gets the same error as a wrong password, with no user bind', async () => {
    const { provider, directory } = await setup({ userFilter: AND_USER, groupFilter: `(memberOf=${GROUP_DN})` }, groupDirectory());
    const outside = await failure(provider.complete(form('bob', BOB.password), {}));
    const wrong = await failure(provider.complete(form('alice', 'not-the-password'), {}));
    assert.deepEqual(outside, { kind: 'permanent', message: 'Wrong user name or password' });
    assert.deepEqual(outside, wrong);
    assert.equal(directory.binds.includes(BOB.dn), false);
    assert.equal(outside.message.includes('group'), false);
    assert.equal(outside.message.includes(GROUP_DN), false);
  });

  test('TC-1910 a refused non-member counts as a failed login, so the lockout still works', async () => {
    const { provider } = await setup({ userFilter: AND_USER, groupFilter: `(memberOf=${GROUP_DN})` }, groupDirectory());
    for (let index = 0; index < 5; index++) await failure(provider.complete(form('bob', BOB.password), {}));
    assert.match((await failure(provider.complete(form('bob', BOB.password), {}))).message, /Too many failed logins/);
  });

  test('TC-1910 the old forms stay the same: a placeholder filter is a group search after the login', async () => {
    const { provider, directory } = await setup({ groupFilter: '(member={username})' });
    await provider.complete(form('alice', ALICE.password), {});
    assert.equal(directory.searches[0]?.filter, '(uid=alice)');
    assert.equal(directory.searches.length, 2);
  });

  test('TC-1911 an injection in the user name stays inside the user part and finds nobody', async () => {
    const { provider, directory } = await setup({ userFilter: AND_USER, groupFilter: `(memberOf=${GROUP_DN})` }, groupDirectory());
    const result = await failure(provider.complete(form('bob)(memberOf=*', BOB.password), {}));
    assert.equal(result.message, 'Wrong user name or password');
    assert.equal(directory.searches[0]?.filter, `(&(&(objectClass=user)(uid=bob\\29\\28memberOf=\\2a))(memberOf=${GROUP_DN}))`);
    assert.deepEqual(directory.binds, [SERVICE_DN]);
    await failure(provider.complete(form('*', BOB.password), {}));
    assert.equal(directory.searches[1]?.filter, `(&(&(objectClass=user)(uid=\\2a))(memberOf=${GROUP_DN}))`);
  });
});

describe('complete, edge cases of the directory', () => {
  test('TC-1925 a search that has too many users is a refusal and no user bind', async () => {
    const directory = sampleDirectory();
    const base = directory.connect;
    directory.connect = () => ({ ...base(), search: () => Promise.reject(new TooManyEntriesError()) });
    const { provider } = await setup({}, directory);
    assert.equal((await failure(provider.complete(form('alice', ALICE.password), {}))).message, 'Wrong user name or password');
    assert.deepEqual(directory.binds, [SERVICE_DN]);
  });

  test('a group without a name attribute is shown by its DN', async () => {
    const directory = sampleDirectory();
    const base = directory.connect;
    directory.connect = () => {
      const connection = base();
      return { ...connection, search: async (b, f, a, l) => (f.includes('member=') ? [{ dn: 'cn=x,dc=yourcompany,dc=example', attributes: {} }] : await connection.search(b, f, a, l)) };
    };
    const { provider } = await setup({}, directory);
    assert.deepEqual((await provider.complete(form('alice', ALICE.password), {})).groups, ['cn=x,dc=yourcompany,dc=example']);
  });
});

describe('logs and lockout', () => {
  test('TC-1907 a failed login leaves no password text in the logs or the error', async () => {
    const { provider, ctx } = await setup();
    const typed = 'my-secret-typed-password-77';
    const result = await failure(provider.complete(form('alice', typed), {}));
    await failure(provider.complete(form(typed, typed), {}));
    await provider.complete(form('alice', ALICE.password), {});
    const text = JSON.stringify([ctx.logs, result]);
    for (const secret of [typed, ALICE.password, SERVICE_PASSWORD]) assert.equal(text.includes(secret), false, 'a secret is in the logs');
    assert.ok(ctx.logs.length >= 2);
    assert.equal(text.includes('"alice"'), false, 'the user name is not logged in clear text');
  });

  test('TC-1908 five failed logins lock the user name, the sixth try at +10 minutes is refused and at +16 minutes it is allowed', async () => {
    const { provider, directory, clock } = await setup();
    for (let index = 0; index < 5; index++) await failure(provider.complete(form('alice', 'wrong-password'), {}));
    const connections = directory.connections;
    clock.advance(10 * 60_000);
    const refused = await failure(provider.complete(form('Alice', ALICE.password), {}));
    assert.equal(refused.kind, 'permanent');
    assert.match(refused.message, /Too many failed logins/);
    assert.equal(directory.connections, connections, 'a refused try must not call the directory');
    clock.advance(6 * 60_000);
    assert.equal((await provider.complete(form('alice', ALICE.password), {})).id, 'alice');
  });

  test('TC-1908 failed logins of unknown users also count, and other users are not locked', async () => {
    const { provider } = await setup();
    for (let index = 0; index < 5; index++) await failure(provider.complete(form('ghost', 'wrong-password'), {}));
    assert.match((await failure(provider.complete(form('ghost', 'wrong-password'), {}))).message, /Too many failed logins/);
    assert.equal((await provider.complete(form('bob', BOB.password), {})).id, 'bob');
  });

  test('TC-1908 a good login resets the count', async () => {
    const { provider } = await setup();
    for (let index = 0; index < 4; index++) await failure(provider.complete(form('alice', 'wrong-password'), {}));
    await provider.complete(form('alice', ALICE.password), {});
    for (let index = 0; index < 4; index++) await failure(provider.complete(form('alice', 'wrong-password'), {}));
    assert.equal((await provider.complete(form('alice', ALICE.password), {})).id, 'alice');
  });
});

describe('limits by source and by pair', () => {
  const WRONG = 'Wrong user name or password';

  test('TC-1913 20 failures from one address lock that address for all user names, and a good login does not clear them', async () => {
    const { provider, directory, clock } = await setup();
    for (let index = 0; index < 19; index++) await failure(provider.complete(formFrom('10.0.0.1', `ghost${String(index)}`, 'wrong-password'), {}));
    assert.equal((await provider.complete(formFrom('10.0.0.1', 'alice', ALICE.password), {})).id, 'alice');
    await failure(provider.complete(formFrom('10.0.0.1', 'ghost19', 'wrong-password'), {}));
    const connections = directory.connections;
    const refused = await failure(provider.complete(formFrom('10.0.0.1', 'bob', BOB.password), {}));
    assert.deepEqual(refused, { kind: 'permanent', message: WRONG });
    assert.equal(directory.connections, connections, 'a refused try must not call the directory');
    assert.equal((await provider.complete(formFrom('10.0.0.2', 'bob', BOB.password), {})).id, 'bob');
    clock.advance(16 * 60_000);
    assert.equal((await provider.complete(formFrom('10.0.0.1', 'bob', BOB.password), {})).id, 'bob');
  });

  test('TC-1913 the refusal of a source has no detail and a request without an address is not limited by source', async () => {
    const { provider } = await setup();
    for (let index = 0; index < 25; index++) await failure(provider.complete(form(`ghost${String(index)}`, 'wrong-password'), {}));
    assert.equal((await provider.complete(form('alice', ALICE.password), {})).id, 'alice');
    for (let index = 0; index < 20; index++) await failure(provider.complete(formFrom('10.0.0.3', `ghost${String(index)}`, 'wrong-password'), {}));
    const refused = await provider.complete(formFrom('10.0.0.3', 'alice', ALICE.password), {}).catch((error: unknown) => error);
    assert.ok(isOrchError(refused));
    assert.equal(refused.message, WRONG);
    assert.equal(JSON.stringify(refused).includes('retryAfterMs'), false);
  });

  test('TC-1914 failures for a user name from one address do not lock that user name for another address', async () => {
    const { provider } = await setup();
    for (let index = 0; index < 5; index++) await failure(provider.complete(formFrom('10.0.0.1', 'alice', 'wrong-password'), {}));
    assert.match((await failure(provider.complete(formFrom('10.0.0.1', 'alice', ALICE.password), {}))).message, /Too many failed logins/);
    assert.equal((await provider.complete(formFrom('10.0.0.2', 'alice', ALICE.password), {})).id, 'alice');
    assert.equal((await provider.complete(formFrom('10.0.0.1', 'bob', BOB.password), {})).id, 'bob');
  });

  test('TC-1915 50 failures from 10 addresses lock the user name for every address', async () => {
    const { provider } = await setup();
    for (let source = 0; source < 10; source++) {
      for (let index = 0; index < 5; index++) await failure(provider.complete(formFrom(`10.0.1.${String(source)}`, 'Alice', 'wrong-password'), {}));
    }
    const refused = await failure(provider.complete(formFrom('10.0.2.1', 'alice', ALICE.password), {}));
    assert.match(refused.message, /Too many failed logins/);
    assert.equal((await provider.complete(formFrom('10.0.2.1', 'bob', BOB.password), {})).id, 'bob');
  });

  test('TC-1915 49 failures from 10 addresses do not lock the user name', async () => {
    const { provider } = await setup();
    for (let source = 0; source < 10; source++) {
      for (let index = 0; index < (source === 9 ? 4 : 5); index++) await failure(provider.complete(formFrom(`10.0.1.${String(source)}`, 'alice', 'wrong-password'), {}));
    }
    assert.equal((await provider.complete(formFrom('10.0.2.1', 'alice', ALICE.password), {})).id, 'alice');
  });

  test('TC-1917 a refusal by the source limit logs a reason and a hash, never a password or an address', async () => {
    const { provider, ctx } = await setup();
    const typed = 'my-secret-typed-password-88';
    for (let index = 0; index < 20; index++) await failure(provider.complete(formFrom('192.0.2.77', `ghost${String(index)}`, typed), {}));
    const refused = await failure(provider.complete(formFrom('192.0.2.77', 'ghost-final', typed), {}));
    const text = JSON.stringify([ctx.logs, refused]);
    assert.equal(text.includes(typed), false);
    assert.equal(text.includes('192.0.2.77'), false);
    assert.equal(text.includes('ghost-final'), false);
    assert.ok(ctx.logs.some((entry) => JSON.stringify(entry).includes('source-limit')));
  });
});
