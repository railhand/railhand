import { randomBytes } from 'node:crypto';
import { existsSync, statSync } from 'node:fs';
import { copyFile, cp, lstat, mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve, sep } from 'node:path';
import type { CommandIo, ModuleContext } from '@railhand/core-api';
import { errorMessage, ManifestSchema } from '@railhand/core-api';
import { renameWithRetry } from '../platform/files.ts';
import type { FileOps } from '../platform/files.ts';
import { snapshotEnv } from '../runs/sandbox.ts';
import { missingDependency } from './bundled.ts';
import { absoluteSpec } from './npm-spec.ts';
import { formatManifestIssues, readPackageJson } from './package-info.ts';
import { linkPeers } from './peers.ts';

/** The process helper (FR-805). The real one comes from the platform folder, tests give a fake. */
export type ExecFn = ModuleContext['exec'];

/** Options of `addPlugin`. */
export interface AddPluginOptions {
  /** A tarball path, or `name@version` for a package of the registry. */
  source: string;
  /** `plugins.dir`. */
  pluginsDir: string;
  exec: ExecFn;
  /** A folder for the temporary work, for example `os.tmpdir()`. */
  tmpDir: string;
  io: CommandIo;
  /** The environment of the tools. */
  env: Record<string, string | undefined>;
  /** Stops the running tool. The default is no signal. */
  signal?: AbortSignal;
  /** Time limits in ms of the tools. Defaults: `npm pack` 5 minutes, `tar` 2 minutes, `npm ci` 10 minutes (NFR-05). */
  timeoutsMs?: Partial<Record<'pack' | 'tar' | 'install', number>>;
  /** The last rename. A test can replace it. */
  files?: FileOps;
}

const DEFAULT_TIMEOUTS = { pack: 300_000, tar: 120_000, install: 600_000 };

/** The options of one tool call: env, time limit and signal. */
function toolOptions(options: AddPluginOptions, tool: keyof typeof DEFAULT_TIMEOUTS, cwd?: string): Parameters<ExecFn>[2] {
  return {
    env: snapshotEnv(options.env),
    timeoutMs: options.timeoutsMs?.[tool] ?? DEFAULT_TIMEOUTS[tool],
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    ...(cwd === undefined ? {} : { cwd }),
  };
}

/** The reason text of a failed tool call. It is never empty. */
function failure(result: Awaited<ReturnType<ExecFn>>, options: AddPluginOptions, tool: keyof typeof DEFAULT_TIMEOUTS): string {
  if (result.timedOut) return `it hit the time limit of ${String((options.timeoutsMs?.[tool] ?? DEFAULT_TIMEOUTS[tool]) / 1000)} seconds`;
  if (options.signal?.aborted === true) return 'it was stopped';
  return result.stderr.trim() || result.stdout.trim() || `it ended with exit code ${String(result.exitCode)}`;
}

