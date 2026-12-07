import type { SaveResult, SettingsControl, SettingsDraft, SettingsError, SettingsErrorCode } from '@railhand/core-api';
import type { ApiCall, AuditEvent } from './api.ts';
import { HttpError, readJsonObject } from './body.ts';
import { addressOf } from './client-address.ts';
import { sendJson } from './headers.ts';
import { roleAllows, roleOf } from './permissions.ts';

const SECTION = /^[a-z0-9][a-z0-9-]{0,62}\.[a-z0-9][a-z0-9-]{0,62}$/;
const ACTION = /^[a-z0-9][a-z0-9-]{0,62}$/;
const FILE_HASH = /^[0-9a-f]{1,128}$/i;

/** The HTTP status of an error code of the control API (AC-1706.4). Every other code is a normal answer. */
const STATUS: Partial<Record<SettingsErrorCode, number>> = {
  'unknown-section': 404,
  'unknown-action': 404,
  'invalid-draft': 400,
  conflict: 409,
  'save-unavailable': 409,
};

const SAVE_UNAVAILABLE: SaveResult = { ok: false, messages: [], error: { code: 'save-unavailable', message: 'Save is not available' } };

/** The audit lines of the settings calls (AC-1706.5). `settings-list` and `settings-open` are written only when a role refuses the call. */
type SettingsAudit = 'settings-list' | 'settings-open' | 'settings-action' | 'settings-generate' | 'settings-save';

function record(call: ApiCall, event: Omit<AuditEvent, 'user' | 'remote'>): void {
  const remote = addressOf(call.req, call.env.trustedProxies);
  call.env.audit({ ...event, user: call.session.user, ...(remote === undefined ? {} : { remote }) });
}

/** Every settings route needs the role `admin` (AC-1706.2). A refusal is audited and the control API is not called. */
function requireAdmin(call: ApiCall, action: SettingsAudit): void {
  if (roleAllows(roleOf(call.session.user.groups, call.env.roles), 'settings')) return;
  record(call, { action, ok: false, detail: 'not allowed for the role of the user' });
  throw new HttpError(403, 'You are not allowed to do this');
}

/** The role check, then the settings of the control API, then the name checks. Without settings every route but the list is a 404 (AC-1706.3). */
function settingsFor(call: ApiCall, action: SettingsAudit): { settings: SettingsControl; section: string; actionId: string } {
  requireAdmin(call, action);
  const [section = '', actionId = ''] = call.params;
  const settings = call.env.control.settings;
  if (settings === undefined || !SECTION.test(section) || (call.params.length > 1 && !ACTION.test(actionId))) throw new HttpError(404, 'not found');
  return { settings, section, actionId };
}

function draftOf(body: Record<string, unknown>): SettingsDraft {
  const { draft } = body;
  if (typeof draft !== 'object' || draft === null || Array.isArray(draft)) throw new HttpError(400, 'The body needs a "draft" object');
  return draft as SettingsDraft;
}

function errorOf(result: { ok: boolean; error?: SettingsError }): SettingsError | undefined {
  return result.ok ? undefined : result.error;
}

/** Calls the control API. A thrown error gives a fixed answer, the detail of it never goes to the page or to the audit line. */
async function invoke<R extends { ok: boolean; error?: SettingsError }>(call: ApiCall, audit: SettingsAudit | undefined, event: Omit<AuditEvent, 'action' | 'user' | 'remote' | 'ok'>, run: () => Promise<R>): Promise<void> {
  let result: R;
  try {
    result = await run();
  } catch {
    if (audit !== undefined) record(call, { ...event, action: audit, ok: false, detail: 'the settings call failed' });
    throw new HttpError(502, 'The settings call failed');
  }
  const error = errorOf(result);
  if (audit !== undefined) record(call, { ...event, action: audit, ok: result.ok, ...(error === undefined ? {} : { detail: error.code }) });
  sendJson(call.res, (error === undefined ? undefined : STATUS[error.code]) ?? 200, result);
}

/** `GET /api/settings`: the sections that the modules give. */
export async function listSettings(call: ApiCall): Promise<void> {
  requireAdmin(call, 'settings-list');
  const settings = call.env.control.settings;
  sendJson(call.res, 200, { sections: settings === undefined ? [] : await settings.list(call.session.user) });
}

/** `POST /api/settings/{section}/open`. It reads the config and gives the view. It is not audited. */
export async function openSection(call: ApiCall): Promise<void> {
  const { settings, section } = settingsFor(call, 'settings-open');
  await readJsonObject(call.req);
  await invoke(call, undefined, {}, () => settings.open(section, call.session.user));
}

/** `POST /api/settings/{section}/actions/{action}` with `{ "draft": {...} }`. */
export async function runSectionAction(call: ApiCall): Promise<void> {
  const { settings, section, actionId } = settingsFor(call, 'settings-action');
  const draft = draftOf(await readJsonObject(call.req));
  await invoke(call, 'settings-action', { section, actionId }, () => settings.run(section, actionId, draft, call.session.user));
}

/** `POST /api/settings/{section}/generate` with `{ "draft": {...} }`. */
export async function generateSection(call: ApiCall): Promise<void> {
  const { settings, section } = settingsFor(call, 'settings-generate');
  const draft = draftOf(await readJsonObject(call.req));
  await invoke(call, 'settings-generate', { section }, () => settings.generate(section, draft, call.session.user));
}

/** `POST /api/settings/{section}/save` with `{ "draft": {...}, "fileHash": "<hex>", "confirm": true }`. */
export async function saveSection(call: ApiCall): Promise<void> {
  const { settings, section } = settingsFor(call, 'settings-save');
  const body = await readJsonObject(call.req);
  if (body.confirm !== true) throw new HttpError(400, 'Confirm the save with "confirm": true');
  const draft = draftOf(body);
  const { fileHash } = body;
  if (typeof fileHash !== 'string' || !FILE_HASH.test(fileHash)) throw new HttpError(400, 'The field "fileHash" must be a hex text');
  const save = settings.save?.bind(settings);
  await invoke(call, 'settings-save', { section }, () => (save === undefined ? Promise.resolve(SAVE_UNAVAILABLE) : save(section, draft, fileHash, call.session.user)));
}
