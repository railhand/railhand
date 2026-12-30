import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { REPO_ROOT } from '../lib/cli.ts';
import { readJsonObject } from '../lib/files.ts';
import { runCapture } from '../lib/run.ts';
import { checkVersions } from '../release-versions.ts';

/** The output of `npm pkg get version --workspaces --json` of npm 11 and of npm 12. */
const NPM_11 = JSON.stringify({ '@s/a': '1.2.0', '@s/b': '1.2.0' });
const NPM_12 = JSON.stringify({ '@s/a': { version: '1.2.0' }, '@s/b': { version: '1.2.0' } });

function check(tag: string, listing: string): { code: number; log: string } {
  const lines: string[] = [];
  const code = checkVersions(tag, listing, (line) => lines.push(line));
  return { code, log: lines.join('\n') };
}

test('TC-1005 the release guard passes a tag that matches, with the output of npm 11 and of npm 12', () => {
  for (const listing of [NPM_11, NPM_12]) {
    assert.equal(check('v1.2.0', listing).code, 0, listing);
    assert.equal(check('1.2.0', listing).code, 0, listing);
  }
});

test('TC-1005 the release guard names each package with another version', () => {
  const found = check('v1.3.0', JSON.stringify({ '@s/a': '1.3.0', '@s/b': { version: '1.2.0' }, '@s/c': {} }));
  assert.equal(found.code, 1);
  assert.equal(found.log, 'The tag 1.3.0 differs from: @s/b 1.2.0, @s/c (no version). Nothing is published.');
});

test('TC-1005 the release guard fails when npm gave no package list', () => {
  for (const listing of ['', 'npm error something', '{}', '[]', 'null']) {
    const found = check('v1.2.0', listing);
    assert.equal(found.code, 1, listing);
    assert.match(found.log, /Cannot read the package versions/);
  }
});

test('TC-1005 the command of the release guard reads the list of the real npm from stdin', async () => {
  const listing = await runCapture('npm', ['pkg', 'get', 'version', '--workspaces', '--json'], REPO_ROOT);
  assert.equal(listing.code, 0, listing.stderr);
  const { version } = await readJsonObject(join(REPO_ROOT, 'packages', 'cli', 'package.json'));
  const script = join(REPO_ROOT, 'scripts', 'release-versions.ts');
  const run = (...args: string[]): { status: number | null; stdout: string } => spawnSync(process.execPath, [script, ...args], { input: listing.stdout, encoding: 'utf8' });
  assert.equal(run(`v${String(version)}`).status, 0, run(`v${String(version)}`).stdout);
  assert.equal(run('v0.0.0-other').status, 1);
  assert.equal(run().status, 2);
});

test('TC-1005 the guard job of release.yml gives the list of npm to the script', async () => {
  const release = parse(await readFile(join(REPO_ROOT, '.github', 'workflows', 'release.yml'), 'utf8')) as { jobs: { guard: { steps: { run?: string }[] } } };
  const commands = release.jobs.guard.steps.map((step) => step.run ?? '').join('\n');
  assert.match(commands, /^npm pkg get version --workspaces --json \| node scripts\/release-versions\.ts "\$TAG_NAME"$/m);
});
