import { copyFile, mkdir, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import type { Runner } from './lib/pack.ts';
import { CLI_NAME, closureOf, packOne, projectJson, readWorkspacePackages, spawnRunner } from './lib/pack.ts';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/**
 * Makes the build context of the Docker image (gate G-11, TC-1004). The folder has the tarballs of the `railhand`
 * package and the packages it needs, a `package.json` that points to them, the `package-lock.json` that `npm ci`
 * reads in the image, and a copy of the `Dockerfile` and `.dockerignore` of `packages/cli`.
 * Until the packages are on the npm registry, this is the way to build the image from the repository.
 */

const CLI_FOLDER = join('packages', 'cli');
/** The files and folders that `stageContext` writes. A run starts by removing exactly these. */
const OWN_ENTRIES = ['tarballs', 'package.json', 'package-lock.json', 'Dockerfile', '.dockerignore'];

/** True when `folder` is `parent` or a folder below it. */
function isInside(parent: string, folder: string): boolean {
  const rest = relative(parent, folder);
  return rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest);
}

/** What `stageContext` needs. */
export interface ContextOptions {
  readonly root: string;
  /** The context folder, outside the repository. Only the files that this script writes are replaced, other files stay. */
  readonly outDir: string;
  readonly cliName?: string;
  readonly run: Runner;
  readonly log: Log;
  readonly env: NodeJS.ProcessEnv;
}

/** Makes the lock file. It needs the registry only for the external libraries, the packages of this repository are tarballs. */
async function makeLock(options: ContextOptions): Promise<boolean> {
  const common = ['install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'];
  const first = await options.run('npm', [...common, '--offline'], { cwd: options.outDir, env: options.env });
  if (first.code === 0) return true;
  options.log('The lock file cannot be made offline. Trying again with the npm cache first and the registry.');
  const second = await options.run('npm', [...common, '--prefer-offline'], { cwd: options.outDir, env: options.env });
  if (second.code !== 0) options.log(`npm install --package-lock-only failed: ${second.stderr.trim()}`);
  return second.code === 0;
}

/** Makes the context folder. Returns the exit code: 0 done, 1 a finding. */
export async function stageContext(options: ContextOptions): Promise<number> {
  // The first step removes `package.json` and other files of the out folder, so it must never touch the repository.
  if (isInside(options.root, options.outDir) || isInside(options.outDir, options.root)) {
    options.log(`FAIL: the context folder ${options.outDir} must be outside the repository ${options.root} and must not contain it. Nothing was changed.`);
    return 1;
  }
  const cliName = options.cliName ?? CLI_NAME;
  const packages = await readWorkspacePackages(options.root);
  const closure = closureOf(cliName, packages);
  const tarDir = join(options.outDir, 'tarballs');
  for (const entry of OWN_ENTRIES) await rm(join(options.outDir, entry), { recursive: true, force: true });
  await mkdir(tarDir, { recursive: true });
  const tarballs: Record<string, string> = {};
  const findings: string[] = [];
  for (const info of closure) {
    const packed = await packOne(info, tarDir, { ...options, cliName });
    findings.push(...packed.findings);
    if (packed.filename !== undefined) tarballs[info.name] = `tarballs/${packed.filename}`;
  }
  if (findings.length === 0) {
    await writeFile(join(options.outDir, 'package.json'), projectJson(cliName, tarballs));
    if (!(await makeLock(options))) findings.push('The lock file could not be made.');
  }
  if (findings.length === 0) {
    for (const name of ['Dockerfile', '.dockerignore']) await copyFile(join(options.root, CLI_FOLDER, name), join(options.outDir, name));
  }
  for (const line of findings) options.log(`FAIL: ${line}`);
  options.log(findings.length === 0 ? `Docker context ready in ${options.outDir} (${String(closure.length)} packages).` : 'The Docker context is not complete.');
  return findings.length === 0 ? 0 : 1;
}

/** Command line: `docker-context --out <folder>`. Run `npm run build` first, the tarballs need `dist/`. */
export async function main(argv: string[], log: Log, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { out: { type: 'string' } } });
  if (values.out === undefined) {
    log('Usage: node scripts/docker-context.ts --out <folder>');
    return 2;
  }
  try {
    return await stageContext({ root: resolve(import.meta.dirname, '..'), outDir: resolve(values.out), run: spawnRunner, log, env });
  } catch (error) {
    log((error as Error).message);
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), consoleLog);
}
