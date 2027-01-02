import { errorMessage } from '@railhand/core-api';
import type { CommandIo, StartRequest } from '@railhand/core-api';
import { keepKnowledgeAnswers } from '../actions/knowledge-answers.ts';
import type { StoppedWork } from '../actions/stopped-work.ts';
import type { KnowledgeCommandDeps } from '../commands/knowledge.ts';
import { knowledgeCommand } from '../commands/knowledge.ts';
import type { LeadStatusData } from '../commands/lead-status.ts';
import { readBreakers } from '../lead/breaker-file.ts';
import { installCrashHandlers, recordProcessCrash, scanRunningUnits } from '../lead/crash.ts';
import type { CrashProcess } from '../lead/crash.ts';
import { startEventOf } from '../lead/to-actions.ts';
import type { ReadyUnit, StartLeadAction } from '../lead/types.ts';
import type { LockInfo } from '../work/lock.ts';
import { drainRequests, writeRequest } from '../work/requests.ts';
import { cleanupReport } from '../work/cleanup.ts';
import type { StoryCleanup } from '../work/cleanup.ts';
import type { Engine } from './build.ts';
import { buildEngine } from './build.ts';
import { ChangePoll } from './changes.ts';
import { storyCleanupOf } from './cleanup-adapter.ts';
import { readKillSwitch, writeKillSwitch } from './kill-switch.ts';
import type { OrchestratorOptions } from './options.ts';
import { dueStoryKeys, newStartKeys } from '../serve/list-due.ts';
import { checkStartKey, handleRequest, reviewCommand, SignalBox, signalCommand, startCommand } from './requests.ts';
import type { RequestDeps } from './requests.ts';
import { leadStatusData } from './status.ts';
import { withoutBusyCheckouts } from './tick.ts';
import { runQueuedKnowledge } from './queued-knowledge.ts';
import { localStartOwner } from './tracker-user.ts';
import { pollErrorOf, TickRunner } from './tick-run.ts';
import { runLaunchedUnit } from './unit-run.ts';
import type { Prepared, StartsResult, TickReport, TickShared } from './tick-run.ts';

/** The most follow-up ticks in a row after a tick that ran actions (`Orchestrator.followUp`). */
const MAX_FOLLOW_UPS = 30;

/** Options of one tick. */
export interface TickOptions {
  /** Poll the tracker for new starts. Default true. A tick after a unit ended does not poll. */
  poll?: boolean;
  /** Handle only this story key (`run-once --issue KEY`). New starts of other keys wait for a later tick. */
  only?: string;
}

/**
 * The orchestrator of one process (FR-811). `tick()` is one pass: drain the requests, handle new starts, `observe` and `decide` for each
 * active story, `decideLead`, and run the actions of both through the executor. The units that the Team Lead starts run in the
 * background. When one ends, one more tick runs at once (AC-701.2). Ticks never overlap.
 */
export class Orchestrator {
  readonly engine: Engine;
  readonly #shared: TickShared;
  readonly #runner: TickRunner;
  readonly #requestDeps: RequestDeps;
  readonly #changes: ChangePoll;
  readonly #cleanup: StoryCleanup;
  /** Aborted by `stop()`, so a cleanup ends at once. */
  readonly #halt = new AbortController();
  /** The stories of the last tick. The automatic cleanup does not read them again. */
  #observed: readonly string[] = [];
  readonly #inflight = new Set<Promise<void>>();
  #chain: Promise<unknown> = Promise.resolve();
  #queued = false;
  #pollRequested = false;
  #limit: string | undefined;
  #stopping = false;
  #successes: string[] = [];
  #crashHandlers = false;
  #ticks = 0;
  #waiting: readonly ReadyUnit[] = [];
  #lastPoll: { time: string; ok: boolean } | undefined;
  #lastActed = 0;
  #killFile: Promise<unknown> = Promise.resolve();
  #killChanges = 0;
  /** The one recovery of the git settings that a killed process left (AC-606.10). */
  #gitRecovery: Promise<void> | undefined;
  /** True when the last `saveKillSwitch(true)` could not write the file. A tick must not undo the stop that is already on. */
  #unsavedOn = false;

