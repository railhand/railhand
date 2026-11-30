import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isFresh, parseDuration } from '../../src/knowledge/freshness.ts';

const META = { validated: '2026-10-20T00:00:00Z', inputsHash: 'aaa' };

test('TC-511 a file is fresh while validated plus ttl is in the future', () => {
  assert.equal(isFresh(META, '7d', 'aaa', new Date('2026-10-26T23:59:00Z')), true);
  assert.equal(isFresh(META, '7d', 'aaa', new Date('2026-10-27T00:01:00Z')), false);
});

test('TC-511 the exact end of the ttl is already expired', () => {
  assert.equal(isFresh(META, '7d', 'aaa', new Date('2026-10-27T00:00:00Z')), false);
});

test('TC-512 a changed input hash expires a fresh file', () => {
  assert.equal(isFresh(META, '7d', 'bbb', new Date('2026-10-21T00:00:00Z')), false);
});

test('TC-511 a validated time that is not a date is expired', () => {
  assert.equal(isFresh({ validated: 'soon', inputsHash: 'aaa' }, '7d', 'aaa', new Date('2026-10-21T00:00:00Z')), false);
});

test('TC-511 parseDuration knows minutes, hours and days and rejects other text', () => {
  assert.equal(parseDuration('30m'), 30 * 60_000);
  assert.equal(parseDuration('2h'), 2 * 3_600_000);
  assert.equal(parseDuration('90d'), 90 * 86_400_000);
  assert.throws(() => parseDuration('1w'), /duration/);
});
