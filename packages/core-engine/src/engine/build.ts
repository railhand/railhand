import { join } from 'node:path';
import type { CodeHost, LeadAdvisor, Notifier } from '@railhand/core-api';
import type { CoreConfig } from '../config/core-schema.ts';
import { isAllLocal, isLocalRole } from '../local-model/config.ts';
import { createLogger } from '../log/logger.ts';
import type { Logger } from '../log/logger.ts';
import { Masker } from '../log/mask.ts';
import { RunLog } from '../log/run-log.ts';
import { createConsoleNotifier } from '../notify/console.ts';
import { createNotifyDispatcher } from '../notify/dispatch.ts';
import { envValue } from '../platform/exec-resolve.ts';
import { readFrozenGitConfig } from '../platform/git-config.ts';
import { RepoNames } from '../repos/names.ts';
import { RepositoryLocator } from '../repos/locator.ts';
import { GitGuard } from '../runs/git-guard.ts';
import { StoryRepositories } from '../repos/story-repositories.ts';
import { snapshotEnv } from '../runs/sandbox.ts';
import { checkoutsOption, cloneRootOf, workPaths } from '../work/layout.ts';
import type { WorkPaths } from '../work/layout.ts';
import { KeyedMutex } from '../work/keyed-mutex.ts';
import { AgentAdvisor, NoneAdvisor } from '../lead/advisor.ts';
import { BreakerBook } from '../lead/breaker.ts';
import { writeBreakers } from '../lead/breaker-file.ts';
import { leadConfig } from '../lead/config.ts';
import { LeadFailureSink } from '../lead/sink.ts';
import type { LeadRuntime } from '../lead/runtime.ts';
import type { LeadConfig } from '../lead/types.ts';
import { workflowConfig } from '../workflow/types.ts';
import type { WorkflowConfig } from '../workflow/types.ts';
import { ActionExecutor } from '../actions/executor.ts';
import { hostOfUrl } from '../actions/review-url.ts';
import type { ExecutorPorts } from '../actions/context.ts';
import type { KnowledgeService } from '../knowledge/service.ts';
import { bootPrompts } from './boot.ts';
import { gitUserOf } from './git-user.ts';
import type { OrchestratorOptions } from './options.ts';
import { createServices } from './services-build.ts';
import { withFrozenAuth } from './token-hosts.ts';
import { pickAdapters } from './ports.ts';
import type { AdapterSet } from './ports.ts';
import { repositoryNormalizer } from './repo-resolve.ts';
import { RepoSources } from './repo-sources.ts';
import type { ExecutorServices, UnitService } from './services.ts';
import { RunningUnits } from './unit-adapter.ts';

/** All parts of one orchestrator. */
export interface Engine {
  core: CoreConfig;
  options: OrchestratorOptions;
  adapters: AdapterSet;
  logger: Logger;
  masker: Masker;
  paths: WorkPaths;
  names: RepoNames;
  sources: RepoSources;
  running: RunningUnits;
  sink: LeadFailureSink;
  breakers: BreakerBook;
  /** The settings of the Team Lead. `killSwitch` changes at run time. */
  leadCfg: LeadConfig;
  lead: LeadRuntime;
  workflow: WorkflowConfig;
  executor: ActionExecutor;
  services: ExecutorServices;
  notifier: Notifier;
  processLog: RunLog;
  runLog: (key: string) => RunLog;
  mutex: KeyedMutex;
  /** The guard of the git settings of the checkouts, shared by agent runs, gates and the knowledge step (D-141). */
  gitGuard: GitGuard;
  baseEnv: Record<string, string>;
  hosts: CodeHost[];
  /** The knowledge service. Missing when a test gave its own `KnowledgeStep`. */
  knowledgeService?: KnowledgeService;
  /** The role ID of a prompt ID, when the prompt store was loaded. */
  roleOfPrompt?: (promptId: string) => string | undefined;
}

function makeLogger(options: OrchestratorOptions, masker: Masker, paths: WorkPaths): Logger {
  return options.logger ?? createLogger({ clock: options.clock, masker, file: join(paths.logsDir, 'railhand.log') });
}

function recipients(core: CoreConfig): LeadRuntime['recipients'] {
  const name = core.user.name;
  return name === undefined ? [] : [{ id: name, name, ...(core.user.email === undefined ? {} : { email: core.user.email }) }];
}

