import type { TestContext } from 'node:test';
import type { AdapterInstance, StoryRecord } from '@railhand/core-api';
import { FakeAdvisor, FakeCodeHost, FakeDocsStore, FakeIssueTracker, FakeNotifier, FakeStateStore, buildStartRequest, fixedClock, tempDir } from '@railhand/core-testkit';
import type { FixedClock } from '@railhand/core-testkit';
import { join } from 'node:path';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import type { Config } from '../../src/config/types.ts';
import { createLogger } from '../../src/log/logger.ts';
import { Masker } from '../../src/log/mask.ts';
import { createOrchestrator } from '../../src/engine/orchestrator.ts';
import type { Orchestrator } from '../../src/engine/orchestrator.ts';
import type { OrchestratorOptions } from '../../src/engine/options.ts';
import { buildRegistry } from '../../src/plugins/registry.ts';
import { workPaths } from '../../src/work/layout.ts';
import type { WorkPaths } from '../../src/work/layout.ts';
import { FakeGates, FakeKnowledge, FakeProfiles, FakeUnits } from '../actions/fakes.ts';
import { buildRecord } from '../builders.ts';

export { buildRecord };

/** Everything of one test orchestrator. The services and ports are the fakes of core-testkit and of the workflow tests. */
export interface EngineHarness {
  orch: Orchestrator;
  workDir: string;
  paths: WorkPaths;
  clock: FixedClock;
  tracker: FakeIssueTracker;
  state: FakeStateStore;
  docs: FakeDocsStore;
  notifier: FakeNotifier;
  advisor: FakeAdvisor;
  host: FakeCodeHost;
  units: FakeUnits;
  gates: FakeGates;
  knowledge: FakeKnowledge;
  profiles: FakeProfiles;
  options: OrchestratorOptions;
  /** Makes a new orchestrator over the same folder, stores and fakes (a restart of the process). */
  restart(): Promise<Orchestrator>;
  /** Saves a story record and makes the issue in the tracker. */
  addStory(record: StoryRecord): Promise<void>;
}

/** Options of `makeEngine`. */
export interface EngineOptions {
  config?: Record<string, unknown>;
  dryRun?: boolean;
  out?: string[];
  units?: FakeUnits;
}

/** Makes an orchestrator with fakes at every port (FR-811.1). */
export async function makeEngine(t: TestContext, options: EngineOptions = {}): Promise<EngineHarness> {
  // `t.after` hooks run in the order they were registered. This one is first, so every orchestrator stops before `tempDir` removes the folder.
  const made: Orchestrator[] = [];
  t.after(async () => {
    for (const orch of made) await orch.stop();
  });
  const workDir = await tempDir(t);
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  const tracker = new FakeIssueTracker({ clock, starts: [] });
  const state = new FakeStateStore();
  const docs = new FakeDocsStore();
  const notifier = new FakeNotifier();
  const advisor = new FakeAdvisor();
  const host = await FakeCodeHost.create({ dir: join(workDir, 'remote'), hostId: 'github', clock });
  const units = options.units ?? new FakeUnits();
  const gates = new FakeGates();
  const knowledge = new FakeKnowledge();
  const profiles = new FakeProfiles();
  const config = { ...CoreConfigSchema.parse({ user: { name: 'jdoe' }, workDir, ...(options.config ?? {}) }) } as Config;
  config.modules.notifiers = [notifier.id];
  const registry = buildRegistry([], { prompts: { pack: '@railhand/prompts' }, skills: {} });
  if (!registry.ok) throw new Error('The empty registry must build');
  const adapters: AdapterInstance[] = [
    { port: 'IssueTracker', id: 'markdown', adapter: tracker },
    { port: 'StateStore', id: 'markdown', adapter: state },
    { port: 'DocsStore', id: 'markdown', adapter: docs },
    { port: 'CodeHost', id: 'github', adapter: host },
    { port: 'Notifier', id: notifier.id, adapter: notifier },
  ];
  const masker = new Masker();
  const engineOptions: OrchestratorOptions = {
    config,
    registry: registry.value,
    clock,
    mode: 'local',
    adapters,
    logger: createLogger({ clock, masker, stdout: false }),
    masker,
    env: {},
    stdout: { write: () => true },
    advisor,
    services: { units, gates, knowledge, profiles },
    ...(options.dryRun === true ? { dryRun: true, out: (line: string) => options.out?.push(line) } : {}),
  };
  const make = async (): Promise<Orchestrator> => {
    const orch = await createOrchestrator(engineOptions);
    made.push(orch);
    return orch;
  };
  const harness: EngineHarness = {
    orch: await make(),
    workDir,
    paths: workPaths(workDir),
    clock,
    tracker,
    state,
    docs,
    notifier,
    advisor,
    host,
    units,
    gates,
    knowledge,
    profiles,
    options: engineOptions,
    async restart() {
      harness.orch = await make();
      return harness.orch;
    },
    async addStory(record) {
      await tracker.acceptStart(buildStartRequest({ key: record.key, owner: record.owner }));
      await state.save(record);
    },
  };
  return harness;
}