  constructor(engine: Engine) {
    this.engine = engine;
    this.#shared = { signals: new SignalBox(), extraStarts: [], orphans: new Set(), discarded: new Set(), endedInTick: new Set() };
    this.#runner = new TickRunner(engine, this.#shared);
    this.#changes = new ChangePoll(engine);
    this.#cleanup = storyCleanupOf(engine, this.#halt.signal);
    this.#requestDeps = {
      tracker: engine.adapters.tracker,
      state: engine.adapters.state,
      clock: engine.options.clock,
      signals: this.#shared.signals,
      extraStarts: this.#shared.extraStarts,
      knowledge: (args, io) => runQueuedKnowledge(engine, args, this.knowledgeDeps(), io, this.#stopping),
      localOwner: () => localStartOwner(engine.adapters.tracker, engine.core.mode, engine.core.user.name),
      // A request is handled inside a tick, so it calls the service directly and does not wait for the chain.
      cleanup: (key, user) => cleanupReport(this.#cleanup, key, user),
      onCheck: () => {
        this.#pollRequested = true;
      },
    };
  }

  /** The number of ticks that ran. */
  get tickCount(): number {
    return this.#ticks;
  }

  /** The ready units that did not start in the last tick (the queue of the control API). The list is not ordered. */
  get waiting(): readonly ReadyUnit[] {
    return this.#waiting;
  }

  /** The time and the result of the last tick that polled the tracker. */
  get lastPoll(): { time: string; ok: boolean } | undefined {
    return this.#lastPoll;
  }

  /** True while the kill switch is on (AC-703.7). */
  get killSwitch(): boolean {
    return this.engine.leadCfg.killSwitch;
  }

  /** Turns the kill switch on or off. On: the next tick stops all running units and starts none. Stops them at once too. */
  setKillSwitch(on: boolean): void {
    this.#killChanges += 1;
    this.engine.leadCfg.killSwitch = on || this.engine.core.killSwitch;
    if (this.engine.leadCfg.killSwitch) this.engine.running.stopAll();
    this.wake();
  }

  /**
   * Turns the kill switch on or off and saves it in the work folder, so a restart keeps it (AC-703.7, AC-813.1).
   * `killSwitch: true` in the config still wins: an off state does not turn it off.
   * The memory value changes first, so a safety stop works also when the file cannot be written (D-53). Then the error goes up.
   */
  async saveKillSwitch(on: boolean, user: string): Promise<void> {
    this.setKillSwitch(on);
    await this.#killFileTurn(async () => {
      try {
        await writeKillSwitch(this.engine.core.workDir, { on, user, time: this.engine.options.clock.now().toISOString() });
        this.#unsavedOn = false;
      } catch (error) {
        this.#unsavedOn = on;
        throw error;
      }
    });
  }

  /** Reads the saved kill switch. A tick calls it too, so a change from another process is used. No file leaves the value as it is. */
  loadKillSwitch(): Promise<void> {
    const changes = this.#killChanges;
    return this.#killFileTurn(async () => {
      const saved = await readKillSwitch(this.engine.core.workDir);
      // A newer value from `setKillSwitch` wins over a file that was read before it.
      if (saved === undefined || changes !== this.#killChanges) return;
      const on = saved.on || this.engine.core.killSwitch || this.#unsavedOn;
      if (on !== this.engine.leadCfg.killSwitch) {
        this.engine.leadCfg.killSwitch = on;
        if (on) this.engine.running.stopAll();
      }
    });
  }

  /** Runs one read or write of the kill switch file after the ones before, so they never run at the same time. */
  #killFileTurn(work: () => Promise<void>): Promise<void> {
    const next = this.#killFile.then(work);
    this.#killFile = next.catch(() => undefined);
    return next;
  }

  /** The `railhand start <file>` entry of the tracker `markdown`, or a start request for a key. Returns a text for the user. */
  start(target: string, owner?: string): Promise<string> {
    return startCommand(this.#requestDeps, target, owner);
  }

  /**
   * Saves a start request file for an issue key (the web page, AC-813.1) and wakes the loop. The key is checked first, so a wrong key
   * gives an error at once. The request file survives a restart, and the next tick starts the story with this owner.
   */
  async queueStart(key: string, owner: string, user: string): Promise<string> {
    const text = await checkStartKey(this.#requestDeps, key, owner);
    await writeRequest(this.engine.core.workDir, { schemaVersion: 1, command: 'start', args: [key, '--owner', owner], user, time: this.engine.options.clock.now().toISOString() });
    this.wake();
    return text;
  }

  /** The `railhand review <pr-url>` entry. A tracker without `startReview` gives a usage error (exit code 2, D-30). */
  review(url: string): Promise<string> {
    return reviewCommand(this.#requestDeps, url);
  }

  /** `resume <key>` or `cancel <key>` without a running `serve`: the signal is used by the next tick. */
  signal(kind: 'resume' | 'cancel', key: string | undefined, onlyStory?: string): Promise<string> {
    return signalCommand(this.#requestDeps, kind, key, onlyStory);
  }

  /** Limits all later ticks, also the ones after a unit ended, to one story key (`run-once --issue KEY`). `undefined` removes the limit. */
  limitTo(key: string | undefined): void {
    this.#limit = key;
  }

  /** The start requests that wait for the next tick (from `start <key>`). */
  get pendingStarts(): readonly StartRequest[] {
    return this.#shared.extraStarts;
  }

  /** The deps of the `knowledge` commands. */
  knowledgeDeps(): KnowledgeCommandDeps {
    const { engine } = this;
    const owner = { id: engine.core.user.name ?? 'owner', name: engine.core.user.name ?? 'owner' };
    return {
      workDir: engine.core.workDir,
      config: engine.core,
      clock: engine.options.clock,
      owner,
      mutex: engine.mutex,
      resolveRepo: async (name) => {
        const repository = engine.names.repositoryOf(name);
        return repository === undefined ? undefined : engine.sources.knowledgeRepo(repository);
      },
      ...(engine.knowledgeService === undefined ? {} : { service: engine.knowledgeService }),
    };
  }

  /**
   * The keys that `run-once --list-due` prints (AC-809.4): the stories with a due unit in Team Lead order, then the new starts
   * from the read-only `findStarts`. It reads like a tick and writes nothing. `only` or `limitTo` keeps one story.
   */
  async listDue(options: { only?: string } = {}): Promise<string[]> {
    const only = options.only ?? this.#limit;
    const tracked = await dueStoryKeys(this.engine, this.#runner, only);
    return [...new Set([...tracked, ...(await newStartKeys(this.engine, only))])];
  }

  /** Runs one `knowledge` command with the shared service (`refresh`, `show`, `clear`). `signal` stops the agent runs of `refresh`. */
  knowledge(args: string[], io: CommandIo, signal?: AbortSignal): Promise<number> {
    return knowledgeCommand(args, { ...this.knowledgeDeps(), ...(signal === undefined ? {} : { signal }) }, io);
  }

  /** Runs a tick after the ones that were queued before. */
  tick(options: TickOptions = {}): Promise<TickReport> {
    return this.#inChain(() => this.#tickOnce(options.poll ?? true, options.only ?? this.#limit));
  }

  /** The automatic cleanup of finished stories (AC-816.8). It runs between ticks, so no tick writes into a story folder meanwhile. */
  async cleanup(only?: string): Promise<void> {
    const user = this.engine.core.user.name ?? 'railhand';
    await this.#inChain(() => this.#cleanup.run({ user, skip: this.#observed, ...(only === undefined ? {} : { only }) }));
  }

  /** `railhand cleanup [<key>]` without a running `serve` (AC-816.10). */
  cleanStories(key: string | undefined, user: string): Promise<{ lines: string[]; failed: boolean }> {
    return this.#inChain(() => cleanupReport(this.#cleanup, key, user));
  }

  #inChain<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#chain.then(work);
    this.#chain = next.catch(() => undefined);
    return next;
  }

  /** Asks for one tick without waiting. Calls while a tick is queued count once (AC-701.2, a request file or a failure wakes the loop). */
  wake(): void {
    if (this.#stopping || this.#queued) return;
    this.#queued = true;
    // A woken tick that waits in the chain does not run when `stop()` came first.
    const next = this.#chain.then(() => (this.#stopping ? undefined : this.#tickOnce(false, this.#limit)));
    this.#chain = next.catch(() => undefined);
    next.catch((error: unknown) => {
      this.engine.logger.error('A tick failed', { error: errorMessage(error) });
    });
  }

  /**
   * An action that changed a story can make new work due: a part in `FIXING` needs its gates, a story in `SPEC_DRAFTING` its spec.
   * No unit ended, so nothing wakes the next tick, and `run-once` or `resume` would stop with due work left (AC-809.1).
   * So while the last tick ran actions and no unit runs, this runs one more tick. At most `MAX_FOLLOW_UPS` ticks in a row.
   * While a unit runs it does nothing: the end of the unit wakes the next tick, and a tick that runs while a unit ends could start
   * the same unit again. A dry run never does follow-up ticks.
   */
  async followUp(limit = MAX_FOLLOW_UPS): Promise<number> {
    let ticks = 0;
    while (ticks < limit && this.#lastActed > 0 && !this.#stopping && this.engine.options.dryRun !== true && this.engine.running.list().length === 0) {
      await this.tick({ poll: false });
      ticks += 1;
    }
    return ticks;
  }

  /** Waits until no unit runs and no tick is queued. The ticks after a unit are included. */
  async settled(): Promise<void> {
    for (;;) {
      const chain = this.#chain;
      await chain;
      if (chain !== this.#chain) continue;
      if (this.#inflight.size === 0) return;
      await Promise.all([...this.#inflight]);
    }
  }

  /**
   * The end of `run-once` and of the commands that run one pass (AC-809.1): waits like `settled`, and runs the follow-up ticks of
   * `followUp` too, until no unit runs and no action changed a story in the last tick. It stops after `MAX_FOLLOW_UPS` follow-up ticks.
   */
  async finish(): Promise<void> {
    let budget = MAX_FOLLOW_UPS;
    for (;;) {
      await this.settled();
      const ticks = await this.followUp(budget);
      budget -= ticks;
      if (ticks === 0) return;
    }
  }

  /** Stops all running units (`killTree` through the abort signal), and waits for them. A tick that is queued does not run. */
  async stop(): Promise<void> {
    this.#stopping = true;
    this.#halt.abort();
    this.engine.running.stopAll();
    for (;;) {
      const chain = this.#chain;
      await Promise.all([...this.#inflight]);
      await chain;
      if (chain === this.#chain && this.#inflight.size === 0) return;
    }
  }

  /** Records the process crash of a stale lock (FR-706, AC-706.3): the units that were running, a failure record and a notification. */
  async recordStaleLock(stale: LockInfo): Promise<void> {
    const { engine } = this;
    const units = await scanRunningUnits(engine.core.workDir);
    for (const unit of units) this.#shared.orphans.add(unit);
    const crash = await recordProcessCrash(engine.processLog, stale, units);
    await engine.notifier.notify({
      kind: 'process-crash',
      title: 'The orchestrator stopped without a clean exit',
      action: units.length === 0 ? 'No unit was running. Nothing to do' : `${String(units.length)} unit(s) start again. Read the log if they fail again`,
      where: engine.paths.processLog,
      report: crash.message,
      recipients: engine.lead.recipients,
    });
  }

  /** Makes the process write uncaught errors to `logs/process.jsonl` before it exits (AC-706.3). Only the first call counts. */
  installCrashHandlers(proc: CrashProcess): void {
    if (this.#crashHandlers) return;
    this.#crashHandlers = true;
    installCrashHandlers(this.engine.processLog, proc);
  }

  /** The data of `railhand lead status` (AC-707.3). It reads and decides, and changes nothing. */
  leadStatus(): Promise<LeadStatusData> {
    return leadStatusData(this.engine, this.#runner);
  }

  async #tickOnce(poll: boolean, only?: string): Promise<TickReport> {
    this.#queued = false;
    this.#ticks += 1;
    const { engine } = this;
    const dry = engine.options.dryRun === true;
    if (!dry) await this.loadKillSwitch();
    // Only the process with the lock of the work folder ticks, so no record of another run is open now.
    if (!dry) await (this.#gitRecovery ??= engine.gitGuard.recover());
    if (!dry) await drainRequests(engine.core.workDir, (request) => handleRequest(this.#requestDeps, request, only), engine.options.clock, engine.masker);
    const polled = poll || this.#pollRequested;
    const startsResult = await this.#polled(polled, () => this.#runner.handleStarts(polled, only));
    const { handled } = startsResult;
    const recovered = polled && !dry ? await this.#changes.run(only) : 0;
    const starts = handled + recovered;
    this.#pollRequested = false;
    const items: Prepared[] = [];
    this.#shared.endedInTick.clear();
    // A finished story with a status that is not in the tracker yet is read too, so the write is sent again.
    const tracked = new Set([...(await engine.adapters.state.listActive()), ...engine.executor.openStatusStories()]);
    const active = [...tracked].filter((key) => only === undefined || key === only);
    const broken: string[] = [];
    for (const key of active.sort()) {
      const item = await this.#runner.prepare(key, dry, broken);
      if (item !== undefined) items.push(item);
    }
    const unreadable = active.filter((key) => !items.some((item) => item.record.key === key));
    if (!dry) for (const item of items) await keepKnowledgeAnswers(engine.paths.storyDir(item.record.key), item.units);
    const ran = await engine.executor.execute(withoutBusyCheckouts(items.flatMap((item) => item.instant), engine.running.list()));
    this.#clearSignals(items, new Set(ran.failedStories), tracked);
    const snapshot = await this.#runner.snapshot(items, this.#successes.splice(0), ran.stopped);
    const decision = this.#runner.decideLead(snapshot);
    let started: string[] = [];
    let leadRan = 0;
    if (dry) {
      await engine.executor.execute(decision.now.concat(decision.starts.flatMap((start) => start.unit.actions)));
    } else {
      const lead = await engine.executor.execute(decision.now);
      leadRan = lead.executed;
      started = await this.#startUnits(decision.starts, lead.stopped);
      this.#waiting = snapshot.ready.filter((unit) => !started.includes(unit.id));
    }
    this.#lastActed = ran.executed + leadRan;
    this.#observed = items.map((item) => item.record.key);
    return { stories: items.map((item) => item.record.key), executed: ran.executed, started, failedStories: ran.failedStories, unreadable, broken, starts, ...pollErrorOf(startsResult) };
  }

  /** Runs the poll of a tick and keeps its time and result for the control API. */
  async #polled(polled: boolean, run: () => Promise<StartsResult>): Promise<StartsResult> {
    const time = this.engine.options.clock.now().toISOString();
    try {
      const result = await run();
      if (polled) this.#lastPoll = { time, ok: result.pollError === undefined };
      return result;
    } catch (error) {
      if (polled) this.#lastPoll = { time, ok: false };
      throw error;
    }
  }

  /**
   * A signal is used when the tick read its story and ran its actions without a failure. The signal of a story that the tick did not
   * read (a read error, `run-once --issue`) stays for a later tick, unless the story is not tracked any more.
   */
  #clearSignals(items: readonly Prepared[], failed: ReadonlySet<string>, tracked: ReadonlySet<string>): void {
    const read = new Set(items.map((item) => item.record.key));
    const { signals } = this.#shared;
    for (const key of signals.keys()) {
      const story = signals.storyOf(key);
      if (!failed.has(story) && (read.has(story) || !tracked.has(story))) signals.clear(key);
    }
  }

  /** Starts the units of the Team Lead and logs each start as a decision (AC-701.3). Returns the IDs of the started units. */
  async #startUnits(starts: readonly StartLeadAction[], stopped: StoppedWork): Promise<string[]> {
    const launched: StartLeadAction[] = [];
    for (const start of starts) {
      const { unit } = start;
      // The kill switch can change while the actions above run (AC-703.7).
      if (stopped.stopsPart(unit.storyKey, unit.partNumber) || this.#stopping || this.engine.leadCfg.killSwitch) continue;
      this.#launch(unit);
      launched.push(start);
    }
    for (const start of launched) await this.engine.runLog(start.unit.storyKey).append(startEventOf(start));
    return launched.map((start) => start.unit.id);
  }

  #launch(unit: ReadyUnit): void {
    const { engine } = this;
    const controller = engine.running.begin({ id: unit.id, storyKey: unit.storyKey, agent: unit.agent, needs: unit.needs, ...(unit.local === true ? { local: true } : {}), startedAt: engine.options.clock.now().toISOString(), ...(unit.partNumber === undefined ? {} : { partNumber: unit.partNumber }) });
    this.#runner.started(unit);
    const task = runLaunchedUnit(engine, unit, controller.signal, this.#shared.discarded)
      .then((systems) => {
        this.#successes.push(...systems);
      })
      .finally(() => {
        this.#shared.endedInTick.add(unit.id);
        engine.running.end(unit.id);
        this.#inflight.delete(task);
        this.wake();
      });
    this.#inflight.add(task);
  }

}

/** Builds the orchestrator (FR-811.1). Services are made from the config and the adapters. There is no global state. */
export async function createOrchestrator(options: OrchestratorOptions): Promise<Orchestrator> {
  let wake: () => void = () => undefined;
  const engine = await buildEngine(options, () => {
    wake();
  });
  const orchestrator = new Orchestrator(engine);
  await orchestrator.loadKillSwitch();
  engine.breakers.restore(await readBreakers(engine.core.workDir));
  wake = () => {
    orchestrator.wake();
  };
  return orchestrator;
}
