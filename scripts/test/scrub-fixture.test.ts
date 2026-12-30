import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { main, scrubText } from '../scrub-fixture.ts';
import { makeTree } from './helpers.ts';

// Token-like values are built at run time so that no scanner sees a real-looking token in this file.
const GH_TOKEN = `ghp_${'A1b2C3d4'.repeat(5)}`;
const ANTHROPIC_KEY = `sk-ant-api03-${'xY9_-'.repeat(8)}`;

test('TC-1312 scrub-fixture keeps package versions such as typescript@5.0.1 and changes real emails', () => {
  const out = scrubText('"typescript@5.0.1" and "pkg@1.2.3" and "jdoe@corp.example"');
  assert.equal(out.text, '"typescript@5.0.1" and "pkg@1.2.3" and "user@example.com"');
  assert.equal(out.count, 1);
});

test('TC-1312 scrub-fixture replaces a token, an email and a home folder', () => {
  const input = `{"token":"${GH_TOKEN}","user":"jdoe@corp.example","cwd":"/Users/jdoe/project"}`;
  const out = scrubText(input);
  assert.ok(!out.text.includes(GH_TOKEN));
  assert.ok(!out.text.includes('jdoe@corp.example'));
  assert.ok(!out.text.includes('/Users/jdoe'));
  assert.ok(out.text.includes('REDACTED_TOKEN'));
  assert.ok(out.text.includes('user@example.com'));
  assert.ok(out.text.includes('/Users/user/project'));
  assert.equal(out.count, 3);
});

test('scrub-fixture handles other token kinds and home folder styles', () => {
  const lines = [
    `key=${ANTHROPIC_KEY}`,
    `Authorization: Bearer ${'abcDEF123456'.repeat(3)}`,
    `aws AKIAABCDEFGHIJKLMNOP`,
    `jwt eyJ${'a'.repeat(20)}.eyJ${'b'.repeat(20)}.${'c'.repeat(20)}`,
    'slack xoxb-1234567890-abcdefghij',
    'linux /home/alice/work and windows C:\\\\Users\\\\Bob\\\\x and C:\\Users\\Bob\\y',
  ].join('\n');
  const out = scrubText(lines);
  assert.ok(!/sk-ant|AKIA|eyJ|xoxb|alice|Bob|abcDEF123456/.test(out.text));
  assert.ok(out.text.includes('/home/user/work'));
  assert.ok(out.text.includes('C:\\\\Users\\\\user\\\\x'));
  assert.ok(out.text.includes('C:\\Users\\user\\y'));
});

test('scrub-fixture keeps placeholders and is idempotent', () => {
  const once = scrubText(`mail a@b.example path /Users/someone/x token ${GH_TOKEN}`).text;
  const twice = scrubText(once);
  assert.equal(twice.text, once);
  assert.equal(twice.count, 0);
});

test('scrub-fixture rewrites files and folders in place', async (t) => {
  const root = await makeTree(t, {
    'one.json': '{"mail":"x@y.example"}',
    'dir/two.txt': 'home /home/bob/x',
    'dir/three.txt': 'nothing to scrub',
  });
  const logs: string[] = [];
  const code = await main([join(root, 'one.json'), join(root, 'dir')], (line) => logs.push(line));
  assert.equal(code, 0);
  assert.equal(await readFile(join(root, 'one.json'), 'utf8'), '{"mail":"user@example.com"}');
  assert.equal(await readFile(join(root, 'dir/two.txt'), 'utf8'), 'home /home/user/x');
  assert.equal(logs.length, 2);
});

test('scrub-fixture --check changes nothing and fails when a file needs a scrub', async (t) => {
  const root = await makeTree(t, { 'a.txt': 'mail x@y.example', 'b.txt': 'clean' });
  const logs: string[] = [];
  const bad = await main(['--check', join(root, 'a.txt')], (line) => logs.push(line));
  const good = await main(['--check', join(root, 'b.txt')], (line) => logs.push(line));
  assert.equal(bad, 1);
  assert.equal(good, 0);
  assert.equal(await readFile(join(root, 'a.txt'), 'utf8'), 'mail x@y.example');
});

test('scrub-fixture prints usage without arguments and fails for a missing file', async () => {
  const logs: string[] = [];
  assert.equal(await main([], (line) => logs.push(line)), 2);
  assert.match(logs.join('\n'), /Usage/);
  assert.equal(await main(['/definitely/missing/file.json'], (line) => logs.push(line)), 2);
});

test('scrub-fixture replaces a Slack webhook URL, an npm token and a Basic authorization value', () => {
  const slack = ['https://hooks.slack.com/services', 'T0123ABCDE', 'B0123ABCDE', 'abcDEF1234567890abcDEF12'].join('/');
  const npmToken = ['npm', 'aB3dE6gH9jK2mN5pQ8sT1vW4yZ7bC0eF3hJ6'].join('_');
  const basic = 'Authorization: Basic dXNlcjpzZWNyZXQtcGFzc3dvcmQ=';
  const out = scrubText([`hook ${slack}`, `//registry.npmjs.org/:_authToken=${npmToken}`, basic, 'Basic configuration of the tool'].join('\n'));
  assert.ok(!out.text.includes('0123ABCDE') && !out.text.includes('abcDEF1234567890abcDEF12'));
  assert.ok(!out.text.includes(npmToken));
  assert.ok(!out.text.includes('dXNlcjpzZWNyZXQ'));
  assert.ok(out.text.includes('Authorization: Basic REDACTED_TOKEN'));
  assert.ok(out.text.includes('Basic configuration of the tool'));
  assert.equal(out.count, 3);
  assert.equal(scrubText(out.text).count, 0);
});

test('TC-1312 scrub-fixture replaces the user name in the encoded project path of a recording', () => {
  const line = '{"cwd":"/Users/jdoe/scratch/x","memory_paths":{"auto":"/Users/jdoe/.claude/projects/-Users-jdoe-scratch-x/memory/"}}';
  const out = scrubText(line);
  assert.equal(out.text, '{"cwd":"/Users/user/scratch/x","memory_paths":{"auto":"/Users/user/.claude/projects/-Users-user-scratch-x/memory/"}}');
  assert.equal(out.count, 3);
  assert.equal(scrubText(out.text).count, 0);
});

test('TC-1312 scrub-fixture replaces an encoded user name with other characters as a whole, for Linux and Windows too', () => {
  const lines = [
    'cwd /home/jdoe/x, also /home/jdoe.x/y',
    'linux -home-jdoe-x-y and -home-jdoe-x',
    'C:\\\\Users\\\\Jane_Roe\\\\x saved in C--Users-Jane-Roe-x',
    'a folder -home-jdoex-y of another name stays',
  ].join('\n');
  const out = scrubText(lines);
  assert.equal(
    out.text,
    ['cwd /home/user/x, also /home/user/y', 'linux -home-user-y and -home-user', 'C:\\\\Users\\\\user\\\\x saved in C--Users-user-x', 'a folder -home-jdoex-y of another name stays'].join('\n'),
  );
});