function makeNotifier(options: OrchestratorOptions, core: CoreConfig, logger: Logger, masker: Masker, others: Notifier[]): Notifier {
  const consoleNotifier = createConsoleNotifier({
    mode: options.mode,
    logger,
    ...(options.stdout === undefined ? {} : { stdout: options.stdout }),
    ...(options.env === undefined ? {} : { env: options.env }),
    terminalSignals: core.notify.console.terminalSignals,
  });
  return createNotifyDispatcher({ console: consoleNotifier, others, logger, masker });
}

/** Registers an advisor call in the running units, so every stop path of the units reaches it. */
function beginAdvice(running: RunningUnits, storyKey: string, agentSystem: string, startedAt: string): { signal: AbortSignal; end: () => void } {
  const id = `${storyKey}:advisor`;
  const { signal } = running.begin({ id, storyKey, agent: true, needs: [agentSystem], startedAt });
  return {
    signal,
    end: () => {
      running.end(id);
    },
  };
}

function makeAdvisor(options: OrchestratorOptions, core: CoreConfig, adapters: AdapterSet, units: UnitService, paths: WorkPaths, masker: Masker): LeadAdvisor {
  const given = options.advisor ?? adapters.advisors.find((advisor) => advisor.id === core.teamLead.advisor);
  if (given !== undefined) return given;
  return core.teamLead.advisor === 'none' ? new NoneAdvisor() : new AgentAdvisor(units, { maxLogLines: core.teamLead.maxLogLines, baseDirOf: (key) => paths.storyDir(key), mask: (text) => masker.mask(text) });
}

/** The Team Lead settings. With a local model, a run of a local role costs nothing (AC-608.4, AC-608.11). */
function makeLeadConfig(options: OrchestratorOptions, core: CoreConfig, adapters: AdapterSet, roleOfPrompt: Engine['roleOfPrompt']): LeadConfig {
  const local = options.localModel !== undefined;
  return leadConfig(core, {
    costReport: adapters.agent?.capabilities.costReport ?? false,
    localModel: local && isAllLocal(core.localModel),
    advisorLocal: local && isLocalRole(core.localModel, roleOfPrompt?.('lead-triage') ?? 'team-lead'),
  });
}

/** In `github-actions` mode a story reads the current knowledge files, otherwise the versions of its record (AC-508). */
function knowledgeModeOf(mode: OrchestratorOptions['mode']): 'pinned' | 'current' {
  return mode === 'github-actions' ? 'current' : 'pinned';
}

/** Registers the secret values of the env, so no log or output shows them: the local server key and the build credentials (AC-804.6). */
function registerSecrets(masker: Masker, core: CoreConfig, baseEnv: Record<string, string>, platform: NodeJS.Platform): void {
  for (const name of [...core.agent.buildCredentials, core.localModel?.apiKeyEnv]) {
    if (name !== undefined) masker.register(envValue(baseEnv, name, platform));
  }
}

/** The code hosts with the global git settings of now. Nothing of a story has run yet in this process (AC-606.12). */
async function tokenHosts(hosts: readonly CodeHost[], logger: Logger): Promise<CodeHost[]> {
  const frozen = await readFrozenGitConfig();
  if (frozen.conditionalIncludes) logger.info('The global git config has an includeIf. Its settings are not used for git calls with a token, so put proxy and CA settings in the global config itself');
  return hosts.map((host) => withFrozenAuth(host, frozen));
}

