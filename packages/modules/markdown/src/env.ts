import type { ModuleContext } from '@railhand/core-api';
import type { AttentionStore } from './attention-store.ts';
import type { ResolvedConfig } from './config.ts';
import type { DocCache } from './doc-cache.ts';
import type { KeyedLock } from './files.ts';
import type { Layout } from './layout.ts';

/** What writes BOARD.md and ATTENTION.md. The adapters call it after each step. */
export interface OverviewWriter {
  refresh(): Promise<void>;
}

/** Everything that the adapters of the module share. */
export interface Env {
  layout: Layout;
  config: ResolvedConfig;
  ctx: ModuleContext;
  cache: DocCache;
  locks: KeyedLock;
  attention: AttentionStore;
  overview: OverviewWriter;
}

/** UTC time of now as ISO text. */
export function nowIso(env: Env): string {
  return env.ctx.clock.now().toISOString();
}

/** The error for an unknown story or a wrong request. The kind is `permanent`. */
export function permanent(env: Env, message: string, details?: Record<string, unknown>): Error {
  return env.ctx.error('permanent', message, details);
}
