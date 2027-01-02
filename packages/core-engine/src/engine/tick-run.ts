import { errorMessage, isOrchError } from '@railhand/core-api';
import type { StartRequest, StoryRecord } from '@railhand/core-api';
import { StoppedWork } from '../actions/stopped-work.ts';
import { isLocalRole } from '../local-model/config.ts';
import { readRunLog } from '../log/run-log.ts';
import { decideLead } from '../lead/decide.ts';
import { leadStoryOf } from '../lead/snapshot.ts';
import { leadToActions } from '../lead/to-actions.ts';
import type { LeadAction, LeadSnapshot, LeadStory, ReadyUnit, StartLeadAction } from '../lead/types.ts';
import { ensureStoryDir } from '../work/layout.ts';
import type { Action } from '../workflow/actions.ts';
import { decide, decideStart } from '../workflow/decide.ts';
import type { Observation, Outcome } from '../workflow/types.ts';
import type { Engine } from './build.ts';
import { observeStory } from './observe.ts';
import type { ObservePorts } from './observe.ts';
import { readyUnitOf, splitActions, startPart, startUnitId } from './tick.ts';
import type { UnitStart } from './tick.ts';
import { writeStoryFiles } from './story-files.ts';
import { isLeftOut } from './requests.ts';
import type { SignalBox } from './requests.ts';

/** One story after `observe` and `decide`. */
export interface Prepared {
  record: StoryRecord;
  obs: Observation;
  outcomes: Outcome[];
  instant: Action[];
  units: UnitStart[];
}

/** What a tick did. */
export interface TickReport {
  /** The keys of the stories that were observed. */
  stories: string[];
  /** The number of actions that the executor ran in the tick (without the units that run in the background). */
  executed: number;
  /** The IDs of the units that the Team Lead started. */
  started: string[];
  failedStories: string[];
  /** The stories that `observe` could not read. */
  unreadable: string[];
  /** The stories in `unreadable` whose saved state cannot be loaded, and not only for now (AC-809.1). */
  broken: string[];
  /** The start requests that were handled. */
  starts: number;
  /** The message of the error when `findStarts` failed in this tick. The rest of the tick ran anyway (AC-811.4). */
  pollError?: string;
}

/** What `handleStarts` did: the number of start requests that it handled, and the message when `findStarts` failed. */
export interface StartsResult {
  handled: number;
  pollError?: string;
}

/** The field `pollError` of the tick report, only when the poll failed. */
export function pollErrorOf(result: StartsResult): { pollError?: string } {
  return result.pollError === undefined ? {} : { pollError: result.pollError };
}

/** What the tick shares with the orchestrator. */
export interface TickShared {
  signals: SignalBox;
  extraStarts: StartRequest[];
  /** Unit IDs of the last process that were running when it stopped (`scanRunningUnits`). */
  orphans: Set<string>;
  /** Unit IDs whose failed outcome was deleted after a stop. Their failure is not given to the Team Lead. */
  discarded: Set<string>;
  /** Unit IDs that ended since the current tick began. The tick read its stories before, so it does not know their outcome yet. */
  endedInTick: Set<string>;
}

/** Reads, decides and acts for all stories (FR-811.2). It does not wait for the units that it starts. */
export class TickRunner {
  readonly #engine: Engine;
  readonly #shared: TickShared;
  readonly #readySince = new Map<string, string>();
  /** The queued start requests that failed. They are tried again only by a tick that polls, so a failure cannot make a loop. */
  readonly #failedStarts = new WeakSet<StartRequest>();

  constructor(engine: Engine, shared: TickShared) {
    this.#engine = engine;
    this.#shared = shared;
  }

