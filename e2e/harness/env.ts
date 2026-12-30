import { cp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import type { TestContext } from 'node:test';
import { directoryLinkType, runGit, tempDir } from '@railhand/core-testkit';
import { stringify } from 'yaml';
import { writeFakeGitleaks } from './fake-gitleaks.ts';
import { PLUGINS_DIR, repoFixture, scenarioDir } from './paths.ts';
import { runCli, startCli } from './run-cli.ts';
import type { CliResult, RunOptions, RunningCli } from './run-cli.ts';

/** The repository of the fixture on the fake code host. The name is the name of the fixture folder. */
export const REPO_OWNER = 'acme';
export const REPO_NAME = 'node-mini';
/** The repository as the engine writes it: `<host id>:<owner>/<name>`. */
export const REPO_REF = `fake:${REPO_OWNER}/${REPO_NAME}`;

/** The folders of the home folder that hold the downloads of Maven and Gradle. A test links them, so a build does not download again. */
const BUILD_CACHES = ['.m2', '.gradle'];

/** What `E2eEnv.create` needs. */
export interface E2eOptions {
  /** The folder name in `fixtures/scenarios/`. */
  scenario: string;
  /** The folder name in `fixtures/repos/`. Default `node-mini`. */
  repo?: string;
  /** Config keys that go over the keys of the base config. A block is merged key by key. */
  config?: Record<string, unknown>;
  /** Link `.m2` and `.gradle` of the real home folder into the isolated home folder (the JVM tests). Default false. */
  linkBuildCaches?: boolean;
}

/** Puts the keys of `extra` over `base`. A plain object is merged key by key, any other value replaces the old one. */
function mergeConfig(base: Record<string, unknown>, extra: Record<string, unknown>): Record<string, unknown> {
  const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
  const result: Record<string, unknown> = { ...base };
  for (const [name, value] of Object.entries(extra)) {
    const old = result[name];
    result[name] = isPlain(old) && isPlain(value) ? mergeConfig(old, value) : value;
  }
  return result;
}

/**
 * One end-to-end test environment in a temp folder: a copy of the fixture repository with a bare remote, a Markdown folder,
 * a work folder, a fake `gitleaks` and a config file. `run` starts `railhand` as a child process (test-strategy section 3).
 */
export class E2eEnv {
  readonly root: string;
  /** The working copy of the fixture, the repository of the "developer". */
  readonly repoDir: string;
  /** The bare remote that `fake-github` serves. */
  readonly bare: string;
  readonly workDir: string;
  readonly mdDir: string;
  readonly binDir: string;
  readonly homeDir: string;
  readonly configFile: string;
  readonly scenarioDir: string;
  /** The name of the repository on the fake code host (the name of the fixture folder). */
  readonly repoName: string;
  /** The repository as the engine writes it in a story file: `fake:<owner>/<name>`. */
  readonly repoRef: string;
  /** The key `<owner>/<name>` in the state of the fake code host. */
  readonly repoKey: string;

  private constructor(root: string, scenario: string, repoName: string) {
    this.root = root;
    this.repoName = repoName;
    this.repoRef = `fake:${REPO_OWNER}/${repoName}`;
    this.repoKey = `${REPO_OWNER}/${repoName}`;
    this.repoDir = join(root, 'repo');
    this.bare = join(root, 'remotes', REPO_OWNER, `${repoName}.git`);
    this.workDir = join(root, 'work');
    this.mdDir = join(root, 'md');
    this.binDir = join(root, 'bin');
    this.homeDir = join(root, 'home');
    this.configFile = join(root, 'config.yaml');
    this.scenarioDir = scenarioDir(scenario);
  }

  /** Makes the folders, the git repository with its bare remote, the fake `gitleaks` and the config file. */
  static async create(t: TestContext, options: E2eOptions): Promise<E2eEnv> {
    const repo = options.repo ?? REPO_NAME;
    const env = new E2eEnv(await tempDir(t), options.scenario, repo);
    for (const dir of [env.binDir, env.homeDir, env.workDir, env.mdDir]) await mkdir(dir, { recursive: true });
    await writeFakeGitleaks(env.binDir);
    if (options.linkBuildCaches === true) await env.#linkBuildCaches();
    await env.#makeRepository(repo);
    await writeFile(env.configFile, stringify(env.#config(options.config ?? {})));
    return env;
  }

  /** The downloads of Maven and Gradle go to the real home folder, so the files of the repository stay clean and a second build is fast. */
  async #linkBuildCaches(): Promise<void> {
    for (const name of BUILD_CACHES) {
      const real = join(homedir(), name);
      await mkdir(real, { recursive: true });
      await symlink(real, join(this.homeDir, name), directoryLinkType());
    }
  }

  async #makeRepository(fixture: string): Promise<void> {
    await cp(repoFixture(fixture), this.repoDir, { recursive: true, filter: (source) => !/[\\/](build|target|node_modules|\.gradle)([\\/]|$)/.test(source) });
    await mkdir(dirname(this.bare), { recursive: true });
    await runGit(['init', '--bare', '--initial-branch', 'main', this.bare]);
    await runGit(['init', '--initial-branch', 'main'], { cwd: this.repoDir });
    await runGit(['add', '--all'], { cwd: this.repoDir });
    await runGit(['commit', '--message', 'Initial commit'], { cwd: this.repoDir });
    await runGit(['remote', 'add', 'origin', this.bare], { cwd: this.repoDir });
    await runGit(['push', '--set-upstream', 'origin', 'main'], { cwd: this.repoDir });
  }

  /** The base config (a local run with `markdown`, `fake-agent` and `fake-github`) and the changes of the test. */
  #config(extra: Record<string, unknown>): Record<string, unknown> {
    const base: Record<string, unknown> = {
      mode: 'local',
      workDir: this.workDir,
      plugins: { dir: PLUGINS_DIR },
      user: { name: 'jdoe', githubLogin: 'jdoe', email: 'jdoe@yourcompany.example' },
      modules: { tracker: 'markdown', agent: 'fake-agent', bestPractices: 'none' },
      codeHosts: [
        {
          id: 'fake',
          type: 'fake-github',
          apiUrl: 'https://api.github.yourcompany.example',
          botReviewer: 'copilot',
          reviewers: ['reviewer1'],
          auth: { tokenEnv: 'RAILHAND_E2E_TOKEN' },
        },
      ],
      fakeGithub: { remotes: { [this.repoKey]: this.bare } },
      markdown: { dir: this.mdDir, keyPrefix: 'TASK', pollSeconds: 60 },
      fakeAgent: { scenario: join(this.scenarioDir, 'scenario.yaml') },
      // The tests read the files of finished stories. TC-2223 turns the cleanup on.
      cleanup: { enabled: false },
    };
    return mergeConfig(base, extra);
  }

  /** The environment of the child process. It has an isolated home folder, so no global git config or login is read. */
  childEnv(extra: Record<string, string> = {}): Record<string, string> {
    const env: Record<string, string> = {
      PATH: [this.binDir, dirname(process.execPath), process.env.PATH ?? ''].join(delimiter),
      HOME: this.homeDir,
      USERPROFILE: this.homeDir,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_AUTHOR_NAME: 'Test Author',
      GIT_AUTHOR_EMAIL: 'author@yourcompany.example',
      GIT_COMMITTER_NAME: 'Test Author',
      GIT_COMMITTER_EMAIL: 'author@yourcompany.example',
      RAILHAND_E2E_TOKEN: 'not-a-real-token',
      LANG: 'C.UTF-8',
    };
    // `NODE_COMPILE_CACHE` lets all the starts of `railhand` share the compiled code, when the caller of the tests sets it.
    for (const name of ['SystemRoot', 'windir', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'TMPDIR', 'NODE_COMPILE_CACHE']) {
      const value = process.env[name];
      if (value !== undefined) env[name] = value;
    }
    return { ...env, ...extra };
  }

  /** Deletes the temp folder at once. A test that makes many environments uses it. The test context deletes it later too. */
  async dispose(): Promise<void> {
    await rm(this.root, { recursive: true, force: true });
  }

  /** Runs `railhand <args>` as a child process with the config file of this environment. `options.env` has extra variables. */
  run(args: string[], options: RunOptions = {}): Promise<CliResult> {
    return runCli([...args, '--config', this.configFile], this.#spawnOptions(options));
  }

  /** Starts `railhand <args>` in the background, for `serve`. */
  start(args: string[], options: RunOptions = {}): RunningCli {
    return startCli([...args, '--config', this.configFile], this.#spawnOptions(options));
  }

  #spawnOptions(options: RunOptions): { cwd: string; env: Record<string, string>; timeoutMs?: number } {
    return { cwd: this.root, env: this.childEnv(options.env), ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }) };
  }
}
