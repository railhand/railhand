import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixedClock } from '@railhand/core-testkit';
import { LoginGuard, type GuardResult } from '../src/login-guard.ts';
import { sourceKey } from '../src/input.ts';

const MINUTE = 60_000;

function fail(guard: LoginGuard, user: string, source?: string): void {
  const result = guard.begin(user, source);
  assert.equal(result.locked, false, `${user} from ${source ?? 'nowhere'} must not be locked`);
}

function scopeOf(result: GuardResult): string {
  return result.locked ? result.scope : 'open';
}

test('TC-1916 the three tables are bounded and the oldest quiet key goes first', () => {
  const guard = new LoginGuard(fixedClock('2026-10-28T10:00:00Z'), { source: { maxKeys: 3 }, pair: { maxKeys: 4 }, user: { maxKeys: 5 } });
  for (let index = 0; index < 20; index++) fail(guard, `user${String(index)}`, `10.0.0.${String(index)}`);
  assert.deepEqual(guard.sizes(), { source: 3, pair: 4, user: 5 });
});

test('TC-1916 a locked key stays while a quiet key can go', () => {
  const guard = new LoginGuard(fixedClock('2026-10-28T10:00:00Z'), { pair: { maxKeys: 3 } });
  for (let index = 0; index < 5; index++) fail(guard, 'alice', '10.0.0.1');
  for (let index = 0; index < 10; index++) fail(guard, `quiet${String(index)}`, '10.0.0.2');
  assert.equal(scopeOf(guard.begin('alice', '10.0.0.1')), 'pair');
});

test('TC-1916 a flood of source keys does not remove the locks of user names', () => {
  const guard = new LoginGuard(fixedClock('2026-10-28T10:00:00Z'), { source: { maxKeys: 2 } });
  for (let index = 0; index < 5; index++) fail(guard, 'alice', '10.0.0.1');
  for (let index = 0; index < 30; index++) fail(guard, `other${String(index)}`, `10.1.0.${String(index)}`);
  assert.equal(scopeOf(guard.begin('alice', '10.0.0.1')), 'pair');
});

test('TC-1916 a flood of user names does not remove the lock of a source', () => {
  const guard = new LoginGuard(fixedClock('2026-10-28T10:00:00Z'), { source: { maxFailures: 3 }, pair: { maxKeys: 2 }, user: { maxKeys: 2 } });
  for (let index = 0; index < 3; index++) fail(guard, `name${String(index)}`, '10.0.0.1');
  for (let index = 0; index < 30; index++) fail(guard, `flood${String(index)}`, `10.2.0.${String(index)}`);
  assert.equal(scopeOf(guard.begin('anyone', '10.0.0.1')), 'source');
});

test('TC-1916 a refused try leaves no trace in the other tables', () => {
  const guard = new LoginGuard(fixedClock('2026-10-28T10:00:00Z'), { source: { maxFailures: 2 } });
  fail(guard, 'a', '10.0.0.1');
  fail(guard, 'b', '10.0.0.1');
  const before = guard.sizes();
  assert.equal(scopeOf(guard.begin('c', '10.0.0.1')), 'source');
  assert.deepEqual(guard.sizes(), before);
});

test('TC-1913 a request without an address is not counted by the source table', () => {
  const guard = new LoginGuard(fixedClock('2026-10-28T10:00:00Z'));
  for (let index = 0; index < 30; index++) fail(guard, `user${String(index)}`);
  assert.deepEqual(guard.sizes().source, 0);
});

test('TC-1913 a good login releases only its own failure in the source table', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const guard = new LoginGuard(clock, { source: { maxFailures: 3 } });
  fail(guard, 'a', '10.0.0.1');
  fail(guard, 'b', '10.0.0.1');
  const good = guard.begin('c', '10.0.0.1');
  if (good.locked) throw new Error('The try must be open');
  good.attempt.succeed();
  assert.equal(guard.begin('d', '10.0.0.1').locked, false);
  assert.equal(scopeOf(guard.begin('e', '10.0.0.1')), 'source');
  clock.advance(16 * MINUTE);
  assert.equal(guard.begin('e', '10.0.0.1').locked, false);
});

test('TC-1915 a good login does not clear the failures of the user name from other sources', () => {
  const guard = new LoginGuard(fixedClock('2026-10-28T10:00:00Z'), { user: { maxFailures: 4 } });
  for (let index = 0; index < 3; index++) fail(guard, 'alice', `10.0.0.${String(index)}`);
  const good = guard.begin('alice', '10.0.9.9');
  if (good.locked) throw new Error('The try must be open');
  good.attempt.succeed();
  assert.equal(guard.begin('alice', '10.0.9.8').locked, false);
  assert.equal(scopeOf(guard.begin('alice', '10.0.9.7')), 'user');
});

test('TC-1914 a released try does not count in any table', () => {
  const guard = new LoginGuard(fixedClock('2026-10-28T10:00:00Z'), { source: { maxFailures: 2 }, pair: { maxFailures: 2 }, user: { maxFailures: 2 } });
  for (let index = 0; index < 5; index++) {
    const result = guard.begin('alice', '10.0.0.1');
    if (result.locked) throw new Error('The try must be open');
    result.attempt.release();
  }
  assert.deepEqual(guard.sizes(), { source: 0, pair: 0, user: 0 });
});

test('TC-1913 sourceKey trims, lowers the case and drops the IPv4 mapping', () => {
  assert.equal(sourceKey(undefined), undefined);
  assert.equal(sourceKey('  '), undefined);
  assert.equal(sourceKey(' 10.0.0.1 '), '10.0.0.1');
  assert.equal(sourceKey('::FFFF:10.0.0.1'), '10.0.0.1');
});

test('TC-1918 sourceKey groups an IPv6 address by its first 64 bits', () => {
  const key = sourceKey('2001:DB8:0:1::1');
  assert.equal(key, '2001:db8:0:1::/64');
  assert.equal(sourceKey('2001:db8:0:1:ffff:ffff:ffff:ffff'), key, 'the last 64 bits do not matter');
  assert.equal(sourceKey('2001:0db8:0000:0001:0:0:0:5'), key, 'the long form is the same key');
  assert.notEqual(sourceKey('2001:db8:0:2::1'), key, 'another /64 is another key');
  assert.equal(sourceKey('fe80::1%eth0'), 'fe80:0:0:0::/64', 'a zone id is dropped');
  assert.equal(sourceKey('::ffff:a00:1'), '10.0.0.1', 'the mapped IPv4 address in hex form is an IPv4 key');
  assert.equal(sourceKey('::1'), '0:0:0:0::/64');
});
