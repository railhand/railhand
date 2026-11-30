import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import { analysisContext } from '../../src/knowledge/context-files.ts';
import { exec } from '../../src/platform/exec.ts';
import type { KnowledgeStore } from '../../src/knowledge/files.ts';
import type { KnowledgeContext } from '../../src/knowledge/types.ts';

const windows = process.platform === 'win32';

test('AC-501.3 symlinks and FIFOs of the source clone never become context files', { skip: windows, timeout: 20_000 }, async (t) => {
  const root = await tempDir(t);
  const outside = join(root, 'outside-secret.txt');
  const source = join(root, 'source');
  await mkdir(join(source, 'src'), { recursive: true });
  await writeFile(outside, 'TOKEN\n');
  await writeFile(join(source, 'pom.xml'), '<project/>\n');
  await writeFile(join(source, 'src', 'ok.kt'), 'class Ok\n');
  await symlink(outside, join(source, 'build.gradle'));
  await symlink(outside, join(source, 'src', 'evil.kt'));
  await symlink(root, join(source, 'linked'));
  const made = await exec('mkfifo', [join(source, 'pipe.xml')], { env: { PATH: process.env.PATH ?? '' } });
  assert.equal(made.exitCode, 0);
  const inputs = ['pom.xml', 'build.gradle', 'pipe.xml'].map((path) => ({ path, category: 'build', sha256: 'x' }));
  const ctx = { sourceDir: source, files: ['pom.xml', 'build.gradle', 'pipe.xml', 'src/ok.kt', 'src/evil.kt', 'linked/outside-secret.txt'], inventory: { inputs } } as unknown as KnowledgeContext;
  const store = { path: (name: string) => join(root, name) } as unknown as KnowledgeStore;
  const files = await analysisContext(ctx, store);
  assert.deepEqual(files.map((file) => file.name).sort(), ['inputs/pom.xml', 'inventory.json', 'sample/src/ok.kt']);
});
