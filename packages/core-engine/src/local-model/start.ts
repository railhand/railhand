import { isOrchError } from '@railhand/core-api';
import type { AdapterInstance, AgentRunner, PromptStore } from '@railhand/core-api';
import type { Config } from '../config/types.ts';
import { envValue } from '../platform/exec-resolve.ts';
import type { Masker } from '../log/mask.ts';
import type { StartError } from '../plugins/types.ts';
import type { Registry } from '../plugins/registry.ts';
import { registrySources } from '../prompts/sources.ts';
import { FilePromptStore } from '../prompts/store.ts';
import { roleModelChain } from '../prompts/roles.ts';
import { localModelStartErrors } from './checks.ts';
import type { ProbeOutcome, RoleModelChain } from './checks.ts';
import type { LocalModelConfig } from './config.ts';
import { probeLocalModel } from './probe.ts';

/** What `startLocalModel` needs. */
export interface LocalModelStartInput {
  config: Config;
  registry: Registry;
  /** The adapters of the started modules. The agent runner gives the capabilities for AC-219.1. */
  adapters: readonly AdapterInstance[];
  env: Record<string, string | undefined>;
  /** Shared masker so the local model API key is hidden in every log line and output (AC-218.7). */
  masker?: Masker;
  platform?: NodeJS.Platform;
  /** Replaces the prompt store that is read for the role models (test seam). */
  promptStore?: PromptStore;
  signal?: AbortSignal;
  timeoutMs?: number;
}

/** The result of steps 4 and 5 of AC-218.1. */
export interface LocalModelStart {
  block: LocalModelConfig;
  outcome: ProbeOutcome;
  /** The start errors of FR-219. Empty when the probe failed, because then `outcome` holds the error. */
  errors: StartError[];
}

/** The agent runner of the module `agentId`, or the first one. It does not need the other adapters (`doctor` has no tracker). */
export function agentOf(adapters: readonly AdapterInstance[], agentId: string): AgentRunner | undefined {
  const agents = adapters.filter((entry) => entry.port === 'AgentRunner');
  return (agents.find((entry) => entry.id === agentId) ?? agents[0])?.adapter;
}

async function roleChains(input: LocalModelStartInput): Promise<RoleModelChain[]> {
  const { config, registry } = input;
  const store = input.promptStore ?? (await FilePromptStore.load(registrySources(registry, { prompts: config.prompts, skills: config.skills })));
  return registry.ids('role').flatMap((id) => {
    try {
      return [{ id, chain: roleModelChain(store.role(id), config.roles[id], config.agent) }];
    } catch {
      // A role that cannot be read is a problem of the prompt check at the start of the orchestrator, not of the local model.
      return [];
    }
  });
}

/**
 * Probes the local server (step 4 of AC-218.1) and checks the agent module and the model of each role (step 5).
 * Returns `undefined` when the config has no `localModel`. A failed probe is in `outcome`, not thrown.
 */
export async function startLocalModel(input: LocalModelStartInput): Promise<LocalModelStart | undefined> {
  const block = input.config.localModel;
  if (block === undefined) return undefined;
  const apiKey = block.apiKeyEnv === undefined ? undefined : envValue(input.env, block.apiKeyEnv, input.platform ?? process.platform);
  input.masker?.register(apiKey);
  let outcome: ProbeOutcome;
  try {
    const probe = await probeLocalModel(block, {
      signal: input.signal ?? new AbortController().signal,
      ...(apiKey === undefined ? {} : { apiKey }),
      ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
    });
    outcome = { probe };
  } catch (error) {
    if (!isOrchError(error)) throw error;
    return { block, outcome: { error: error.message }, errors: [] };
  }
  const agent = agentOf(input.adapters, input.config.modules.agent);
  if (agent === undefined) return { block, outcome, errors: [] };
  const errors = localModelStartErrors({ config: block, probe: outcome.probe, agentId: input.config.modules.agent, capabilities: agent.capabilities, roles: await roleChains(input) });
  return { block, outcome, errors };
}
