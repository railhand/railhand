import { assertKeychainSupported } from '../platform/secrets.ts';
import type { Config } from '../config/types.ts';

/**
 * Changes the full config before the modules are created (FR-811): `user.name` becomes `markdown.owner` when the block `markdown`
 * has no `owner`, so the tracker finds the own stories only (AC-302.4) and the default owner of a story is `user.name` (AC-1110.1).
 * A config without the block `markdown` gets the block `{ owner }` when `modules.tracker` is `markdown`, because the module has its own defaults. It also fails when a `*Keychain` key is used on Windows (AC-812.3).
 * It returns a new config and does not change its argument.
 */
export function prepareEngineConfig(config: Config, platform: NodeJS.Platform = process.platform): Config {
  assertKeychainSupported(config, platform);
  const name = config.user.name;
  if (name === undefined) return config;
  const missing: unknown = config.modules.tracker === 'markdown' ? {} : undefined;
  const block: unknown = config.markdown ?? missing;
  if (typeof block !== 'object' || block === null || Array.isArray(block)) return config;
  const owner = (block as Record<string, unknown>).owner;
  if (typeof owner === 'string' && owner !== '') return config;
  return { ...config, markdown: { ...(block as Record<string, unknown>), owner: name } };
}
