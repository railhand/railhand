import assert from 'node:assert/strict';
import { test } from 'node:test';
import { limiterKey, readCredentials } from '../src/input.ts';

test('TC-1923 a user name with a control character is refused at both ends of the range', () => {
  for (const bad of ['a\u0000b', 'a\u0001b', 'a\u001fb', 'a\u007fb', 'a\nb', 'a\tb']) {
    assert.equal(readCredentials({ username: bad, password: 'secret-1' }), 'The user name is not valid');
  }
});

test('TC-1923 a user name next to the control range is accepted', () => {
  assert.deepEqual(readCredentials({ username: 'a b', password: 'secret-1' }), { username: 'a b', password: 'secret-1' });
  assert.deepEqual(readCredentials({ username: 'a\u0080b', password: 'secret-1' }), { username: 'a\u0080b', password: 'secret-1' });
});

test('TC-1923 an empty user name or an empty password is refused, and a NUL in the password too', () => {
  assert.equal(readCredentials({ username: ' ', password: 'secret-1' }), 'Enter your user name and password');
  assert.equal(readCredentials({ username: 'alice', password: '' }), 'Enter your user name and password');
  assert.equal(readCredentials({ username: 'alice', password: 'a\u0000b' }), 'The password is not valid');
});

test('TC-1923 more spaces or other kinds of spaces inside a name give the same limit key', () => {
  // The directory ignores extra inner spaces, so these texts can all find one account.
  for (const name of ['John  Smith', 'john   smith', 'John\u00a0 Smith', 'John\u2003\u3000Smith']) {
    assert.equal(limiterKey(name), 'john smith', JSON.stringify(name));
  }
  assert.notEqual(limiterKey('johnsmith'), limiterKey('john smith'));
  // Another letter case and the full width form of a letter are the same name too.
  assert.equal(limiterKey('JOHN Smith'), 'john smith');
  assert.equal(limiterKey('\uff2aohn smith'), 'john smith');
});
