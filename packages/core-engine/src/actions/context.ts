import { errorMessage, OrchError } from '@railhand/core-api';
import type { Clock, CodeHost, DocsStore, IssueTracker, ModuleLogger, Notifier, RepoLocator, RepoRef, StateStore, StoryRecord } from '@railhand/core-api';
import type { ExecutorServices } from '../engine/services.ts';
import type { CostLedger } from '../lead/cost-ledger.ts';
import type { RecordChange } from './costs.ts';
import type { ExecSlots } from './heavy-actions.ts';
import { UndecidedHolds } from './holds.ts';
import type { LeadRuntime } from '../lead/runtime.ts';
import type { RunLog } from '../log/run-log.ts';
import type { StoryRepositories } from '../repos/story-repositories.ts';
import { KeyedMutex } from '../work/keyed-mutex.ts';
import { workPaths } from '../work/layout.ts';
import type { WorkPaths } from '../work/layout.ts';

/** The ports that the executor writes to. */
export interface ExecutorPorts {
  tracker: IssueTracker;
  docs: DocsStore;
  notifier: Notifier;
  /** Finds the folder of a repository for the analysis (FR-808). Optional. */
  locator?: RepoLocator;
  /** The repositories that the description of a story names (FR-808). Optional. */
  storyRepositories?: StoryRepositories;
  /** The code host of a host ID (the part before `:` of `host:owner/name`). Needed for the parts. */
  codeHost?: (hostId: string) => CodeHost | undefined;
  /** The code host that accepts a pull request URL, with the parsed repository and number. Needed for review requests. */
  codeHostOfUrl?: (url: string) => { host: CodeHost; repo: RepoRef; number: number } | undefined;
}

/** The run log of one story. `RunLog` fits it. */
export type RunLogSource = (storyKey: string) => Pick<RunLog, 'append' | 'mask'>;

/** Settings of the executor. */
export interface ExecutorOptions {
  workDir: string;
  /**
   * Hides secrets in a text, before the executor cuts it (AC-804.5) or sends it to the code host (AC-804.8). An email
   * address of `keepEmails` stays (AC-313.6). `createOrchestrator` gives the shared `Masker`.
   * Without it only the known token formats and e-mail addresses are hidden.
   */
  mask?: (text: string, keepEmails?: ReadonlySet<string>) => string;
  /** Print each action as one JSON line and call no write method (AC-301.3). */
  dryRun?: boolean;
  /** Where the dry run prints. Default `process.stdout`. */
  out?: (line: string) => void;
  logger?: ModuleLogger;
  /** What the actions of the Team Lead need (T-10). T-11 builds it. */
  lead?: LeadRuntime;
  /** The slots of `limits.maxParallelRuns`. The git work of the tick (rebase, commit, review read) takes one while it runs. Without it no slot is needed. */
  slots?: ExecSlots;
  /** The cost of agent runs of the knowledge step, the gate reviews and the advisor. The executor adds it to the story record (AC-703.5). */
  costs?: CostLedger;
  /** The largest attachment that goes into the run context. Default 2 MB. */
  maxAttachmentBytes?: number;
  /** `pinned` (default): a story reads the knowledge versions of its record. `current`: it reads the current files (mode `github-actions`, AC-508.2). */
  knowledgeMode?: 'pinned' | 'current';
  /** The folder name of a repository in `<workDir>/repos/`. Default: the repository name of `host:owner/name`. */
  repoFolder?: (repository: string) => string;
  /** The name and the e-mail for the commits of the orchestrator. Without it `git` uses its own settings. */
  gitUser?: { name: string; email: string };
  /** The folder of all checkouts (AC-803.7). Default `<workDir>/checkouts`. */
  checkoutsDir?: string;
  /** True makes `create-checkout` post the folder of a part checkout to the tracker, once for each sub-task (AC-803.8). */
  announceCheckouts?: boolean;
  /** The module IDs of the configured code hosts. Their errors count for the system `code-host` (AC-703.6). */
  codeHostModules?: readonly string[];
  /** Turns the `repository` value of a start request into `host:owner/name` (AC-814.2). Default: the value as it is. */
  resolveRepository?: (value: string) => string;
  /** Stops the running agent units of a story, or of one part (AC-318.1). T-11 gives the kill hook. */
  stopRuns?: (storyKey: string, partNumber?: number) => Promise<void>;
  /**
   * The signal of a running unit by its ID. A stop of the process, the kill switch and `cancel` abort it. The knowledge step
   * gives it to its agent runs and profile commands. Without it the step cannot be stopped.
   */
  signalOf?: (unitId: string) => AbortSignal | undefined;
}

/** Everything that the action handlers share. */
export interface ExecContext {
  ports: ExecutorPorts;
  services: ExecutorServices;
  state: StateStore;
  clock: Clock;
  options: ExecutorOptions;
  paths: WorkPaths;
  runLog: RunLogSource;
  /** The waits of failed actions that no Team Lead decision holds. */
  holds: UndecidedHolds;
  /**
   * The stories with a status that is not in the tracker yet. The tick reads them also when they are `DONE` or `CANCELLED`, which
   * `listActive` leaves out.
   */
  openStatus: Set<string>;
  /** The record changes of units whose save failed, by story (`bookUnit`). */
  unbooked: Map<string, RecordChange[]>;
  /** Loads the record of a story. It throws a `permanent` error when there is none. */
  load(storyKey: string): Promise<StoryRecord>;
  /** Loads the record, lets `change` edit it and saves it. Saves of one story run one after the other. */
  update(storyKey: string, change: (record: StoryRecord) => void): Promise<StoryRecord>;
  /** Writes one `external-write` event of the run log (NFR-06, AC-804.4). */
  logWrite(event: WriteEvent): Promise<void>;
}

/** One external write for the run log. */
export interface WriteEvent {
  storyKey: string;
  user: string;
  tool: string;
  target: string;
  action: string;
  result: string;
  idempotencyKey?: string;
}

/** Makes the shared context of an executor. */
export function createContext(parts: Pick<ExecContext, 'ports' | 'services' | 'state' | 'clock' | 'runLog' | 'options'>): ExecContext {
  const mutex = new KeyedMutex();
  const paths = workPaths(parts.options.workDir, parts.options.checkoutsDir);
  const load = async (storyKey: string): Promise<StoryRecord> => {
    const record = await parts.state.load(storyKey);
    if (record === undefined) throw new OrchError('permanent', `Story ${storyKey} has no record`, { system: 'state' });
    return record;
  };
  return {
    ...parts,
    paths,
    holds: new UndecidedHolds(),
    openStatus: new Set(),
    unbooked: new Map(),
    load,
    update: (storyKey, change) =>
      mutex.run(storyKey, async () => {
        const record = await load(storyKey);
        change(record);
        await parts.state.save(record);
        return record;
      }),
    logWrite: (event) => parts.runLog(event.storyKey).append({ kind: 'external-write', ...event }),
  };
}

/**
 * Runs one external write and logs it, also when it fails. `user` is the owner of the story (NFR-06).
 * The record is saved before the write by the handler (when the write changes the state) and after the write
 * by `after`, so a restart sees what happened.
 */
export async function externalWrite<T>(ctx: ExecContext, event: Omit<WriteEvent, 'result'>, write: () => Promise<T>): Promise<T> {
  try {
    const value = await write();
    await ctx.logWrite({ ...event, result: 'ok' });
    return value;
  } catch (error) {
    await ctx.logWrite({ ...event, result: `error: ${errorMessage(error)}` });
    throw error;
  }
}
