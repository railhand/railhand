import { userInfo } from 'node:os';
import { join, resolve } from 'node:path';
import type { ModuleContext } from '@railhand/core-api';
import { AttentionNotifier } from './attention.ts';
import { AttentionStore } from './attention-store.ts';
import type { MarkdownConfig, ResolvedConfig } from './config.ts';
import { DocCache, type ParseFn } from './doc-cache.ts';
import type { Env } from './env.ts';
import { KeyedLock } from './files.ts';
import { ensureLayout } from './first-start.ts';
import { parseDocument } from './front-matter.ts';
import { MarkdownDocsStore } from './docs-store.ts';
import { Layout } from './layout.ts';
import { Overview } from './overview.ts';
import { MarkdownStateStore } from './state-store.ts';
import { createTracker, type MarkdownTracker } from './tracker.ts';

/** Everything that `create` builds. */
export interface Runtime {
  env: Env;
  state: MarkdownStateStore;
  docs: MarkdownDocsStore;
  /** The tracker with its port type, so a caller sees the port signatures. */
  tracker: MarkdownTracker;
  notifier: AttentionNotifier;
  overview: Overview;
}

/** Turns the config block into paths and a default owner. */
export function resolveConfig(config: MarkdownConfig, ctx: ModuleContext): ResolvedConfig {
  const block = config.markdown;
  return {
    dir: resolve(ctx.paths.expand(block.dir)),
    keyPrefix: block.keyPrefix,
    pollSeconds: block.pollSeconds,
    archiveAfterDays: block.archiveAfterDays,
    owner: block.owner ?? userInfo().username,
  };
}

/**
 * Builds the shared parts of the module and makes the folder ready (FR-1101).
 * `wrapParse` is a test seam: it can wrap the function that parses person files.
 */
export async function createRuntime(config: MarkdownConfig, ctx: ModuleContext, wrapParse?: (parse: ParseFn) => ParseFn): Promise<Runtime> {
  const resolved = resolveConfig(config, ctx);
  const layout = new Layout(resolved.dir);
  await ensureLayout(ctx, layout);
  const parse = wrapParse === undefined ? parseDocument : wrapParse(parseDocument);
  const env: Env = {
    layout,
    config: resolved,
    ctx,
    cache: new DocCache(parse),
    locks: new KeyedLock(),
    attention: new AttentionStore(join(ctx.dataDir, 'attention.json'), ctx),
    overview: { refresh: () => Promise.resolve() },
  };
  const state = new MarkdownStateStore(env);
  const overview = new Overview(env, state);
  env.overview = overview;
  return { env, state, docs: new MarkdownDocsStore(env), tracker: createTracker(env, state), notifier: new AttentionNotifier(env), overview };
}
