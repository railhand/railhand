import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { bundleDependencies } from './bundle-deps.ts';
import { exists } from './lib/files.ts';
import type { PackageInfo, Runner } from './lib/pack.ts';
import { checkDoctor, CLI_NAME, closureOf, NOT_BUNDLED, packOne, projectJson, readWorkspacePackages, spawnRunner } from './lib/pack.ts';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/**
 * Pack smoke test (gate G-10, TC-1001, TC-1011, TC-1417). It packs the workspace packages with `npm pack`, installs the
 * `railhand` package from the tarballs into a fresh temp project, runs `railhand --version` and `railhand doctor`, checks
 * that every bundled module and both packs are listed as loaded from the distribution, and adds the login plugins and a
 * company best-practices pack with `plugin add`.
 */

/** The best-practices pack of an invented company. */
const COMPANY_PACK = '@yourcompany/best-practices';
const COMPANY_PACK_FILES: Record<string, string> = {
  'package.json': JSON.stringify({ name: COMPANY_PACK, version: '1.0.0', railhand: { kind: 'best-practices-pack', coreApi: 1 } }),
  'kotlin/common.md': '---\nupdated: 2027-01-01\n---\n### BP-KOTLIN-001 Use our logger\nText.\n## Change log\n- first\n',
};

/** What `packSmoke` needs. */
export interface SmokeOptions {
  readonly root: string;
  /** An empty folder for the tarballs, the temp project and the temp home. */
  readonly workDir: string;
  readonly cliName?: string;
  readonly notBundled?: readonly string[];
  readonly run: Runner;
  readonly log: Log;
  readonly env: NodeJS.ProcessEnv;
}

async function installProject(project: string, options: SmokeOptions): Promise<boolean> {
  const common = ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'];
  const first = await options.run('npm', [...common, '--offline'], { cwd: project, env: options.env });
  if (first.code === 0) {
    options.log('Install from the tarballs worked offline (npm cache for zod, yaml and the other libraries).');
    return true;
  }
  options.log(`Install is not possible offline (${first.stderr.trim().split('\n')[0] ?? ''}). Trying again with the npm cache first and the registry for the missing libraries.`);
  const second = await options.run('npm', [...common, '--prefer-offline'], { cwd: project, env: options.env });
  if (second.code !== 0) options.log(`npm install failed: ${second.stderr.trim()}`);
  else options.log('Install worked with the registry for external libraries only. The packages of this repository came from the tarballs.');
  return second.code === 0;
}

/** A small config for `doctor`. It selects only modules that need no network, so the smoke test calls no external system. */
function smokeConfig(home: string, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({ mode: 'local', user: { name: 'smoke' }, modules: { tracker: 'markdown', agent: 'claude-code' }, markdown: { dir: join(home, 'stories') }, ...extra }, null, 2);
}

/** The environment of the installed `railhand`, with a home folder that is only for this test. */
function homeEnv(home: string, options: SmokeOptions): NodeJS.ProcessEnv {
  return { ...options.env, HOME: home, USERPROFILE: home };
}

/** The bin link that npm makes in the temp project. */
function railhandBin(project: string): string {
  return join(project, 'node_modules', '.bin', process.platform === 'win32' ? 'railhand.cmd' : 'railhand');
}

async function runInstalled(project: string, home: string, expected: readonly string[], cliVersion: string, options: SmokeOptions): Promise<string[]> {
  const cliDir = join(project, 'node_modules', ...(options.cliName ?? CLI_NAME).split('/'));
  const env = homeEnv(home, options);
  const findings: string[] = [];
  const bin = railhandBin(project);
  if (!(await exists(bin))) return [`npm made no bin link at ${bin}`];
  const help = await options.run(bin, ['--help'], { cwd: project, env });
  if (help.code !== 0) findings.push(`railhand --help ended with exit code ${String(help.code)}: ${help.stderr.trim()}`);
  const version = await options.run(bin, ['--version'], { cwd: project, env });
  // The built package reads its `package.json` itself, so a wrong path in `dist/` shows here.
  if (version.code !== 0 || version.stdout.trim() !== cliVersion) findings.push(`railhand --version printed "${version.stdout.trim()}" with exit code ${String(version.code)}, not the version of ${options.cliName ?? CLI_NAME}`);
  const example = join(cliDir, 'examples', 'config', 'local-markdown.yaml');
  const show = await options.run(bin, ['config', 'show', '--config', example], { cwd: project, env });
  if (show.code !== 0) findings.push(`railhand config show of the installed example ended with exit code ${String(show.code)}: ${show.stderr.trim()}`);
  const config = join(home, 'smoke-config.yaml');
  await writeFile(config, smokeConfig(home));
  const doctor = await options.run(bin, ['doctor', '--config', config], { cwd: project, env });
  options.log(doctor.stdout.trim());
  if (doctor.stderr.trim() !== '') options.log(doctor.stderr.trim());
  // Exit code 1 is allowed: doctor also fails for a missing gitleaks or `claude`, which this test does not need.
  if (doctor.code !== 0 && doctor.code !== 1) findings.push(`railhand doctor ended with exit code ${String(doctor.code)}`);
  options.log(`railhand doctor exit code: ${String(doctor.code)}`);
  return [...findings, ...checkDoctor(doctor.stdout, expected, options.notBundled ?? NOT_BUNDLED)];
}

/**
 * Installs each login plugin with `plugin add` from its tarball and loads it, so a dependency that the tarball does not
 * bring shows here (AC-1001.6).
 */
