import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emailsIn, mask, Masker, maskValue } from '../../src/log/mask.ts';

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

/** The patterns of the mask before it was made linear. The new code must hide the same texts. */
const OLD_JWT = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?/g;
const OLD_EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{0,252}@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;

/** Texts of random pieces. The same seed gives the same texts in every run. */
function randomTexts(pieces: readonly string[], count: number): string[] {
  let seed = 7;
  const next = (limit: number): number => {
    seed = (seed * 48_271) % 2_147_483_647;
    return seed % limit;
  };
  return Array.from({ length: count }, () => Array.from({ length: 1 + next(24) }, () => pieces[next(pieces.length)] ?? '').join(''));
}

test('TC-814 mask hides the same JWT tokens as the pattern before', () => {
  for (const text of ['v1.eyJa.b.c', 'eyJa.b.', 'eyJ.eyJa.b', 'x_eyJa.b-eyJc.d', 'a-eyJa..eyJb.c.d.eyJe.f', ...randomTexts(['eyJ', 'eyJ', '.', '.', 'a', '-', '_', ' ', 'é'], 20_000)]) {
    assert.equal(mask(text, []), text.replace(OLD_JWT, '***'), JSON.stringify(text));
  }
});

test('TC-814 mask hides the same email addresses as the pattern before', () => {
  const glued = ['x@y.io_jdoe@example.com', 'a@b.com.c@d.org', '@ab.cd@ef.gh', `${'a'.repeat(300)}@example.com`];
  for (const text of [...glued, ...randomTexts(['a', 'b', '.', '.', '@', '@', '_', '%', ' ', 'co', '1', '-', 'x'.repeat(130)], 20_000)]) {
    assert.equal(mask(text, []), text.replace(OLD_EMAIL, '$1***@$2'), JSON.stringify(text));
  }
});

test('TC-814 mask stays fast on a long line that looks like many starts of a token or an address', () => {
  for (const [piece, hidden] of [['eyJ-', 'eyJ-'], ['.', '.'], ['a@', 'a@']] as const) {
    const text = piece.repeat(1_000_000 / piece.length);
    const started = performance.now();
    assert.equal(mask(`${text} v1.eyJa.b.c`, []), `${hidden.repeat(1_000_000 / piece.length)} v1.***`);
    // A pattern with quadratic time needs minutes here, a linear one far under 1 s.
    assert.ok(performance.now() - started < 10_000, `the mask took too long for ${piece}`);
  }
});

test('TC-1234 an e-mail address of the keep list stays, and a token or a secret never does (AC-313.6)', () => {
  const keep = new Set(['test@test.com', 'key@yourcompany.example']);
  const masker = new Masker();
  masker.register('key@yourcompany.example');
  assert.equal(masker.mask('TEST@test.com, jdoe@test.com, key@yourcompany.example', keep), 'TEST@test.com, j***@test.com, ***');
  assert.deepEqual(emailsIn('a Test@test.com, b <jdoe@yourcompany.example>. c@d and @octocat'), ['test@test.com', 'jdoe@yourcompany.example']);
});
