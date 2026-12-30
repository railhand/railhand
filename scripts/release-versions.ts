import { text } from 'node:stream/consumers';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/**
 * The version check of the release guard (FR-1004): the tag must be the version of every workspace package.
 * The guard job gives the output of `npm pkg get version --workspaces --json` on stdin. npm 11 prints
 * `{"<name>": "1.0.0"}` and npm 12 prints `{"<name>": {"version": "1.0.0"}}`. This script reads both.
 * It needs no installed dependency, because the guard job does not run `npm ci`.
 */

/** The version of one package in the list of npm, in either format. */
function versionOf(value: unknown): string {
  const version = typeof value === 'object' && value !== null ? (value as { version?: unknown }).version : value;
  return typeof version === 'string' ? version : '(no version)';
}

/** The names and versions of the list. An empty result means that the text is not a list of packages. */
function packagesOf(listing: string): [string, string][] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(listing);
  } catch {
    return [];
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return [];
  return Object.entries(parsed).map(([name, value]) => [name, versionOf(value)]);
}

/** Compares the tag (with or without `v`) with each version. Returns the exit code: 0 all match, 1 the release must stop. */
export function checkVersions(tag: string, listing: string, log: Log): number {
  const wanted = tag.replace(/^v/, '');
  const packages = packagesOf(listing);
  if (packages.length === 0) {
    log('Cannot read the package versions from npm. Nothing is published.');
    return 1;
  }
  const other = packages.filter(([, version]) => version !== wanted);
  if (other.length > 0) {
    log(`The tag ${wanted} differs from: ${other.map(([name, version]) => `${name} ${version}`).join(', ')}. Nothing is published.`);
    return 1;
  }
  log(`All ${String(packages.length)} packages have the version ${wanted}.`);
  return 0;
}

if (import.meta.main) {
  const tag = process.argv[2];
  if (tag === undefined) {
    consoleLog('Usage: npm pkg get version --workspaces --json | node scripts/release-versions.ts <tag>');
    process.exitCode = 2;
  } else {
    process.exitCode = checkVersions(tag, await text(process.stdin), consoleLog);
  }
}
