import { DEFAULT_WORD } from './roles.ts';
import type { RoleOverride } from './roles.ts';
import type { FilePromptStore } from './store.ts';

/** What the check of the effort reads from the config: `agent.effort` and the `roles` block. */
export interface EffortConfig {
  agent: { effort: string };
  roles: Readonly<Record<string, RoleOverride>>;
}

/** True for a value that names a level. An empty text and the word `default` pass no effort. */
function isLevel(value: string): boolean {
  return value !== '' && value !== DEFAULT_WORD;
}

function problem(value: string, where: string, levels: readonly string[] | undefined): string | undefined {
  if (levels === undefined) return `${where} sets the effort "${value}", but the agent module does not support effort. Remove it or use the word ${DEFAULT_WORD}`;
  return levels.includes(value) ? undefined : `${where} has the effort "${value}", which the agent module does not know. It knows: ${levels.join(', ')}`;
}

/**
 * The start check of the effort (AC-604.6). The effective effort of each role must be a level of the agent module, and an agent module
 * without levels refuses the effort of a role. `agent.effort` is only a default: an agent module without levels ignores it.
 */
export function checkEffort(store: FilePromptStore, config: EffortConfig, levels: readonly string[] | undefined): string[] {
  const errors: string[] = [];
  const add = (message: string | undefined): void => {
    if (message !== undefined) errors.push(message);
  };
  if (levels !== undefined && isLevel(config.agent.effort)) add(problem(config.agent.effort, 'agent.effort', levels));
  for (const id of store.roleIds()) {
    const fromConfig = config.roles[id]?.effort ?? '';
    const [value, where] = fromConfig === '' ? [store.role(id).effort ?? '', `The role file roles/${id}.md`] : [fromConfig, `roles.${id}.effort`];
    if (isLevel(value)) add(problem(value, where, levels));
  }
  return errors;
}
