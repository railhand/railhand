import { z } from 'zod';
import type { AuthUser } from './ports/platform.ts';

/** The version of the settings format that this package knows (core-api section 3.11). */
export const SETTINGS_FORMAT = 1;

/** What an action or a check does outside the process. `label` is shown next to the control, for example "Reads Jira". */
export type SettingsEffect = { kind: 'none' } | { kind: 'reads-external'; label: string };

/** An action that a section declares. A view can only name declared actions. */
export interface SettingsActionDecl {
  id: string;
  label: string;
  effect: SettingsEffect;
  discardsDraft: boolean;
}

/** One choice of a field. The editor never reads meaning from the label. */
export interface SettingsOption {
  value: string;
  label: string;
}

/** A message of a view or of a check. */
export interface SettingsMessage {
  level: 'info' | 'warning' | 'error';
  text: string;
  fieldId?: string;
}

/** The members that every field has. `refresh` is the ID of a declared action that runs when the field changes. */
export interface SettingsFieldBase {
  id: string;
  label: string;
  help?: string;
  readOnly?: boolean;
  refresh?: string;
}

/** A row of a `mapping` element. */
export interface SettingsMappingRow {
  key: string;
  label: string;
  effective?: string;
  source?: string;
  note?: string;
  extraOptions?: SettingsOption[];
}

/** A column of a `rows` element. */
export interface SettingsColumn {
  id: string;
  label: string;
  kind: 'text' | 'number' | 'toggle' | 'select';
  options?: SettingsOption[];
}

/** One row of a `rows` element: a map from a column ID to a cell value. */
export type SettingsRow = Record<string, string | number | boolean>;

export interface SettingsGroup {
  type: 'group';
  id: string;
  title: string;
  description?: string;
  children: SettingsElement[];
}
export interface SettingsTextField extends SettingsFieldBase {
  type: 'text';
  value: string;
  maxLength?: number;
}
export interface SettingsNumberField extends SettingsFieldBase {
  type: 'number';
  value: number;
  min?: number;
  max?: number;
  integer?: boolean;
}
export interface SettingsToggleField extends SettingsFieldBase {
  type: 'toggle';
  value: boolean;
}
export interface SettingsSelectField extends SettingsFieldBase {
  type: 'select';
  value: string;
  options: SettingsOption[];
}
export interface SettingsMultiselectField extends SettingsFieldBase {
  type: 'multiselect';
  value: string[];
  options: SettingsOption[];
}
export interface SettingsMappingField extends SettingsFieldBase {
  type: 'mapping';
  keyLabel: string;
  valueLabel: string;
  options: SettingsOption[];
  rows: SettingsMappingRow[];
  /** Row key to the chosen option value. */
  value: Record<string, string>;
}
export interface SettingsRowsField extends SettingsFieldBase {
  type: 'rows';
  columns: SettingsColumn[];
  value: SettingsRow[];
  maxRows: number;
}
export interface SettingsInfo {
  type: 'info';
  id: string;
  level: 'info' | 'warning' | 'error';
  text: string;
}
/** A button that runs a declared action. */
export interface SettingsActionButton {
  type: 'action';
  id: string;
  action: string;
}

/** One element of a view. The format has no element for HTML, a script, an expression, a style or a URL (D-77). */
export type SettingsElement =
  | SettingsGroup
  | SettingsTextField
  | SettingsNumberField
  | SettingsToggleField
  | SettingsSelectField
  | SettingsMultiselectField
  | SettingsMappingField
  | SettingsRowsField
  | SettingsInfo
  | SettingsActionButton;

export type SettingsValue = string | number | boolean | string[] | Record<string, string> | SettingsRow[];
/** The values of a form: element ID to value. */
export type SettingsDraft = Record<string, SettingsValue>;

/** The form of one section, as data. */
export interface SettingsView {
  format: 1;
  sectionId: string;
  elements: SettingsElement[];
  messages: SettingsMessage[];
}

