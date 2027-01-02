import { OrchError, errorMessage, isOrchError } from '@railhand/core-api';
import type {
  AddIssueResult,
  AuthUser,
  ControlApi,
  FailureDetails,
  FailureRecord,
  ProcessStatus,
  QueueEntry,
  RunMode,
  SettingsControl,
  StorySummary,
  StoryRecord,
  TrackerUser,
} from '@railhand/core-api';
import { readSpecLinks } from '../actions/spec-files.ts';
import { orderReady, isStarved, tierReason } from '../lead/priority.ts';
import { RunLog } from '../log/run-log.ts';
import { expandHome } from '../platform/paths.ts';
import { writeRequest } from '../work/requests.ts';
import { detailsOf, openCounts, readAllFailures, readStoryFacts, selectFailures } from './control-failures.ts';
import type { FailureFilter, LoggedFailure } from './control-failures.ts';
import { checkStoryFile, parseIssueInput, plainError } from './control-input.ts';
import { summaryOf } from './control-stories.ts';
import type { Orchestrator } from './orchestrator.ts';
import { partCancelRefusal } from './requests.ts';
import { processStatus } from './control-status.ts';
import type { ModuleCheckInfo } from './control-status.ts';

export type { ModuleCheckInfo } from './control-status.ts';

/** Options of `createControlApi`. */
export interface ControlOptions {
  /** The result of `check()` of each module at the start. */
  moduleChecks?: readonly ModuleCheckInfo[];
  /** Default: the mode of the orchestrator. */
  mode?: RunMode;
  /** How long the title of an issue is kept, in milliseconds. Default 5 minutes. */
  titleCacheMs?: number;
  /** The settings part of the control API (FR-214). Without it `ControlApi.settings` is missing. */
  settings?: SettingsControl;
  /** Setup mode (FR-815): `addIssue`, `act` and `setKillSwitch` are refused, and `status()` has `setupMode: true`. */
  setupMode?: boolean;
}

type Action = 'check' | 'cancel' | 'resume';

const ACTIONS: readonly Action[] = ['check', 'cancel', 'resume'];
const TITLE_CACHE_MS = 300_000;
/** The login method `none` gives this ID. In local mode that person is the user of the config. */
const LOCAL_USER_ID = 'local';
/** The refusal of a change in setup mode (AC-815.4). */
const SETUP_REFUSAL = 'The orchestrator runs in setup mode. Restart it with railhand serve to work on stories';

/** What the audit event of a change needs. */
interface AuditEntry {
  user: AuthUser;
  action: string;
  target: string;
  storyKey?: string;
}

interface IssueFacts {
  title: string;
  url?: string;
  readAt: number;
}

/**
 * The `ControlApi` over the orchestrator (FR-813). Reads come from the state store, the run logs and the memory of the Team Lead.
 * Changes (`act`, `addIssue`, `setKillSwitch`) are written to the audit log with the user. `act` and `addIssue` with a key write a request file (AC-813.1). The kill switch applies at once and is saved in the work folder.
 * Every answer is masked, and an error has a plain message that is already masked. It does not check who may do what: the login method of
 * the page decides who gets in (FR-1702).
 */
class EngineControl implements ControlApi {
  readonly #orch: Orchestrator;
  readonly #options: ControlOptions;
  readonly #startedAt: Date;
  readonly #issues = new Map<string, IssueFacts>();
  readonly #trackerUsers = new Map<string, TrackerUser | undefined>();
  readonly settings?: SettingsControl;

  constructor(orch: Orchestrator, options: ControlOptions) {
    this.#orch = orch;
    this.#options = options;
    if (options.settings !== undefined) this.settings = options.settings;
    this.#startedAt = orch.engine.options.clock.now();
  }

