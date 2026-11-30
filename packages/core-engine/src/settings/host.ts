import type {
  AuthUser,
  Clock,
  ConfigChange,
  GenerateResult,
  GeneratedBlock,
  RunMode,
  SettingsControl,
  SettingsDraft,
  SettingsError,
  SettingsInput,
  SettingsMessage,
  SettingsSource,
  SettingsTarget,
  SettingsView,
  SettingsViewResult,
} from '@railhand/core-api';
import { ConfigChangeSchema } from '@railhand/core-api';
import { lookupSource } from '../config/merge.ts';
import type { ConfigError, LoadedConfig, Result } from '../config/types.ts';
import { formatConfigError } from '../config/types.ts';
import type { Masker } from '../log/mask.ts';
import { maskValue } from '../log/mask.ts';
import type { ConfigOverlay } from '../plugins/start.ts';
import type { SettingsAuditEvent } from './audit.ts';
import { callProvider, checkView, draftError } from './call.ts';
import { applyChanges, blockYaml } from './generate.ts';
import { matchConfigPath } from './paths.ts';
import type { RegisteredSection } from './registry.ts';
import { blockWarnings, hasPath, instructionOf, placementOf } from './target.ts';
import type { OtherFile } from './target.ts';

export { createSettingsAudit } from './audit.ts';
export type { SettingsAuditEvent } from './audit.ts';

/** The note of a good Generate (AC-215.8). */
const GENERATE_NOTE = 'Restart railhand to use the change.';
/** The reason that Save is off until T-51 (AC-215.9). */
const NO_SAVE_REASON = 'Save is not available in this version. Copy the YAML into the file';

/** The file access of the host. A test can replace it. */
export interface SettingsFiles {
  /** The text of a file, or `undefined` when it cannot be read. */
  read(path: string): Promise<string | undefined>;
}

/** What `createSettingsHost` needs. */
export interface SettingsHostDeps {
  sections: readonly RegisteredSection[];
  /** The config of the start. It is never changed. */
  loaded: LoadedConfig;
  /** `PreparedStart.recheck`. */
  recheck: (overlay: ConfigOverlay) => Result<LoadedConfig, ConfigError[]>;
  mode: RunMode;
  clock: Clock;
  masker: Masker;
  audit(event: SettingsAuditEvent): Promise<void>;
  files: SettingsFiles;
  /** Aborted when the process stops. */
  stopSignal?: AbortSignal | undefined;
  /** The time limit of a provider call. Default 25 seconds. */
  timeoutMs?: number | undefined;
}

interface Failure {
  ok: false;
  error: SettingsError;
}

/** The source of the path or of a parent, else the first source of a key below it (a map has no source of its own). */
function labelOf(loaded: LoadedConfig, path: readonly string[]): string | undefined {
  const found = lookupSource(loaded.sources, path);
  if (found !== undefined) return found;
  const prefix = `${path.join('.')}.`;
  for (const [key, label] of loaded.sources) {
    if (key.startsWith(prefix)) return label;
  }
  return undefined;
}

function sourceOf(loaded: LoadedConfig, path: readonly string[]): SettingsSource {
  const label = labelOf(loaded, path);
  if (label === undefined) return { kind: 'default' };
  if (label === 'argument') return { kind: 'argument' };
  if (label.startsWith('env:')) return { kind: 'env', name: label.slice('env:'.length) };
  const file = label.startsWith('file:') ? label.slice('file:'.length) : label;
  return { kind: file === loaded.configPath ? 'file' : 'preset', name: file };
}

/** The input of a provider: a copy of the blocks of the module only (D-34, AC-214.6). */
function inputOf(deps: SettingsHostDeps, section: RegisteredSection, draft?: SettingsDraft): SettingsInput {
  const config: Record<string, unknown> = {};
  for (const key of section.configKeys) {
    const block = deps.loaded.config[key];
    if (block !== undefined) config[key] = structuredClone(block);
  }
  return { ...(draft === undefined ? {} : { draft }), config, sourceOf: (path) => sourceOf(deps.loaded, path) };
}

