import type {
  AuthUser,
  Clock,
  ConfigChange,
  GenerateResult,
  GeneratedBlock,
  RunMode,
  SaveResult,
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
import { ConfigChangeSchema, errorMessage } from '@railhand/core-api';
import { lookupSource } from '../config/merge.ts';
import type { ConfigError, LoadedConfig, Result } from '../config/types.ts';
import { formatConfigError } from '../config/types.ts';
import type { Masker } from '../log/mask.ts';
import { maskValue } from '../log/mask.ts';
import { KeyedMutex } from '../work/keyed-mutex.ts';
import type { ConfigOverlay } from '../plugins/start.ts';
import type { SettingsAuditEvent } from './audit.ts';
import { callProvider, checkView, draftError } from './call.ts';
import { applyChanges, blockYaml } from './generate.ts';
import { matchConfigPath } from './paths.ts';
import type { RegisteredSection } from './registry.ts';
import { fileHashOf, saveAvailability, saveField, savedNote } from './save.ts';
import { blockWarnings, hasPath, instructionOf, placementOf } from './target.ts';
import type { OtherFile } from './target.ts';

export { createSettingsAudit } from './audit.ts';
export type { SettingsAuditEvent } from './audit.ts';

/** The note of a good Generate (AC-215.8). */
const GENERATE_NOTE = 'Restart railhand to use the change.';

/** The file access of the host. A test can replace it. */
export interface SettingsFiles {
  /** The text of a file, or `undefined` when it cannot be read. */
  read(path: string): Promise<string | undefined>;
  /** What `lstat` says about the path (a link is not followed), or `undefined` when it is missing. `mode` is the file mode. */
  lstat(path: string): Promise<{ kind: 'file' | 'link' | 'other'; mode: number } | undefined>;
  /** True when the process may write the file. */
  access(path: string): Promise<boolean>;
  /** The atomic write of FR-806. `mode` is the file mode of the old file. */
  writeFileAtomic(path: string, text: string, options: { mode: number }): Promise<void>;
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

/** The target of AC-215.5. `paths` are the changed paths of a `generate` call, empty for `open` and `run` (AC-216.1). */
async function targetOf(deps: SettingsHostDeps, paths: readonly (readonly string[])[] = []): Promise<SettingsTarget> {
  const { configPath, configFiles } = deps.loaded;
  const text = await deps.files.read(configPath);
  const save = saveField(await saveAvailability(deps, paths));
  return {
    file: configPath,
    exists: text !== undefined,
    otherFiles: configFiles.filter((file) => file !== configPath),
    ...(text === undefined ? {} : { fileHash: fileHashOf(text) }),
    save,
  };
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

type FailedGenerate = Extract<GenerateResult, { ok: false }>;
type CheckedChanges = { ok: true; edited: string } | { ok: false; result: FailedGenerate };

/**
 * The steps of FR-215 and FR-216 after the provider answered: check the paths, the messages and the new config text.
 * It gives the new text of the target file, which `generate` shows as blocks and `save` writes.
 */
function checkChanges(deps: SettingsHostDeps, section: RegisteredSection, answer: { changes: ConfigChange[]; messages: SettingsMessage[] }, text: string | undefined): CheckedChanges {
  const { changes, messages } = answer;
  const refused = refusedChange(section, changes);
  if (refused !== undefined) return { ok: false, result: { ok: false, messages: [], error: refused } };
  if (messages.some((message) => message.level === 'error')) return { ok: false, result: { ok: false, messages } };
  let edited;
  try {
    edited = applyChanges(text ?? '', changes);
  } catch (error) {
    const message = deps.masker.mask(error instanceof Error ? error.message : String(error));
    return { ok: false, result: configInvalid([...messages, { level: 'error', text: message }], message) };
  }
  const checked = deps.recheck({ path: deps.loaded.configPath, text: edited.text });
  if (!checked.ok) {
    const lines = checked.error.map((error) => formatConfigError(error));
    return { ok: false, result: configInvalid([...messages, ...lines.map((line): SettingsMessage => ({ level: 'error', text: line }))], lines[0] ?? 'The config is not valid') };
  }
  return { ok: true, edited: edited.text };
}

function configInvalid(messages: SettingsMessage[], first: string): FailedGenerate {
  return { ok: false, messages, error: { code: 'config-invalid', message: first } };
}

/** The blocks of a good Generate. */
async function generateBlocks(deps: SettingsHostDeps, section: RegisteredSection, answer: { changes: ConfigChange[]; messages: SettingsMessage[] }): Promise<GenerateResult> {
  const file = deps.loaded.configPath;
  const text = await deps.files.read(file);
  const checked = checkChanges(deps, section, answer, text);
  if (!checked.ok) return checked.result;
  const { changes, messages } = answer;
  return { ok: true, blocks: await blocksOf(deps, changes, text, file), messages, target: await targetOf(deps, changes.map((change) => change.path)), note: GENERATE_NOTE };
}

async function generateOf(deps: SettingsHostDeps, section: RegisteredSection, draft: SettingsDraft): Promise<{ result: GenerateResult; paths: string[] }> {
  const called = await callProvider(deps, (signal) => section.provider.changes(inputOf(deps, section, draft), signal));
  if (!called.ok) return { result: { ok: false, messages: [], error: called.error }, paths: [] };
  const paths = called.value.changes.map((change) => change.path.join('.'));
  return { result: await generateBlocks(deps, section, called.value), paths };
}

type FailedSave = Extract<SaveResult, { ok: false }>;
interface SaveOutcome {
  result: SaveResult;
  paths: string[];
}

function saveFailure(error: SettingsError, messages: SettingsMessage[] = []): FailedSave {
  return { ok: false, messages, error };
}

const CONFLICT = 'The file changed after you opened this section. Open the section again.';

/** The last steps of AC-216.2 and AC-216.4: read the file again, compare the hash, then write with the file mode of the old file. */
async function writeSaved(deps: SettingsHostDeps, input: { fileHash: string; text: string; mode: number }): Promise<SaveResult> {
  const file = deps.loaded.configPath;
  const now = await deps.files.read(file);
  if (now === undefined || fileHashOf(now) !== input.fileHash) return saveFailure({ code: 'conflict', message: CONFLICT });
  try {
    await deps.files.writeFileAtomic(file, input.text, { mode: input.mode });
  } catch (error) {
    return saveFailure({ code: 'write-failed', message: `The file ${file} could not be written. It is unchanged: ${deps.masker.mask(errorMessage(error)).slice(0, 300)}` });
  }
  return { ok: true, file, note: savedNote(file) };
}

/** `save` of FR-216: the same steps as `generate`, and the write only when they all pass. */
async function saveOf(deps: SettingsHostDeps, section: RegisteredSection, draft: SettingsDraft, fileHash: string): Promise<SaveOutcome> {
  const invalid = draftError(draft);
  if (invalid !== undefined) return { result: saveFailure(invalid), paths: [] };
  const unavailable = (reason: string, paths: string[]): SaveOutcome => ({ result: saveFailure({ code: 'save-unavailable', message: reason }), paths });
  const early = await saveAvailability(deps, []);
  if (!early.available) return unavailable(early.reason, []);
  const text = await deps.files.read(deps.loaded.configPath);
  if (text === undefined || fileHashOf(text) !== fileHash) return { result: saveFailure({ code: 'conflict', message: CONFLICT }), paths: [] };
  const called = await callProvider(deps, (signal) => section.provider.changes(inputOf(deps, section, draft), signal));
  if (!called.ok) return { result: saveFailure(called.error), paths: [] };
  const paths = called.value.changes.map((change) => change.path.join('.'));
  const checked = checkChanges(deps, section, called.value, text);
  if (!checked.ok) {
    const first = checked.result.messages.find((message) => message.level === 'error');
    return { result: saveFailure(checked.result.error ?? { code: 'config-invalid', message: first?.text ?? 'The config is not valid' }, checked.result.messages), paths };
  }
  const late = await saveAvailability(deps, called.value.changes.map((change) => change.path));
  if (!late.available) return unavailable(late.reason, paths);
  return { result: await writeSaved(deps, { fileHash, text: checked.edited, mode: late.mode }), paths };
}

/**
 * The deps with the config of the target file as it is now (AC-214.9). The host keeps no state, so each call loads the file again.
 * A missing file leaves the config of the start. A file that is not valid now gives `config-invalid`.
 */
async function currentDeps(deps: SettingsHostDeps): Promise<{ ok: true; deps: SettingsHostDeps } | Failure> {
  const text = await deps.files.read(deps.loaded.configPath);
  if (text === undefined) return { ok: true, deps };
  const checked = deps.recheck({ path: deps.loaded.configPath, text });
  if (checked.ok) return { ok: true, deps: { ...deps, loaded: checked.value } };
  const first = checked.error.map((error) => formatConfigError(error))[0] ?? 'The config is not valid';
  return fail('config-invalid', deps.masker.mask(first).slice(0, 300));
}

/**
 * The settings part of the control API (FR-214, FR-215). It keeps no data between calls (D-77). Each call checks the section, the action
 * and the draft, calls the provider with a time limit, checks the answer and masks every text. `run`, `generate` and `save` write an audit event.
 * Only `save` writes the config file, and only in the mode `local` (FR-216). The `save` calls run one after the other, so the
 * check of the file hash of the second one sees the write of the first one (AC-216.2).
 */
export function createSettingsHost(deps: SettingsHostDeps): SettingsControl {
  const saves = new KeyedMutex();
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
      const current = await currentDeps(deps);
      if (!current.ok) return masked(current);
      return masked(await viewOf(current.deps, section, (input, signal) => section.provider.open(input, signal)));
    },
    async run(sectionId, actionId, draft, user) {
      const section = find(sectionId);
      if (section === undefined) return fail('unknown-section', `There is no settings section "${sectionId}"`);
      return audited(user, sectionId, actionId, async () => {
        const refused = runRefusal(section, actionId, draft);
        if (refused !== undefined) return { result: refused, paths: [] };
        const current = await currentDeps(deps);
        if (!current.ok) return { result: current, paths: [] };
        return { result: await viewOf(current.deps, section, (input, signal) => section.provider.run(actionId, input, signal), draft), paths: [] };
      });
    },
    async generate(sectionId, draft, user) {
      const section = find(sectionId);
      if (section === undefined) return { ok: false, messages: [], error: { code: 'unknown-section', message: `There is no settings section "${sectionId}"` } };
      return audited(user, sectionId, 'generate', async () => {
        const invalid = draftError(draft);
        if (invalid !== undefined) return { result: { ok: false as const, messages: [], error: invalid }, paths: [] };
        const current = await currentDeps(deps);
        if (!current.ok) return { result: { ok: false as const, messages: [], error: current.error }, paths: [] };
        return generateOf(current.deps, section, draft);
      });
    },
    async save(sectionId, draft, fileHash, user) {
      const section = find(sectionId);
      if (section === undefined) return saveFailure({ code: 'unknown-section', message: `There is no settings section "${sectionId}"` });
      return saves.run(deps.loaded.configPath, () =>
        audited(user, sectionId, 'save', async () => {
          const current = await currentDeps(deps);
          return current.ok ? saveOf(current.deps, section, draft, fileHash) : { result: saveFailure(current.error), paths: [] };
        }),
      );
    },
  };
}
