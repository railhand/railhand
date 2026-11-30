import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';

const PackageJsonSchema = z.object({
  name: z.string().optional(),
  version: z.string().optional(),
  main: z.string().optional(),
  exports: z.unknown().optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
  railhand: z.unknown().optional(),
});

/** The fields of a `package.json` that the loader reads. */
export type PackageJson = z.infer<typeof PackageJsonSchema>;

/** Reads and parses `<dir>/package.json`. Returns `undefined` when the file is missing. Throws for bad JSON or a field of the wrong type. */
export function readPackageJson(dir: string): PackageJson | undefined {
  const file = join(dir, 'package.json');
  if (!existsSync(file)) return undefined;
  const parsed = PackageJsonSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
  if (!parsed.success) throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.') || 'package.json'}: ${issue.message}`).join(', '));
  return parsed.data;
}

/** The problems of a manifest as one line of text, with the key path of each. */
export function formatManifestIssues(error: z.ZodError): string {
  return error.issues.map((issue) => `railhand.${issue.path.join('.')}: ${issue.message}`.replace('.: ', ': ')).join(', ');
}

/** The entry file of a package from `exports` (the `import` or `default` condition) or `main`. */
export function resolveEntry(pkg: PackageJson, dir: string): string {
  let target: unknown = pkg.exports;
  if (typeof target === 'object' && target !== null && '.' in target) target = (target as Record<string, unknown>)['.'];
  for (let depth = 0; depth < 5 && typeof target === 'object' && target !== null; depth++) {
    const conditions = target as Record<string, unknown>;
    target = conditions.import ?? conditions.default;
  }
  const relative = typeof target === 'string' ? target : (pkg.main ?? 'index.js');
  return join(dir, relative);
}

/** Looks for `node_modules/<name>/package.json` in the folder and its parents. Returns the folder. */
export function findInstalled(name: string, fromDir: string): string | undefined {
  let current = fromDir;
  for (;;) {
    const candidate = join(current, 'node_modules', name);
    if (existsSync(join(candidate, 'package.json'))) return realpathSync(candidate);
    const parent = dirname(current);
    if (parent === current) return undefined;
    current = parent;
  }
}

/** The version of a package that a plugin resolves, or `undefined` when it has none. */
export function installedVersion(name: string, fromDir: string): string | undefined {
  const found = findInstalled(name, fromDir);
  return found === undefined ? undefined : readPackageJson(found)?.version;
}

/** The major version of a version text such as `3.25.0`. */
export function majorOf(version: string): number {
  return Number(/\d+/.exec(version)?.[0] ?? Number.NaN);
}

function listFiles(dir: string, base = ''): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(join(dir, base), { withFileTypes: true })) {
    const relative = base === '' ? entry.name : `${base}/${entry.name}`;
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    if (entry.isDirectory()) files.push(...listFiles(dir, relative));
    else if (entry.isFile()) files.push(relative);
  }
  return files;
}

/** SHA-256 over the sorted file names and the content of each file, without `node_modules` (AC-212.1). */
export function hashPackageDir(dir: string): string {
  const hash = createHash('sha256');
  for (const file of listFiles(dir).sort()) {
    hash.update(`${file}\0`);
    hash.update(createHash('sha256').update(readFileSync(join(dir, file))).digest('hex'));
    hash.update('\n');
  }
  return hash.digest('hex');
}
