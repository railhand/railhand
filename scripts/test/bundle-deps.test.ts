import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { bundleDependencies, main } from '../bundle-deps.ts';
import { REPO_ROOT } from '../lib/cli.ts';
import { makeTree, pkg } from './helpers.ts';

/** `login` bundles `left`. `left` needs `deep` from the root folder and `inner` from its own folder. */
function tree(): Record<string, string> {
  return {
    'package.json': JSON.stringify({ name: 'root', private: true, workspaces: ['packages/login', 'packages/other'] }),
    'packages/login/package.json': pkg({ name: '@s/login', dependencies: { left: '1.0.0' }, bundleDependencies: ['left'] }),
    'packages/other/package.json': pkg({ name: '@s/other', dependencies: { left: '1.0.0' } }),
    'node_modules/left/package.json': pkg({ name: 'left', dependencies: { deep: '1.0.0', inner: '1.0.0' } }),
    'node_modules/left/index.js': 'export default 1;\n',
    'node_modules/left/node_modules/inner/package.json': pkg({ name: 'inner' }),
    'node_modules/deep/package.json': pkg({ name: 'deep' }),
  };
}

test('TC-1010 bundleDependencies copies a bundled dependency and what it needs into the package folder', async (t) => {
  const root = await makeTree(t, tree());
  const modules = join(root, 'packages', 'login', 'node_modules');
  const made = await bundleDependencies(root);
  assert.deepEqual(made.sort(), [join(modules, 'deep'), join(modules, 'left')]);
  assert.ok(existsSync(join(modules, 'left', 'index.js')));
  assert.ok(existsSync(join(modules, 'left', 'node_modules', 'inner', 'package.json')));
  assert.equal(existsSync(join(root, 'packages', 'other', 'node_modules')), false);
  // What is in place already is not copied again.
  assert.deepEqual(await bundleDependencies(root), []);
});

test('TC-1010 a bundled dependency that is not installed stops the script', async (t) => {
  const files = tree();
  delete files['node_modules/deep/package.json'];
  const root = await makeTree(t, files);
  await assert.rejects(bundleDependencies(root), /@s\/login: the bundled dependency deep is not installed/);
  const log: string[] = [];
  assert.equal(await main(root, (line) => log.push(line)), 1);
  assert.match(log.join('\n'), /deep is not installed/);
});

test('TC-1010 the release job bundles the dependencies before it publishes', async () => {
  const release = parse(await readFile(join(REPO_ROOT, '.github', 'workflows', 'release.yml'), 'utf8')) as { jobs: Record<string, { steps: { run?: string }[] }> };
  const runs = (release.jobs['publish-npm']?.steps ?? []).map((step) => step.run ?? '');
  const bundle = runs.indexOf('node scripts/bundle-deps.ts');
  assert.ok(bundle >= 0, 'the step is there');
  assert.ok(bundle < runs.findIndex((run) => run.includes('npm publish')));
});
