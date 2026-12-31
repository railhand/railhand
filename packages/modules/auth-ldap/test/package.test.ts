import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

interface Manifest {
  name: string;
  version: string;
  dependencies?: Record<string, string>;
  bundleDependencies?: string[];
  files?: string[];
}

const PACKAGE_DIR = join(import.meta.dirname, '..');

const manifestOf = (dir: string): Manifest => JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;

/** The folder of an installed package, searched like Node.js does it from `from`. */
function installedDir(name: string, from: string): string {
  for (let current = from; dirname(current) !== current; current = dirname(current)) {
    const candidate = join(current, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
  }
  throw new Error(`${name} is not installed`);
}

/** The folders of every package that the archive holds: the bundled ones and what they need. */
function bundledDirs(): string[] {
  const names = manifestOf(PACKAGE_DIR).bundleDependencies ?? [];
  const found = new Set(names.map((name) => installedDir(name, PACKAGE_DIR)));
  // The loop also visits the folders that it adds to the set.
  for (const folder of found) {
    for (const name of Object.keys(manifestOf(folder).dependencies ?? {})) found.add(installedDir(name, folder));
  }
  return [...found];
}

test('TC-1919 the package brings every runtime dependency inside its archive', () => {
  const manifest = manifestOf(PACKAGE_DIR);
  assert.deepEqual(manifest.bundleDependencies, Object.keys(manifest.dependencies ?? {}));
  assert.deepEqual(manifest.bundleDependencies, ['ldapts']);
});

test('TC-1920 the archive holds a license text for each package that it bundles', () => {
  assert.ok(manifestOf(PACKAGE_DIR).files?.includes('THIRD_PARTY_LICENSES.md'), 'THIRD_PARTY_LICENSES.md is in the archive');
  const sections = readFileSync(join(PACKAGE_DIR, 'THIRD_PARTY_LICENSES.md'), 'utf8').split(/^## /m);
  const withoutFile = bundledDirs().filter((folder) => !readdirSync(folder).some((file) => /^(licen[sc]e|copying)/i.test(file)));
  for (const folder of withoutFile) {
    const { name, version } = manifestOf(folder);
    const section = sections.find((text) => text.startsWith(`${name} ${version}\n`));
    assert.ok(section?.includes('THE SOFTWARE IS PROVIDED "AS IS"'), `THIRD_PARTY_LICENSES.md has the license text of ${name} ${version}`);
  }
});
