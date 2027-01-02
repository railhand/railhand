import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isOrchError, type AuthProvider } from '@railhand/core-api';
import { fixedClock } from '@railhand/core-testkit';
import { LoginGuard } from '../src/login-guard.ts';
import { ALICE, BOB, SERVICE_DN, sampleDirectory, type FakeDirectory } from './fake-ldap.ts';
import { formFrom, setup, type Setup } from './helpers.ts';

// The directory of these tests finds one entry by two names, the user name and the email (AC-1902.19, AC-1902.20).

const MAIL = 'alice@yourcompany.example';
const EITHER = { userFilter: '(|(uid={username})(mail={username}))' };
const WRONG = 'Wrong user name or password';
const LOCKED_TEXT = /^Too many failed logins/;
const HOME = '10.0.0.1';

/** What the login page shows for one try: the ID of the user, or the text of the error. */
async function answer(provider: AuthProvider, address: string, username: string, password: string): Promise<string> {
  try {
    return (await provider.complete(formFrom(address, username, password), {})).id;
  } catch (error) {
    assert.ok(isOrchError(error), 'the plugin must throw an OrchError');
    return error.message;
  }
}

async function fails(provider: AuthProvider, address: string, username: string, count: number): Promise<string[]> {
  const answers: string[] = [];
  for (let index = 0; index < count; index++) answers.push(await answer(provider, address, username, 'wrong-password'));
  return answers;
}

function aliasSetup(directory: FakeDirectory = sampleDirectory()): Promise<Setup> {
  return setup(EITHER, directory);
}

test('TC-1930 failures under two names of one entry share the limit of that entry, with no user bind after the lock', async () => {
  const { provider, directory } = await aliasSetup();
  await fails(provider, HOME, 'alice', 3);
  await fails(provider, HOME, MAIL, 2);
  directory.binds.length = 0;
  assert.equal(await answer(provider, HOME, MAIL, ALICE.password), WRONG);
  assert.deepEqual(directory.binds, [SERVICE_DN], 'a locked entry gets no bind');
  assert.equal(await answer(provider, HOME, 'bob', BOB.password), 'bob');
  assert.equal(await answer(provider, '10.0.0.2', MAIL, ALICE.password), 'alice', 'the lock is for one source');
});

test('TC-1931 50 failures for one entry from many sources lock it for every source, under every name', async () => {
  const { provider } = await aliasSetup();
  for (let source = 0; source < 10; source++) await fails(provider, `10.0.1.${String(source)}`, source < 5 ? 'alice' : MAIL, 5);
  assert.equal(await answer(provider, '10.0.2.1', 'alice', ALICE.password), WRONG);
  assert.equal(await answer(provider, '10.0.2.1', MAIL, ALICE.password), WRONG);
  assert.equal(await answer(provider, '10.0.2.1', 'bob', BOB.password), 'bob');
});

test('TC-1932 a locked entry answers like an unknown name, and the try counts for the typed name and the source', async () => {
  const { provider, ctx } = await aliasSetup();
  await fails(provider, HOME, 'alice', 5);
  const known = await fails(provider, HOME, MAIL, 6);
  const unknown = await fails(provider, HOME, 'nobody@yourcompany.example', 6);
  assert.deepEqual(known, unknown);
  assert.deepEqual(known.slice(0, 5), Array.from({ length: 5 }, () => WRONG));
  assert.match(known[5] ?? '', LOCKED_TEXT);
  // 15 failures of this source are counted so far (a refused try is not), so 5 more lock the source.
  for (let index = 0; index < 5; index++) await fails(provider, HOME, `ghost${String(index)}`, 1);
  assert.equal(await answer(provider, HOME, 'bob', BOB.password), WRONG);
  const logs = JSON.stringify(ctx.logs);
  assert.match(logs, /account-locked/);
  for (const text of [MAIL, ALICE.dn, HOME]) assert.equal(logs.includes(text), false, `${text} is in the logs`);
});

test('TC-1933 a good login clears the failures of the entry for its source, and the lock ends after 15 minutes', async () => {
  const { provider, clock } = await aliasSetup();
  await fails(provider, HOME, 'alice', 4);
  assert.equal(await answer(provider, HOME, MAIL, ALICE.password), 'alice');
  await fails(provider, HOME, MAIL, 4);
  assert.equal(await answer(provider, HOME, MAIL, ALICE.password), 'alice');
  await fails(provider, '10.0.0.2', 'alice', 5);
  clock.advance(16 * 60_000);
  assert.equal(await answer(provider, '10.0.0.2', MAIL, ALICE.password), 'alice');
});

test('TC-1933 a directory problem at the user bind does not count for the entry', async () => {
  const directory = sampleDirectory();
  const base = directory.connect;
  let down = true;
  directory.connect = () => {
    const connection = base();
    return { ...connection, bind: (dn, password) => (down && dn === ALICE.dn ? Promise.reject(new Error('socket closed')) : connection.bind(dn, password)) };
  };
  const { provider } = await aliasSetup(directory);
  for (let index = 0; index < 7; index++) {
    assert.equal(await answer(provider, HOME, index % 2 === 0 ? 'alice' : MAIL, ALICE.password), 'The directory is not reachable, try again later');
  }
  down = false;
  assert.equal(await answer(provider, HOME, 'alice', ALICE.password), 'alice');
});

test('TC-1934 the tables of the entries are apart from the tables of the typed names and of the source', () => {
  const guard = new LoginGuard(fixedClock('2026-10-28T10:00:00Z'), { source: { maxFailures: 40 }, pair: { maxKeys: 2 }, user: { maxKeys: 2 } });
  // A typed name with the text of the DN does not count for the entry.
  for (let index = 0; index < 5; index++) assert.equal(guard.begin(ALICE.dn, HOME).locked, false);
  for (let index = 0; index < 5; index++) assert.equal(guard.beginEntry(ALICE.dn, HOME).locked, false);
  assert.equal(guard.beginEntry(ALICE.dn, HOME).locked, true);
  // A flood of typed names does not remove the lock of the entry.
  for (let index = 0; index < 30; index++) guard.begin(`flood${String(index)}`, '10.2.0.1');
  assert.equal(guard.beginEntry(ALICE.dn, HOME).locked, true);
  // The entry tables do not count in the source table: 10 tries above plus these stay under the limit of 40.
  for (let index = 0; index < 35; index++) guard.beginEntry(`uid=other${String(index)}`, HOME);
  assert.equal(guard.begin('anyone', HOME).locked, false);
});