async function addLoginPlugins(project: string, home: string, tarballs: Record<string, string>, options: SmokeOptions): Promise<string[]> {
  const pluginsDir = join(home, 'plugins');
  const run = { cwd: project, env: { ...homeEnv(home, options), RAILHAND__PLUGINS__DIR: pluginsDir } };
  const findings: string[] = [];
  for (const name of options.notBundled ?? NOT_BUNDLED) {
    const added = await options.run(railhandBin(project), ['plugin', 'add', tarballs[name] ?? '', '--config', join(home, 'smoke-config.yaml')], run);
    if (added.code !== 0) {
      findings.push(`plugin add of ${name} ended with exit code ${String(added.code)}: ${added.stderr.trim()}`);
      continue;
    }
    const entry = pathToFileURL(join(pluginsDir, name.replace(/^@/, '').replace('/', '-'), 'dist', 'index.js')).href;
    const loaded = await options.run(process.execPath, ['-e', 'import(process.argv[1])', entry], run);
    if (loaded.code !== 0) findings.push(`${name} does not load after plugin add: ${loaded.stderr.trim()}`);
  }
  return findings;
}

/**
 * Installs a company best-practices pack with `plugin add` and checks that the installed `best-practices-library` reads
 * it from `plugins.dir` (AC-1401.7). `doctor` may end with exit code 1 for a missing tool, so only its text counts.
 */
async function addCompanyPack(project: string, home: string, options: SmokeOptions): Promise<string[]> {
  const source = join(options.workDir, 'company-pack');
  for (const [path, text] of Object.entries(COMPANY_PACK_FILES)) {
    await mkdir(dirname(join(source, path)), { recursive: true });
    await writeFile(join(source, path), text);
  }
  const config = join(home, 'company-config.yaml');
  await writeFile(config, smokeConfig(home, { bestPracticesLibrary: { pack: COMPANY_PACK } }));
  const run = { cwd: project, env: { ...homeEnv(home, options), RAILHAND__PLUGINS__DIR: join(home, 'plugins') } };
  const added = await options.run(railhandBin(project), ['plugin', 'add', source, '--config', config], run);
  if (added.code !== 0) return [`plugin add of ${COMPANY_PACK} ended with exit code ${String(added.code)}: ${added.stderr.trim()}`];
  const doctor = await options.run(railhandBin(project), ['doctor', '--config', config], run);
  if (/best-practices-library: ok \(Best practices are read from .*yourcompany-best-practices/.test(doctor.stdout)) return [];
  return [`the installed railhand does not read the company best-practices pack from plugins.dir: ${doctor.stdout.trim()} ${doctor.stderr.trim()}`];
}

/** Packs every public package. The bundled dependencies are copied for the pack and removed after it. */
async function packAll(packages: readonly PackageInfo[], tarDir: string, options: SmokeOptions): Promise<{ tarballs: Record<string, string>; findings: string[] }> {
  const tarballs: Record<string, string> = {};
  const findings: string[] = [];
  let copies: string[];
  try {
    copies = await bundleDependencies(options.root);
  } catch (error) {
    return { tarballs, findings: [(error as Error).message] };
  }
  try {
    for (const info of packages.filter((entry) => !entry.private)) {
      const packed = await packOne(info, tarDir, options);
      findings.push(...packed.findings);
      if (packed.filename !== undefined) tarballs[info.name] = join(tarDir, packed.filename);
    }
  } finally {
    for (const folder of copies) await rm(folder, { recursive: true, force: true });
  }
  return { tarballs, findings };
}

/** Runs the whole smoke test. Returns the exit code: 0 pass, 1 fail. */
export async function packSmoke(options: SmokeOptions): Promise<number> {
  const cliName = options.cliName ?? CLI_NAME;
  const packages = await readWorkspacePackages(options.root);
  let closure: PackageInfo[];
  try {
    closure = closureOf(cliName, packages);
  } catch (error) {
    options.log((error as Error).message);
    return 1;
  }
  const expected = closure.filter((entry) => entry.plugin && entry.name !== cliName).map((entry) => entry.name);
  const cliVersion = closure.find((entry) => entry.name === cliName)?.version ?? '';
  const tarDir = join(options.workDir, 'tarballs');
  await mkdir(tarDir, { recursive: true });
  const { tarballs, findings } = await packAll(packages, tarDir, options);
  options.log(`Packed ${String(Object.keys(tarballs).length)} packages. Not installed (plugins): ${(options.notBundled ?? NOT_BUNDLED).join(', ')}`);
  const installSet = Object.fromEntries(closure.filter((entry) => tarballs[entry.name] !== undefined).map((entry) => [entry.name, tarballs[entry.name] ?? '']));
  const project = join(options.workDir, 'project');
  const home = join(options.workDir, 'home');
  await mkdir(project, { recursive: true });
  await mkdir(home, { recursive: true });
  await writeFile(join(project, 'package.json'), projectJson(cliName, installSet));
  if (findings.length === 0 && (await installProject(project, options))) {
    findings.push(...(await runInstalled(project, home, expected, cliVersion, options)));
    findings.push(...(await addLoginPlugins(project, home, tarballs, options)));
    findings.push(...(await addCompanyPack(project, home, options)));
  } else if (findings.length === 0) findings.push('npm install failed');
  for (const line of findings) options.log(`FAIL: ${line}`);
  options.log(findings.length === 0 ? `pack-smoke passed. Listed from the distribution: ${expected.join(', ')}` : `pack-smoke failed with ${String(findings.length)} finding(s).`);
  return findings.length === 0 ? 0 : 1;
}

/** Entry point: runs the smoke test in a temp folder and removes the folder afterwards. */
export async function main(root: string, log: Log): Promise<number> {
  const workDir = await mkdtemp(join(tmpdir(), 'railhand-pack-smoke-'));
  try {
    return await packSmoke({ root, workDir, run: spawnRunner, log, env: process.env });
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  process.exitCode = await main(join(import.meta.dirname, '..'), consoleLog);
}