  get #ports(): ObservePorts {
    const { adapters, paths, hosts, core, services } = this.#engine;
    const readGenerated = services.profiles?.generatedPaths?.bind(services.profiles);
    return {
      paths,
      tracker: adapters.tracker,
      docs: adapters.docs,
      codeHost: (id) => hosts.find((host) => host.hostId === id),
      hostFacts: (id) => {
        const host = core.codeHosts.find((entry) => entry.id === id);
        return { botReviewer: host?.botReviewer ?? 'none', reviewers: host?.reviewers ?? [], reviewerTeams: host?.reviewerTeams ?? [] };
      },
      requestSignals: (key) => this.#shared.signals.of(key),
      mask: (text) => this.#engine.masker.mask(text),
      ...(readGenerated === undefined ? {} : { generatedPaths: readGenerated }),
    };
  }

  /**
   * Handles the new start requests of the tracker and of the request files (AC-302.1). A failing `findStarts` is logged and
   * returned, and the requests of the request files are still handled (AC-811.4). A queued request stays until it is accepted
   * or refused for good.
   */
  async handleStarts(poll: boolean, only?: string): Promise<StartsResult> {
    const { adapters, logger } = this.#engine;
    const wanted = (request: StartRequest): boolean => only === undefined || request.key === only;
    const queued = this.#shared.extraStarts.filter((request) => wanted(request) && (poll || !this.#failedStarts.has(request)));
    let found: StartRequest[] = [];
    let pollError: string | undefined;
    if (poll) {
      try {
        found = (await adapters.tracker.findStarts()).filter(wanted);
      } catch (error) {
        pollError = errorMessage(error);
        logger.warn('The tracker poll findStarts failed', { error: pollError });
      }
    }
    const requests = [...found, ...queued];
    for (const request of requests) {
      const done = await this.#start(request);
      if (!queued.includes(request)) continue;
      if (done) this.#shared.extraStarts.splice(this.#shared.extraStarts.indexOf(request), 1);
      else this.#failedStarts.add(request);
    }
    return { handled: requests.length, ...(pollError === undefined ? {} : { pollError }) };
  }

  /**
   * Decides one start request and runs the actions. It gives true when the request is done: accepted, refused, or failed with an
   * error that a new try cannot repair. A request whose record or issue cannot be read is not decided, so a closed issue is never
   * started (AC-302.3).
   */
  async #start(request: StartRequest): Promise<boolean> {
    const { adapters, executor, logger, sink } = this.#engine;
    const { key } = request;
    let actions: Action[];
    let leftOut: boolean;
    try {
      const existing = key === undefined ? undefined : await adapters.state.load(key);
      const issue = key === undefined ? undefined : await adapters.tracker.readIssue(key);
      leftOut = request.explicit === true && existing !== undefined && (await isLeftOut(adapters.state, existing, request.owner));
      actions = decideStart({ request, leftOut, ...(existing === undefined ? {} : { existing }), ...(issue === undefined ? {} : { issue }) });
    } catch (error) {
      logger.warn('A start request could not be read', { ref: request.ref, error: errorMessage(error) });
      return isOrchError(error) && error.kind === 'permanent';
    }
    const report = await executor.execute(actions);
    if (report.failedStories.length === 0) return true;
    // The record is saved, so the story is accepted and goes on from its saved state. A story to take back had one before.
    if (!leftOut && key !== undefined && (await adapters.state.load(key).catch(() => undefined)) !== undefined) return true;
    return sink.pending().some((failure) => failure.storyKey === (key ?? request.ref) && failure.kind === 'permanent');
  }

  /**
   * Reads and decides one story. A story that cannot be read is skipped and logged. When already its saved state cannot be
   * loaded, its key goes to `broken`, but not after a `transient` error, because a later tick can load the state then.
   */
  async prepare(key: string, dry: boolean, broken?: string[]): Promise<Prepared | undefined> {
    const { adapters, paths, options, masker, names, workflow, logger } = this.#engine;
    let loaded = false;
    try {
      // A record that cannot be loaded, for example of a newer schema version, stops only its own story (AC-702.6).
      const record = await adapters.state.load(key);
      loaded = true;
      if (record === undefined) return undefined;
      if (!dry) {
        await ensureStoryDir(this.#engine.core.workDir, key, { clock: options.clock, masker, known: true });
        if (record.repository !== undefined) await names.assign(record.repository);
        await writeStoryFiles(paths, record, (repository) => names.folderOf(repository));
      }
      const observed = await observeStory(record, this.#ports, options.clock.now());
      const { brokenSpec } = observed.observation;
      if (brokenSpec !== undefined) logger.warn('The spec of the story could not be read', { storyKey: key, error: brokenSpec });
      const { instant, units } = splitActions(decide(record, observed.observation, workflow, options.clock.now()));
      return { record, obs: observed.observation, outcomes: observed.outcomes, instant, units };
    } catch (error) {
      logger.warn('The story could not be read', { storyKey: key, error: errorMessage(error) });
      if (!loaded && !(isOrchError(error) && error.kind === 'transient')) broken?.push(key);
      return undefined;
    }
  }

  async #leadStory(item: Prepared, failures: ReturnType<Engine['sink']['drain']>): Promise<LeadStory> {
    const { paths } = this.#engine;
    const events = await readRunLog(paths.runLog(item.record.key)).catch(() => []);
    // A stopped unit is discarded. Its failure can be here while the unit still ends, so the signal of the unit is asked too.
    const stopped = (unitId: string): boolean => this.#shared.discarded.has(unitId) || this.#engine.running.signalOf(unitId)?.aborted === true;
    const extraFailures = failures.filter((failure) => failure.storyKey === item.record.key && !stopped(failure.unitId));
    const pending = item.obs.outcomes.filter((outcome) => outcome.ok || !stopped(outcome.id));
    return leadStoryOf(item.record, { outcomes: item.outcomes, pending, extraFailures, events });
  }

  #isLocalAction(action: UnitStart): boolean {
    const { core, options, roleOfPrompt } = this.#engine;
    if (options.localModel === undefined || core.localModel === undefined) return false;
    if (core.localModel.roles === undefined) return true;
    const roleOf = (promptId: string, fallback: string): string => roleOfPrompt?.(promptId) ?? fallback;
    if (action.kind === 'run-unit') {
      const role = roleOfPrompt?.(action.promptId);
      return role !== undefined && isLocalRole(core.localModel, role);
    }
    if (action.kind === 'prepare-knowledge') return isLocalRole(core.localModel, roleOf('analyze-repository', 'architect'));
    if (action.kind === 'run-gates') return isLocalRole(core.localModel, roleOf('review-spec', 'quality-engineer'));
    if (action.stage !== 'review') return false;
    const roles = [roleOf('review-code-spec', 'quality-engineer'), roleOf('review-code-standards', 'quality-engineer'), ...options.registry.reviewChecks.map((check) => check.role)];
    return roles.every((role) => isLocalRole(core.localModel, role));
  }

  /** The ready units that are not running now and not stopped by an action of this tick. A unit keeps its ready time until it starts. */
  #ready(items: readonly Prepared[], stopped: StoppedWork): ReadyUnit[] {
    const { options, running, core } = this.#engine;
    const now = options.clock.now().toISOString();
    const ready: ReadyUnit[] = [];
    const seen = new Set<string>();
    for (const item of items) {
      for (const action of item.units.filter((entry) => !stopped.stopsPart(entry.storyKey, startPart(entry)))) {
        const unit = readyUnitOf(action, {
          record: item.record,
          obs: item.obs,
          agentSystem: core.modules.agent,
          readySince: this.#readySince.get(startUnitId(action)) ?? now,
          orphan: this.#shared.orphans.has(startUnitId(action)),
          ...(this.#isLocalAction(action) ? { local: true } : {}),
        });
        // A unit that ended after the stories were read has an outcome that this tick did not see. The next tick starts from it.
        if (running.has(unit.id) || this.#shared.endedInTick.has(unit.id)) continue;
        this.#readySince.set(unit.id, unit.readySince);
        seen.add(unit.id);
        ready.push(unit);
      }
    }
    for (const id of [...this.#readySince.keys()]) if (!seen.has(id)) this.#readySince.delete(id);
    return ready;
  }

  /** Builds the snapshot of the Team Lead from the prepared stories (AC-701.1). `successes` are the systems of units that ended well. `peek` leaves the failures of the sink in place (the `lead status` command). */
  async snapshot(items: readonly Prepared[], successes: string[], stopped = new StoppedWork(), peek = false): Promise<LeadSnapshot> {
    const { sink, running, breakers } = this.#engine;
    const failures = peek ? [...sink.pending()] : sink.drain();
    const stories: LeadStory[] = [];
    for (const item of items) stories.push(await this.#leadStory(item, failures));
    return { stories, ready: this.#ready(items, stopped), running: running.list(), breakers: breakers.states(), successes: peek ? successes : [...successes, ...breakers.takeSuccesses()] };
  }

  /** The decision of the Team Lead for a snapshot, split into the units to start and the actions to run now. */
  decideLead(snapshot: LeadSnapshot): { starts: StartLeadAction[]; now: Action[]; all: LeadAction[] } {
    const { options, leadCfg } = this.#engine;
    const all = decideLead(snapshot, leadCfg, options.clock.now());
    const others = all.filter((action) => action.type !== 'start');
    return { starts: all.flatMap((action) => (action.type === 'start' ? [action] : [])), now: leadToActions(others), all };
  }

  /** The orphan flag ends when the unit starts. */
  started(unit: ReadyUnit): void {
    this.#shared.orphans.delete(unit.id);
    this.#readySince.delete(unit.id);
  }
}
