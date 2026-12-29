import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mask, Masker, maskValue } from '../../src/log/mask.ts';

test('TC-814 mask replaces secrets, token formats, Bearer values and emails', () => {
  const secret = 'S3cr3t-value-42';
  const text = `a ${secret} b ghp_abc123 c Bearer xyz d jdoe@example.com`;
  assert.equal(mask(text, [secret]), 'a *** b *** c Bearer *** d j***@example.com');
});

test('TC-814 mask hides Bearer and Basic values in any letter case, as in the git header AUTHORIZATION: basic <value>', () => {
  assert.equal(mask('AUTHORIZATION: basic c2VjcmV0OnZhbHVl', []), 'AUTHORIZATION: basic ***');
  assert.equal(mask('authorization: bearer abc.def-123', []), 'authorization: bearer ***');
  assert.equal(mask('Authorization: Basic c2VjcmV0', []), 'Authorization: Basic ***');
});

test('TC-814 mask knows every token format of AC-804.2', () => {
  const samples = [
    'github_pat_11AAAA_bbbCCC',
    'gho_abcdef123',
    'ghs_abcdef123',
    'xoxb-1234-abcd',
    'sk-ant-api03-abc_DEF-123',
    'eyJhbGciOi.eyJzdWIiOi.c2lnbmF0dXJl',
  ];
  for (const sample of samples) assert.equal(mask(`token=${sample}!`, []), 'token=***!', sample);
  assert.equal(mask('Authorization: Basic dXNlcjpwYXNz', []), 'Authorization: Basic ***');
});

test('TC-814 mask ignores empty and very short secrets and masks the longest first', () => {
  assert.equal(mask('abc 1', ['', '1']), 'abc 1');
  assert.equal(mask('pass and password', ['pass', 'password']), '*** and ***');
  assert.equal(mask('no secrets here', []), 'no secrets here');
});

test('TC-814 Masker keeps registered secrets and maskValue works deep', () => {
  const masker = new Masker();
  masker.register('hunter22');
  masker.register(undefined);
  const value = { msg: 'pw hunter22', list: ['jdoe@example.com', 5], nested: { a: 'ghp_x1' }, flag: true, none: null };
  assert.deepEqual(maskValue(value, masker), {
    msg: 'pw ***',
    list: ['j***@example.com', 5],
    nested: { a: '***' },
    flag: true,
    none: null,
  });
  assert.equal(masker.mask('hunter22'), '***');
  assert.equal(masker.values.length, 1);
});

test('TC-814 mask stays fast on a very long line without an address, such as the progress dots of a test run', () => {
  const dots = '.'.repeat(200_000);
  const started = performance.now();
  assert.equal(mask(`${dots} jdoe@yourcompany.example`, []), `${dots} j***@yourcompany.example`);
  // A pattern with quadratic time needs more than 30 s here, a linear one far under 1 s.
  assert.ok(performance.now() - started < 10_000, 'the mask took too long');
});
