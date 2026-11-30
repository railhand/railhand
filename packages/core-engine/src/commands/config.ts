import type { CommandIo } from '@railhand/core-api';
import { z } from 'zod';
import { expandPathValues } from '../config/paths.ts';
import { describeLines, formatValue } from '../config/sources.ts';
import type { ValueLine } from '../config/types.ts';
import type { PreparedStart } from '../plugins/start.ts';
import { selectModules } from '../plugins/selection.ts';
import { moduleConfigOf } from '../plugins/start-checks.ts';

/** `railhand config schema`: the JSON Schema of the merged config of the installed modules (AC-206.1). */
export function configSchemaCommand(prepared: PreparedStart, io: CommandIo): number {
  const schema = z.toJSONSchema(prepared.loaded.schema, { io: 'input', unrepresentable: 'any' });
  io.out(JSON.stringify(schema, null, 2));
  return 0;
}

/** The lines of the config, with the defaults of the blocks of the selected modules (AC-206.2). */
export function effectiveLines(prepared: PreparedStart, platform: NodeJS.Platform, home: string): ValueLine[] {
  const { config, lines, sources } = prepared.loaded;
  let result = [...lines];
  for (const plugin of selectModules(config, prepared.registry).modules) {
    const parsed = plugin.provider?.configSchema.safeParse(moduleConfigOf(config, plugin));
    if (parsed?.success !== true) continue;
    const data = structuredClone(parsed.data) as Record<string, unknown>;
    expandPathValues(data, [], platform, home);
    for (const key of plugin.manifest.configKeys) {
      result = result.filter((line) => line.path !== key && !line.path.startsWith(`${key}.`) && !line.path.startsWith(`${key}[`));
      result.push(...describeLines({ [key]: data[key] }, sources));
    }
  }
  return result;
}

/**
 * `railhand config show`: the merged config, one line per value, with its source.
 * A secret is only the name of a variable or of a keychain entry, so the lines never hold a secret value.
 */
export function configShowCommand(prepared: PreparedStart, io: CommandIo, platform: NodeJS.Platform, home: string): number {
  for (const line of effectiveLines(prepared, platform, home)) {
    io.out(`${line.path}: ${formatValue(line.value)}  # ${line.source}`);
  }
  return 0;
}

/** `railhand config <show|schema>`. Exit code 2 for a wrong sub-command. */
export function configCommand(args: string[], prepared: PreparedStart, io: CommandIo, platform: NodeJS.Platform, home: string): number {
  if (args[0] === 'show') return configShowCommand(prepared, io, platform, home);
  if (args[0] === 'schema') return configSchemaCommand(prepared, io);
  io.err('Usage: railhand config <show | schema>');
  return 2;
}
