import { join } from 'node:path';
import type { PackageInfo, Runner } from './lib/pack.ts';
import { readWorkspacePackages, spawnRunner } from './lib/pack.ts';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/**
 * Publishes the workspace packages whose version is not on the npm registry yet (AC-1004.2). `npm publish --workspaces`
 * stops at the first package that it cannot publish, also at one that an earlier run of the release has published.
 * So the release job runs this script after such a failure, and a second run of the job can finish the release.
 */

/** What `publishMissing` needs. */
export interface PublishOptions {
  readonly root: string;
  /** The dist-tag, `latest` or `next`. */
  readonly tag: string;
  readonly run: Runner;
  readonly env: NodeJS.ProcessEnv;
  readonly log: Log;
}

/** True or false when the registry answers, and the text of `npm` when it does not. */
async function isPublished(info: PackageInfo, options: PublishOptions): Promise<boolean | string> {
  const result = await options.run('npm', ['view', `${info.name}@${info.version}`, 'version'], { cwd: options.root, env: options.env });
  if (result.code === 0) return result.stdout.trim() === info.version;
  // `E404` means that the package or this version does not exist. Any other error says nothing about the version.
  return result.stderr.includes('E404') ? false : result.stderr.trim();
}

/** Publishes the missing packages in the order of the workspaces. Returns the exit code: 0 all are published, 1 one failed. */
export async function publishMissing(options: PublishOptions): Promise<number> {
  for (const info of await readWorkspacePackages(options.root)) {
    if (info.private) continue;
    const id = `${info.name}@${info.version}`;
    const published = await isPublished(info, options);
    if (published === true) {
      options.log(`${id} is already on the registry. Skipped.`);
      continue;
    }
    if (published !== false) {
      options.log(`npm view of ${id} failed: ${published}`);
      return 1;
    }
    const args = ['publish', `--workspace=${info.name}`, '--provenance', '--access', 'public', '--ignore-scripts', '--tag', options.tag];
    const result = await options.run('npm', args, { cwd: options.root, env: options.env });
    options.log(`${result.stdout}${result.stderr}`.trim());
    // The later packages may need this one, so they wait for the next run.
    if (result.code !== 0) {
      options.log(`npm publish of ${id} failed with exit code ${String(result.code)}.`);
      return 1;
    }
  }
  return 0;
}

/** Entry point. Exit code 2 when `--tag <dist-tag>` is missing. */
export async function main(argv: string[], log: Log): Promise<number> {
  const at = argv.indexOf('--tag');
  const tag = at >= 0 ? argv[at + 1] : undefined;
  if (tag === undefined || tag.startsWith('-')) {
    log('Usage: node scripts/publish-missing.ts --tag <dist-tag>');
    return 2;
  }
  return publishMissing({ root: join(import.meta.dirname, '..'), tag, run: spawnRunner, env: process.env, log });
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), consoleLog);
}
