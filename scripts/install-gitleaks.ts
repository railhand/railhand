import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { appendFile, chmod, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, win32 } from 'node:path';
import { parseArgs } from 'node:util';
import { readJson } from './lib/files.ts';
import { runCapture } from './lib/run.ts';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/** Content of `gitleaks-checksums.json`: the pinned release and the SHA-256 of each asset. */
export interface Pins {
  readonly version: string;
  readonly assets: Record<string, string | null>;
}

/** Things that tests replace: the download, the archive extraction and the output. */
export interface InstallDeps {
  fetchBytes(url: string): Promise<Uint8Array>;
  extract(archive: string, dest: string, binary: string): Promise<void>;
  log: Log;
}

const PLATFORMS: Record<string, string> = { linux: 'linux', darwin: 'darwin', win32: 'windows' };
const ARCHS: Record<string, string> = { x64: 'x64', arm64: 'arm64' };

/** Name of the release file of gitleaks for a platform, for example `gitleaks_8.28.0_linux_x64.tar.gz`. */
export function assetName(version: string, platform: string, arch: string): string {
  const os = PLATFORMS[platform];
  const cpu = ARCHS[arch];
  if (platform === 'darwin' && arch === 'x64') throw new Error('Intel Macs are not supported. Use an Apple Silicon Mac.');
  if (os === undefined || cpu === undefined) throw new Error(`The platform ${platform}/${arch} is not supported.`);
  return `gitleaks_${version}_${os}_${cpu}.${platform === 'win32' ? 'zip' : 'tar.gz'}`;
}

/** SHA-256 of some bytes as lowercase hex. */
export function sha256Hex(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/**
 * The `tar` program. On Windows only bsdtar reads a zip. Windows 10 version 1803, Windows Server 2019 and newer have it in
 * `System32`. An older Windows has none, so the `tar` of `PATH` is used there.
 */
export function tarProgram(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, exists: (path: string) => boolean = existsSync): string {
  if (platform !== 'win32') return 'tar';
  const own = win32.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe');
  return exists(own) ? own : 'tar';
}

/** What to do when the unpack fails on a Windows without its own `tar`. The `tar` of Git for Windows cannot read a zip. */
export function tarHint(platform: NodeJS.Platform, program: string): string {
  return platform === 'win32' && program === 'tar' ? ' This Windows has no tar.exe that reads a zip, so download gitleaks by hand and put gitleaks.exe on your PATH.' : '';
}

/** Unpacks one file from a `.tar.gz` or `.zip` archive with the system `tar` (bsdtar on Windows reads zip). */
export async function extractArchive(archive: string, dest: string, binary: string): Promise<void> {
  const program = tarProgram(process.platform, process.env);
  const result = await runCapture(program, ['-xf', archive, '-C', dest, binary], dest);
  if (result.code === 0) return;
  throw new Error(`Warning: Cannot unpack ${archive}, so ${binary} is not installed. tar failed with code ${String(result.code)}: ${result.stderr.trim()}${tarHint(process.platform, program)}`);
}

async function downloadBytes(url: string): Promise<Uint8Array> {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!response.ok) throw new Error(`Download of ${url} failed with HTTP ${String(response.status)}.`);
  return new Uint8Array(await response.arrayBuffer());
}

const DEFAULT_DEPS: InstallDeps = { fetchBytes: downloadBytes, extract: extractArchive, log: consoleLog };

function releaseUrl(version: string, asset: string): string {
  return `https://github.com/gitleaks/gitleaks/releases/download/v${version}/${asset}`;
}

interface InstallOptions {
  readonly pins: Pins;
  readonly dest: string;
  readonly platform: string;
  readonly arch: string;
  readonly deps: InstallDeps;
  /** File named by the GitHub variable `GITHUB_PATH`. The folder of the binary is added to it. */
  readonly githubPath?: string;
}

/**
 * Downloads the pinned gitleaks release, checks its SHA-256 and unpacks the binary into `dest` (G-08).
 * Returns the path of the binary. Stops before unpacking when the checksum is missing or wrong.
 */
export async function install(options: InstallOptions): Promise<string> {
  const { pins, dest, platform, arch, deps, githubPath } = options;
  const asset = assetName(pins.version, platform, arch);
  const pinned = pins.assets[asset];
  if (pinned === null || pinned === undefined) {
    throw new Error(`No SHA-256 is pinned for ${asset}. A person must run "npm run install-gitleaks -- --pin" and review the result.`);
  }
  const bytes = await deps.fetchBytes(releaseUrl(pins.version, asset));
  if (sha256Hex(bytes) !== pinned) throw new Error(`The SHA-256 of ${asset} does not match the pinned value.`);
  await mkdir(dest, { recursive: true });
  const archive = join(dest, asset);
  await writeFile(archive, bytes);
  const binary = platform === 'win32' ? 'gitleaks.exe' : 'gitleaks';
  try {
    await deps.extract(archive, dest, binary);
  } finally {
    await rm(archive, { force: true });
  }
  if (platform !== 'win32') await chmod(join(dest, binary), 0o755);
  if (githubPath !== undefined) await appendFile(githubPath, `${dest}\n`);
  deps.log(`gitleaks ${pins.version} installed in ${dest}`);
  return join(dest, binary);
}

async function printPins(pins: Pins, deps: InstallDeps): Promise<void> {
  const assets: Record<string, string> = {};
  for (const asset of Object.keys(pins.assets)) {
    assets[asset] = sha256Hex(await deps.fetchBytes(releaseUrl(pins.version, asset)));
  }
  deps.log(JSON.stringify({ version: pins.version, assets }, null, 2));
}

/**
 * Command line: `install-gitleaks [--dest <folder>] [--platform <p>] [--arch <a>] [--pin]`.
 * Without `--pin` it installs the pinned release. With `--pin` it downloads every pinned asset and
 * prints the SHA-256 values as JSON, for a person to compare with the release page and commit.
 */
export async function main(
  argv: string[],
  env: NodeJS.ProcessEnv,
  overrides: Partial<InstallDeps & { pins: Pins }> = {},
): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { dest: { type: 'string' }, platform: { type: 'string' }, arch: { type: 'string' }, pin: { type: 'boolean' } },
  });
  const deps: InstallDeps = { ...DEFAULT_DEPS, ...overrides };
  try {
    const pins = overrides.pins ?? ((await readJson(join(import.meta.dirname, 'gitleaks-checksums.json'))) as Pins);
    if (values.pin === true) {
      await printPins(pins, deps);
      return 0;
    }
    const githubPath = env.GITHUB_PATH;
    await install({
      pins,
      dest: values.dest ?? join(env.RUNNER_TEMP ?? tmpdir(), 'gitleaks'),
      platform: values.platform ?? process.platform,
      arch: values.arch ?? process.arch,
      deps,
      ...(githubPath === undefined ? {} : { githubPath }),
    });
    return 0;
  } catch (error) {
    deps.log((error as Error).message);
    return 1;
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), process.env);
}