/** Where the loaded value of a config path comes from. `name` is a file path or a variable name. */
export type SettingsSource = { kind: 'default' } | { kind: 'argument' } | { kind: 'file' | 'preset' | 'env'; name: string };

/** What the core gives to a provider. */
export interface SettingsInput {
  /** Missing in `open`. */
  draft?: SettingsDraft;
  /** A copy of the blocks of `configKeys` of the module, as `create` gets them (D-34). */
  config: Readonly<Record<string, unknown>>;
  sourceOf(path: readonly string[]): SettingsSource;
}

/** Replaces the block at `path`. Without `value` it removes the block. */
export interface ConfigChange {
  path: string[];
  value?: unknown;
}

/** The result of `changes`. A message with the level `error` stops Generate. */
export interface SettingsChanges {
  changes: ConfigChange[];
  messages: SettingsMessage[];
}

/** One section of the page "Settings" that a module gives. */
export interface SettingsProvider {
  /** `<module id>.<name>`, for example `atlassian.jira-workflow`. */
  readonly id: string;
  readonly title: string;
  readonly description?: string;
  /** Dotted patterns. `*` is exactly one segment, for example `jira.projects.*.workflow`. */
  readonly configPaths: readonly string[];
  readonly actions: readonly SettingsActionDecl[];
  /** What `changes` does outside, for example it reads Jira to check. */
  readonly changesEffect: SettingsEffect;
  open(input: SettingsInput, signal: AbortSignal): Promise<SettingsView>;
  run(actionId: string, input: SettingsInput, signal: AbortSignal): Promise<SettingsView>;
  changes(input: SettingsInput, signal: AbortSignal): Promise<SettingsChanges>;
}

/** The part of the control API for module settings. */
export interface SettingsSectionInfo {
  id: string;
  moduleId: string;
  title: string;
  description?: string;
  actions: SettingsActionDecl[];
  changesEffect: SettingsEffect;
}
export type SettingsErrorCode =
  | 'unknown-section'
  | 'unknown-action'
  | 'invalid-draft'
  | 'provider-failed'
  | 'provider-timeout'
  | 'invalid-view'
  | 'foreign-key'
  | 'config-invalid'
  | 'save-unavailable'
  | 'conflict'
  | 'write-failed';
export interface SettingsError {
  code: SettingsErrorCode;
  message: string;
}
/** The config file that Generate and Save work with. */
export interface SettingsTarget {
  file: string;
  exists: boolean;
  otherFiles: string[];
  fileHash?: string;
  save: { available: boolean; reason?: string };
}
export type SettingsViewResult = { ok: true; view: SettingsView; target: SettingsTarget } | { ok: false; error: SettingsError };
/** Where a generated block goes in the target file. */
export type SettingsPlacement =
  | { kind: 'replace'; firstLine: number; lastLine: number }
  | { kind: 'add-under'; parentPath: string; line: number }
  | { kind: 'add-top-level' }
  | { kind: 'new-file' };
export interface GeneratedBlock {
  path: string;
  action: 'replace' | 'remove';
  yaml: string;
  placement: SettingsPlacement;
  instruction: string;
  warnings: string[];
}
export type GenerateResult =
  | { ok: true; blocks: GeneratedBlock[]; messages: SettingsMessage[]; target: SettingsTarget; note: string }
  | { ok: false; messages: SettingsMessage[]; error?: SettingsError };
export type SaveResult =
  | { ok: true; file: string; note: string }
  | { ok: false; messages: SettingsMessage[]; error: SettingsError };

/** The settings calls of the control API. `save` is present from T-51 and only in the mode `local`. */
export interface SettingsControl {
  list(user: AuthUser): Promise<SettingsSectionInfo[]>;
  open(sectionId: string, user: AuthUser): Promise<SettingsViewResult>;
  run(sectionId: string, actionId: string, draft: SettingsDraft, user: AuthUser): Promise<SettingsViewResult>;
  generate(sectionId: string, draft: SettingsDraft, user: AuthUser): Promise<GenerateResult>;
  save?(sectionId: string, draft: SettingsDraft, fileHash: string, user: AuthUser): Promise<SaveResult>;
}

