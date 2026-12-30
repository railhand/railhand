import { cp, readFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { exists } from './lib/files.ts';
import type { PackageInfo } from './lib/pack.ts';
import { readWorkspacePackages } from './lib/pack.ts';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/**
 * Copies each bundled dependency of a workspace package into the `node_modules` folder of that package (AC-1004.3).
 * `npm pack` and `npm publish` take a bundled dependency only from there. The workspace install puts it into the root
 * folder, and npm then leaves it out of the package without an error.
 */

/** The folder of an installed dependency, found like Node.js finds it from `fromDir`, up to the repository `root`. */
async function installedDir(name: string, fromDir: string, root: string): Promise<string | undefined> {
  for (let current = fromDir; ; current = dirname(current)) {
    const candidate = join(current, 'node_modules', name);
    if (await exists(join(candidate, 'package.json'))) return candidate;
    if (current === root || current === dirname(current)) return undefined;
  }
}

async function dependenciesOf(folder: string): Promise<string[]> {
  const manifest = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8')) as { dependencies?: Record<string, string> };
  return Object.keys(manifest.dependencies ?? {});
}

/** Copies the bundled dependencies of one package and what they need. Returns the folders that it made. */
async function bundleInto(info: PackageInfo, root: string): Promise<string[]> {
  const made = new Set<string>();
  const folders = new Set([info.dir]);
  // The loop also visits the folders that it adds to the set.
  for (const folder of folders) {
    const names = folder === info.dir ? info.bundled : await dependenciesOf(folder);
    for (const name of names) {
      const found = await installedDir(name, folder, root);
      if (found === undefined) throw new Error(`${info.name}: the bundled dependency ${name} is not installed. Run npm ci`);
      folders.add(found);
      const target = join(info.dir, 'node_modules', name);
      // Only a package of the root folder is missing in the tarball. A nested one is in a folder that npm takes.
      if (found !== join(root, 'node_modules', name) || made.has(target)) continue;
      await cp(found, target, { recursive: true });
      made.add(target);
    }
  }
  return [...made];
}

/** Copies the bundled dependencies of all workspace packages. Returns the new folders, so a caller can remove them. */
export async function bundleDependencies(root: string): Promise<string[]> {
  const made: string[] = [];
  for (const info of await readWorkspacePackages(root)) made.push(...(await bundleInto(info, root)));
  return made;
}

/** Entry point. Exit code 1 when a dependency is not installed. */
export async function main(root: string, log: Log): Promise<number> {
  try {
    for (const folder of await bundleDependencies(root)) log(`Bundled ${relative(root, folder)}`);
    return 0;
  } catch (error) {
    log((error as Error).message);
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await main(join(import.meta.dirname, '..'), consoleLog);
}
