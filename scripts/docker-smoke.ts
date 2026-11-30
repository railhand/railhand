import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { stageContext } from './docker-context.ts';
import type { Pins } from './install-gitleaks.ts';
import { assetName } from './install-gitleaks.ts';
import type { Runner } from './lib/pack.ts';
import { checkDoctor, CLI_NAME, closureOf, NOT_BUNDLED, readWorkspacePackages, spawnRunner } from './lib/pack.ts';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/**
 * Docker smoke test (gate G-11, TC-1004). It makes the build context, builds the image of `packages/cli/Dockerfile`,
 * checks the image settings, the user ID, and runs `railhand doctor` in the container with the example config of the
 * service mode. It never pushes an image. The image has no agent CLI, so the module checks of `doctor` can fail. That
 * is fine here: the test needs the list of packages, `git`, `gitleaks` and no start problem.
 */

const SERVICE_CONFIG = '/app/node_modules/@railhand/cli/examples/config/service.yaml';
/**
 * The variables that `service.yaml` names. The values are dummies, `doctor` only needs them to be set. The site URL
 * is moved to a local port, so the `atlassian` check calls no real system.
 */
const DUMMY_ENV = ['RAILHAND_GITHUB_APP_ID=1', 'RAILHAND_GITHUB_APP_KEY=dummy', 'RAILHAND_ATLASSIAN_EMAIL=dummy@yourcompany.example', 'RAILHAND_ATLASSIAN_TOKEN=dummy', 'ANTHROPIC_API_KEY=dummy', 'SLACK_WEBHOOK_URL=https://hooks.yourcompany.example/dummy', 'RAILHAND__ATLASSIAN__SITE_URL=https://127.0.0.1:9'];
const CPUS: Record<string, string> = { x86_64: 'x64', amd64: 'x64', aarch64: 'arm64', arm64: 'arm64' };

/** The gitleaks build arguments. `pinned` is false when the value came from the command line. */
export interface BuildArgs {
  readonly version: string;
  readonly sha256: string;
  readonly pinned: boolean;
}

/** Name of the gitleaks asset CPU for a CPU name of Docker (`docker info`). */
export function cpuOf(dockerArch: string): string {
  const cpu = CPUS[dockerArch.trim()];
  if (cpu === undefined) throw new Error(`The CPU ${dockerArch.trim()} of Docker is not supported.`);
  return cpu;
}

/** Version and SHA-256 for the Linux gitleaks archive of a CPU. Throws when no SHA-256 is pinned and none is given. */
export function gitleaksBuildArgs(pins: Pins, cpu: string, override?: string): BuildArgs {
  if (override !== undefined) return { version: pins.version, sha256: override, pinned: false };
  const asset = assetName(pins.version, 'linux', cpu);
  const sha256 = pins.assets[asset];
  if (sha256 === null || sha256 === undefined) {
    throw new Error(`No SHA-256 is pinned for ${asset}. A person must pin it in scripts/gitleaks-checksums.json ("npm run install-gitleaks -- --pin"), or pass --gitleaks-sha256 for a local test.`);
  }
  return { version: pins.version, sha256, pinned: true };
}

/** The `Config` object of `docker image inspect`, reduced to what is checked. */
export interface ImageConfig {
  User?: string;
  Entrypoint?: string[] | null;
  Cmd?: string[] | null;
  Volumes?: Record<string, unknown> | null;
  Env?: string[] | null;
  Healthcheck?: unknown;
}

/** AC-1003.1 and AC-1003.2: user, entrypoint, command, volume, environment and health check of the image. */
export function checkImageConfig(config: ImageConfig): string[] {
  const findings: string[] = [];
  if (!(config.User ?? '').startsWith('10001')) findings.push(`The image user is "${config.User ?? ''}", not 10001`);
  if (JSON.stringify(config.Entrypoint) !== '["railhand"]') findings.push(`The entrypoint is ${JSON.stringify(config.Entrypoint)}, not ["railhand"]`);
  if (JSON.stringify(config.Cmd) !== '["serve"]') findings.push(`The command is ${JSON.stringify(config.Cmd)}, not ["serve"]`);
  if (config.Volumes?.['/data'] === undefined) findings.push('The image has no volume /data');
  for (const wanted of ['RAILHAND__MODE=service', 'RAILHAND__WORK_DIR=/data/work']) {
    if (!(config.Env ?? []).includes(wanted)) findings.push(`The image environment has no ${wanted}`);
  }
  if (config.Healthcheck === undefined) findings.push('The image has no health check');
  return findings;
}

/** The output of `doctor` in the image: the packages (as in the pack smoke test), no start problem, and `git` and `gitleaks`. */
export function checkDoctorOutput(output: string, expected: readonly string[], notBundled: readonly string[]): string[] {
  const findings = checkDoctor(output, expected, notBundled);
  for (const tool of ['git', 'gitleaks']) {
    if (!new RegExp(`^${tool}: \\d`, 'm').test(output)) findings.push(`doctor does not print a version of ${tool}`);
  }
  return findings;
}