// Limits of the format (core-api section 3.11).
const MAX_ELEMENTS = 500;
const MAX_OPTIONS = 1000;
const MAX_ROWS = 200;
const MAX_TEXT = 2000;
const MAX_ID = 100;

const Id = z.string().regex(/^[A-Za-z0-9@:_.-]{1,100}$/, `Must match ^[A-Za-z0-9@:_.-]{1,${String(MAX_ID)}}$`);
const Text = z.string().max(MAX_TEXT);
/** A chosen option value. It is not checked against the options, and it may be empty. */
const Chosen = z.string().max(MAX_ID);
const Level = z.enum(['info', 'warning', 'error']);
const Cell = z.union([z.string().max(MAX_TEXT), z.number(), z.boolean()]);
const Row = z.record(Id, Cell);
/** An option value: any printable text of 1 to 100 characters, because a status name has spaces. No control character. */
const OptionValue = z.string().regex(/^[^\p{Cc}]{1,100}$/u, `Must have 1 to ${String(MAX_ID)} characters and no control character`);
const Option = z.strictObject({ value: OptionValue, label: Text });
const Options = z.array(Option).max(MAX_OPTIONS);

const fieldBase = { id: Id, label: Text, help: Text.optional(), readOnly: z.boolean().optional(), refresh: Id.optional() };

const MappingRow = z.strictObject({
  key: z.string().min(1).max(MAX_ID),
  label: Text,
  effective: Text.optional(),
  source: Text.optional(),
  note: Text.optional(),
  extraOptions: Options.optional(),
});
const Column = z.strictObject({
  id: Id,
  label: Text,
  kind: z.enum(['text', 'number', 'toggle', 'select']),
  options: Options.optional(),
});

const Element: z.ZodType = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('group'), id: Id, title: Text, description: Text.optional(), children: z.array(Element) }),
    z.strictObject({ type: z.literal('text'), ...fieldBase, value: Text, maxLength: z.number().int().min(1).optional() }),
    z.strictObject({
      type: z.literal('number'),
      ...fieldBase,
      value: z.number(),
      min: z.number().optional(),
      max: z.number().optional(),
      integer: z.boolean().optional(),
    }),
    z.strictObject({ type: z.literal('toggle'), ...fieldBase, value: z.boolean() }),
    z.strictObject({ type: z.literal('select'), ...fieldBase, value: Chosen, options: Options }),
    z.strictObject({ type: z.literal('multiselect'), ...fieldBase, value: z.array(Chosen).max(MAX_OPTIONS), options: Options }),
    z.strictObject({
      type: z.literal('mapping'),
      ...fieldBase,
      keyLabel: Text,
      valueLabel: Text,
      options: Options,
      rows: z.array(MappingRow),
      value: z.record(z.string(), Chosen),
    }),
    z.strictObject({
      type: z.literal('rows'),
      ...fieldBase,
      columns: z.array(Column),
      value: z.array(Row).max(MAX_ROWS),
      maxRows: z.number().int().min(0).max(MAX_ROWS),
    }),
    z.strictObject({ type: z.literal('info'), id: Id, level: Level, text: Text }),
    z.strictObject({ type: z.literal('action'), id: Id, action: Id }),
  ]),
);

const ViewSchema = z.strictObject({
  format: z.literal(SETTINGS_FORMAT),
  sectionId: Id,
  elements: z.array(Element),
  messages: z.array(z.strictObject({ level: Level, text: Text, fieldId: Id.optional() })),
});

/** One problem of a view. `path` has the segments joined with dots, for example `elements.0.html`. */
export interface SettingsViewIssue {
  path: string;
  message: string;
}

