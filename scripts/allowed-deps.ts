import { join } from 'node:path';
import { runCheckCli } from './lib/cli.ts';
import { readJsonObject, readWorkspaceDirs } from './lib/files.ts';
import type { Check } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

const RUNTIME_ALLOWED = new Set(['zod', 'yaml', 'marked', 'ldapts']);
const DEV_ALLOWED = new Set(['typescript', '@types/node', 'eslint', '@eslint/js', 'typescript-eslint']);
const ONLY_IN: Record<string, string> = { ldapts: '@railhand/auth-ldap' };
const EXACT_VERSION = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

type Section = 'dependencies' | 'devDependencies' | 'peerDependencies' | 'optionalDependencies';

const SECTIONS: { key: Section; label: string; exact: boolean }[] = [
  { key: 'dependencies', label: 'dependency', exact: true },
  { key: 'devDependencies', label: 'devDependency', exact: true },
  { key: 'peerDependencies', label: 'peerDependency', exact: false },
  { key: 'optionalDependencies', label: 'optionalDependency', exact: true },
];

function entriesOf(manifest: Record<string, unknown>, key: Section): [string, string][] {
  const value = manifest[key];
  if (typeof value !== 'object' || value === null) return [];
  return Object.entries(value as Record<string, unknown>).map(([name, range]) => [name, String(range)]);
}

function checkManifest(label: string, manifest: Record<string, unknown>): string[] {
  const findings: string[] = [];
  for (const { key, label: kind, exact } of SECTIONS) {
    for (const [name, range] of entriesOf(manifest, key)) {
      if (name.startsWith('@railhand/')) {
        if (exact && !EXACT_VERSION.test(range)) {
          findings.push(`${label}: ${kind} "${name}" must have an exact version, found "${range}"`);
        }
        continue;
      }
      const allowed = key === 'devDependencies' ? DEV_ALLOWED : RUNTIME_ALLOWED;
      const only = ONLY_IN[name];
      if (!allowed.has(name)) findings.push(`${label}: ${kind} "${name}" is not allowed`);
      else if (only !== undefined && label !== only) {
        findings.push(`${label}: ${kind} "${name}" is only allowed in ${only}`);
      } else if (exact && !EXACT_VERSION.test(range)) {
        findings.push(`${label}: ${kind} "${name}" must have an exact version, found "${range}"`);
      }
    }
  }
  return findings;
}

/**
 * Checks the dependencies of the root and of all workspace packages (NFR-11, NFR-13).
 * Runtime libraries: `zod`, `yaml`, `marked`, and `ldapts` only in `auth-ldap`. Other `@railhand/*` packages are free.
 * Dev tools: `typescript`, `@types/node`, `eslint`, `@eslint/js`, `typescript-eslint`.
 * Versions in `dependencies`, `devDependencies` and `optionalDependencies` must be exact.
 */
export const checkAllowedDeps: Check = async (root) => {
  const findings: string[] = [];
  const rootManifest = await readJsonObject(join(root, 'package.json'));
  findings.push(...checkManifest('root', rootManifest));
  for (const dir of await readWorkspaceDirs(root)) {
    const manifest = await readJsonObject(join(root, dir, 'package.json'));
    const name = typeof manifest.name === 'string' ? manifest.name : dir;
    findings.push(...checkManifest(name, manifest));
  }
  return { name: 'allowed-deps', findings };
};

if (import.meta.main) {
  process.exitCode = await runCheckCli(checkAllowedDeps, process.argv.slice(2), process.env, consoleLog);
}
