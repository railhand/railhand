import type { CommandIo } from '@railhand/core-api';
import { hashPackageDir } from '../plugins/package-info.ts';
import type { Registry } from '../plugins/registry.ts';
import type { LoadedPlugin } from '../plugins/types.ts';

function list(label: string, values: string[]): string | undefined {
  return values.length === 0 ? undefined : `  ${label}: ${values.join(', ')}`;
}

/** The lines for one plugin: version, hash, contributions and replacements (AC-212.1). */
export function describePlugin(plugin: LoadedPlugin): string[] {
  const { manifest } = plugin;
  const provides = manifest.provides;
  const id = manifest.id === undefined ? '' : ` ${manifest.id}`;
  const lines = [
    `${plugin.packageName} ${plugin.version} (${manifest.kind}${id}, ${plugin.origin})`,
    `  sha256: ${hashPackageDir(plugin.dir)}`,
    list('adapters', provides.adapters.map((adapter) => `${adapter.port}:${adapter.id}`)),
    list('prompts', provides.prompts),
    list('roles', provides.roles),
    list('skills', provides.skills),
    list('review checks', provides.reviewChecks.map((check) => check.id)),
    list('commands', provides.commands),
    list('replaces', manifest.replaces),
  ];
  return lines.filter((line): line is string => line !== undefined);
}

/** The lines for the files of the override folders. */
export function describeOverrides(registry: Registry): string[] {
  if (registry.overrideFiles.length === 0) return [];
  return ['override files:', ...registry.overrideFiles.map((file) => `  ${file}`)];
}

/** `railhand plugin list`: each plugin with version, hash, contributions, replacements and the override files. Read only. */
export function pluginListCommand(registry: Registry, io: CommandIo): number {
  if (registry.plugins.length === 0) io.out('No plugins are installed.');
  for (const plugin of registry.plugins) {
    for (const line of describePlugin(plugin)) io.out(line);
  }
  for (const line of describeOverrides(registry)) io.out(line);
  return 0;
}
