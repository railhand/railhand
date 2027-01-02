import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALICE, sampleDirectory, type FakeDirectory } from './fake-ldap.ts';
import { form, setup } from './helpers.ts';

// `{username}` in `groupFilter` is the name of the found entry, not the typed text (AC-1902.22).

const MAIL = 'alice@yourcompany.example';
const BY_MEMBER_UID = { userFilter: '(|(uid={username})(mail={username}))', groupFilter: '(memberUid={username})' };

/** One group that lists its members by `memberUid`. The fake compares these values with letter case. */
function posixDirectory(memberUid: string): FakeDirectory {
  const directory = sampleDirectory();
  directory.groups = [{ cn: 'orch-users', dn: 'cn=orch-users,ou=groups,dc=yourcompany,dc=example', members: [], memberUids: [memberUid] }];
  return directory;
}

for (const typed of [MAIL, 'ALICE']) {
  test(`TC-1935 a login as ${typed} searches the groups with the uid of the entry`, async () => {
    const { provider, directory } = await setup({ ...BY_MEMBER_UID, allowedGroups: ['orch-users'] }, posixDirectory('alice'));
    const user = await provider.complete(form(typed, ALICE.password), {});
    assert.deepEqual(user.groups, ['orch-users']);
    assert.equal(directory.searches[0]?.filter, `(|(uid=${typed})(mail=${typed}))`, 'userFilter gets the typed name');
    assert.equal(directory.searches[1]?.filter, '(memberUid=alice)');
  });
}

test('TC-1935 the uid of the entry is escaped in the group filter', async () => {
  const directory = posixDirectory('a(l)*');
  directory.users = [{ ...ALICE, uid: 'a(l)*' }];
  const { provider } = await setup(BY_MEMBER_UID, directory);
  const user = await provider.complete(form(MAIL, ALICE.password), {});
  assert.deepEqual(user.groups, ['orch-users']);
  assert.equal(directory.searches[1]?.filter, '(memberUid=a\\28l\\29\\2a)');
});

test('TC-1936 an entry without a value of idAttribute keeps the typed name in the group filter', async () => {
  const { provider, directory } = await setup({ ...BY_MEMBER_UID, idAttribute: 'employeeNumber' }, posixDirectory(MAIL));
  const user = await provider.complete(form(MAIL, ALICE.password), {});
  assert.deepEqual(user.groups, ['orch-users']);
  assert.equal(directory.searches[1]?.filter, `(memberUid=${MAIL})`);
  assert.equal(user.id, ALICE.dn);
});
