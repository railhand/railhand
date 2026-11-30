import type { SettingsProvider } from '@railhand/core-api';
import { SHARED_CORE_KEYS } from '../config/core-schema.ts';
import type { LiveModule } from '../plugins/start-modules.ts';
import type { StartError } from '../plugins/types.ts';
import { pluginId } from '../plugins/types.ts';

/** One section of the page "Settings" with the module that gave it. */
export interface RegisteredSection {
  moduleId: string;
  provider: SettingsProvider;
  /** The `configKeys` of the module. A copy of these blocks goes to the provider (D-34). */
  configKeys: string[];
}

/** What `collectSettings` gives back. A wrong section is an error and is not in `sections`. */
export interface CollectedSettings {
  sections: RegisteredSection[];
  errors: StartError[];
}

const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

function idProblem(moduleId: string, id: string): string | undefined {
  const prefix = `${moduleId}.`;
  if (id.startsWith(prefix) && NAME.test(id.slice(prefix.length))) return undefined;
  return `the ID must be "${moduleId}." and a name of lower case letters, digits and "-" (at most 63 characters)`;
}

function actionProblem(provider: SettingsProvider): string | undefined {
  const seen = new Set<string>();
  for (const action of provider.actions) {
    if (seen.has(action.id)) return `the action "${action.id}" is declared twice`;
    seen.add(action.id);
  }
  return undefined;
}

function patternProblem(pattern: string, configKeys: readonly string[]): string | undefined {
  const parts = pattern.split('.');
  if (parts.some((part) => part === '')) return `the path "${pattern}" has an empty segment`;
  const top = parts[0] ?? '';
  if (SHARED_CORE_KEYS.includes(top)) return `the path "${pattern}" starts with the shared core key "${top}", which only the core checks`;
  if (!configKeys.includes(top)) return `the path "${pattern}" does not start with a config key of the module (${configKeys.join(', ')})`;
  return undefined;
}

function pathsProblem(provider: SettingsProvider, configKeys: readonly string[]): string | undefined {
  if (provider.configPaths.length === 0) return 'it names no config path';
  for (const pattern of provider.configPaths) {
    const problem = patternProblem(pattern, configKeys);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/**
 * Collects the settings sections of the live modules and checks them (AC-214.1). A module without `settings` adds nothing.
 * Each wrong section gives one error that names the module, and the other sections are kept.
 */
export function collectSettings(live: readonly LiveModule[]): CollectedSettings {
  const result: CollectedSettings = { sections: [], errors: [] };
  const seen = new Set<string>();
  for (const { plugin, instance } of live) {
    const moduleId = pluginId(plugin);
    for (const provider of instance.settings ?? []) {
      const problem = seen.has(provider.id) ? 'another section has the same ID' : (idProblem(moduleId, provider.id) ?? actionProblem(provider) ?? pathsProblem(provider, plugin.manifest.configKeys));
      if (problem !== undefined) {
        result.errors.push({ code: 'settings', package: plugin.packageName, message: `Module ${moduleId}: the settings section "${provider.id}" is wrong: ${problem}` });
        continue;
      }
      seen.add(provider.id);
      result.sections.push({ moduleId, provider, configKeys: [...plugin.manifest.configKeys] });
    }
  }
  return result;
}
