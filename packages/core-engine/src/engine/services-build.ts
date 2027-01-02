import { OrchError } from '@railhand/core-api';
import type { BestPracticesProvider, CodeHost, Notifier, PromptStore } from '@railhand/core-api';
import type { CoreConfig } from '../config/core-schema.ts';
import { exec } from '../platform/exec.ts';
import type { Logger } from '../log/logger.ts';
import type { Masker } from '../log/mask.ts';
import type { RunLog } from '../log/run-log.ts';
import { KnowledgeService } from '../knowledge/service.ts';
import { createSourceGit } from '../knowledge/source-git.ts';
import { createKnowledgeUnits } from '../knowledge/units.ts';
import { gitleaksScan } from '../prompts/skills.ts';
import type { RepoNames } from '../repos/names.ts';
import type { GitGuard } from '../runs/git-guard.ts';
import { UnitRunner } from '../runs/unit-runner.ts';
import type { Registry } from '../plugins/registry.ts';
import type { KeyedMutex } from '../work/keyed-mutex.ts';
import type { WorkPaths } from '../work/layout.ts';
import { GateAdapter } from './gate-adapter.ts';
import { KnowledgeAdapter } from './knowledge-adapter.ts';
import type { OrchestratorOptions } from './options.ts';
import type { AdapterSet } from './ports.ts';
import { FileProfileService } from './profile-service.ts';
import type { RepoSources } from './repo-sources.ts';
import type { GateService, KnowledgeStep, ProfileService, UnitService } from './services.ts';
import { CostLedger, trackCost } from '../lead/cost-ledger.ts';
import { createUnitService } from './unit-adapter.ts';
import type { RunningUnits } from './unit-adapter.ts';

/** What `createServices` needs from `buildEngine`. */
export interface ServiceInput {
  options: OrchestratorOptions;
  core: CoreConfig;
  adapters: AdapterSet;
  paths: WorkPaths;
  logger: Logger;
  masker: Masker;
  baseEnv: Record<string, string>;
  names: RepoNames;
  sources: RepoSources;
  running: RunningUnits;
  mutex: KeyedMutex;
  notifier: Notifier;
  runLog: (key: string) => RunLog;
  hosts: CodeHost[];
  gitGuard: GitGuard;
  boot(registry: Registry, config: Pick<CoreConfig, 'prompts' | 'skills' | 'roles' | 'agent'>, workDir: string, baseEnv: Record<string, string>, effortLevels?: readonly string[], readOnly?: boolean): Promise<PromptStore>;
}

/** The services of the executor. */
export interface BuiltServices {
  units: UnitService;
  /** The same runs, with the cost added to `costs`. For the agent runs that no workflow unit owns: knowledge, gate reviews and the advisor. */
  tracked: UnitService;
  /** The cost of the runs of `tracked`. The executor moves it to the story record. */
  costs: CostLedger;
  gates: GateService;
  knowledge: KnowledgeStep;
  profiles: ProfileService;
  knowledgeService?: KnowledgeService;
  /** The role ID of a prompt, when the prompt store was loaded (used for mixed-mode budget checks). */
  roleOfPrompt?: (promptId: string) => string | undefined;
}

const NO_PROVIDER: Pick<BestPracticesProvider, 'id' | 'list' | 'read'> = { id: 'none', list: () => Promise.resolve([]), read: () => Promise.resolve(undefined) };

/** The names of the model credentials: the `authEnv` of the config blocks of the selected agent module only (FR-606). */
export function modelCredentials(config: Record<string, unknown>, configKeys: readonly string[]): string[] {
  const names: string[] = [];
  for (const key of configKeys) {
    const block = config[key];
    const value = typeof block === 'object' && block !== null ? (block as Record<string, unknown>).authEnv : undefined;
    if (typeof value === 'string' && value !== '') names.push(value);
  }
  return names;
}

/** The names of the cloud credentials that no run with a local model may see (AC-608.2). The `authEnv` variable of the agent module is added to them. */
const CLOUD_CREDENTIALS = ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'];

/** The block key of a module ID by the naming rule of the modules: `claude-code` has the block `claudeCode`. */
function blockKeyOf(moduleId: string): string {
  return moduleId.replace(/-([a-z0-9])/g, (_match, char: string) => char.toUpperCase());
}

/**
 * What the sandbox lets through beyond the fixed names: the model credential of the agent module and the build credentials of `agent.buildCredentials`.
 * `configKeys` are the config keys of the agent module (from its manifest). Without them the block key follows the module ID.
 */
