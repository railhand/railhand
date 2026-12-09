import { existsSync, readFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { AuthUser, SettingsControl, SettingsInput, SettingsProvider, SettingsView } from '@railhand/core-api';
import { fixedClock, tempDir } from '@railhand/core-testkit';
import type { FixedClock } from '@railhand/core-testkit';
import { z } from 'zod';
import { loadConfig } from '../../src/config/load.ts';
import { nodeFileReader } from '../../src/config/node-files.ts';
import type { ConfigError, LoadConfigInput, LoadedConfig, Result } from '../../src/config/types.ts';
import { Masker } from '../../src/log/mask.ts';
import { recheckOf } from '../../src/plugins/start.ts';
import { createSettingsHost } from '../../src/settings/host.ts';
import type { SettingsAuditEvent, SettingsHostDeps } from '../../src/settings/host.ts';
import type { RegisteredSection } from '../../src/settings/registry.ts';
import { nodeSettingsFiles } from '../../src/settings/save.ts';

export const USER: AuthUser = { id: 'u-1', name: 'Una User', groups: [] };

const stateMap = z.record(z.string(), z.string());
const flow = z.strictObject({ story: stateMap.optional(), subTask: stateMap.optional() });

/** The blocks that the fake modules own: `example` has numbers and a map, `jira` has workflow maps. */
export const BLOCKS: Record<string, z.ZodType> = {
  example: z.strictObject({
    limits: z.number().optional(),
    max: z.number().optional(),
    min: z.number().optional(),
    map: z.record(z.string(), z.number()).optional(),
    items: z.record(z.string(), z.strictObject({ limit: z.number().optional() })).optional(),
  }),
  jira: z.strictObject({ workflow: flow.optional(), projects: z.record(z.string(), z.strictObject({ workflow: flow.optional() })).optional() }),
};

/** The view that a fake provider gives when a test does not set one. */
export function emptyView(sectionId: string): SettingsView {
  return { format: 1, sectionId, elements: [], messages: [] };
}

/** A provider with call counters. A test replaces the members that it needs. */
export interface FakeProvider extends SettingsProvider {
  calls: { open: number; run: number; changes: number };
  inputs: SettingsInput[];
  signals: AbortSignal[];
}

export function fakeProvider(id: string, over: Partial<SettingsProvider> = {}): FakeProvider {
  const provider: FakeProvider = {
    id,
    title: `Title of ${id}`,
    configPaths: ['example.limits'],
    actions: [{ id: 'load', label: 'Load', effect: { kind: 'none' }, discardsDraft: false }],
    changesEffect: { kind: 'none' },
    calls: { open: 0, run: 0, changes: 0 },
    inputs: [],
    signals: [],
    open(input, signal) {
      provider.calls.open += 1;
      provider.inputs.push(input);
      provider.signals.push(signal);
      return Promise.resolve(emptyView(id));
    },
    run(_action, input, signal) {
      provider.calls.run += 1;
      provider.inputs.push(input);
      provider.signals.push(signal);
      return Promise.resolve(emptyView(id));
    },
    changes(input, signal) {
      provider.calls.changes += 1;
      provider.inputs.push(input);
      provider.signals.push(signal);
      return Promise.resolve({ changes: [], messages: [] });
    },
    ...over,
  };
  return provider;
}

export function section(provider: SettingsProvider, configKeys: string[] = ['example', 'jira']): RegisteredSection {
  return { moduleId: provider.id.split('.')[0] ?? 'example', provider, configKeys };
}

/** Everything of one settings host over a real config file in a temp folder. */
export interface Harness {
  dir: string;
  file: string;
  host: SettingsControl;
  deps: SettingsHostDeps;
  clock: FixedClock;
  masker: Masker;
  audit: SettingsAuditEvent[];
  loaded: LoadedConfig;
  recheckCalls: string[];
  /** The path of a file in the temp folder. */
  at(name: string): string;
}

/** Options of `harness`. `yaml: null` means that the config file does not exist. */
export interface HarnessOptions {
  yaml?: string | null;
  env?: Record<string, string>;
  args?: string[];
  files?: Record<string, string>;
  sections: SettingsProvider[];
  mode?: 'local' | 'service';
}

export async function harness(t: TestContext, options: HarnessOptions): Promise<Harness> {
  const dir = await tempDir(t);
  // Without a file the loader uses the default path under the home folder, and that file does not exist.
  const file = options.yaml === null ? join(dir, '.railhand', 'config.yaml') : join(dir, 'config.yaml');
  if (options.yaml !== null) await writeFile(file, options.yaml ?? 'user: { name: jdoe }\n');
  for (const [name, text] of Object.entries(options.files ?? {})) await writeFile(join(dir, name), text);
  const base: LoadConfigInput = { args: [...(options.yaml === null ? [] : ['--config', file]), ...(options.args ?? [])], env: options.env ?? {}, platform: process.platform, home: dir, files: nodeFileReader, modules: { blocks: BLOCKS } };
  const loaded = loadConfig(base);
  if (!loaded.ok) throw new Error(`The test config is not valid: ${JSON.stringify(loaded.error)}`);
  const recheck = recheckOf(base, base.modules);
  const recheckCalls: string[] = [];
  const clock = fixedClock('2026-11-29T10:00:00Z');
  const masker = new Masker();
  const audit: SettingsAuditEvent[] = [];
  const deps: SettingsHostDeps = {
    sections: options.sections.map((provider) => section(provider)),
    loaded: loaded.value,
    recheck: (overlay): Result<LoadedConfig, ConfigError[]> => {
      // The host also reads the file again at the start of each call (AC-214.9). Only the check of a new text counts here.
      if (existsSync(overlay.path) ? readFileSync(overlay.path, 'utf8') !== overlay.text : true) recheckCalls.push(overlay.path);
      return recheck(overlay);
    },
    mode: options.mode ?? 'local',
    clock,
    masker,
    audit: (event) => {
      audit.push(event);
      return Promise.resolve();
    },
    files: nodeSettingsFiles,
  };
  return { dir, file, host: createSettingsHost(deps), deps, clock, masker, audit, loaded: loaded.value, recheckCalls, at: (name) => join(dir, name) };
}
