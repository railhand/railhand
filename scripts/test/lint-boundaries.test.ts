import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..', '..');

interface Message {
  ruleId: string | null;
  line: number;
  message: string;
}

/** Lints the text as if it were the existing file `file`, with the real config of the repository. */
function lintAs(file: string, code: string): Message[] {
  const run = spawnSync(process.execPath, [join(ROOT, 'node_modules', 'eslint', 'bin', 'eslint.js'), '--stdin', '--stdin-filename', file, '--format', 'json'], {
    cwd: ROOT,
    input: code,
    encoding: 'utf8',
    timeout: 120_000,
  });
  const report = JSON.parse(run.stdout) as { messages: Message[] }[];
  return (report[0]?.messages ?? []).filter((entry) => entry.ruleId === 'no-restricted-imports' || entry.ruleId === 'no-restricted-syntax');
}

const CODE = [
  "import { isOrchError } from '@railhand/core-api';",
  "import type { OrchError } from '@railhand/core-api';",
  "import { type ModuleContext } from '@railhand/core-api';",
  "import { engine } from '@railhand/core-engine';",
  "import { other } from '@railhand/github';",
  "import { createServer } from 'node:http';",
  "import * as cp from 'node:child_process';",
  'export const all = [isOrchError, engine, other, createServer, cp];',
  'export type Both = [OrchError, ModuleContext];',
  '',
].join('\n');

test('a module source file may use core-api with import type only and no other package, http or namespace child_process', () => {
  const lines = [...new Set(lintAs('packages/modules/markdown/src/index.ts', CODE).map((entry) => entry.line))].sort((a, b) => a - b);
  assert.deepEqual(lines, [1, 4, 5, 6, 7]);
});

test('web-ui may use node:http and core-engine source may not', () => {
  const http = "import { createServer } from 'node:http';\nexport const make = createServer;\n";
  assert.deepEqual(lintAs('packages/modules/web-ui/src/server.ts', http), []);
  assert.equal(lintAs('packages/core-engine/src/index.ts', http).length, 1);
});

test('a test of a module may import core-testkit and core-api values', () => {
  const code = "import { tempDir } from '@railhand/core-testkit';\nimport { isOrchError } from '@railhand/core-api';\nexport const all = [tempDir, isOrchError];\n";
  assert.deepEqual(lintAs('packages/modules/markdown/test/tracker.test.ts', code), []);
});

test('spawn and execFile may not get a shell', () => {
  const code = [
    "import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';",
    "spawn('git log', { shell: true });",
    "execFile('git', ['log'], { shell: '/bin/sh' }, () => undefined);",
    "const shell = process.platform === 'win32';",
    "spawnSync('git', ['log'], { shell });",
    "execFileSync('git', ['log'], { 'shell': true });",
    "spawn('git', ['log'], { shell: false });",
    "spawn('git', ['log'], { env: { shell: 'x' } });",
    '',
  ].join('\n');
  const lines = lintAs('packages/core-engine/src/index.ts', code).map((entry) => entry.line);
  assert.deepEqual(lines, [2, 3, 5, 6]);
});
