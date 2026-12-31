import type { AdapterInstance, AgentRunner, CommandIo, Role } from '@railhand/core-api';
import type { Config } from '../config/types.ts';
import { isLocalRole } from '../local-model/config.ts';
import type { LocalModelProbe } from '../local-model/probe.ts';
import { agentOf, type LocalModelStart } from '../local-model/start.ts';
import type { Registry } from '../plugins/registry.ts';
import { registrySources } from '../prompts/sources.ts';
import { FilePromptStore } from '../prompts/store.ts';
import { passedEffort, passedModel } from '../runs/launch.ts';
import { effectiveRole } from '../runs/prepare.ts';

/** What `printRoles` reads. */
export interface DoctorRoles {
  config: Config;
  registry: Registry;
  /** The adapters of the started modules. Without an agent runner among them nothing is printed. */
  adapters: readonly AdapterInstance[];
  /** The probe of the local server, when the config has `localModel`. */
  localModel: LocalModelStart | undefined;
}

/** The model of a role, or `unknown` for a local role when the server gave no model for it (AC-219.2). */
function modelText(file: Role, input: DoctorRoles, agent: AgentRunner): string {
  const { config, localModel } = input;
  const probe: LocalModelProbe | undefined = localModel !== undefined && 'probe' in localModel.outcome ? localModel.outcome.probe : undefined;
  if (isLocalRole(config.localModel, file.id) && probe === undefined) return 'unknown';
  try {
    return passedModel(agent.capabilities, effectiveRole(file, config, probe)) ?? 'default';
  } catch {
    // The check of the local model has already printed why this role has no model.
    return 'unknown';
  }
}

/**
 * Prints for each role the model and the effort that a run passes to the agent module (AC-212.4, D-63):
 * `roles.<id>`, then the role file, then `agent.*`. `default` means that no value is passed.
 */
export async function printRoles(input: DoctorRoles, io: CommandIo): Promise<void> {
  const { config, registry } = input;
  const agent = agentOf(input.adapters, config.modules.agent);
  if (agent === undefined) return;
  const store = await FilePromptStore.load(registrySources(registry, { prompts: config.prompts, skills: config.skills }));
  const roles = store.roleIds().map((id) => store.role(id));
  if (roles.length === 0) return;
  io.out('Roles (model, effort):');
  for (const file of roles) {
    // Without a probe this is the role without the local model, which changes no effort.
    const effort = passedEffort(agent.capabilities, effectiveRole(file, config, undefined)) ?? 'default';
    io.out(`  ${file.id}: model ${modelText(file, input, agent)}, effort ${effort}`);
  }
}