async function targetOf(deps: SettingsHostDeps): Promise<SettingsTarget> {
  const { configPath, configFiles } = deps.loaded;
  const text = await deps.files.read(configPath);
  return { file: configPath, exists: text !== undefined, otherFiles: configFiles.filter((file) => file !== configPath), save: { available: false, reason: NO_SAVE_REASON } };
}

async function viewOf(deps: SettingsHostDeps, section: RegisteredSection, call: (input: SettingsInput, signal: AbortSignal) => Promise<SettingsView>, draft?: SettingsDraft): Promise<SettingsViewResult> {
  const called = await callProvider(deps, (signal) => call(inputOf(deps, section, draft), signal));
  if (!called.ok) return called;
  const checked = checkView(called.value, section);
  if (!checked.ok) return checked;
  return { ok: true, view: checked.value, target: await targetOf(deps) };
}

function fail(code: SettingsError['code'], message: string): Failure {
  return { ok: false, error: { code, message } };
}

/** The reasons to refuse a `run` before the provider is called (AC-214.5). */
function runRefusal(section: RegisteredSection, actionId: string, draft: unknown): Failure | undefined {
  if (!section.provider.actions.some((action) => action.id === actionId)) return fail('unknown-action', `The section ${section.provider.id} has no action "${actionId}"`);
  const invalid = draftError(draft);
  return invalid === undefined ? undefined : { ok: false, error: invalid };
}

/** The first change that the section may not make, as an error. */
function refusedChange(section: RegisteredSection, changes: readonly ConfigChange[]): SettingsError | undefined {
  for (const change of changes) {
    const shown = Array.isArray(change.path) ? change.path.join('.') : String(change.path);
    const allowed = ConfigChangeSchema.safeParse(change).success && section.provider.configPaths.some((pattern) => matchConfigPath(pattern, change.path));
    if (!allowed) return { code: 'foreign-key', message: `The section ${section.provider.id} may not change "${shown}". It may change: ${section.provider.configPaths.join(', ')}` };
  }
  return undefined;
}

/** One block for each change that needs one (AC-215.4). */
async function blocksOf(deps: SettingsHostDeps, changes: readonly ConfigChange[], text: string | undefined, file: string): Promise<GeneratedBlock[]> {
  const others: OtherFile[] = [];
  for (const other of deps.loaded.configFiles.filter((name) => name !== file)) others.push({ file: other, text: await deps.files.read(other) });
  const blocks: GeneratedBlock[] = [];
  for (const change of changes) {
    const inTarget = text !== undefined && hasPath(text, change.path);
    const inOthers = others.some((other) => other.text !== undefined && hasPath(other.text, change.path));
    const remove = change.value === undefined;
    if (remove && !inTarget && !inOthers) continue;
    const path = change.path.join('.');
    const placement = text === undefined ? ({ kind: 'new-file' } as const) : placementOf(text, change.path);
    const full = remove ? '' : blockYaml(change.path, change.value);
    const yaml = placement.kind === 'add-under' ? full.split('\n').slice(placement.parentPath.split('.').length).join('\n') : full;
    const action = remove ? 'remove' : 'replace';
    blocks.push({ path, action, yaml, placement, instruction: instructionOf({ file, action, placement, path }), warnings: blockWarnings({ path: change.path, sources: deps.loaded.sources, others }) });
  }
  return blocks;
}

function configInvalid(messages: SettingsMessage[], first: string): GenerateResult {
  return { ok: false, messages, error: { code: 'config-invalid', message: first } };
}

