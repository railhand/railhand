import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { REPO_ROOT } from '../lib/cli.ts';
import { exists, readJsonObject } from '../lib/files.ts';

// The quick start and the script table of the root README.

async function readme(): Promise<string> {
  return readFile(join(REPO_ROOT, 'README.md'), 'utf8');
}

/** The folded part of the README whose summary line is `summary`. */
async function details(summary: string): Promise<string> {
  const part = (await readme()).split(`<summary>${summary}</summary>`)[1]?.split('</details>')[0];
  assert.ok(part !== undefined, summary);
  return part;
}

test('TC-2310 the quick start for a clone copies the example config of the clone', async () => {
  const clone = await details('Or run from a local repository clone');
  const example = 'packages/cli/examples/config/local-markdown.yaml';
  assert.ok(await exists(join(REPO_ROOT, example)));
  assert.ok(clone.includes(`cp ${example} ~/.railhand/config.yaml`), 'macOS and Linux');
  assert.ok(clone.includes(`Copy-Item "${example.replaceAll('/', '\\')}" "$HOME\\.railhand\\config.yaml"`), 'Windows');
});

test('TC-2310 the PowerShell function of the quick start works from every folder', async () => {
  const clone = await details('Or run from a local repository clone');
  assert.ok(clone.includes('$railhandCli = "$PWD\\packages\\cli\\dist\\bin.js"'));
  assert.ok(clone.includes('function railhand { node $railhandCli @args }'));
});

test('TC-2310 the table of all repository scripts has every script of package.json', async () => {
  const table = await details('All repository scripts (G-01 to G-11)');
  const scripts = (await readJsonObject(join(REPO_ROOT, 'package.json'))).scripts as Record<string, string>;
  const missing = Object.keys(scripts).filter((name) => !new RegExp(`\`npm (run )?${name}[ \`]`).test(table));
  assert.deepEqual(missing, []);
});
