import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { REPO_ROOT } from '../lib/cli.ts';
import { listRepoFiles, readJsonObject } from '../lib/files.ts';

// The examples and pages name the version of the release that they install. The `guard` job of the release checks only
// the versions of the packages, so this test stops a release with old pins (the release runs all tests of CI first).

/** Each form of a pin. The first group is the version. */
const PINS = [
  /\bRAILHAND_VERSION: "([^"]+)"/g, // the GitHub Actions example
  /\brailhand(?:\/railhand)?:(\d+\.\d+\.\d+)/g, // a Docker image tag
  /@railhand\/[a-z-]+@(\d+\.\d+\.\d+)/g, // an npm package
  /\brailhand-[a-z-]+-(\d+\.\d+\.\d+)\.tgz/g, // the tarball of a package
  /\bRelease `(\d+\.\d+\.\d+)`/g, // the status line of the root README
];

/** Pages and examples that a person copies from. `docs/` and `e2e/` of the root keep old versions as history. */
const PINNED_FILE = /^(README\.md|packages\/(?!.*\/test\/).*\.(md|yml|yaml))$/;

/** Every pin of a text with its line number. */
function pinsOf(text: string): { line: number; version: string; pin: string }[] {
  return text.split('\n').flatMap((content, index) =>
    PINS.flatMap((pattern) => [...content.matchAll(pattern)].map((match) => ({ line: index + 1, version: match[1] ?? '', pin: match[0] }))),
  );
}

test('TC-1005 the pin search finds each form of a version pin and no version of another package', () => {
  const text = [
    '  RAILHAND_VERSION: "1.0.0"',
    'docker pull ghcr.io/railhand/railhand:1.0.1',
    'FROM yourcompany/railhand:1.0.2',
    'railhand plugin add @railhand/auth-oidc@1.0.3',
    'plugin add ./railhand-auth-oidc-1.0.4.tgz',
    '> **Release `1.0.5` is live.**',
    'railhand plugin add @yourcompany/custom-notifier@9.9.9 ./yourcompany-custom-notifier-9.9.9.tgz',
  ].join('\n');
  assert.deepEqual(pinsOf(text).map((found) => found.version), ['1.0.0', '1.0.1', '1.0.2', '1.0.3', '1.0.4', '1.0.5']);
});

test('TC-1005 each version pin of the examples and the pages is the version of the cli package', async () => {
  const { version } = await readJsonObject(join(REPO_ROOT, 'packages', 'cli', 'package.json'));
  const stale: string[] = [];
  const pinned = new Set<string>();
  for (const file of (await listRepoFiles(REPO_ROOT)).filter((name) => PINNED_FILE.test(name))) {
    for (const found of pinsOf(await readFile(join(REPO_ROOT, file), 'utf8'))) {
      pinned.add(file);
      if (found.version !== version) stale.push(`${file}:${String(found.line)}: ${found.pin}`);
    }
  }
  assert.deepEqual(stale, [], `These pins differ from the package version ${String(version)}`);
  // The two places of the release example must stay covered, also after a change of their text.
  for (const file of ['README.md', 'packages/cli/examples/github-actions/railhand.yml']) assert.ok(pinned.has(file), `${file} has a pin`);
});
