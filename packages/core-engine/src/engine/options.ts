import type { AdapterInstance, Clock, LeadAdvisor, PromptStore, RepoLocator, RunMode } from '@railhand/core-api';
import type { Config } from '../config/types.ts';
import type { LocalModelProbe } from '../local-model/probe.ts';
import type { Logger } from '../log/logger.ts';
import type { Masker } from '../log/mask.ts';
import type { OutputStream } from '../notify/console.ts';
import type { Registry } from '../plugins/registry.ts';
import type { GateService, KnowledgeStep, ProfileService, UnitService } from './services.ts';

/** The options of `createOrchestrator` (FR-811.1). The service overrides are the seams of the tests. */
export interface OrchestratorOptions {
  /** The full config (core keys and module blocks). `user.name` should already be copied to `markdown.owner` (`prepareEngineConfig`). */
  config: Config;
  registry: Registry;
  clock: Clock;
  mode: RunMode;
  /** The adapters of the started modules (`startModules(...).live`, all `instance.adapters`). */
  adapters: readonly AdapterInstance[];
  logger?: Logger;
  masker?: Masker;
  /** The environment for the sandbox and the secrets. Default: a copy of `process.env`. */
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  /** Print each action as one JSON line and write nothing (AC-301.3). */
  dryRun?: boolean;
  /** The command only reads, so the skills are not copied into the work folder (AC-802.4). A dry run does not copy them either. */
  readOnly?: boolean;
  /**
   * The folder for the skill copies, the `git` and `gh` wrappers and the run logs of the units. Default: the work folder.
   * `best-practices update` gives a temporary folder, so it changes nothing that a running `serve` uses (AC-510.4).
   */
  unitDataDir?: string;
  /** Where the dry run prints. Default `process.stdout`. */
  out?: (line: string) => void;
  /** Where the console notifier writes. Default `process.stdout`. */
  stdout?: OutputStream;
  /** Replaces a service. Without `units` the prompts are loaded and checked and a `UnitRunner` is made. */
  services?: { units?: UnitService; gates?: GateService; knowledge?: KnowledgeStep; profiles?: ProfileService };
  advisor?: LeadAdvisor;
  promptStore?: PromptStore;
  locator?: RepoLocator;
  gitUser?: { name: string; email: string };
  maxAttachmentBytes?: number;
  /** What the probe of the local server found. Set while the config has `localModel` (FR-608). */
  localModel?: LocalModelProbe;
}
