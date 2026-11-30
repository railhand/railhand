import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BLOCK } from './helpers.ts';
import { isLdapsUrl, LdapBlockSchema, LdapConfigSchema } from '../src/config.ts';

test('TC-1906 only ldaps URLs are allowed', () => {
  assert.equal(isLdapsUrl('ldaps://ldap.yourcompany.example'), true);
  assert.equal(isLdapsUrl('LDAPS://ldap.yourcompany.example:636'), true);
  for (const bad of ['ldap://x', 'ldap://ldap.yourcompany.example:389', 'http://x', 'ldaps://', 'ldaps://user:pw@host', 'ldaps:///x', 'ldaps://host/path', 'not a url']) {
    assert.equal(isLdapsUrl(bad), false, bad);
  }
});

test('TC-1906 the config schema refuses ldap://', () => {
  const checked = LdapConfigSchema.safeParse({ ldap: { ...BLOCK, url: 'ldap://x' } });
  assert.equal(checked.success, false);
  assert.equal(LdapConfigSchema.safeParse({ ldap: BLOCK }).success, true);
  assert.equal(LdapConfigSchema.safeParse({}).success, true);
});

test('config defaults and strict keys', () => {
  const block = LdapBlockSchema.parse(BLOCK);
  assert.equal(block.idAttribute, 'uid');
  assert.equal(block.nameAttribute, 'cn');
  assert.equal(block.mailAttribute, 'mail');
  assert.equal(block.groupNameAttribute, 'cn');
  assert.deepEqual(block.allowedGroups, []);
  assert.equal(block.timeoutSeconds, 10);
  assert.equal(LdapConfigSchema.safeParse({ ldap: { ...BLOCK, rejectUnauthorized: false } }).success, false);
  assert.equal(LdapConfigSchema.safeParse({ ldap: BLOCK, other: 1 }).success, false);
});

test('the filters need their placeholders and no unknown ones', () => {
  const bad = (patch: object): boolean => LdapConfigSchema.safeParse({ ldap: { ...BLOCK, ...patch } }).success;
  assert.equal(bad({ userFilter: '(uid=alice)' }), false);
  assert.equal(bad({ userFilter: 'uid={username}' }), false);
  assert.equal(bad({ userFilter: '(uid={username})(x={other})' }), false);
  assert.equal(bad({ groupFilter: '(cn={other})' }), false);
  assert.equal(bad({ groupFilter: '(member={dn}{x})' }), false);
  assert.equal(bad({ groupFilter: '(member={username})' }), true);
  assert.equal(bad({ groupFilter: undefined }), true);
});

test('allowedGroups needs a groupFilter, attribute names and the environment variable name are checked', () => {
  const bad = (patch: object): boolean => LdapConfigSchema.safeParse({ ldap: { ...BLOCK, ...patch } }).success;
  assert.equal(bad({ allowedGroups: ['orch-users'] }), true);
  assert.equal(bad({ allowedGroups: ['orch-users'], groupFilter: undefined }), false);
  assert.equal(bad({ idAttribute: 'uid)(x' }), false);
  assert.equal(bad({ bindPasswordEnv: 'not a name' }), false);
  assert.equal(bad({ timeoutSeconds: 0 }), false);
});

const GROUP = 'CN=railhand-users,OU=Groups,DC=corp,DC=example,DC=com';

test('TC-1912 a groupFilter without placeholder is allowed and is joined with the userFilter by AND', () => {
  const ok = (patch: object): boolean => LdapConfigSchema.safeParse({ ldap: { ...BLOCK, ...patch } }).success;
  assert.equal(ok({ groupFilter: '(cn=admins)' }), true);
  assert.equal(ok({ groupFilter: `(memberOf=${GROUP})` }), true);
  assert.equal(ok({ groupFilter: `(memberOf:1.2.840.113556.1.4.1941:=${GROUP})` }), true);
  assert.equal(ok({ userFilter: '(&(objectClass=user)(sAMAccountName={username}))', groupFilter: `(memberOf=${GROUP})` }), true);
  assert.equal(ok({ groupFilter: '(&(objectClass=groupOfNames)(member={dn}))' }), true);
});

test('TC-1912 a groupFilter without placeholder must be one balanced filter, and so must the userFilter', () => {
  const ok = (patch: object): boolean => LdapConfigSchema.safeParse({ ldap: { ...BLOCK, ...patch } }).success;
  assert.equal(ok({ groupFilter: '(a=1)(b=2)' }), false);
  assert.equal(ok({ groupFilter: '(a=1))(|(b=2)' }), false);
  assert.equal(ok({ groupFilter: '(&(a=1)(b=2)' }), false);
  assert.equal(ok({ userFilter: '(uid={username})(x=1)', groupFilter: '(cn=admins)' }), false);
  assert.equal(ok({ userFilter: '(uid={username})(x=1)' }), true, 'the old rule for userFilter stays when no AND is used');
});

test('TC-1912 allowedGroups needs a groupFilter with a placeholder', () => {
  const ok = (patch: object): boolean => LdapConfigSchema.safeParse({ ldap: { ...BLOCK, ...patch } }).success;
  assert.equal(ok({ groupFilter: '(cn=admins)', allowedGroups: ['admins'] }), false);
  assert.equal(ok({ groupFilter: '(member={username})', allowedGroups: ['admins'] }), true);
});
