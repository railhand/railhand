import assert from 'node:assert/strict';
import { test } from 'node:test';
import { andFilters, escapeFilterValue, fillFilter, hasPlaceholder, isSingleFilter } from '../src/escape.ts';

test('TC-1905 a user name that tries an injection is escaped by RFC 4515 rules', () => {
  assert.equal(escapeFilterValue('a*)(uid=*'), 'a\\2a\\29\\28uid=\\2a');
});

test('TC-1905 backslash and NUL are escaped, plain text is not changed', () => {
  assert.equal(escapeFilterValue('a\\b\u0000c'), 'a\\5cb\\00c');
  assert.equal(escapeFilterValue('alice.smith-1@yourcompany.example'), 'alice.smith-1@yourcompany.example');
});

test('TC-1905 the filter of the search has the escaped user name', () => {
  assert.equal(fillFilter('(uid={username})', { username: 'a*)(uid=*' }), '(uid=a\\2a\\29\\28uid=\\2a)');
});

test('TC-1905 fillFilter fills each placeholder once and does not fill a placeholder inside a value', () => {
  const filled = fillFilter('(&(member={dn})(cn={username}))', { username: '{dn}', dn: 'uid=a,dc=yourcompany,dc=example' });
  assert.equal(filled, '(&(member=uid=a,dc=yourcompany,dc=example)(cn={dn}))');
});

test('TC-1905 fillFilter leaves a placeholder without a value as an error', () => {
  assert.throws(() => fillFilter('(member={dn})', { username: 'a' }), /dn/);
});

test('TC-1911 andFilters joins complete filters and the escaped user name stays inside its part', () => {
  const user = fillFilter('(&(objectClass=user)(sAMAccountName={username}))', { username: 'a)(memberOf=*' });
  assert.equal(andFilters(user, '(memberOf=cn=g)'), '(&(&(objectClass=user)(sAMAccountName=a\\29\\28memberOf=\\2a))(memberOf=cn=g))');
});

test('TC-1911 hasPlaceholder and isSingleFilter', () => {
  assert.equal(hasPlaceholder('(member={dn})'), true);
  assert.equal(hasPlaceholder('(cn={username})'), true);
  assert.equal(hasPlaceholder('(memberOf=cn=g)'), false);
  assert.equal(isSingleFilter('(&(a=1)(b=2))'), true);
  assert.equal(isSingleFilter('(a=\\29)'), true);
  for (const bad of ['', 'a=1', '(a=1)(b=2)', '(a=1', '(a=1))(', ')(']) assert.equal(isSingleFilter(bad), false, bad);
});