/** Builds every service from the config and the adapters with constructor injection (FR-811.1, architecture section 6). */
export async function buildEngine(options: OrchestratorOptions, onFailure: () => void): Promise<Engine> {
  const core = options.config as CoreConfig;
  const checkouts = checkoutsOption(core.repositories.roots, core.modules.tracker);
  const cloneRoot = cloneRootOf(core.repositories.roots, core.workDir);
  const paths = workPaths(core.workDir, cloneRoot);
  const masker = options.masker ?? new Masker();
  const logger = makeLogger(options, masker, paths);
  const adapters = pickAdapters(options.adapters, core);
  const baseEnv = snapshotEnv(options.env ?? process.env);
  registerSecrets(masker, core, baseEnv, options.platform ?? process.platform);
  const runLog = (key: string): RunLog => new RunLog(paths.runLog(key), { clock: options.clock, masker });
  const processLog = new RunLog(paths.processLog, { clock: options.clock, masker });
  const names = new RepoNames(core.workDir, cloneRoot);
  await names.load();
  const hosts = await tokenHosts(adapters.codeHosts, logger);
  const gitGuard = new GitGuard(paths.gitStateDir, logger);
  const locator = options.locator ?? adapters.locator ?? new RepositoryLocator({ cloneRoot, mode: options.mode, clock: options.clock, logger, hosts, config: core.repositories });
  const storyRepositories = new StoryRepositories({ cloneRoot, workDir: core.workDir, mode: options.mode, hosts, catalog: core.repositories.catalog, clock: options.clock, logger });
  const sources = new RepoSources({ codeHost: (id) => hosts.find((host) => host.hostId === id), names });
  const running = new RunningUnits();
  const mutex = new KeyedMutex();
  const notifier = makeNotifier(options, core, logger, masker, adapters.notifiers);
  const built = await createServices({ options, core, adapters, paths, logger, masker, baseEnv, names, sources, running, mutex, notifier, runLog, hosts, gitGuard, boot: bootPrompts });
  const sink = new LeadFailureSink(onFailure);
  const leadCfg = makeLeadConfig(options, core, adapters, built.roleOfPrompt);
  const breakers = new BreakerBook();
  const lead: LeadRuntime = { cfg: leadCfg, advisor: makeAdvisor(options, core, adapters, built.tracked, paths, masker), processLog, mask: (text) => masker.mask(text), stopRun: (id) => void running.stop(id), beginAdvice: (key) => beginAdvice(running, key, core.modules.agent, options.clock.now().toISOString()), breakers, saveBreakers: () => writeBreakers(core.workDir, breakers.states()), recipients: recipients(core), place: { mode: core.mode, tracker: core.modules.tracker } };
  const services: ExecutorServices = { units: built.units, gates: built.gates, knowledge: built.knowledge, failures: sink, profiles: built.profiles };
  const ports: ExecutorPorts = { tracker: adapters.tracker, docs: adapters.docs, notifier, locator, storyRepositories, codeHost: (id) => hosts.find((host) => host.hostId === id), codeHostOfUrl: (url) => hostOfUrl(hosts, url) };
  const git = gitUserOf(core, options.gitUser);
  const normalizeRepository = repositoryNormalizer(core.repositories.catalog, hosts);
  const executor = new ActionExecutor(ports, services, adapters.state, runLog, options.clock, {
    workDir: core.workDir,
    mask: (text, keepEmails) => masker.mask(text, keepEmails),
    logger,
    lead,
    codeHostModules: core.codeHosts.map((host) => host.type),
    costs: built.costs,
    slots: { begin: (unit) => (running.size >= leadCfg.maxParallelRuns ? undefined : running.begin(unit)), end: (id) => {
        running.end(id);
      },
    },
    resolveRepository: (value) => normalizeRepository(value) ?? value,
    ...checkouts,
    checkoutsDir: cloneRoot,
    repoFolder: (repository) => names.folderOf(repository),
    knowledgeMode: knowledgeModeOf(options.mode),
    stopRuns: (key, part) => Promise.resolve(void running.stopStory(key, part)),
    signalOf: (id) => running.signalOf(id),
    ...(options.dryRun === true ? { dryRun: true } : {}),
    ...(options.out === undefined ? {} : { out: options.out }),
    ...(git === undefined ? {} : { gitUser: git }),
    ...(options.maxAttachmentBytes === undefined ? {} : { maxAttachmentBytes: options.maxAttachmentBytes }),
  });
  const workflow = workflowConfig(core, (url) => hosts.some((host) => host.parsePullRequestUrl(url) !== undefined), normalizeRepository);
  return { core, options, adapters, logger, masker, paths, names, sources, running, sink, breakers: lead.breakers, leadCfg, lead, workflow, executor, services, notifier, processLog, runLog, mutex, gitGuard, baseEnv, hosts, ...(built.knowledgeService === undefined ? {} : { knowledgeService: built.knowledgeService }), ...(built.roleOfPrompt === undefined ? {} : { roleOfPrompt: built.roleOfPrompt }) };
}
