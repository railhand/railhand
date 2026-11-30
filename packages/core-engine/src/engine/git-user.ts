import type { CoreConfig } from '../config/core-schema.ts';

/** The author and committer of the commits of the orchestrator. */
export interface GitUser {
  name: string;
  email: string;
}

/**
 * The git identity of the commits (AC-213.1): `user.name` and `user.email` of the config, or the option of the caller.
 * It is `undefined` when one key is missing, so git uses its own identity. The e-mail of a tracker account is never used here.
 */
export function gitUserOf(core: Pick<CoreConfig, 'user'>, option?: GitUser): GitUser | undefined {
  if (option !== undefined) return option;
  const { name, email } = core.user;
  return name !== undefined && email !== undefined ? { name, email } : undefined;
}
