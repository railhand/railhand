import type { ModuleProvider } from '@railhand/core-api';
import { ConfigSchema, type LibraryConfig } from './config.ts';
import { LibraryProvider } from './provider.ts';

/** The module provider of `best-practices-library` (adapter `library`, FR-1401, FR-1402). */
const provider: ModuleProvider<LibraryConfig> = {
  id: 'best-practices-library',
  configSchema: ConfigSchema,
  create(config, ctx) {
    const adapter = new LibraryProvider({ ctx, config: config.bestPracticesLibrary });
    return Promise.resolve({ adapters: [{ port: 'BestPracticesProvider', id: 'library', adapter }] });
  },
  async check(instance) {
    for (const entry of instance.adapters) {
      if (entry.adapter instanceof LibraryProvider) return entry.adapter.checkSource();
    }
    return { ok: false, message: 'The module has no library adapter' };
  },
};

export default provider;
export { ConfigSchema, LibraryBlockSchema, DEFAULT_PACK } from './config.ts';
export type { LibraryBlock, LibraryConfig } from './config.ts';
export { LibraryProvider, defaultResolvePack } from './provider.ts';
export { applyOverride, splitRules } from './rules.ts';
