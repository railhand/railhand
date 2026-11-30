import { errorMessage } from '@railhand/core-api';
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { PackageJson } from './package-info.ts';
import { findInstalled, readPackageJson } from './package-info.ts';
import type { PluginOrigin, StartError } from './types.ts';

/** A package folder that may be a plugin. */
export interface Candidate {
  dir: string;
  origin: PluginOrigin;
  pkg: PackageJson;
  /** The package name from `package.json`, or the folder name when it is missing. */
  packageName: string;
}

/** What `discoverPlugins` found. */
export interface Discovery {
  candidates: Candidate[];
  errors: StartError[];
}

/** Options of `discoverPlugins`. */
export interface DiscoverOptions {
  /** The folder with the `package.json` of the distribution (AC-1001.1). */
  distributionDir?: string;
  /** The folder with one sub-folder per plugin (`plugins.dir`). */
  pluginsDir: string;
}

function safeRead(dir: string, errors: StartError[], name: string): PackageJson | undefined {
  try {
    return readPackageJson(dir);
  } catch (error) {
    errors.push({ code: 'plugin-package', package: name, message: `${join(dir, 'package.json')} is not a valid package.json: ${errorMessage(error)}` });
    return undefined;
  }
}

function fromDistribution(distributionDir: string, found: Discovery): void {
  const own = safeRead(distributionDir, found.errors, distributionDir);
  for (const name of Object.keys(own?.dependencies ?? {}).sort()) {
    const dir = findInstalled(name, distributionDir);
    if (dir === undefined) {
      found.errors.push({ code: 'plugin-missing', package: name, message: `${name} is listed in ${join(distributionDir, 'package.json')} but is not installed` });
      continue;
    }
    const pkg = safeRead(dir, found.errors, name);
    if (pkg?.railhand !== undefined) found.candidates.push({ dir, origin: 'distribution', pkg, packageName: pkg.name ?? name });
  }
}

function fromPluginsDir(pluginsDir: string, found: Discovery): void {
  if (!existsSync(pluginsDir)) return;
  const folders = readdirSync(pluginsDir)
    .filter((name) => !name.startsWith('.') && statSync(join(pluginsDir, name), { throwIfNoEntry: false })?.isDirectory() === true)
    .sort();
  for (const folder of folders) {
    const dir = realpathSync(join(pluginsDir, folder));
    const pkg = safeRead(dir, found.errors, folder);
    if (pkg === undefined) {
      if (!found.errors.some((error) => error.package === folder)) {
        found.errors.push({ code: 'plugin-package', package: folder, message: `${join(dir, 'package.json')} is missing. Remove the folder or install a plugin there` });
      }
    } else if (pkg.railhand === undefined) {
      found.errors.push({ code: 'plugin-manifest', package: pkg.name ?? folder, message: `${join(dir, 'package.json')} has no railhand field, so it is not a plugin` });
    } else {
      found.candidates.push({ dir, origin: 'plugins-dir', pkg, packageName: pkg.name ?? folder });
    }
  }
}

/**
 * Finds the plugins (AC-207.1): the `dependencies` of the distribution `package.json` that have an
 * `railhand` field, then each sub-folder of the plugins folder. Both lists are sorted by name.
 */
export function discoverPlugins(options: DiscoverOptions): Discovery {
  const found: Discovery = { candidates: [], errors: [] };
  if (options.distributionDir !== undefined) fromDistribution(options.distributionDir, found);
  fromPluginsDir(options.pluginsDir, found);
  return found;
}
