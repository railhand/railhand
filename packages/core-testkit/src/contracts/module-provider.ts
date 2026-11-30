import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { ManifestSchema, ModuleProviderSchema, type ModuleProvider } from '@railhand/core-api';
import { registerContract, type ContractCase, type Factory } from './shared.ts';

/** Options of the `ModuleProvider` contract. */
export interface ModuleProviderContractOptions {
  /** The folder of the module package (it has the `package.json` with the `railhand` field). */
  packageDir: string;
  /** A config object that the schema must accept. Default `{}`. */
  validConfig?: unknown;
}

interface PackageJson {
  railhand?: unknown;
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

async function readPackage(dir: string): Promise<PackageJson> {
  return JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as PackageJson;
}

function majorOf(range: string): number {
  const match = /\d+/.exec(range);
  assert.ok(match, `cannot read a major version from "${range}"`);
  return Number(match[0]);
}

/** The major version of the `zod` that this package (and so the core) uses. */
function coreZodMajor(): number {
  const file = createRequire(import.meta.url).resolve('zod/package.json');
  return majorOf((JSON.parse(readFileSync(file, 'utf8')) as { version: string }).version);
}

function issuesOf(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues.map((issue) => `${issue.path.map(String).join('.') || '(root)'}: ${issue.message}`).join(', ');
}

/** The checks of the `ModuleProvider` contract (AC-901.3). */
export function moduleProviderContractCases(options: ModuleProviderContractOptions): ContractCase<ModuleProvider<unknown>>[] {
  const validConfig = options.validConfig ?? {};
  return [
    {
      name: 'the default export passes ModuleProviderSchema',
      run(provider) {
        const checked = ModuleProviderSchema.safeParse(provider);
        assert.ok(checked.success, `the default export is not a module provider: ${checked.success ? '' : issuesOf(checked.error)}`);
      },
    },
    {
      name: 'the manifest in package.json passes ManifestSchema',
      async run() {
        const checked = ManifestSchema.safeParse((await readPackage(options.packageDir)).railhand);
        assert.ok(checked.success, `the manifest is not valid: ${checked.success ? '' : issuesOf(checked.error)}`);
      },
    },
    {
      name: 'the manifest ID is the provider ID',
      async run(provider) {
        const manifest = ManifestSchema.parse((await readPackage(options.packageDir)).railhand);
        assert.equal(manifest.id, provider.id);
      },
    },
    {
      name: 'a valid config passes configSchema',
      run(provider) {
        const checked = provider.configSchema.safeParse(validConfig);
        assert.ok(checked.success, `the valid config was refused: ${checked.success ? '' : issuesOf(checked.error)}`);
      },
    },
    {
      name: 'configSchema rejects an unknown key',
      run(provider) {
        const checked = provider.configSchema.safeParse({ ...(validConfig as Record<string, unknown>), unknownKeyOfTheContract: true });
        assert.ok(!checked.success, 'configSchema must be strict: it accepted an unknown key');
      },
    },
    {
      name: 'the zod major version of the plugin equals the core one',
      async run() {
        const pkg = await readPackage(options.packageDir);
        const range = pkg.peerDependencies?.zod ?? pkg.dependencies?.zod ?? pkg.devDependencies?.zod;
        if (range === undefined) return;
        assert.equal(majorOf(range), coreZodMajor(), `the zod major version of the plugin (${range}) must equal the core major version`);
      },
    },
  ];
}

/** Registers the `ModuleProvider` contract tests. The factory gives the default export of the module. */
export function describeModuleProviderContract(name: string, factory: Factory<ModuleProvider<unknown>>, options: ModuleProviderContractOptions): void {
  registerContract(name, factory, moduleProviderContractCases(options));
}
