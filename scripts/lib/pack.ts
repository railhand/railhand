import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { exists, readWorkspacePatterns } from './files.ts';
import { runCapture } from './run.ts';

/** The package of the command line tool. */
export const CLI_NAME = '@railhand/cli';
/** Login plugins. They are installed with `plugin add` and must not be bundled (AC-1001.2). */
export const NOT_BUNDLED = ['@railhand/auth-oidc', '@railhand/auth-ldap'];
const EXAMPLE_CONFIGS = ['local-markdown', 'local-atlassian', 'github-actions', 'service'];

/** A workspace package, reduced to what the pack scripts need. */
export interface PackageInfo {
  readonly name: string;
  readonly dir: string;
  readonly version: string;
  readonly private: boolean;
  /** Names in `dependencies`. */
  readonly dependencies: string[];
  /** Names in `bundleDependencies`. The tarball must hold them. */
  readonly bundled: string[];
  /** True when `package.json` has an `railhand` field, so the plugin loader takes it. */
  readonly plugin: boolean;
}

/** Output of a finished process. */
export interface RunnerResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Runs a program with an argument list (no shell). Tests replace it. */
export type Runner = (command: string, args: string[], options: { cwd: string; env: NodeJS.ProcessEnv }) => Promise<RunnerResult>;

/** The real runner. A program that cannot start gives the code 127. */
export const spawnRunner: Runner = async (command, args, options) => {
  const result = await runCapture(command, args, options.cwd, { env: options.env });
  return { code: result.code, stdout: result.stdout.toString('utf8'), stderr: result.stderr };
};

interface RawPackage {
  name?: string;
  version?: string;
  private?: boolean;
  dependencies?: Record<string, string>;
  bundleDependencies?: string[];
  railhand?: unknown;
}

/** Reads the packages of the `workspaces` list of the root `package.json`, in that order. */
export async function readWorkspacePackages(root: string): Promise<PackageInfo[]> {
  const result: PackageInfo[] = [];
  for (const folder of await readWorkspacePatterns(root)) {
    const dir = join(root, folder);
    const raw = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as RawPackage;
    result.push({
      name: raw.name ?? folder,
      dir,
      version: raw.version ?? '0.0.0',
      private: raw.private === true,
      dependencies: Object.keys(raw.dependencies ?? {}),
      bundled: raw.bundleDependencies ?? [],
      plugin: raw.railhand !== undefined,
    });
  }
  return result;
}

/** A package and the workspace packages that it needs, directly or not. */
export function closureOf(name: string, packages: readonly PackageInfo[]): PackageInfo[] {
  const byName = new Map(packages.map((entry) => [entry.name, entry]));
  if (!byName.has(name)) throw new Error(`The package ${name} is not in the workspaces list.`);
  const seen = new Set<string>();
  const queue = [name];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (seen.has(next)) continue;
    seen.add(next);
    for (const dependency of byName.get(next)?.dependencies ?? []) if (byName.has(dependency)) queue.push(dependency);
  }
  return [...seen].flatMap((entry) => byName.get(entry) ?? []);
}

/**
 * The `package.json` of the temp project. The cli is the only direct dependency. Every other workspace
 * package is an override, so npm takes it from its tarball and never asks the registry for it.
 */
export function projectJson(cliName: string, tarballs: Record<string, string>): string {
  const overrides: Record<string, string> = {};
  for (const [name, file] of Object.entries(tarballs)) if (name !== cliName) overrides[name] = `file:${file}`;
  return JSON.stringify({ name: 'railhand-pack-smoke', version: '1.0.0', private: true, dependencies: { [cliName]: `file:${tarballs[cliName] ?? ''}` }, overrides }, null, 2);
}

/**
 * What a packed package must contain: `dist`, the `docs` folder when the package has one (AC-2301.3), each bundled
 * dependency (AC-1004.3), and for the cli also the bin file and the example configs.
 */
export function checkTarballFiles(pack: { name: string; isCli: boolean; hasDocs?: boolean; bundled?: readonly string[] }, files: readonly string[]): string[] {
  const findings: string[] = [];
  if (!files.some((file) => file.startsWith('dist/'))) findings.push(`${pack.name}: the tarball has no dist folder. Run npm run build first`);
  if (pack.hasDocs === true && !files.some((file) => file.startsWith('docs/'))) findings.push(`${pack.name}: the tarball has no docs folder. Add "docs" to "files" of package.json`);
  for (const name of pack.bundled ?? []) if (!files.includes(`node_modules/${name}/package.json`)) findings.push(`${pack.name}: the tarball does not hold the bundled dependency ${name}`);
  if (!pack.isCli) return findings;
  const wanted = ['dist/bin.js', ...EXAMPLE_CONFIGS.map((name) => `examples/config/${name}.yaml`)];
  for (const file of wanted) if (!files.includes(file)) findings.push(`${pack.name}: the tarball has no ${file}`);
  return findings;
}

interface PackedPackage {
  filename: string;
  files: { path: string }[];
}

/** The first package of `npm pack --json`. npm 12 prints an object with the package names as keys, older versions print a list. */
function parsePackOutput(stdout: string): PackedPackage | undefined {
  try {
    return Object.values(JSON.parse(stdout) as Record<string, PackedPackage>)[0];
  } catch {
    return undefined;
  }
}

/** What `packOne` needs. */
export interface PackOptions {
  readonly run: Runner;
  readonly env: NodeJS.ProcessEnv;
  readonly cliName?: string;
}

/** Packs one package with `npm pack` into `tarDir`. Gives the file name of the tarball and the findings. */
export async function packOne(info: PackageInfo, tarDir: string, options: PackOptions): Promise<{ filename?: string; findings: string[] }> {
  const result = await options.run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', tarDir], { cwd: info.dir, env: options.env });
  if (result.code !== 0) return { findings: [`npm pack of ${info.name} failed: ${result.stderr.trim()}`] };
  const packed = parsePackOutput(result.stdout);
  if (packed === undefined) return { findings: [`npm pack of ${info.name} printed no JSON with a tarball`] };
  const isCli = info.name === (options.cliName ?? CLI_NAME);
  const hasDocs = await exists(join(info.dir, 'docs'));
  return { filename: packed.filename, findings: checkTarballFiles({ name: info.name, isCli, hasDocs, bundled: info.bundled }, packed.files.map((entry) => entry.path)) };
}

/**
 * Checks the output of `railhand doctor`: every expected package is listed from the distribution, no login plugin is
 * listed, and there is no start problem. Plugin lines look like `<name> <version> (<kind> <id>, <origin>)`.
 */
export function checkDoctor(output: string, expected: readonly string[], notBundled: readonly string[]): string[] {
  const findings: string[] = [];
  const lines = output.split('\n');
  const listed = new Map<string, string>();
  for (const line of lines) {
    const match = /^(\S+) \S+ \(([^)]*)\)$/.exec(line);
    if (match?.[1] !== undefined) listed.set(match[1], match[2] ?? '');
  }
  for (const name of expected) {
    const info = listed.get(name);
    if (info === undefined) findings.push(`${name} is not listed by doctor`);
    else if (!info.endsWith(', distribution')) findings.push(`${name} is not from the distribution (${info})`);
  }
  for (const name of notBundled) if (listed.has(name)) findings.push(`${name} must not be bundled`);
  for (const line of lines) if (line.startsWith('Start problem:')) findings.push(line);
  return findings;
}
