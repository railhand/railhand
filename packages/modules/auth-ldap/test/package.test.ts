import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

interface Manifest {
  dependencies: Record<string, string>;
  bundleDependencies?: string[];
}

test('TC-1919 the package brings every runtime dependency inside its archive', () => {
  const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'package.json'), 'utf8')) as Manifest;
  assert.deepEqual(manifest.bundleDependencies, Object.keys(manifest.dependencies));
  assert.deepEqual(manifest.bundleDependencies, ['ldapts']);
});
