import { OrchError } from '@railhand/core-api';
import type { AdapterInstance, AgentRunner, BestPracticesProvider, CodeHost, CoverageReader, DocsStore, IssueTracker, LeadAdvisor, Notifier, RepoLocator, StateStore } from '@railhand/core-api';
import type { CoreConfig } from '../config/core-schema.ts';

/** The live adapters that the composition root uses, chosen from all adapters of the started modules (FR-211). */
export interface AdapterSet {
  tracker: IssueTracker;
  state: StateStore;
  docs: DocsStore;
  codeHosts: CodeHost[];
  /** Absent when no agent module is live (for example in a test with its own `UnitService`). */
  agent?: AgentRunner;
  /** The notifiers of `modules.notifiers`, in config order. `console` is added by the engine. */
  notifiers: Notifier[];
  coverage: CoverageReader[];
  bestPractices?: BestPracticesProvider;
  advisors: LeadAdvisor[];
  locator?: RepoLocator;
}

interface Entry<T> {
  id: string;
  adapter: T;
}

type Port = AdapterInstance['port'];

function ofPort<T>(adapters: readonly AdapterInstance[], port: Port): Entry<T>[] {
  return adapters.filter((entry) => entry.port === port).map((entry) => ({ id: entry.id, adapter: entry.adapter as T }));
}

function choose<T>(found: readonly Entry<T>[], port: Port, id: string): T {
  const chosen = found.find((entry) => entry.id === id) ?? found[0];
  if (chosen === undefined) throw new OrchError('permanent', `No ${port} adapter is available (config: ${id})`, { system: 'engine' });
  return chosen.adapter;
}

function byOrder<T>(adapters: readonly AdapterInstance[], port: Port, ids: readonly string[]): T[] {
  return ids.flatMap((id) => ofPort<T>(adapters, port).filter((entry) => entry.id === id).map((entry) => entry.adapter));
}

/**
 * The coverage readers (`modules.coverage`). A name can be an adapter ID (`jacoco`) or a module ID (`coverage-jacoco`, the default),
 * and `selectModules` accepts both. Readers that an adapter ID names come first, in config order. The other live readers
 * follow, because their module was selected by its module ID.
 */
function coverageReaders(adapters: readonly AdapterInstance[], ids: readonly string[]): CoverageReader[] {
  const named = byOrder<CoverageReader>(adapters, 'CoverageReader', ids);
  const others = ofPort<CoverageReader>(adapters, 'CoverageReader').map((entry) => entry.adapter);
  return [...named, ...others.filter((reader) => !named.includes(reader))];
}

/** The notifier that each tracker setup adds when the config does not list it (AC-1108.2, AC-1805.2). */
const TRACKER_NOTIFIERS: Readonly<Record<string, string>> = { markdown: 'markdown-attention', atlassian: 'jira-mention' };

/** The notifier IDs of `modules.notifiers`, then the one of the tracker (`markdown-attention` for `markdown`, `jira-mention` for `atlassian`). `console` is not in the list. */
export function notifierIds(modules: Pick<CoreConfig['modules'], 'tracker' | 'notifiers'>): string[] {
  const ids = [...modules.notifiers];
  const added = TRACKER_NOTIFIERS[modules.tracker];
  if (added !== undefined && !ids.includes(added)) ids.push(added);
  return ids;
}

/**
 * Picks the adapters by the config: the tracker setup (`modules.tracker`), the agent (`modules.agent`), the notifiers in the
 * order of `modules.notifiers` (plus the notifier of the tracker, AC-1108.2 and AC-1805.2), the coverage readers in the order of `modules.coverage`, and the best practices provider.
 */
export function pickAdapters(adapters: readonly AdapterInstance[], config: Pick<CoreConfig, 'modules'>): AdapterSet {
  const { modules } = config;
  const agents = ofPort<AgentRunner>(adapters, 'AgentRunner');
  const agent = (agents.find((entry) => entry.id === modules.agent) ?? agents[0])?.adapter;
  const provider = ofPort<BestPracticesProvider>(adapters, 'BestPracticesProvider').find((entry) => entry.id === modules.bestPractices)?.adapter;
  const locator = ofPort<RepoLocator>(adapters, 'RepoLocator')[0]?.adapter;
  return {
    tracker: choose(ofPort<IssueTracker>(adapters, 'IssueTracker'), 'IssueTracker', modules.tracker),
    state: choose(ofPort<StateStore>(adapters, 'StateStore'), 'StateStore', modules.tracker),
    docs: choose(ofPort<DocsStore>(adapters, 'DocsStore'), 'DocsStore', modules.tracker),
    codeHosts: ofPort<CodeHost>(adapters, 'CodeHost').map((entry) => entry.adapter),
    ...(agent === undefined ? {} : { agent }),
    notifiers: byOrder<Notifier>(adapters, 'Notifier', notifierIds(modules)),
    coverage: coverageReaders(adapters, modules.coverage),
    ...(provider === undefined ? {} : { bestPractices: provider }),
    advisors: ofPort<LeadAdvisor>(adapters, 'LeadAdvisor').map((entry) => entry.adapter),
    ...(locator === undefined ? {} : { locator }),
  };
}