/** What `dockerSmoke` needs. */
export interface DockerSmokeOptions {
  readonly root: string;
  /** The build context folder. Its old content is removed. */
  readonly contextDir: string;
  readonly tag: string;
  readonly pins: Pins;
  /** A SHA-256 for a local test. It replaces the pinned value and is NOT an official pin. */
  readonly gitleaksSha256?: string;
  readonly cliName?: string;
  readonly notBundled?: readonly string[];
  readonly run: Runner;
  readonly log: Log;
  readonly env: NodeJS.ProcessEnv;
}

async function docker(options: DockerSmokeOptions, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return await options.run('docker', args, { cwd: options.root, env: options.env });
}

async function build(options: DockerSmokeOptions): Promise<string[]> {
  const info = await docker(options, ['info', '--format', '{{.Architecture}}']);
  if (info.code !== 0) return [`Docker is not available: ${info.stderr.trim()}`];
  const args = gitleaksBuildArgs(options.pins, cpuOf(info.stdout), options.gitleaksSha256);
  if (!args.pinned) options.log('The gitleaks SHA-256 comes from the command line. It is NOT a pinned value and the image must not be published.');
  if ((await stageContext({ ...options, outDir: options.contextDir })) !== 0) return ['The build context could not be made.'];
  const built = await docker(options, ['build', '--build-arg', `GITLEAKS_VERSION=${args.version}`, '--build-arg', `GITLEAKS_SHA256=${args.sha256}`, '-t', options.tag, options.contextDir]);
  return built.code === 0 ? [] : [`docker build failed: ${built.stderr.trim().split('\n').slice(-5).join(' ')}`];
}

async function inspectImage(options: DockerSmokeOptions): Promise<string[]> {
  const result = await docker(options, ['image', 'inspect', '--format', '{{json .Config}}', options.tag]);
  if (result.code !== 0) return [`docker image inspect failed: ${result.stderr.trim()}`];
  const findings = checkImageConfig(JSON.parse(result.stdout) as ImageConfig);
  const id = await docker(options, ['run', '--rm', '--entrypoint', 'id', options.tag, '-u']);
  if (id.stdout.trim() !== '10001') findings.push(`The process UID is ${id.stdout.trim() || `unknown (exit code ${String(id.code)})`}, not 10001`);
  return findings;
}

async function runDoctor(options: DockerSmokeOptions, expected: readonly string[]): Promise<string[]> {
  const envArgs = DUMMY_ENV.flatMap((entry) => ['-e', entry]);
  const result = await docker(options, ['run', '--rm', ...envArgs, options.tag, 'doctor', '--config', SERVICE_CONFIG]);
  options.log(result.stdout.trim());
  // Exit code 1 is allowed: the image has no agent CLI and the dummy values are no real logins.
  const findings = result.code === 0 || result.code === 1 ? [] : [`railhand doctor ended with exit code ${String(result.code)}: ${result.stderr.trim()}`];
  return [...findings, ...checkDoctorOutput(result.stdout, expected, options.notBundled ?? NOT_BUNDLED)];
}

/** Runs the whole smoke test. Returns the exit code: 0 pass, 1 fail. */
export async function dockerSmoke(options: DockerSmokeOptions): Promise<number> {
  const packages = await readWorkspacePackages(options.root);
  const expected = closureOf(options.cliName ?? CLI_NAME, packages).filter((entry) => entry.plugin && entry.name !== (options.cliName ?? CLI_NAME)).map((entry) => entry.name);
  let findings: string[];
  try {
    findings = await build(options);
    if (findings.length === 0) findings = [...(await inspectImage(options)), ...(await runDoctor(options, expected))];
  } catch (error) {
    findings = [(error as Error).message];
  }
  for (const line of findings) options.log(`FAIL: ${line}`);
  options.log(findings.length === 0 ? `docker smoke passed for ${options.tag}. Listed from the distribution: ${expected.join(', ')}` : `docker smoke failed with ${String(findings.length)} finding(s).`);
  return findings.length === 0 ? 0 : 1;
}

const USAGE = 'Usage: node scripts/docker-smoke.ts [--tag <image tag>] [--context <folder>] [--gitleaks-sha256 <hex>]';

/** Command line. Without `--context` the folder is temporary and removed afterwards. Run `npm run build` first. */
export async function main(argv: string[], log: Log, env: NodeJS.ProcessEnv = process.env): Promise<number> {
  let values;
  try {
    values = parseArgs({ args: argv, options: { tag: { type: 'string' }, context: { type: 'string' }, 'gitleaks-sha256': { type: 'string' } } }).values;
  } catch {
    log(USAGE);
    return 2;
  }
  const root = resolve(import.meta.dirname, '..');
  const own = values.context === undefined ? await mkdtemp(join(tmpdir(), 'railhand-docker-')) : undefined;
  try {
    const pins = JSON.parse(await readFile(join(import.meta.dirname, 'gitleaks-checksums.json'), 'utf8')) as Pins;
    const sha = values['gitleaks-sha256'];
    return await dockerSmoke({ root, contextDir: join(own ?? resolve(values.context ?? ''), 'context'), tag: values.tag ?? 'railhand:smoke', pins, ...(sha === undefined ? {} : { gitleaksSha256: sha }), run: spawnRunner, log, env });
  } finally {
    if (own !== undefined) await rm(own, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), consoleLog);
}