/** The steps of FR-215 after the provider answered: check the paths, the messages and the new config text, then make the blocks. */
async function generateBlocks(deps: SettingsHostDeps, section: RegisteredSection, answer: { changes: ConfigChange[]; messages: SettingsMessage[] }): Promise<GenerateResult> {
  const { changes, messages } = answer;
  const refused = refusedChange(section, changes);
  if (refused !== undefined) return { ok: false, messages: [], error: refused };
  if (messages.some((message) => message.level === 'error')) return { ok: false, messages };
  const file = deps.loaded.configPath;
  const text = await deps.files.read(file);
  let edited;
  try {
    edited = applyChanges(text ?? '', changes);
  } catch (error) {
    const message = deps.masker.mask(error instanceof Error ? error.message : String(error));
    return configInvalid([...messages, { level: 'error', text: message }], message);
  }
  const checked = deps.recheck({ path: file, text: edited.text });
  if (!checked.ok) {
    const lines = checked.error.map((error) => formatConfigError(error));
    return configInvalid([...messages, ...lines.map((line): SettingsMessage => ({ level: 'error', text: line }))], lines[0] ?? 'The config is not valid');
  }
  return { ok: true, blocks: await blocksOf(deps, changes, text, file), messages, target: await targetOf(deps), note: GENERATE_NOTE };
}

async function generateOf(deps: SettingsHostDeps, section: RegisteredSection, draft: SettingsDraft): Promise<{ result: GenerateResult; paths: string[] }> {
  const called = await callProvider(deps, (signal) => section.provider.changes(inputOf(deps, section, draft), signal));
  if (!called.ok) return { result: { ok: false, messages: [], error: called.error }, paths: [] };
  const paths = called.value.changes.map((change) => change.path.join('.'));
  return { result: await generateBlocks(deps, section, called.value), paths };
}

/**
 * The settings part of the control API (FR-214, FR-215). It has no state between calls (D-77). Each call checks the section, the action
 * and the draft, calls the provider with a time limit, checks the answer and masks every text. `run` and `generate` write an audit event.
 * Save is not part of it yet (task T-51).
 */
export function createSettingsHost(deps: SettingsHostDeps): SettingsControl {
  const find = (id: string): RegisteredSection | undefined => deps.sections.find((section) => section.provider.id === id);
  const masked = <T>(value: T): T => maskValue(value, deps.masker);
  const audited = async <R extends { ok: boolean }>(user: AuthUser, section: string, action: string, work: () => Promise<{ result: R; paths: string[] }>): Promise<R> => {
    const { result, paths } = await work();
    await deps.audit({ user, section, action: action.slice(0, 100), result: result.ok ? 'done' : 'failed', target: deps.loaded.configPath, paths });
    return masked(result);
  };
  return {
    list: () =>
      Promise.resolve(
        masked(
          [...deps.sections]
            .sort((a, b) => a.provider.id.localeCompare(b.provider.id))
            .map(({ moduleId, provider }) => ({
              id: provider.id,
              moduleId,
              title: provider.title,
              ...(provider.description === undefined ? {} : { description: provider.description }),
              actions: [...provider.actions],
              changesEffect: provider.changesEffect,
            })),
        ),
      ),
    async open(sectionId) {
      const section = find(sectionId);
      if (section === undefined) return fail('unknown-section', `There is no settings section "${sectionId}"`);
      return masked(await viewOf(deps, section, (input, signal) => section.provider.open(input, signal)));
    },
    async run(sectionId, actionId, draft, user) {
      const section = find(sectionId);
      if (section === undefined) return fail('unknown-section', `There is no settings section "${sectionId}"`);
      return audited(user, sectionId, actionId, async () => {
        const refused = runRefusal(section, actionId, draft);
        return { result: refused ?? (await viewOf(deps, section, (input, signal) => section.provider.run(actionId, input, signal), draft)), paths: [] };
      });
    },
    async generate(sectionId, draft, user) {
      const section = find(sectionId);
      if (section === undefined) return { ok: false, messages: [], error: { code: 'unknown-section', message: `There is no settings section "${sectionId}"` } };
      return audited(user, sectionId, 'generate', async () => {
        const invalid = draftError(draft);
        if (invalid !== undefined) return { result: { ok: false as const, messages: [], error: invalid }, paths: [] };
        return generateOf(deps, section, draft);
      });
    },
  };
}
