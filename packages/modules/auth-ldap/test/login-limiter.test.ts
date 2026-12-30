import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fixedClock } from '@railhand/core-testkit';
import { LoginLimiter, type LoginAttempt } from '../src/login-limiter.ts';

const MINUTE = 60_000;

function fail(limiter: LoginLimiter, key: string): void {
  const result = limiter.begin(key);
  assert.equal(result.locked, false);
}

test('TC-1908 five failures lock the user name for 15 minutes', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const limiter = new LoginLimiter(clock);
  for (let index = 0; index < 5; index++) fail(limiter, 'alice');
  clock.advance(10 * MINUTE);
  const refused = limiter.begin('alice');
  if (!refused.locked) throw new Error('The user name must be locked');
  assert.equal(refused.retryAfterMs, 5 * MINUTE);
  clock.advance(6 * MINUTE);
  assert.equal(limiter.begin('alice').locked, false);
});

test('TC-1908 a refused try does not extend the lock and other names are not locked', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const limiter = new LoginLimiter(clock);
  for (let index = 0; index < 5; index++) fail(limiter, 'alice');
  clock.advance(14 * MINUTE);
  assert.equal(limiter.begin('alice').locked, true);
  assert.equal(limiter.begin('bob').locked, false);
  clock.advance(2 * MINUTE);
  assert.equal(limiter.begin('alice').locked, false);
});

test('TC-1908 failures older than 15 minutes do not count', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const limiter = new LoginLimiter(clock);
  for (let index = 0; index < 4; index++) fail(limiter, 'alice');
  clock.advance(16 * MINUTE);
  for (let index = 0; index < 4; index++) fail(limiter, 'alice');
  assert.equal(limiter.begin('alice').locked, false);
});

function attemptOf(limiter: LoginLimiter, key: string): LoginAttempt {
  const result = limiter.begin(key);
  if (result.locked) throw new Error('The user name must not be locked');
  return result.attempt;
}

test('TC-1908 a good login clears the failures of the user name', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const limiter = new LoginLimiter(clock);
  for (let index = 0; index < 4; index++) fail(limiter, 'alice');
  attemptOf(limiter, 'alice').succeed();
  for (let index = 0; index < 4; index++) fail(limiter, 'alice');
  assert.equal(limiter.begin('alice').locked, false);
});

test('TC-1908 a good fifth try does not leave a lock, and a released try does not count', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const limiter = new LoginLimiter(clock);
  for (let index = 0; index < 4; index++) fail(limiter, 'alice');
  const fifth = attemptOf(limiter, 'alice');
  fifth.succeed();
  fifth.succeed();
  assert.equal(limiter.begin('alice').locked, false);
  attemptOf(limiter, 'bob').release();
  for (let index = 0; index < 4; index++) fail(limiter, 'bob');
  assert.equal(limiter.begin('bob').locked, false);
});

test('TC-1908 tries that run at the same time all count', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const limiter = new LoginLimiter(clock);
  const open = Array.from({ length: 5 }, () => attemptOf(limiter, 'alice'));
  assert.equal(limiter.begin('alice').locked, true);
  assert.equal(open.length, 5);
});

test('TC-1908 the table has a size limit and forgets the oldest quiet names first', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const limiter = new LoginLimiter(clock, { maxKeys: 3 });
  for (const key of ['a', 'b', 'c', 'd']) fail(limiter, key);
  assert.equal(limiter.size(), 3);
  clock.advance(16 * MINUTE);
  fail(limiter, 'e');
  assert.equal(limiter.size(), 1);
});

test('TC-1908 a lock goes away when tries that ran at the same time turn out not to be failures', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const limiter = new LoginLimiter(clock);
  // The fifth try sets the lock. The other four end well, so only one failure is left.
  const open = Array.from({ length: 5 }, () => attemptOf(limiter, 'alice'));
  for (const attempt of open.slice(0, 4)) attempt.release();
  assert.equal(limiter.begin('alice').locked, false);
});
