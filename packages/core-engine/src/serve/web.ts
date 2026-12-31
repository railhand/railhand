import { OrchError } from '@railhand/core-api';
import type { AdapterInstance, AuthProvider, ControlApi, SettingsControl, WebUi } from '@railhand/core-api';
import type { Config, LoadedConfig } from '../config/types.ts';
import { createControlApi } from '../engine/control.ts';
import type { ModuleCheckInfo } from '../engine/control.ts';
import type { Orchestrator } from '../engine/orchestrator.ts';
import type { Logger } from '../log/logger.ts';
import { RunLog } from '../log/run-log.ts';
import { webBlock } from '../plugins/selection.ts';
import type { PreparedStart } from '../plugins/start.ts';
import type { LiveModule } from '../plugins/start-modules.ts';
import { createSettingsAudit, createSettingsHost } from '../settings/host.ts';
import { nodeSettingsFiles } from '../settings/save.ts';
import { collectSettings } from '../settings/registry.ts';
import type { WebHook } from './loop.ts';

/** What the web hook needs from the logger. */
type WebLogger = Pick<Logger, 'info' | 'warn'>;

/** What `createWebHook` needs. */
export interface WebHookDeps {
  ui: WebUi;
  auth: AuthProvider;
  control: ControlApi;
  logger: WebLogger;
}

/**
 * The start and stop of the web page for `serve` (AC-813.2). `start` gives `WebUi.start` the control API and the login method,
 * `stop` calls `WebUi.stop` once, and only after a start.
 */
export function createWebHook(deps: WebHookDeps): WebHook {
  let running = false;
  return {
    async start() {
      const { url } = await deps.ui.start(deps.control, deps.auth);
      running = true;
      deps.logger.info(`The web page runs at ${url}`, { url, auth: deps.auth.id });
    },
    async stop() {
      if (!running) return;
      running = false;
      await deps.ui.stop();
    },
  };
}

/** What `webHookOf` needs to build the settings part of the control API (FR-214). */
export interface WebSettingsStart {
  /** The live modules. Their `settings` are collected when the page is built (AC-214.1). */
  live: readonly LiveModule[];
  loaded: LoadedConfig;
  recheck: PreparedStart['recheck'];
}

/** What `webHookOf` needs. */
export interface WebHookOf {
  config: Config;
  /** The live adapters of the started modules. */
  adapters: readonly AdapterInstance[];
  orch: Orchestrator;
  logger: WebLogger;
  /** The results of the module checks, for the status of the page. */
  moduleChecks?: readonly ModuleCheckInfo[];
  /** Without it the control API has no settings part. */
  settings?: WebSettingsStart;
  /** Setup mode (FR-815): the control API refuses every change. */
  setupMode?: boolean;
}

/**
 * The live `WebUi` and the live login method of `web.auth` (`none` from `web-ui`, `oidc` or `ldap` from their plugins),
 * or the plain reason why one of them is not running.
 */
export function liveWebOf(block: { auth?: string }, adapters: readonly AdapterInstance[]): { ui: WebUi; auth: AuthProvider } | { problem: string } {
  const ui = adapters.find((entry) => entry.port === 'WebUi')?.adapter;
  if (ui === undefined) return { problem: 'The config has a web block, but the web-ui module is not running' };
  const authId = block.auth ?? 'none';
  const auth = adapters.find((entry) => entry.port === 'AuthProvider' && entry.id === authId)?.adapter as AuthProvider | undefined;
  // The start checks already refuse a missing plugin, so the usual reason is a plugin without its config block.
  if (auth === undefined) return { problem: `The login method "${authId}" is not running. Check that its plugin is installed and that the config has the block of the plugin, or change web.auth` };
  return { ui, auth };
}

function missing(message: string): WebHook {
  return {
    start: () => Promise.reject(new OrchError('permanent', message, { system: 'web' })),
    stop: () => Promise.resolve(),
  };
}

/**
 * Makes the web hook of `serve`, or `undefined` when the config has no `web` block. The login method is the live `AuthProvider`
 * adapter whose ID is `web.auth` (`none` from `web-ui`, `oidc` or `ldap` from their plugins). When the module or the login method
 * is not live, the hook fails at `start` with a plain message, and `serve` goes on without the page.
 */
export function webHookOf(deps: WebHookOf): WebHook | undefined {
  const block = webBlock(deps.config);
  if (block === undefined) return undefined;
  const live = liveWebOf(block, deps.adapters);
  if ('problem' in live) return missing(live.problem);
  const { ui, auth } = live;
  const stopCalls = new AbortController();
  const settings = deps.settings === undefined ? undefined : settingsOf(deps, deps.settings, stopCalls.signal);
  const control = createControlApi(deps.orch, {
    ...(deps.moduleChecks === undefined ? {} : { moduleChecks: deps.moduleChecks }),
    ...(settings === undefined ? {} : { settings }),
    ...(deps.setupMode === true ? { setupMode: true } : {}),
  });
  const hook = createWebHook({ ui, auth, control, logger: deps.logger });
  return {
    start: () => hook.start(),
    async stop() {
      stopCalls.abort();
      await hook.stop();
    },
  };
}

/**
 * Collects the sections of the live modules and makes the settings host (AC-214.1). A wrong section stops the start with exit code 2.
 * The signal of a running provider call is aborted when `stopCalls` aborts, which happens when the page stops.
 */
function settingsOf(deps: WebHookOf, start: WebSettingsStart, stopSignal: AbortSignal): SettingsControl {
  const collected = collectSettings(start.live);
  if (collected.errors.length > 0) {
    throw new OrchError('permanent', collected.errors.map((error) => error.message).join('\n'), { system: 'settings', details: { exitCode: 2 } });
  }
  const { options, masker, paths } = deps.orch.engine;
  const log = new RunLog(paths.processLog, { clock: options.clock, masker });
  return createSettingsHost({
    sections: collected.sections,
    loaded: start.loaded,
    recheck: start.recheck,
    mode: options.mode,
    clock: options.clock,
    masker,
    audit: createSettingsAudit({ log, onError: (message) => { deps.logger.warn(message); } }),
    files: nodeSettingsFiles,
    stopSignal,
  });
}
