import { fileURLToPath } from 'node:url';
import { readPackageJson } from '../plugins/package-info.ts';

/**
 * True for `--version` or `-v` as the only argument. `main` asks before `parseArgs`, which wants a value for `--version`,
 * because `best-practices update --version <line>` has one.
 */
export function asksVersion(argv: readonly string[]): boolean {
  return argv.length === 1 && (argv[0] === '--version' || argv[0] === '-v');
}

/**
 * The version that `railhand --version` prints (AC-801.4): the one of the distribution package, which is what a person
 * installed. Without a distribution folder it is the version of `core-engine`. It comes from `package.json`, which every
 * installed package has, so no file of the build repeats the number.
 */
export function railhandVersion(distributionDir?: string): string {
  // Two levels above this file is the package folder, for `src/cli/` and for `dist/cli/`.
  const dir = distributionDir ?? fileURLToPath(new URL('../..', import.meta.url));
  const version = readPackageJson(dir)?.version;
  if (version === undefined) throw new Error(`There is no version in the package.json of ${dir}`);
  return version;
}
