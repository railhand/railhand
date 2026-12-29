import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { parse } from 'yaml';
import { startFakeHttp } from '../../packages/core-testkit/src/http/fake-server.ts';
import { REPO_ROOT } from '../lib/cli.ts';
import type { Runner, RunnerResult } from '../lib/pack.ts';
import { spawnRunner } from '../lib/pack.ts';
import { main, publishMissing } from '../publish-missing.ts';
import { makeTree, pkg } from './helpers.ts';

const NOT_FOUND: RunnerResult = { code: 1, stdout: '', stderr: 'npm error code E404\nnpm error 404 No match found for version 0.1.0' };
const FOUND: RunnerResult = { code: 0, stdout: '0.1.0\n', stderr: '' };
const DONE: RunnerResult = { code: 0, stdout: '+ done', stderr: '' };

/** A workspace with four packages in the order `a`, `b`, `internal` (private), `c`. */
function workspace(t: TestContext): Promise<string> {
  return makeTree(t, {
    'package.json': pkg({ name: 'root', private: true, workspaces: ['packages/a', 'packages/b', 'packages/internal', 'packages/c'] }),
    'packages/a/package.json': pkg({ name: '@yourcompany/a' }),
    'packages/b/package.json': pkg({ name: '@yourcompany/b' }),
    'packages/internal/package.json': pkg({ name: '@yourcompany/internal', private: true }),
    'packages/c/package.json': pkg({ name: '@yourcompany/c' }),
  });
}

/** A fake `npm`. `answer` gives the result for one call; `calls` keeps the arguments of every call. */
function fakeNpm(answer: (args: string[]) => RunnerResult): { run: Runner; calls: string[] } {
  const calls: string[] = [];
  const run: Runner = (command, args) => {
    calls.push([command, ...args].join(' '));
    return Promise.resolve(answer(args));
  };
  return { run, calls };
}

const publishes = (calls: string[]): string[] => calls.filter((call) => call.startsWith('npm publish'));

test('TC-1009 publishes only the packages whose version is not on the registry, in the order of the workspaces', async (t) => {
  const root = await workspace(t);
  const npm = fakeNpm((args) => (args[0] === 'publish' ? DONE : args[1] === '@yourcompany/a@0.1.0' ? FOUND : NOT_FOUND));
  const log: string[] = [];
  assert.equal(await publishMissing({ root, tag: 'latest', run: npm.run, env: {}, log: (line) => log.push(line) }), 0, log.join('\n'));
  assert.deepEqual(publishes(npm.calls), [
    'npm publish --workspace=@yourcompany/b --provenance --access public --ignore-scripts --tag latest',
    'npm publish --workspace=@yourcompany/c --provenance --access public --ignore-scripts --tag latest',
  ]);
  assert.ok(log.includes('@yourcompany/a@0.1.0 is already on the registry. Skipped.'), log.join('\n'));
  assert.ok(!npm.calls.some((call) => call.includes('internal')), 'a private package is never published');
});

test('TC-1009 stops at the first publish that fails and reports the text of npm', async (t) => {
  const root = await workspace(t);
  const npm = fakeNpm((args) => (args[0] === 'view' ? NOT_FOUND : args[1] === '--workspace=@yourcompany/b' ? { code: 1, stdout: '', stderr: 'npm error 403 Forbidden' } : DONE));
  const log: string[] = [];
  assert.equal(await publishMissing({ root, tag: 'next', run: npm.run, env: {}, log: (line) => log.push(line) }), 1);
  assert.equal(publishes(npm.calls).length, 2, 'the package c waits, because it may need b');
  assert.match(log.join('\n'), /npm publish of @yourcompany\/b@0\.1\.0 failed/);
  assert.match(log.join('\n'), /403 Forbidden/);
});

test('TC-1009 publishes nothing when the registry gives another error than "not found"', async (t) => {
  const root = await workspace(t);
  const npm = fakeNpm(() => ({ code: 1, stdout: '', stderr: 'npm error code ECONNRESET' }));
  const log: string[] = [];
  assert.equal(await publishMissing({ root, tag: 'latest', run: npm.run, env: {}, log: (line) => log.push(line) }), 1);
  assert.deepEqual(publishes(npm.calls), []);
  assert.match(log.join('\n'), /ECONNRESET/);
});

test('TC-1009 the real npm view tells a published version from a missing one, also with min-release-age', async (t) => {
  const root = await workspace(t);
  // The package `a` was published a moment ago. The other packages do not exist.
  const version = { name: '@yourcompany/a', version: '0.1.0', dist: { tarball: 'http://127.0.0.1/a.tgz' } };
  const packument = { name: '@yourcompany/a', 'dist-tags': { latest: '0.1.0' }, time: { '0.1.0': new Date().toISOString() }, versions: { '0.1.0': version } };
  const registry = await startFakeHttp(
    [{ method: 'GET', path: '/:name', reply: ({ params }) => (decodeURIComponent(params.name ?? '').toLowerCase() === '@yourcompany/a' ? { json: packument } : { status: 404, json: { error: 'Not found' } }) }],
    t,
  );
  const env = {
    ...process.env,
    npm_config_registry: `${registry.url}/`,
    npm_config_cache: join(root, 'npm-cache'),
    npm_config_min_release_age: '7',
    npm_config_fetch_retries: '0',
    npm_config_update_notifier: 'false',
  };
  const published: string[] = [];
  const run: Runner = (command, args, options) => {
    if (args[0] !== 'publish') return spawnRunner(command, args, options);
    published.push(args[1] ?? '');
    return Promise.resolve(DONE);
  };
  const log: string[] = [];
  assert.equal(await publishMissing({ root, tag: 'latest', run, env, log: (line) => log.push(line) }), 0, log.join('\n'));
  assert.deepEqual(published, ['--workspace=@yourcompany/b', '--workspace=@yourcompany/c']);
});

test('TC-1009 the command line needs --tag', async () => {
  const log: string[] = [];
  assert.equal(await main([], (line) => log.push(line)), 2);
  assert.match(log.join('\n'), /--tag/);
});

test('TC-1009 the release job runs the script when the publish of all workspaces fails', async () => {
  const release = parse(await readFile(join(REPO_ROOT, '.github', 'workflows', 'release.yml'), 'utf8')) as { jobs: Record<string, { steps: { run?: string }[] }> };
  const script = release.jobs['publish-npm']?.steps.map((step) => step.run ?? '').join('\n') ?? '';
  assert.match(script, /npm publish --workspaces [^\n]*\|\|\s*node scripts\/publish-missing\.ts --tag "\$dist_tag"/);
});
