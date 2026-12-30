import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { readPackageJson } from './package-info.ts';

/** `name` or `@scope/name`, so a dependency name never leaves `node_modules`. Old packages may have capital letters. */
const DEPENDENCY_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i;

/** The folder of a dependency that Node.js finds from `fromDir`, without a look above the package folder `root`. */
function findInside(name: string, fromDir: string, root: string): string | undefined {
  for (let current = fromDir; ; current = dirname(current)) {
    const candidate = join(current, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    if (current === root) return undefined;
  }
}

/**
 * The name of the first runtime dependency, direct or indirect, that the package folder `root` does not hold. It is
 * `undefined` when the package brings all of them with `bundleDependencies` (AC-211.7). `root` is a normalized path.
 */
export function missingDependency(root: string): string | undefined {
  const folders = new Set([root]);
  // The loop also visits the folders that it adds to the set.
  for (const folder of folders) {
    for (const name of Object.keys(readPackageJson(folder)?.dependencies ?? {})) {
      const found = DEPENDENCY_NAME.test(name) ? findInside(name, folder, root) : undefined;
      if (found === undefined) return name;
      folders.add(found);
    }
  }
  return undefined;
}
