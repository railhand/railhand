import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runCheckCli } from '../lib/cli.ts';
import { main } from '../check-repo.ts';
import { APACHE_TEXT, README_OUTLINE, makeTree, pkg } from './helpers.ts';

const GOOD = {
  'package.json': pkg({ name: 'root', workspaces: ['packages/*'], devDependencies: { typescript: '6.0.3' } }),
  'packages/a/package.json': pkg({ name: '@railhand/a', dependencies: { zod: '4.6.7' } }),
  'packages/a/README.md': README_OUTLINE,
  'packages/a/AGENTS.md': '# a',
  'packages/a/LICENSE': APACHE_TEXT,
  'packages/a/src/index.ts': 'export {};\n',
  'docs/spec/tc-index.json': JSON.stringify({ schemaVersion: 1, manual: [], 'ci-job': [], tests: {} }),
  'docs/tasks-done.json': '["T-00"]',
  // The task of tasks-done.json must be defined, else check-spec-refs reports it.
  'docs/spec/plan.md': '| ID | Covers | Done when |\n|---|---|---|\n| T-00 | none | G-01 |\n',
};

test('check-repo runs all seven checks and exits with 0 when they pass', async (t) => {
  const root = await makeTree(t, GOOD);
  const logs: string[] = [];
  const code = await main(['--root', root], {}, (line) => logs.push(line));
  assert.equal(code, 0);
  const text = logs.join('\n');
  for (const name of ['blocked-words', 'package-docs', 'allowed-deps', 'long-strings', 'check-tc-ids', 'docs', 'check-spec-refs']) {
    assert.match(text, new RegExp(`^${name}: `, 'm'));
  }
  assert.match(text, /blocked-words: skipped/);
});

test('check-repo exits with 1 and prints every finding when a check fails', async (t) => {
  const root = await makeTree(t, { ...GOOD, 'packages/a/LICENSE': 'MIT' });
  const logs: string[] = [];
  const code = await main(['--root', root], {}, (line) => logs.push(line));
  assert.equal(code, 1);
  assert.match(logs.join('\n'), /LICENSE is not Apache License 2\.0/);
  assert.match(logs.join('\n'), /1 finding/);
});

test('check-repo reports a check that throws as a finding', async (t) => {
  const root = await makeTree(t, { ...GOOD, 'package.json': 'not json' });
  const logs: string[] = [];
  const code = await main(['--root', root], {}, (line) => logs.push(line));
  assert.equal(code, 1);
  assert.match(logs.join('\n'), /failed to run/);
});

test('runCheckCli prints a note, findings and a summary', async () => {
  const logs: string[] = [];
  const ok = await runCheckCli(() => Promise.resolve({ name: 'x', findings: [], note: 'skipped (no data)' }), [], {}, (l) => logs.push(l));
  assert.equal(ok, 0);
  assert.deepEqual(logs, ['x: skipped (no data)']);
  logs.length = 0;
  const bad = await runCheckCli(() => Promise.resolve({ name: 'x', findings: ['a:1', 'b:2'] }), [], {}, (l) => logs.push(l));
  assert.equal(bad, 1);
  assert.deepEqual(logs, ['a:1', 'b:2', 'x: 2 findings']);
});
