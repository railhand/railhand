import type { PortName, RunMode } from '@railhand/core-api';
import type { Config } from '../config/types.ts';
import type { Registry } from './registry.ts';
import { authPackage, selectModules, webBlock } from './selection.ts';
import { checkCoreApi, pluginId, type LoadedPlugin, type StartError } from './types.ts';

/** The values of a config block that a module owns: one key for each entry of `configKeys`. */
export function moduleConfigOf(config: Config, plugin: LoadedPlugin): Record<string, unknown> {
  const picked: Record<string, unknown> = {};
  for (const key of plugin.manifest.configKeys) {
    if (config[key] !== undefined) picked[key] = config[key];
  }
  return picked;
}

function providesPort(plugin: LoadedPlugin, port: PortName): boolean {
  return plugin.manifest.provides.adapters.some((adapter) => adapter.port === port);
}

function error(code: string, message: string, plugin?: LoadedPlugin): StartError {
  return plugin === undefined ? { code, message } : { code, message, package: plugin.packageName };
}

function roleChecks(config: Config, modules: LoadedPlugin[], registry: Registry): StartError[] {
  const errors: StartError[] = [];
  const need = (id: string, port: PortName, what: string): void => {
    const plugin = registry.find(id);
    if (plugin?.manifest.kind === 'module' && !providesPort(plugin, port)) {
      errors.push(error('wrong-port', `modules.${what} is "${id}", but this module has no ${port} adapter`, plugin));
    }
  };
  need(config.modules.tracker, 'IssueTracker', 'tracker');
  need(config.modules.agent, 'AgentRunner', 'agent');
  for (const [port, name] of [['AgentRunner', 'agent module'], ['IssueTracker', 'tracker setup']] as const) {
    const names = modules.filter((plugin) => providesPort(plugin, port)).map((plugin) => plugin.packageName);
    if (names.length > 1) errors.push(error('too-many', `A run uses exactly one ${name}, but the config selects ${String(names.length)}: ${names.join(', ')}`));
  }
  return errors;
}

function moduleChecks(config: Config, modules: LoadedPlugin[], mode: RunMode): StartError[] {
  const errors: StartError[] = [];
  const allowed = config.modules.allowed;
  for (const plugin of modules) {
    const id = pluginId(plugin);
    if (!plugin.manifest.modes.includes(mode)) {
      errors.push(error('wrong-mode', `Module ${id} does not support the mode ${mode} (it supports ${plugin.manifest.modes.join(', ')})`, plugin));
    }
    if (allowed !== undefined && !allowed.includes(id)) {
      errors.push(error('not-allowed', `Module ${id} is not in modules.allowed (${allowed.join(', ')})`, plugin));
    }
    const missing = plugin.manifest.configKeys.filter((key) => config[key] === undefined);
    if (missing.length > 0 && plugin.provider !== undefined && !plugin.provider.configSchema.safeParse(moduleConfigOf(config, plugin)).success) {
      errors.push(error('missing-block', `Module ${id} needs the config block ${missing.map((key) => `"${key}"`).join(', ')}, which has required keys`, plugin));
    }
  }
  return errors;
}

function webChecks(config: Config, registry: Registry): StartError[] {
  const web = webBlock(config);
  if (web === undefined) return [];
  const errors: StartError[] = [];
  if (registry.find('web-ui')?.manifest.kind !== 'module') {
    errors.push(error('web-without-module', 'The config has a web block, but the web-ui module is not installed (package @railhand/web-ui)'));
  }
  const auth = web.auth ?? 'none';
  if (!registry.adaptersOf('AuthProvider').some((adapter) => adapter.id === auth)) {
    const pack = authPackage(auth);
    const hint = pack === undefined ? 'No installed plugin provides it' : `Install the package ${pack} with railhand plugin add`;
    errors.push(error('auth-without-plugin', `web.auth is "${auth}", but its plugin is not installed. ${hint}`));
  }
  return errors;
}

/**
 * The start checks of AC-209.1. They are pure: they read the config and the registry and return one
 * error for each problem. `user.name` is also required in the mode `local` (core config table).
 */
export function startChecks(config: Config, registry: Registry, mode: RunMode): StartError[] {
  const selection = selectModules(config, registry);
  const errors = [...selection.errors];
  for (const plugin of registry.plugins) {
    const mismatch = checkCoreApi(plugin);
    if (mismatch !== undefined) errors.push(mismatch);
  }
  errors.push(...moduleChecks(config, selection.modules, mode), ...roleChecks(config, selection.modules, registry), ...webChecks(config, registry));
  if (mode === 'local' && config.user.name === undefined) errors.push(error('user-name', 'user.name is required in the mode local'));
  return errors;
}
