import assert from 'node:assert/strict';
import { test } from 'node:test';
import { errorCode, errorFromHttp, errorMessage, isOrchError, OrchError } from '../src/index.ts';

const NOW = new Date('2026-10-28T10:00:00Z');

test('TC-106 errorFromHttp maps status codes to error kinds', () => {
  const expected: [number, string][] = [
    [408, 'transient'],
    [429, 'transient'],
    [503, 'transient'],
    [401, 'permanent'],
    [422, 'permanent'],
    [302, 'unknown'],
  ];
  for (const [status, kind] of expected) {
    const error = errorFromHttp(status, new Headers(), NOW);
    assert.ok(error instanceof OrchError);
    assert.equal(error.kind, kind, `status ${String(status)}`);
    assert.equal(error.httpStatus, status);
    assert.equal(error.retryAfterMs, undefined);
  }
});

test('TC-106 errorFromHttp covers the whole range of each class', () => {
  for (const status of [500, 502, 599]) assert.equal(errorFromHttp(status, new Headers(), NOW).kind, 'transient');
  for (const status of [400, 403, 404]) assert.equal(errorFromHttp(status, new Headers(), NOW).kind, 'permanent');
  for (const status of [200, 301, 409, 418, 600]) assert.equal(errorFromHttp(status, new Headers(), NOW).kind, 'unknown');
});

test('TC-106 OrchError keeps kind, system and options', () => {
  const error = new OrchError('agent', 'run failed', { system: 'claude-code', retryAfterMs: 5, httpStatus: 500, details: { a: 1 } });
  assert.equal(error.name, 'OrchError');
  assert.equal(error.message, 'run failed');
  assert.equal(error.kind, 'agent');
  assert.equal(error.system, 'claude-code');
  assert.equal(error.retryAfterMs, 5);
  assert.equal(error.httpStatus, 500);
  assert.deepEqual(error.details, { a: 1 });
  const plain = new OrchError('unknown', 'x');
  assert.equal(plain.system, 'unknown');
  assert.equal(plain.retryAfterMs, undefined);
  assert.equal(plain.httpStatus, undefined);
});

test('TC-106 errorFromHttp uses the system and the message of the caller', () => {
  const error = errorFromHttp(404, new Headers(), NOW, { system: 'github', message: 'Repository not found' });
  assert.equal(error.system, 'github');
  assert.equal(error.message, 'Repository not found');
  assert.equal(errorFromHttp(404, new Headers(), NOW).system, 'http');
  assert.equal(errorFromHttp(404, new Headers(), NOW).message, 'HTTP 404');
});

test('TC-106 isOrchError accepts OrchError and error-like copies, and rejects other values', () => {
  assert.equal(isOrchError(new OrchError('transient', 'x')), true);
  const copy = Object.assign(new Error('x'), { name: 'OrchError', kind: 'permanent', system: 's' });
  assert.equal(isOrchError(copy), true);
  assert.equal(isOrchError(new Error('x')), false);
  assert.equal(isOrchError('x'), false);
  assert.equal(isOrchError(undefined), false);
  assert.equal(isOrchError(Object.assign(new Error('x'), { name: 'OrchError', kind: 'bad', system: 's' })), false);
});

test('TC-107 Retry-After in seconds gives retryAfterMs', () => {
  const error = errorFromHttp(429, new Headers({ 'Retry-After': '7' }), NOW);
  assert.equal(error.retryAfterMs, 7000);
});

test('TC-107 Retry-After as an HTTP date gives the delay from now', () => {
  const date = new Date(NOW.getTime() + 30_000).toUTCString();
  const error = errorFromHttp(429, new Headers({ 'Retry-After': date }), NOW);
  assert.equal(error.retryAfterMs, 30_000);
});

test('TC-107 x-ratelimit-remaining 0 with a reset time gives the delay and makes a 403 transient', () => {
  const reset = String(Math.floor(NOW.getTime() / 1000) + 45);
  const headers = new Headers({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset });
  const error = errorFromHttp(403, headers, NOW);
  assert.equal(error.retryAfterMs, 45_000);
  assert.equal(error.kind, 'transient');
  assert.equal(errorFromHttp(429, headers, NOW).retryAfterMs, 45_000);
});

test('TC-107 a past date, a bad value and a remaining count above 0 give no delay or zero', () => {
  const past = new Date(NOW.getTime() - 5000).toUTCString();
  assert.equal(errorFromHttp(429, new Headers({ 'Retry-After': past }), NOW).retryAfterMs, 0);
  assert.equal(errorFromHttp(429, new Headers({ 'Retry-After': 'soon' }), NOW).retryAfterMs, undefined);
  const reset = String(Math.floor(NOW.getTime() / 1000) + 45);
  const some = new Headers({ 'x-ratelimit-remaining': '3', 'x-ratelimit-reset': reset });
  assert.equal(errorFromHttp(403, some, NOW).retryAfterMs, undefined);
  assert.equal(errorFromHttp(403, some, NOW).kind, 'permanent');
  const noReset = new Headers({ 'x-ratelimit-remaining': '0' });
  assert.equal(errorFromHttp(403, noReset, NOW).retryAfterMs, undefined);
  const badReset = new Headers({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': 'abc' });
  assert.equal(errorFromHttp(403, badReset, NOW).retryAfterMs, undefined);
  const oldReset = new Headers({ 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '10' });
  assert.equal(errorFromHttp(403, oldReset, NOW).retryAfterMs, 0);
});

test('TC-107 Retry-After wins over the rate limit headers', () => {
  const headers = new Headers({ 'Retry-After': '2', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '9999999999' });
  assert.equal(errorFromHttp(429, headers, NOW).retryAfterMs, 2000);
});

test('TC-106 errorMessage gives the message of an Error and the text of any other value', () => {
  assert.equal(errorMessage(new Error('boom')), 'boom');
  assert.equal(errorMessage('plain'), 'plain');
  assert.equal(errorMessage(42), '42');
  assert.equal(errorMessage(null), 'null');
  assert.equal(errorMessage(undefined), 'undefined');
});

test('TC-106 errorCode gives the code string of a Node.js error and undefined for anything else', () => {
  assert.equal(errorCode(Object.assign(new Error('x'), { code: 'ENOENT' })), 'ENOENT');
  assert.equal(errorCode(new Error('x')), undefined);
  assert.equal(errorCode(Object.assign(new Error('x'), { code: 12 })), undefined);
  assert.equal(errorCode(null), undefined);
  assert.equal(errorCode(undefined), undefined);
  assert.equal(errorCode('ENOENT'), undefined);
  assert.equal(errorCode({ code: 'EBUSY' }), undefined);
});

test('TC-107 a Retry-After that is no number of seconds and no HTTP date gives no delay', () => {
  for (const value of ['-1', 'abc 5', '2001-01-01']) {
    assert.equal(errorFromHttp(429, new Headers({ 'Retry-After': value }), NOW).retryAfterMs, undefined, value);
  }
  // With the rate limit headers the reset time counts.
  const reset = String(Math.floor(NOW.getTime() / 1000) + 45);
  const headers = new Headers({ 'Retry-After': '-1', 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': reset });
  assert.equal(errorFromHttp(429, headers, NOW).retryAfterMs, 45_000);
  // The older HTTP date forms also start with the name of a weekday.
  const long = new Headers({ 'Retry-After': 'Wednesday, 28-Oct-26 10:00:30 GMT' });
  assert.equal(errorFromHttp(429, long, NOW).retryAfterMs, 30_000);
});
