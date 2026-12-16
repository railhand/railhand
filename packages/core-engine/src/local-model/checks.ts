import { LOCAL_MODEL_APIS } from '@railhand/core-api';
import type { AgentCapabilities } from '@railhand/core-api';
import type { StartError } from '../plugins/types.ts';
import type { RoleModelSource } from '../prompts/roles.ts';
import { isLocalRole } from './config.ts';
import type { LocalModelConfig } from './config.ts';
import type { LocalModelProbe } from './probe.ts';
import { resolveRoleModel } from './resolve.ts';

/** The model sources of one role of the registry. */
export interface RoleModelChain {
  id: string;
  chain: readonly RoleModelSource[];
}

/** What `localModelStartErrors` reads. */
export interface LocalModelStartInput {
  config: LocalModelConfig;
  probe: LocalModelProbe;
  agentId: string;
  capabilities: AgentCapabilities;
  roles: readonly RoleModelChain[];
}

/**
 * The start errors of FR-219: the agent module must have an API that the provider offers (AC-219.1), and the model of each role
 * must be served (AC-219.2). The same text is given once.
 */
export function localModelStartErrors(input: LocalModelStartInput): StartError[] {
  const { config, probe, agentId, capabilities, roles } = input;
  const errors: StartError[] = [];
  const offered = LOCAL_MODEL_APIS[config.provider];
  if (!(capabilities.localModelApis ?? []).some((api) => offered.includes(api))) {
    errors.push({
      code: 'local-model-api',
      message: `The agent module ${agentId} cannot use a local model of provider ${config.provider}. Use claude-code (splash, anthropic-compatible) or pi (splash, openai-compatible), or remove localModel`,
    });
  }
  if (config.roles !== undefined) {
    const known = roles.map((role) => role.id).sort();
    for (const id of config.roles) {
      if (!known.includes(id)) {
        errors.push({ code: 'local-model-role', message: `Unknown role ${id} in localModel.roles. Known roles: ${known.join(', ')}` });
      }
    }
  }
  for (const role of roles) {
    if (!isLocalRole(config, role.id)) continue;
    const resolved = resolveRoleModel(role.chain, config, probe);
    if ('error' in resolved && !errors.some((error) => error.message === resolved.error.message)) errors.push(resolved.error);
  }
  return errors;
}

/** The result of a probe: the facts, or the text of the failure. */
export type ProbeOutcome = { probe: LocalModelProbe } | { error: string };

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

function usesHttpToAnotherComputer(baseUrl: string): boolean {
  const url = new URL(baseUrl);
  return url.protocol === 'http:' && !LOCAL_HOSTS.has(url.hostname);
}

/** The lines of `doctor` for the block `localModel` (AC-219.3). `failed` is true when the probe failed (exit code 1). */
export function localModelDoctorLines(config: LocalModelConfig, outcome: ProbeOutcome): { lines: string[]; failed: boolean } {
  const lines: string[] = [];
  if ('probe' in outcome) {
    const { target, defaultModel } = outcome.probe;
    const rolesPart = config.roles === undefined ? '' : `, roles ${config.roles.join(', ')}`;
    lines.push(
      `Local model: ${config.provider} at ${config.baseUrl}, model ${defaultModel ?? 'none'}, ${String(target.contextWindow)} context tokens, input ${target.inputModalities.join(', ')}${rolesPart}`,
    );
  } else {
    lines.push(`error: local model: ${outcome.error}`);
  }
  if (usesHttpToAnotherComputer(config.baseUrl)) {
    lines.push('warning: localModel.baseUrl uses http to another computer. The key and the code go over the network without TLS');
  }
  return { lines, failed: 'error' in outcome };
}