  async listStories(filter: { owner?: string; attention?: boolean }): Promise<StorySummary[]> {
    return this.#guard(async () => {
      const failures = await readAllFailures(this.#orch.engine.paths);
      const facts = await readStoryFacts(this.#orch.engine.adapters.state, failures);
      const shared = { counts: openCounts(failures, facts), blocked: failures.map((entry) => entry.details).filter((entry) => entry.status === 'blocked'), queue: this.#queue() };
      const summaries: StorySummary[] = [];
      for (const key of (await this.#orch.engine.adapters.state.listActive()).sort()) {
        const record = await this.#orch.engine.adapters.state.load(key).catch(() => undefined);
        if (record === undefined || (filter.owner !== undefined && record.owner !== filter.owner)) continue;
        const summary = await this.#summary(record, shared);
        if (filter.attention !== true || summary.attention) summaries.push(summary);
      }
      return summaries;
    });
  }

  queue(): Promise<QueueEntry[]> {
    return Promise.resolve(this.#queue());
  }

  async listFailures(filter: FailureFilter): Promise<FailureRecord[]> {
    return this.#guard(async () => {
      const { paths, options, masker, adapters } = this.#orch.engine;
      const found = await readAllFailures(paths);
      return selectFailures(found, filter, options.clock.now(), masker, await readStoryFacts(adapters.state, found));
    });
  }

  async getFailure(id: string): Promise<FailureDetails | undefined> {
    return this.#guard(async () => {
      const { paths, masker } = this.#orch.engine;
      const found: LoggedFailure | undefined = (await readAllFailures(paths)).find((entry) => entry.details.id === id);
      return found === undefined ? undefined : detailsOf(found, masker);
    });
  }

  async status(): Promise<ProcessStatus> {
    return this.#guard(() => processStatus(this.#orch, { startedAt: this.#startedAt, checks: this.#options.moduleChecks ?? [], ...(this.#options.setupMode === true ? { setupMode: true } : {}) }));
  }

  async addIssue(input: string, user: AuthUser): Promise<AddIssueResult> {
    const entry: AuditEntry = { user, action: 'add-issue', target: input.trim() };
    return this.#change(entry, async () => {
      const { hosts, masker } = this.#orch.engine;
      const target = parseIssueInput(input, (url) => hosts.some((host) => host.parsePullRequestUrl(url) !== undefined), this.#mode);
      entry.target = target.kind === 'review' ? target.url : target.kind === 'file' ? target.path : target.key;
      const file = target.kind === 'file' ? expandHome(target.path) : '';
      if (target.kind === 'file') await checkStoryFile(file);
      const text = target.kind === 'review' ? await this.#orch.review(target.url) : target.kind === 'file' ? await this.#orch.start(file) : await this.#orch.queueStart(target.key, await this.#ownerOf(user), user.id);
      return { ...(target.kind === 'key' ? { key: target.key } : {}), ...(target.kind === 'review' ? { url: target.url } : {}), message: masker.mask(text) };
    });
  }

  async act(key: string, action: Action, user: AuthUser): Promise<void> {
    const entry: AuditEntry = { user, action, target: action === 'check' ? '' : key };
    return this.#change(entry, async () => {
      if (!ACTIONS.includes(action)) throw plainError(`The action "${action}" is not allowed`);
      const story = action === 'check' ? undefined : await this.#storyOf(key);
      if (action !== 'check' && story === undefined) throw plainError(`"${key}" is not the key of a story or a sub-task that is tracked`);
      if (story !== undefined) entry.storyKey = story;
      // Refused here, so the page shows the reason at once and no request waits that a tick would only move to `failed/`.
      if (action === 'cancel' && story !== undefined && story !== key) throw plainError(partCancelRefusal(key, story));
      const { core, options } = this.#orch.engine;
      await writeRequest(core.workDir, { schemaVersion: 1, command: action, args: action === 'check' ? [] : [key], user: user.id, time: options.clock.now().toISOString() });
      this.#orch.wake();
    });
  }

  async setKillSwitch(on: boolean, user: AuthUser): Promise<void> {
    const entry: AuditEntry = { user, action: on ? 'kill-switch-on' : 'kill-switch-off', target: 'orchestrator' };
    return this.#change(entry, () => this.#orch.saveKillSwitch(on, user.id));
  }

  /**
   * The owner of a story that this user adds (AC-1705.1): the tracker account of the user (a Jira account ID). Without an account
   * the owner is the configured user in local mode (the page has the login `none`, the person is the user of the config), else the login ID.
   * In local mode only the configured user is tracked, so a person with another tracker account gets an error (D-40).
   */
  async #ownerOf(user: AuthUser): Promise<string> {
    const found = await this.#ownerAccount(user);
    if (this.#mode !== 'local') return found?.id ?? user.id;
    if (found !== undefined && found.id !== (await this.#ownerAccount({ id: LOCAL_USER_ID, name: '', groups: [] }))?.id) {
      throw plainError('In local mode only the configured user can add a story. Use the service mode for more people');
    }
    return found?.id ?? this.#orch.engine.core.user.name ?? user.id;
  }

  get #mode(): RunMode {
    return this.#options.mode ?? this.#orch.engine.options.mode;
  }

  /**
   * The tracker account for the owner of a new story. A `permanent` refusal, for example a missing right, counts as no
   * account. Every other failure is thrown, else a short tracker problem would save a wrong owner for ever.
   */
  async #ownerAccount(user: AuthUser): Promise<TrackerUser | undefined> {
    try {
      return await this.#trackerUserOf(user);
    } catch (error) {
      if (isOrchError(error) && error.kind === 'permanent') return undefined;
      throw error;
    }
  }

  /** The tracker account for the list filter of the page. A lookup that fails counts as no account. */
  currentTrackerUser(user: AuthUser): Promise<TrackerUser | undefined> {
    return this.#trackerUserOf(user).catch(() => undefined);
  }

  /** The tracker account of the user, or `undefined` when the tracker has none. It rejects when the tracker cannot tell. */
  async #trackerUserOf(user: AuthUser): Promise<TrackerUser | undefined> {
    const { tracker } = this.#orch.engine.adapters;
    // The local user of the login `none` has no e-mail. It is the configured person of the tracker (AC-213.2).
    if (user.email === undefined) return user.id === LOCAL_USER_ID && this.#mode === 'local' ? tracker.currentUser?.() : undefined;
    const { email } = user;
    if (this.#trackerUsers.has(email)) return this.#trackerUsers.get(email);
    const found = await tracker.findUserByEmail(email);
    if (found !== undefined) this.#trackerUsers.set(email, found);
    return found;
  }

  async #summary(record: StoryRecord, shared: { counts: Map<string, number>; blocked: FailureDetails[]; queue: QueueEntry[] }): Promise<StorySummary> {
    const { masker, paths, options } = this.#orch.engine;
    const issue = await this.#issueFacts(record.key);
    // The list only shows the link, so a broken file of one story does not break the whole list (D-20).
    const specUrl = (await readSpecLinks(paths.storyDir(record.key)).catch(() => undefined))?.root;
    const blocked = shared.blocked.filter((entry) => entry.storyKey === record.key).at(-1);
    const place = shared.queue.find((entry) => entry.storyKey === record.key);
    return summaryOf(record, {
      title: issue.title,
      openFailures: shared.counts.get(record.key) ?? 0,
      now: options.clock.now().toISOString(),
      ...(issue.url === undefined ? {} : { url: issue.url }),
      ...(specUrl === undefined ? {} : { specUrl }),
      ...(blocked === undefined ? {} : { blocked }),
      ...(place === undefined ? {} : { queue: { position: place.position, reason: place.reason } }),
    }, masker);
  }

  /** The ready units in the order of the Team Lead, with the reason of each place (FR-707). */
  #queue(): QueueEntry[] {
    const { options, leadCfg } = this.#orch.engine;
    const now = options.clock.now();
    return orderReady(this.#orch.waiting, now, leadCfg).map((unit, index) => ({
      position: index + 1,
      unit: unit.id,
      reason: this.#orch.engine.masker.mask(`${isStarved(unit, now, leadCfg) ? `waited more than ${String(leadCfg.maxReadyHours)} hours, runs first. ` : ''}${tierReason(unit)}`),
      storyKey: unit.storyKey,
    }));
  }

  /** The story key of a story key or a sub-task key, or `undefined` when nothing tracked has this key. */
  async #storyOf(key: string): Promise<string | undefined> {
    const { state } = this.#orch.engine.adapters;
    for (const storyKey of await state.listActive()) {
      if (storyKey === key) return storyKey;
      const record = await state.load(storyKey).catch(() => undefined);
      if (record?.parts.some((part) => part.subTaskKey === key) === true) return storyKey;
    }
    return undefined;
  }

  async #issueFacts(key: string): Promise<{ title: string; url?: string }> {
    const now = this.#orch.engine.options.clock.now().getTime();
    const cached = this.#issues.get(key);
    if (cached !== undefined && now - cached.readAt < (this.#options.titleCacheMs ?? TITLE_CACHE_MS)) return cached;
    try {
      const issue = await this.#orch.engine.adapters.tracker.readIssue(key);
      const facts: IssueFacts = { title: issue.title, ...(issue.url === undefined ? {} : { url: issue.url }), readAt: now };
      this.#issues.set(key, facts);
      return facts;
    } catch {
      return cached ?? { title: key };
    }
  }

  /** Runs a change and writes its audit event with the result `done` or `failed` (AC-813.1). The audit never hides the result. In setup mode every change fails (AC-815.4). */
  async #change<T>(entry: AuditEntry, work: () => Promise<T>): Promise<T> {
    let answer: T;
    try {
      answer = await this.#guard(this.#options.setupMode === true ? () => Promise.reject(plainError(SETUP_REFUSAL)) : work);
    } catch (error) {
      await this.#audit(entry, 'failed');
      throw error;
    }
    await this.#audit(entry, 'done');
    return answer;
  }

  async #audit(entry: AuditEntry, result: 'done' | 'failed'): Promise<void> {
    const { paths, options, masker, logger } = this.#orch.engine;
    const { user, storyKey } = entry;
    try {
      const log = new RunLog(storyKey === undefined ? paths.processLog : paths.runLog(storyKey), { clock: options.clock, masker });
      await log.append({ kind: 'audit', user: user.id, userName: user.name, tool: 'control-api', action: entry.action, target: entry.target, result, ...(storyKey === undefined ? {} : { storyKey }) });
    } catch (error) {
      logger.warn('The audit event could not be written', { action: entry.action, error: errorMessage(error) });
    }
  }

  /** Runs one call. An error leaves with a plain message that is masked, and with the kind that it had. */
  async #guard<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      const message = this.#orch.engine.masker.mask(errorMessage(error));
      const kind = error instanceof OrchError ? error.kind : 'permanent';
      throw new OrchError(kind, message, { system: 'control' });
    }
  }
}

/** Makes the `ControlApi` of an orchestrator (FR-813). The page of the `web-ui` module gets it from `serve`. */
export function createControlApi(orch: Orchestrator, options: ControlOptions = {}): ControlApi {
  return new EngineControl(orch, options);
}