export type ParseSettingsViewResult = { ok: true; view: SettingsView } | { ok: false; issues: SettingsViewIssue[] };

/** The state of the walk over the elements of one view. */
interface Walk {
  ids: Set<string>;
  actionIds: ReadonlySet<string>;
  issues: SettingsViewIssue[];
  count: number;
}

function addIssue(walk: Walk, path: (string | number)[], message: string): void {
  walk.issues.push({ path: path.join('.'), message });
}

function checkActionRef(walk: Walk, path: (string | number)[], key: 'refresh' | 'action', value: unknown): void {
  if (typeof value === 'string' && !walk.actionIds.has(value)) addIssue(walk, [...path, key], `Unknown action "${value}"`);
}

function checkMapping(walk: Walk, path: (string | number)[], element: SettingsMappingField): void {
  const keys = new Set(element.rows.map((row) => row.key));
  for (const key of Object.keys(element.value)) {
    if (!keys.has(key)) addIssue(walk, [...path, 'value', key], `"${key}" is not the key of a row`);
  }
}

function checkElement(walk: Walk, element: SettingsElement, path: (string | number)[]): void {
  walk.count += 1;
  if (walk.ids.has(element.id)) addIssue(walk, [...path, 'id'], `The ID "${element.id}" is used twice in this view`);
  walk.ids.add(element.id);
  if ('refresh' in element) checkActionRef(walk, path, 'refresh', element.refresh);
  if (element.type === 'action') checkActionRef(walk, path, 'action', element.action);
  if (element.type === 'mapping') checkMapping(walk, path, element);
  if (element.type === 'group') {
    element.children.forEach((child, index) => {
      checkElement(walk, child, [...path, 'children', index]);
    });
  }
}

function checkView(view: SettingsView, actionIds: readonly string[]): SettingsViewIssue[] {
  const walk: Walk = { ids: new Set(), actionIds: new Set(actionIds), issues: [], count: 0 };
  view.elements.forEach((element, index) => {
    checkElement(walk, element, ['elements', index]);
  });
  if (walk.count > MAX_ELEMENTS) addIssue(walk, ['elements'], `A view has at most ${String(MAX_ELEMENTS)} elements`);
  return walk.issues;
}

/** `zod` reports unknown keys at the path of the object. This turns each key into its own issue. */
function schemaIssues(error: z.ZodError): SettingsViewIssue[] {
  return error.issues.flatMap((issue) => {
    if (issue.code === 'unrecognized_keys') {
      return issue.keys.map((key) => ({ path: [...issue.path, key].map(String).join('.'), message: `Unknown key "${key}"` }));
    }
    return [{ path: issue.path.map(String).join('.'), message: issue.message }];
  });
}

/**
 * Checks a view of a provider with the strict schema of format 1 (AC-110.2).
 * `actionIds` are the IDs that the provider declared. A `refresh` or an `action` element must name one of them.
 */
export function parseSettingsView(value: unknown, actionIds: readonly string[]): ParseSettingsViewResult {
  const parsed = ViewSchema.safeParse(value);
  if (!parsed.success) return { ok: false, issues: schemaIssues(parsed.error) };
  // The element schema is untyped because it is recursive, and the checked data has the shape of SettingsView.
  const view = parsed.data as SettingsView;
  const issues = checkView(view, actionIds);
  return issues.length > 0 ? { ok: false, issues } : { ok: true, view };
}

const DraftValue = z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.record(z.string(), z.string()), z.array(Row)]);

/** The values of a form: element ID to a string, a number, a boolean, a list of strings, a map of strings or a list of rows (AC-110.3). */
export const SettingsDraftSchema = z.record(Id, DraftValue);

/** One segment of the path of a config change. */
const PathSegment = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);

/** A change of the config: 1 to 8 path segments and an optional new value (AC-110.3). */
export const ConfigChangeSchema = z.strictObject({
  path: z.array(PathSegment).min(1).max(8),
  value: z.unknown().optional(),
});
