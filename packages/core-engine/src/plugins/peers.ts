import { lstat, mkdir, rm, stat, symlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findInstalled } from './package-info.ts';

/**
 * The packages that every plugin shares with the host (FR-208): `zod`, so the schemas of a plugin work with the schemas of
 * `core-api`, and `core-api` itself. A plugin in `plugins.dir` has no copy of them, so the host gives it links.
 */
const PEERS = ['zod', '@railhand/core-api'] as const;

/** The folders of the host copies of the peers. `zod` is the one that `core-api` resolves, so both use the same instance. */
export function hostPeerDirs(): Record<(typeof PEERS)[number], string | undefined> {
  const coreApiEntry = fileURLToPath(import.meta.resolve('@railhand/core-api'));
  const coreApi = findInstalled('@railhand/core-api', dirname(coreApiEntry));
  return { zod: findInstalled('zod', dirname(coreApiEntry)), '@railhand/core-api': coreApi };
}

async function present(path: string): Promise<boolean> {
  const link = await lstat(path).then((entry) => entry, () => undefined);
  if (link === undefined) return false;
  if (!link.isSymbolicLink()) return true;
  // A link that points nowhere is not a copy. It is replaced.
  if (await stat(path).then(() => true, () => false)) return true;
  await rm(path, { force: true });
  return false;
}

/**
 * Makes `<pluginDir>/node_modules/zod` and `<pluginDir>/node_modules/@railhand/core-api` as links to the host copies, so
 * Node.js resolves the peers of a plugin that was installed with no `node_modules` (H1). A folder or link that already exists
 * is never replaced. The link type is `junction` on Windows because it needs no special right. Returns the names that were linked.
 */
export async function linkPeers(pluginDir: string, hosts = hostPeerDirs()): Promise<string[]> {
  const linked: string[] = [];
  for (const name of PEERS) {
    const target = hosts[name];
    const place = join(pluginDir, 'node_modules', ...name.split('/'));
    if (target === undefined || (await present(place))) continue;
    await mkdir(dirname(place), { recursive: true });
    await symlink(target, place, process.platform === 'win32' ? 'junction' : 'dir');
    linked.push(name);
  }
  return linked;
}
