import type { PortName } from '@railhand/core-api';
import type { Config } from '../config/types.ts';
import type { Registry } from './registry.ts';
import type { LoadedPlugin, StartError } from './types.ts';

/** The modules that the config selects, and the problems found while selecting. */
export interface Selection {
  modules: LoadedPlugin[];
  errors: StartError[];
}

const AUTH_PACKAGES: Record<string, string> = { oidc: '@railhand/auth-oidc', ldap: '@railhand/auth-ldap' };

/** The package that gives a login method, for the message of AC-209.1. */
export function authPackage(auth: string): string | undefined {
  return AUTH_PACKAGES[auth];
}

function byAdapter(registry: Registry, port: PortName, id: string): LoadedPlugin | undefined {
  return registry.adaptersOf(port).find((adapter) => adapter.id === id)?.plugin;
}

/** The web block, when the config has one. */
export function webBlock(config: Config): { auth?: string } | undefined {
  const web = config.web;
  return typeof web === 'object' && web !== null ? web : undefined;
}

/**
 * Which modules the config selects (FR-209): the tracker, the agent, the best-practices adapter, the
 * coverage readers, the notifiers, the extensions, the module of each code host type, the `web-ui`
 * module when there is a `web` block, and the login plugin of `web.auth`.
 */
export function selectModules(config: Config, registry: Registry): Selection {
  const modules = new Map<string, LoadedPlugin>();
  const errors: StartError[] = [];
  const add = (where: string, plugin: LoadedPlugin | undefined, id: string): void => {
    if (plugin === undefined) errors.push({ code: 'unknown-module', message: `${where} names "${id}", but no installed module or adapter has this ID` });
    else modules.set(plugin.packageName, plugin);
  };
  const named = (id: string): LoadedPlugin | undefined => {
    const plugin = registry.find(id);
    return plugin?.manifest.kind === 'module' ? plugin : undefined;
  };
  const { tracker, agent, bestPractices, coverage, notifiers, extensions } = config.modules;
  add('modules.tracker', named(tracker), tracker);
  add('modules.agent', named(agent), agent);
  if (bestPractices !== 'none') add('modules.bestPractices', byAdapter(registry, 'BestPracticesProvider', bestPractices) ?? named(bestPractices), bestPractices);
  for (const id of coverage) add('modules.coverage', named(id) ?? byAdapter(registry, 'CoverageReader', id), id);
  for (const id of notifiers) {
    if (id !== 'console') add('modules.notifiers', named(id) ?? byAdapter(registry, 'Notifier', id), id);
  }
  for (const id of extensions) add('modules.extensions', registry.find(id), id);
  config.codeHosts.forEach((host, index) => {
    add(`codeHosts[${String(index)}].type`, named(host.type), host.type);
  });
  const web = webBlock(config);
  if (web !== undefined) {
    const ui = named('web-ui');
    if (ui !== undefined) modules.set(ui.packageName, ui);
    if (web.auth !== undefined && web.auth !== 'none') {
      const login = byAdapter(registry, 'AuthProvider', web.auth);
      if (login !== undefined) modules.set(login.packageName, login);
    }
  }
  return { modules: [...modules.values()].filter((plugin) => plugin.manifest.kind === 'module'), errors };
}
