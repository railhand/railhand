import { mkdir, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { directoryLinkType } from '@railhand/core-testkit';

/** What a fake plugin folder has. */
export interface FakePlugin {
  name: string;
  version?: string;
  /** The `railhand` field. */
  manifest: unknown;
  /** The `zod` version in `node_modules/zod/package.json`. */
  zod?: string;
  /** Link the real `zod` into `node_modules`, so the code of the plugin can import it. */
  linkZod?: boolean;
  /** Extra files, path to text. */
  files?: Record<string, string>;
  /** Source of `index.js`. The default is a provider with the ID of the manifest. */
  code?: string;
}

/** A schema object that accepts everything. */
export const OPEN_SCHEMA = '{ safeParse: (value) => ({ success: true, data: value }) }';

/** A schema object that needs the key `jira`. */
export const NEEDS_JIRA = '{ safeParse: (value) => (value.jira ? { success: true, data: value } : { success: false, error: { issues: [{ path: ["jira"], message: "required" }] } }) }';

/** The default `index.js` of a module with the given ID. `check` is the source of the check function. */
export function providerCode(id: string, options: { schema?: string; check?: string } = {}): string {
  const check = options.check ?? "async () => ({ ok: true, message: 'fine' })";
  return `export default { id: ${JSON.stringify(id)}, configSchema: ${options.schema ?? OPEN_SCHEMA}, create: async (config) => ({ adapters: [], config }), check: ${check} };\n`;
}

/** Writes a plugin folder `<root>/<folder>/` with `package.json`, `index.js` and optional files. */
export async function writePlugin(root: string, folder: string, plugin: FakePlugin): Promise<string> {
  const dir = join(root, folder);
  const manifest = plugin.manifest as { id?: string; kind?: string };
  const pkg = { name: plugin.name, version: plugin.version ?? '1.0.0', type: 'module', main: 'index.js', railhand: plugin.manifest };
  await write(join(dir, 'package.json'), JSON.stringify(pkg, null, 2));
  if (manifest.kind === 'module') await write(join(dir, 'index.js'), plugin.code ?? providerCode(manifest.id ?? plugin.name));
  if (plugin.zod !== undefined) await write(join(dir, 'node_modules', 'zod', 'package.json'), JSON.stringify({ name: 'zod', version: plugin.zod }));
  if (plugin.linkZod === true) {
    await mkdir(join(dir, 'node_modules'), { recursive: true });
    await symlink(dirname(createRequire(import.meta.url).resolve('zod/package.json')), join(dir, 'node_modules', 'zod'), directoryLinkType());
  }
  for (const [path, text] of Object.entries(plugin.files ?? {})) await write(join(dir, path), text);
  return dir;
}

export async function write(file: string, text: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, text);
}

/** A manifest of a module with the given ID that runs in all modes. */
export function moduleManifest(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { kind: 'module', id, coreApi: 1, modes: ['local', 'github-actions', 'service'], ...extra };
}
