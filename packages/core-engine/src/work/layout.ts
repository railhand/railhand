import { mkdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import type { Clock } from '@railhand/core-api';
import type { Masker } from '../log/mask.ts';
import { RunLog } from '../log/run-log.ts';

const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

/**
 * Checks that a story key, a sub-task key, a repository name or a module ID is safe as one folder name.
 * It rejects separators, `..`, a leading dot and spaces, so a name can never leave the work folder.
 */
export function safeSegment(name: string): string {
  if (!SEGMENT.test(name) || name.includes('..')) {
    throw new OrchError('permanent', `"${name}" is not allowed as a folder name`, { system: 'work' });
  }
  return name;
}

/** The folder inside the first root of `repositories.roots` that holds the checkouts (AC-803.7). The name cannot be the name of a repository of the user. */
const CHECKOUTS_FOLDER = 'railhand-checkouts';

/** The clone root inside the first root of `repositories.roots`, or `undefined` without a root. */
function rootedCloneRoot(roots: readonly string[]): string | undefined {
  const [first] = roots;
  return first === undefined ? undefined : join(first, CHECKOUTS_FOLDER);
}

/** The one folder that holds all clones the orchestrator makes (AC-803.7). It is the only place that decides it. */
export function cloneRootOf(roots: readonly string[], workDir: string): string {
  return rootedCloneRoot(roots) ?? join(workDir, 'checkouts');
}

/** The folder of the related-repository cache in the clone root (AC-808.3). */
export function clonesDirOf(cloneRoot: string): string {
  return join(cloneRoot, '.clones');
}

/**
 * The executor options for the checkouts (AC-803.7, AC-803.8). With a root the checkouts go to `<first root>/railhand-checkouts`, and the
 * tracker `markdown` also gets the message with the folder. Without a root the executor keeps `<workDir>/checkouts` and posts nothing.
 */
export function checkoutsOption(roots: readonly string[], tracker: string): { checkoutsDir?: string; announceCheckouts?: true } {
  const checkoutsDir = rootedCloneRoot(roots);
  if (checkoutsDir === undefined) return {};
  return { checkoutsDir, ...(tracker === 'markdown' ? { announceCheckouts: true as const } : {}) };
}

/** All paths of the working directory (section 3.2). Each helper checks the name that it gets. */
export interface WorkPaths {
  workDir: string;
  lockFile: string;
  heartbeatFile: string;
  requestsDir: string;
  requestsDoneDir: string;
  requestsFailedDir: string;
  logsDir: string;
  processLog: string;
  /** The text log of every command (`logs/railhand.log`). `runRetention` trims it. */
  logFile: string;
  skillsDir: string;
  modulesDir: string;
  reposDir: string;
  storiesDir: string;
  /** Where `cleanup unpack` writes (AC-816.11). */
  unpackedDir: string;
  checkoutsDir: string;
  clonesDir: string;
  /** The saved git settings of the checkouts in which an agent or a command runs (AC-606.10). */
  gitStateDir: string;
  /** The bare repositories from which the engine pushes (AC-606.9). */
  pushDir: string;
  moduleDir(moduleId: string): string;
  repoDir(repository: string): string;
  storyDir(key: string): string;
  unpackedStory(key: string): string;
  runLog(key: string): string;
  subTaskDir(storyKey: string, subTaskKey: string): string;
  checkoutDir(subTaskKey: string): string;
  cloneDir(repository: string): string;
}

/**
 * Makes the path helpers of a working directory.
 * `checkoutsDir` moves the checkouts out of `<workDir>/checkouts` (AC-803.7). Nothing else moves.
 */
export function workPaths(workDir: string, checkoutsDir: string = join(workDir, 'checkouts')): WorkPaths {
  const at = (...parts: string[]): string => join(workDir, ...parts);
  const clonesDir = clonesDirOf(checkoutsDir);
  return {
    workDir,
    lockFile: at('.lock'),
    heartbeatFile: at('heartbeat'),
    requestsDir: at('requests'),
    requestsDoneDir: at('requests', 'done'),
    requestsFailedDir: at('requests', 'failed'),
    logsDir: at('logs'),
    processLog: at('logs', 'process.jsonl'),
    logFile: at('logs', 'railhand.log'),
    skillsDir: at('skills'),
    modulesDir: at('modules'),
    reposDir: at('repos'),
    storiesDir: at('stories'),
    unpackedDir: at('unpacked'),
    checkoutsDir,
    clonesDir,
    gitStateDir: at('git-state'),
    pushDir: at('push'),
    moduleDir: (moduleId) => at('modules', safeSegment(moduleId)),
    repoDir: (repository) => at('repos', safeSegment(repository)),
    storyDir: (key) => at('stories', safeSegment(key)),
    unpackedStory: (key) => at('unpacked', safeSegment(key)),
    runLog: (key) => at('stories', safeSegment(key), 'logs', 'run-log.jsonl'),
    subTaskDir: (storyKey, subTaskKey) => at('stories', safeSegment(storyKey), safeSegment(subTaskKey)),
    checkoutDir: (subTaskKey) => join(checkoutsDir, safeSegment(subTaskKey)),
    cloneDir: (repository) => join(clonesDir, safeSegment(repository)),
  };
}

/** Makes the fixed folders of the working directory (AC-803.1). It is safe to call again. */
export async function ensureWorkDir(workDir: string, checkoutsDir?: string): Promise<WorkPaths> {
  const paths = workPaths(workDir, checkoutsDir);
  const folders = [
    paths.requestsDoneDir,
    paths.requestsFailedDir,
    paths.logsDir,
    paths.skillsDir,
    paths.modulesDir,
    paths.reposDir,
    paths.storiesDir,
    paths.checkoutsDir,
    paths.clonesDir,
  ];
  for (const folder of folders) await mkdir(folder, { recursive: true });
  return paths;
}

/** Options of `ensureStoryDir`. */
export interface EnsureStoryOptions {
  clock: Clock;
  masker: Masker;
  /** True when the tracker already has a record of the story. A missing folder is then a rebuild. */
  known: boolean;
}

/**
 * Makes sure that the folder of a story exists (AC-803.4).
 * When the folder is missing and the tracker knows the story, it is made again and the new run log
 * starts with a `rebuilt` event. The caller then writes `story.md` and the other files from the tracker setup.
 */
export async function ensureStoryDir(workDir: string, key: string, options: EnsureStoryOptions): Promise<'exists' | 'created' | 'rebuilt'> {
  const paths = workPaths(workDir);
  const dir = paths.storyDir(key);
  const exists = await stat(dir).then((entry) => entry.isDirectory(), () => false);
  if (exists) return 'exists';
  await mkdir(join(dir, 'logs'), { recursive: true });
  if (!options.known) return 'created';
  const log = new RunLog(paths.runLog(key), options);
  await log.append({ kind: 'rebuilt', storyKey: key, reason: 'The story folder was missing and was built again from the tracker setup' });
  return 'rebuilt';
}
