import { readFile } from 'node:fs/promises';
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
  const ui = deps.adapters.find((entry) => entry.port === 'WebUi')?.adapter;
  if (ui === undefined) return missing('The config has a web block, but the web-ui module is not running');
  const authId = block.auth ?? 'none';
  const auth = deps.adapters.find((entry) => entry.port === 'AuthProvider' && entry.id === authId)?.adapter as AuthProvider | undefined;
  if (auth === undefined) return missing(`The login method "${authId}" is not running. Install its plugin or change web.auth`);
  const stopCalls = new AbortController();
  const settings = deps.settings === undefined ? undefined : settingsOf(deps, deps.settings, stopCalls.signal);
  const control = createControlApi(deps.orch, {
    ...(deps.moduleChecks === undefined ? {} : { moduleChecks: deps.moduleChecks }),
    ...(settings === undefined ? {} : { settings }),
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
    files: { read: (path) => readFile(path, 'utf8').catch(() => undefined) },
    stopSignal,
  });
}