const PACKAGE_NAME = /^(@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/;

/** The folder name of a package inside `plugins.dir`: `@scope/name` becomes `scope-name`. */
export function pluginFolderName(packageName: string): string {
  return packageName.replace(/^@/, '').replace('/', '-');
}

async function fetchTarball(options: AddPluginOptions, staging: string): Promise<string | undefined> {
  const local = resolve(options.source);
  if (existsSync(local) && statSync(local).isFile()) return local;
  // npm reads the `.npmrc` of the project around its current folder, which can name another registry or refuse a new version.
  // So it runs in the temporary folder, and this `package.json` makes that folder the project, so npm looks no higher.
  await writeFile(join(staging, 'package.json'), '{}');
  // `--silent` would also hide the reason of a failure.
  const args = ['pack', absoluteSpec(options.source, process.cwd()), '--pack-destination', staging, '--loglevel=error', '--ignore-scripts'];
  const packed = await options.exec('npm', args, toolOptions(options, 'pack', staging));
  const name = packed.stdout.trim().split('\n').pop()?.trim();
  if (packed.exitCode !== 0 || name === undefined || name === '') {
    options.io.err(`npm pack failed for ${options.source}: ${failure(packed, options, 'pack')}`);
    return undefined;
  }
  return join(staging, name);
}

interface Checked {
  name: string;
  version: string;
  /** True when `npm ci` must install from the shrinkwrap file. */
  needsInstall: boolean;
}

const SHRINKWRAP = 'npm-shrinkwrap.json';

function check(dir: string, io: CommandIo): Checked | undefined {
  const pkg = readPackageJson(dir);
  if (pkg?.name === undefined || !PACKAGE_NAME.test(pkg.name)) {
    io.err('The package has no valid name in package.json');
    return undefined;
  }
  const manifest = ManifestSchema.safeParse(pkg.railhand);
  if (!manifest.success) {
    io.err(`${pkg.name} is not a plugin: ${formatManifestIssues(manifest.error)}`);
    return undefined;
  }
  const missing = missingDependency(dir);
  const hasShrinkwrap = existsSync(join(dir, SHRINKWRAP));
  if (missing !== undefined && !hasShrinkwrap) {
    io.err(`${pkg.name} does not contain the runtime dependency ${missing} and has no npm-shrinkwrap.json. Nothing was installed`);
    return undefined;
  }
  // A package that brings its dependencies needs no registry (AC-211.7).
  const bundled = missing === undefined && Object.keys(pkg.dependencies ?? {}).length > 0;
  return { name: pkg.name, version: pkg.version ?? '0.0.0', needsInstall: hasShrinkwrap && !bundled };
}

/**
 * Unpacks the tarball into the staging folder with the `tar` of the computer. A `tar` that is missing or fails gives a
 * warning and `false`, never an exception (AC-211.6).
 */
async function unpack(options: AddPluginOptions, tarball: string, staging: string): Promise<boolean> {
  // The archive is a local name in its own folder. A GNU `tar`, for example the one of Git for Windows, reads `C:\...` as a host name (AC-211.5).
  // That `tar` also reads `\r` or `\t` in the folder after `-C` as an escape sequence, so the folder is given with `/`.
  const args = ['-xzf', `./${basename(tarball)}`, '-C', staging.split(sep).join('/')];
  let reason: string;
  try {
    const result = await options.exec('tar', args, toolOptions(options, 'tar', dirname(tarball)));
    if (result.exitCode === 0) return true;
    reason = failure(result, options, 'tar');
  } catch (error) {
    reason = errorMessage(error);
  }
  options.io.err(`Warning: Cannot unpack ${tarball}, so the plugin is not installed. ${reason}`);
  return false;
}

/** The first entry of the folder that is not a plain file or folder, or that is a hard link. A package has no use for them. */
async function findUnsafe(path: string): Promise<string | undefined> {
  const info = await lstat(path).catch(() => undefined);
  if (info === undefined) return undefined;
  if (!info.isDirectory()) return info.isFile() && info.nlink === 1 ? undefined : path;
  for (const name of await readdir(path)) {
    const unsafe = await findUnsafe(join(path, name));
    if (unsafe !== undefined) return unsafe;
  }
  return undefined;
}

/** The start of the name of the folder where a plugin is made. The start skips names that begin with `.` (AC-207.4). */
const WORK_PREFIX = '.add-';

function alreadyExists(options: AddPluginOptions, target: string): number {
  options.io.err(`${target} already exists. Remove the folder first, then run plugin add again`);
  return 2;
}

/** Gives the complete folder its name in one step. On Windows it tries again while a virus scanner holds a file. */
async function moveIntoPlace(options: AddPluginOptions, work: string, target: string): Promise<number> {
  try {
    // A second `plugin add` can have made the folder after the first check.
    if (existsSync(target)) return alreadyExists(options, target);
    await renameWithRetry(work, target, options.files);
    return 0;
  } catch (error) {
    if (existsSync(target)) return alreadyExists(options, target);
    options.io.err(`Cannot move the new plugin into ${target}: ${errorMessage(error)}. Close the programs that use ${options.pluginsDir}, then run plugin add again`);
    return 1;
  }
}

/** A folder that cannot be removed does not stop a later start, so it only gives a warning. */
async function removeWork(options: AddPluginOptions, work: string): Promise<void> {
  try {
    await rm(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch (error) {
    options.io.err(`Warning: Cannot remove ${work}. Delete the folder by hand. ${errorMessage(error)}`);
  }
}

/**
 * Makes the plugin in a hidden folder next to the target, so that a stopped process leaves nothing that the start loads
 * (AC-211.10). The folder gets the name of the target only when all steps passed.
 */
async function install(options: AddPluginOptions, source: string, found: Checked, target: string): Promise<number> {
  await mkdir(options.pluginsDir, { recursive: true });
  // `cp` makes the folder, so it gets the file mode of the package. `mkdtemp` would close it for other users.
  const work = join(options.pluginsDir, `${WORK_PREFIX}${randomBytes(6).toString('hex')}`);
  try {
    await cp(source, work, { recursive: true });
    if (found.needsInstall) {
      // npm 12 does not read `npm-shrinkwrap.json`. The same content is a valid `package-lock.json`.
      await copyFile(join(work, SHRINKWRAP), join(work, 'package-lock.json'));
      const installed = await options.exec('npm', ['ci', '--omit=dev', '--ignore-scripts'], toolOptions(options, 'install', work));
      if (installed.exitCode !== 0) {
        options.io.err(`npm ci failed for ${found.name}: ${failure(installed, options, 'install')}`);
        return 1;
      }
    }
    await linkPeers(work);
    return await moveIntoPlace(options, work, target);
  } finally {
    await removeWork(options, work);
  }
}

/**
 * `railhand plugin add <tarball | name@version>` (FR-211). Returns the exit code: 0 done, 1 a tool
 * failed, 2 the package cannot be installed (no folder is written in `plugins.dir`).
 */
export async function addPlugin(options: AddPluginOptions): Promise<number> {
  const staging = await mkdtemp(join(options.tmpDir, 'railhand-add-'));
  try {
    const tarball = await fetchTarball(options, staging);
    if (tarball === undefined) return 1;
    if (!(await unpack(options, tarball, staging))) return 1;
    const source = join(staging, 'package');
    const unsafe = await findUnsafe(source);
    if (unsafe !== undefined) {
      options.io.err(`The package has a link or a special file (${unsafe.slice(staging.length + 1)}). Nothing was installed`);
      return 2;
    }
    const found = check(source, options.io);
    if (found === undefined) return 2;
    const target = join(options.pluginsDir, pluginFolderName(found.name));
    if (existsSync(target)) return alreadyExists(options, target);
    const code = await install(options, source, found, target);
    if (code === 0) options.io.out(`Installed ${found.name}@${found.version} into ${target}`);
    return code;
  } finally {
    await rm(staging, { recursive: true, force: true });
  }
}
