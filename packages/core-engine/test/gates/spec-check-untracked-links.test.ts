import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { SpecFiles } from '@railhand/core-api';
import { tempDir } from '@railhand/core-testkit';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { collectDiff } from '../../src/gates/diff.ts';
import { runGates } from '../../src/gates/runner.ts';
import { checkSpec } from '../../src/gates/spec-check.ts';
import { at, gateDeps, gateInput, makeRepo } from './helpers.ts';

const CFG = CoreConfigSchema.parse({}).gates.spec;
const run = promisify(execFile);
const windows = process.platform === 'win32';

const BODY = ['API Endpoints', 'Data Models', 'Error Handling', 'Test Scenarios', 'Acceptance Criteria', 'Out of Scope']
  .map((name) => `## ${name}\n\nSomething about ${name.toLowerCase()} with 3 items.\n`)
  .join('\n');

function spec(content: string): SpecFiles {
  return { index: '# Index\n', parts: [{ number: 1, title: 'One', slug: 'one', content }] };
}

test('an ID with digits does not turn off the vague word check', () => {
  const lines = ['- AC-001.1 The API must be fast.', '- REQ-001 The page is user-friendly.', '- TC-001 The response is robust.'];
  const findings = checkSpec(spec(`${BODY}\n${lines.join('\n')}\n`), 'feature', '', CFG).filter((finding) => finding.ruleId === 'spec/vague-word');
  assert.deepEqual(findings.map((finding) => finding.quote).sort(), ['- AC-001.1 The API must be fast.', '- REQ-001 The page is user-friendly.', '- TC-001 The response is robust.']);
});

test('a number in the sentence still allows a vague word', () => {
  const findings = checkSpec(spec(`${BODY}\n- AC-001.1 The API must be fast: p95 under 200 ms.\n`), 'feature', '', CFG);
  assert.deepEqual(findings.filter((finding) => finding.ruleId === 'spec/vague-word'), []);
});

test('an untracked symlink is shown by its target and not followed, and a FIFO does not hang the diff', { skip: windows, timeout: 20_000 }, async (t) => {
  const repo = await makeRepo(t);
  const outside = await tempDir(t);
  await writeFile(join(outside, 'secret.txt'), 'AKIAIOSFODNN7EXAMPLE\nline2\n');
  await symlink(join(outside, 'secret.txt'), join(repo, 'link.txt'));
  await run('mkfifo', [join(repo, 'pipe.fifo')]);
  const diff = await collectDiff(repo, 'main');
  assert.equal(diff.text.includes('AKIAIOSFODNN7EXAMPLE'), false);
  const files = diff.files.map((file) => file.path).sort();
  assert.deepEqual(files, ['link.txt']);
  assert.deepEqual(at(diff.files, 0).added.map((line) => line.text), [join(outside, 'secret.txt')]);
});

test('a profile path that goes through a link out of the checkout deletes nothing outside', { skip: windows }, async (t) => {
  const repo = await makeRepo(t);
  const outside = await tempDir(t);
  await writeFile(join(outside, 'victim.xml'), 'keep me');
  await symlink(outside, join(repo, 'out'));
  const profile = { commands: { fastTest: 'true' }, coverageReport: 'out/victim.xml', testResults: ['out/'] };
  const results = await runGates(await gateInput(t, repo, { gates: [3], profile, changedModules: ['.'] }), gateDeps());
  assert.equal(at(results, 0).status, 'ERROR');
  assert.match(at(results, 0).reason, /outside the checkout/);
  assert.equal(await readFile(join(outside, 'victim.xml'), 'utf8'), 'keep me');
});
