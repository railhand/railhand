import type { CodeHost, RepoRef } from '@railhand/core-api';
import { withFrozenConfig } from '../platform/git-config.ts';
import type { FrozenGitConfig } from '../platform/git-config.ts';

/**
 * The same code host, but its `gitAuthEnv` also has the copy of the global git settings of the engine start, so every git call
 * with a token uses the copy (AC-606.12). All other members go to the host unchanged.
 */
export function withFrozenAuth(host: CodeHost, frozen: FrozenGitConfig): CodeHost {
  return new Proxy(host, {
    get(target, property) {
      if (property === 'gitAuthEnv') return async (repo: RepoRef) => withFrozenConfig(await target.gitAuthEnv(repo), frozen);
      const value: unknown = Reflect.get(target, property, target);
      // A method of a class needs the host as `this`, not the proxy.
      return typeof value === 'function' ? (value.bind(target) as unknown) : value;
    },
  });
}
