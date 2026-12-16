import type { StartError } from '../plugins/types.ts';
import { DEFAULT_WORD } from '../prompts/roles.ts';
import type { RoleModelSource } from '../prompts/roles.ts';
import type { LocalModelConfig } from './config.ts';
import { notServedText } from './probe.ts';
import type { LocalModelProbe } from './probe.ts';

/** The source key that the text uses for the model that the server names first. */
export const SERVER_DEFAULT_KEY = 'the first model of the server';

/** The model of a role with a local model and the key that it comes from. */
export interface RoleModel {
  model: string;
  key: string;
}

/**
 * The model of one role (AC-219.2): the first value of `chain` (items 1 to 3, skipping `agent.model` in mixed mode when `localModel.roles` is set),
 * then `localModel.model` (item 4), then the default model of the probe (item 5) that is not empty and not the word `default`.
 * The result must be a served model.
 */
export function resolveRoleModel(chain: readonly RoleModelSource[], config: LocalModelConfig, probe: LocalModelProbe): RoleModel | { error: StartError } {
  const effective = config.roles === undefined ? chain : chain.filter((source) => source.key !== 'agent.model');
  const sources: RoleModelSource[] = [
    ...effective,
    { value: config.model ?? '', key: 'localModel.model' },
    { value: probe.defaultModel ?? '', key: SERVER_DEFAULT_KEY },
  ];
  const found = sources.find((source) => source.value !== '' && source.value !== DEFAULT_WORD);
  if (found === undefined) {
    return { error: { code: 'local-model-model', message: `No model is set for this role and the server at ${config.baseUrl} gave no default model` } };
  }
  if (!probe.servedModels.includes(found.value)) {
    return { error: { code: 'local-model-model', message: notServedText(found.value, found.key, config.baseUrl, probe.servedModels) } };
  }
  return { model: found.value, key: found.key };
}
