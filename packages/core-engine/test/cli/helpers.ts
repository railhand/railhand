import { EventEmitter } from 'node:events';
import type { TestContext } from 'node:test';
import type { AdapterInstance, ExecResult } from '@railhand/core-api';
import { FakeAdvisor, FakeDocsStore, FakeIssueTracker, FakeStateStore, fixedClock, tempDir } from '@railhand/core-testkit';
import type { FixedClock } from '@railhand/core-testkit';
import { main } from '../../src/cli/main.ts';
import type { CliOptions } from '../../src/cli/context.ts';
import { workPaths } from '../../src/work/layout.ts';
import type { WorkPaths } from '../../src/work/layout.ts';
import { FakeGates, FakeKnowledge, FakeProfiles, FakeUnits } from '../actions/fakes.ts';
import { moduleManifest, providerCode, write, writePlugin } from '../plugins/helpers.ts';
import { output } from '../commands/helpers.ts';
import type { Output } from '../commands/helpers.ts';

/** A process that is only an event emitter: signals and crash handlers go nowhere. */
export class FakeProcess extends EventEmitter {
  exitCodes: number[] = [];
  exit(code: number): void {
    this.exitCodes.push(code);
  }
}

export interface CliHarness {
  root: string;
  workDir: string;
  paths: WorkPaths;
  clock: FixedClock;
  proc: FakeProcess;
  tracker: FakeIssueTracker;
  state: FakeStateStore;
  docs: FakeDocsStore;
  units: FakeUnits;
  knowledge: FakeKnowledge;
  /** The adapters that `run` gives to the orchestrator: tracker, state and docs. */
  adapters: AdapterInstance[];
  /** The fake services that `run` gives to the orchestrator. */
  services: NonNullable<NonNullable<CliOptions['orchestrator']>['services']>;
  /** The fake advisor that `run` gives to the orchestrator. */
  advisor: FakeAdvisor;
  /** Tools that `exec` was asked to run. */
  execCalls: string[];
  /** Results of the fake `exec` by command name. Default: exit code 0 with a version text. */
  execResults: Record<string, Partial<ExecResult>>;
  /** Runs `main` with the fakes. `--config` is added. */
  run(args: string[], extra?: CliOptions): Promise<{ code: number; io: Output }>;
}

/** The fake modules of `makeCli`. `commands` is the source of the array of commands of `atlassian`. */
export interface CliSetup {
  /** Extra YAML lines of the config. */
  yaml?: string;
  /** Add a module `atlassian` with the command `check-workflow`. */
  withCommand?: boolean;
  /** Add a module `badmod` whose `check()` fails. */
  withBadCheck?: boolean;
  /** Source of the `badmod` module (needs `withBadCheck`). Default: a module whose check says `no access`. */
  badCode?: string;
  /** Source of the `atlassian` module (needs `withCommand`). Default: a module with the command `check-workflow`. */
  commandCode?: string;
  /** `modules.allowed`. */
  allowed?: string[];
}

const COMMAND_CODE = `export default {
  id: 'atlassian',
  configSchema: { safeParse: (value) => ({ success: true, data: value }) },
  create: async () => ({ adapters: [], commands: [{ name: 'check-workflow', description: 'Checks the workflow', run: async (args, io) => { io.out('workflow ok ' + args.join(',')); return 0; } }] }),
  check: async () => ({ ok: true, message: 'fine' }),
};
`;

/** A config and a plugins folder with fake modules, and the fakes of the ports (the same ones as the engine tests). */
export async function makeCli(t: TestContext, setup: CliSetup = {}): Promise<CliHarness> {
  const root = await tempDir(t);
  const workDir = `${root}/work`;
  const plugins = `${root}/plugins`;
  const adapters = ['IssueTracker', 'StateStore', 'DocsStore', 'AgentRunner'].map((port) => ({ port, id: 'markdown' }));
  await writePlugin(plugins, 'markdown', { name: '@railhand/markdown', manifest: moduleManifest('markdown', { provides: { adapters } }), code: providerCode('markdown') });
  const extensions: string[] = [];
  if (setup.withCommand === true) {
    await writePlugin(plugins, 'atlassian', { name: '@railhand/atlassian', manifest: moduleManifest('atlassian', { provides: { commands: ['check-workflow'] } }), code: setup.commandCode ?? COMMAND_CODE });
    extensions.push('atlassian');
  }
  if (setup.withBadCheck === true) {
    await writePlugin(plugins, 'badmod', { name: 'badmod', manifest: moduleManifest('badmod'), code: setup.badCode ?? providerCode('badmod', { check: "async () => ({ ok: false, message: 'no access' })" }) });
    extensions.push('badmod');
  }
  const yaml = [`plugins: { dir: ${plugins} }`, `workDir: ${workDir}`, 'user: { name: jdoe }', `modules: { agent: markdown, bestPractices: none, coverage: [], extensions: [${extensions.join(', ')}]${setup.allowed === undefined ? '' : `, allowed: [${setup.allowed.join(', ')}]`} }`, setup.yaml ?? ''].join('\n');
  await write(`${root}/config.yaml`, yaml + '\n');
  const clock = fixedClock('2026-10-28T10:00:00.000Z');
  const tracker = new FakeIssueTracker({ clock, starts: [] });
  const state = new FakeStateStore();
  const docs = new FakeDocsStore();
  const units = new FakeUnits();
  const knowledge = new FakeKnowledge();
  const live: AdapterInstance[] = [
    { port: 'IssueTracker', id: 'markdown', adapter: tracker },
    { port: 'StateStore', id: 'markdown', adapter: state },
    { port: 'DocsStore', id: 'markdown', adapter: docs },
  ];
  const services = { units, gates: new FakeGates(), knowledge, profiles: new FakeProfiles() };
  const advisor = new FakeAdvisor();
  const proc = new FakeProcess();
  const execCalls: string[] = [];
  const execResults: Record<string, Partial<ExecResult>> = {};
  const harness: CliHarness = {
    root, workDir, paths: workPaths(workDir), clock, proc, tracker, state, docs, units, knowledge, adapters: live, services, advisor, execCalls, execResults,
    async run(args, extra = {}) {
      const io = output();
      const options: CliOptions = {
        io,
        clock,
        env: {},
        platform: 'linux',
        home: root,
        tmpDir: root,
        proc: proc,
        stdout: { write: () => true },
        exec: (command) => {
          execCalls.push(command);
          const given = execResults[command] ?? {};
          return Promise.resolve({ stdout: `${command} version 9.9.9`, stderr: '', exitCode: 0, timedOut: false, ...given });
        },
        orchestrator: { adapters: live, services, advisor },
        ...extra,
      };
      const code = await main(['--config', `${root}/config.yaml`, ...args], options);
      return { code, io };
    },
  };
  return harness;
}