export function agentEnvAllow(config: Record<string, unknown>, core: Pick<CoreConfig, 'agent' | 'modules'>, configKeys?: readonly string[]): { modelCredentials: string[]; buildCredentials: string[] } {
  const keys = configKeys ?? [blockKeyOf(core.modules.agent)];
  return { modelCredentials: modelCredentials(config, keys), buildCredentials: [...core.agent.buildCredentials] };
}

async function baseUnits(input: ServiceInput): Promise<{ units: UnitService; roleOfPrompt?: (promptId: string) => string | undefined }> {
  const given = input.options.services?.units;
  if (given !== undefined) return { units: given };
  const { agent } = input.adapters;
  if (agent === undefined) throw new OrchError('permanent', `The agent module "${input.core.modules.agent}" gave no AgentRunner`, { system: 'engine' });
  const readOnly = input.options.readOnly === true || input.options.dryRun === true;
  const { unitDataDir } = input.options;
  const dataDir = unitDataDir ?? input.core.workDir;
  const store = input.options.promptStore ?? (await input.boot(input.options.registry, input.core, dataDir, input.baseEnv, agent.capabilities.effortLevels, readOnly));
  const keys = input.options.registry.find(input.core.modules.agent)?.manifest.configKeys;
  const allow = agentEnvAllow(input.options.config, input.core, keys);
  const probe = input.options.localModel;
  const units = new UnitRunner(agent, store, {
    clock: input.options.clock,
    logger: input.logger,
    masker: input.masker,
    config: input.core,
    workDir: dataDir,
    baseEnv: input.baseEnv,
    envAllow: allow,
    gitGuard: input.gitGuard,
    ...(probe === undefined ? {} : { local: { probe, drop: [...allow.modelCredentials, ...CLOUD_CREDENTIALS] } }),
    // With its own folder the runner writes the run logs there too.
    ...(unitDataDir === undefined ? { runLog: input.runLog } : {}),
  });
  const roleOfPrompt = (promptId: string): string | undefined => {
    try {
      return store.get(promptId).role;
    } catch {
      return undefined;
    }
  };
  return { units, roleOfPrompt };
}

function knowledgeService(input: ServiceInput, units: UnitService): KnowledgeService {
  return new KnowledgeService(createSourceGit(), createKnowledgeUnits(units, { baseDirOf: (key) => input.paths.storyDir(key) }), input.adapters.bestPractices ?? NO_PROVIDER, gitleaksScan(input.baseEnv), input.options.clock, {
    workDir: input.core.workDir,
    cloneRoot: input.paths.checkoutsDir,
    config: input.core,
    logger: input.logger,
    baseEnv: input.baseEnv,
    envAllow: { buildCredentials: input.core.agent.buildCredentials },
    notifier: input.notifier,
    mutex: input.mutex,
    gitGuard: input.gitGuard,
    mask: (text) => input.masker.mask(text),
  });
}

/** Builds the unit, gate, knowledge and profile services. A service that the options give is used as it is. */
export async function createServices(input: ServiceInput): Promise<BuiltServices> {
  const files = new FileProfileService(input.core.workDir, (repository) => input.names.folderOf(repository), input.baseEnv);
  const builtUnits = await baseUnits(input);
  const units = createUnitService(builtUnits.units, input.adapters.state, input.running);
  const costs = new CostLedger();
  const tracked = trackCost(units, costs);
  const gates =
    input.options.services?.gates ??
    new GateAdapter({
      workDir: input.core.workDir,
      config: input.core,
      exec,
      coverage: input.adapters.coverage,
      agents: tracked,
      clock: input.options.clock,
      mask: (text) => input.masker.mask(text),
      logger: input.logger,
      profiles: files,
      reviewChecks: input.options.registry.reviewChecks,
      baseEnv: input.baseEnv,
      buildCredentials: input.core.agent.buildCredentials,
      folderOf: (repository) => input.names.folderOf(repository),
      gitGuard: input.gitGuard,
    });
  const profiles = input.options.services?.profiles ?? files;
  const roleExtra = builtUnits.roleOfPrompt === undefined ? {} : { roleOfPrompt: builtUnits.roleOfPrompt };
  const given = input.options.services?.knowledge;
  if (given !== undefined) return { units, tracked, costs, gates, knowledge: given, profiles, ...roleExtra };
  const service = knowledgeService(input, tracked);
  return { units, tracked, costs, gates, knowledge: new KnowledgeAdapter(service, input.sources, { git: createSourceGit(), mutex: input.mutex, cloneRoot: input.paths.checkoutsDir }), profiles, knowledgeService: service, ...roleExtra };
}
