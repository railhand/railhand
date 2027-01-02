import type { IncomingMessage, ServerResponse } from 'node:http';
import type { AuthUser, ControlApi, RunMode, StorySummary } from '@railhand/core-api';
import { HttpError, readJsonObject } from './body.ts';
import { addressOf } from './client-address.ts';
import { sendJson } from './headers.ts';
import { isFor, type WebNotifier } from './notifier.ts';
import { roleAllows, roleOf, type WebAction } from './permissions.ts';
import type { WebBlock } from './config.ts';
import type { Session, SessionManager } from './session.ts';

/** One line of the audit log (AC-1705.2). */
export interface AuditEvent {
  action: string;
  target?: string;
  user: AuthUser;
  ok: boolean;
  detail?: string;
  remote?: string;
  /** The settings section of a settings call (AC-1706.5). */
  section?: string;
  /** The action ID of a settings action call. */
  actionId?: string;
}

/** What the API handlers share. */
export interface ApiEnv {
  control: ControlApi;
  mode: RunMode;
  /** The `kind` of the login method. */
  authKind: string;
  sessions: SessionManager;
  notifier: WebNotifier;
  /** The `web.roles` block. Without it each logged-in user may change everything (AC-1705.3). */
  roles?: WebBlock['roles'];
  /** The `web.trustedProxies` list (AC-1705.4). */
  trustedProxies?: WebBlock['trustedProxies'];
  /** Hides secrets in an error text before it is cut (AC-804.5). */
  mask?: (text: string) => string;
  /** `ctx.isOrchError`: the text of such an error may reach the page (D-46). */
  isOrchError: (value: unknown) => boolean;
  audit(event: AuditEvent): void;
}

/** One API call of a logged-in user. */
export interface ApiCall {
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  session: Session;
  env: ApiEnv;
  /** The groups of the route pattern. */
  params: string[];
}

const KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const FAILURE_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
const MAX_INPUT = 2000;
const MAX_MESSAGE = 300;
const MAX_FAILURES = 200;
const MAX_SINCE_HOURS = 24 * 365;
const FILE_PATH = /^(~|\/|\.|[A-Za-z]:[\\/]|file:)|\\/;
const ACTIONS = ['check', 'cancel', 'resume'] as const;

function isControlCode(code: number): boolean {
  return code < 32 || code === 127;
}

function hasControl(text: string): boolean {
  for (let index = 0; index < text.length; index++) if (isControlCode(text.charCodeAt(index))) return true;
  return false;
}

function stripControl(text: string): string {
  let clean = '';
  for (let index = 0; index < text.length; index++) clean += isControlCode(text.charCodeAt(index)) ? ' ' : text.charAt(index);
  return clean;
}

/** The text of an error without control characters and cut to a short length. */
export function userMessage(error: unknown, mask: (text: string) => string = (text) => text): string {
  // Mask before the cut, because a part of a secret is not found by the mask.
  const text = error instanceof Error ? mask(error.message) : '';
  const clean = stripControl(text).trim();
  return clean === '' ? 'The action failed' : clean.slice(0, MAX_MESSAGE);
}

function parseBoolean(value: string | null): boolean | undefined {
  if (value === 'true' || value === '1') return true;
  if (value === 'false' || value === '0') return false;
  return undefined;
}

/** `GET /api/status`: the status of the process, the CSRF token, the user and the notifications for this user. */
export async function getStatus({ res, session, env }: ApiCall): Promise<void> {
  const status = await env.control.status();
  const local = env.mode === 'local';
  // The login `none` in `local` mode has one person, but its user has no address to match with the recipients (AC-1703.10).
  const showAll = local && env.authKind === 'none';
  const notifications = env.notifier
    .list()
    .filter((item) => showAll || isFor(item, session.user))
    .map((item) => ({ ...item, where: local || /^https?:\/\//.test(item.where) ? item.where : '', recipients: undefined }));
  sendJson(res, 200, {
    ...status,
    csrfToken: env.sessions.csrfToken(session),
    user: { id: session.user.id, name: session.user.name, ...(session.user.email === undefined ? {} : { email: session.user.email }) },
    role: roleOf(session.user.groups, env.roles),
    mode: env.mode,
    local,
    authKind: env.authKind,
    notifications,
  });
}

async function ownerOf(env: ApiEnv, user: AuthUser): Promise<string | undefined> {
  return (await env.control.currentTrackerUser(user))?.id;
}

/** Adds the queue entry of a story when the summary has none. */
function withQueue(stories: StorySummary[], queue: { position: number; reason: string; storyKey?: string }[]): StorySummary[] {
  const first = new Map<string, { position: number; reason: string }>();
  for (const entry of [...queue].sort((a, b) => a.position - b.position)) {
    if (entry.storyKey !== undefined && !first.has(entry.storyKey)) first.set(entry.storyKey, { position: entry.position, reason: entry.reason });
  }
  return stories.map((story) => {
    const entry = first.get(story.key);
    return story.queue === undefined && entry !== undefined ? { ...story, queue: entry } : story;
  });
}

/** `GET /api/issues?mine=1&attention=1`. "Mine" means the tracker user of the logged-in person. */
export async function listIssues({ res, url, session, env }: ApiCall): Promise<void> {
  const filter: { owner?: string; attention?: boolean } = {};
  if (parseBoolean(url.searchParams.get('attention')) === true) filter.attention = true;
  if (parseBoolean(url.searchParams.get('mine')) === true) {
    const owner = await ownerOf(env, session.user);
    if (owner === undefined) {
      sendJson(res, 200, { issues: [], note: 'No tracker user was found for you' });
      return;
    }
    filter.owner = owner;
  }
  const [stories, queue] = await Promise.all([env.control.listStories(filter), env.control.queue()]);
  sendJson(res, 200, { issues: withQueue(stories, queue) });
}

function cleanInput(value: unknown, mode: RunMode): string {
  if (typeof value !== 'string') throw new HttpError(400, 'Enter a key, a URL or a story file');
  const input = value.trim();
  if (input === '' || input.length > MAX_INPUT || hasControl(input)) throw new HttpError(400, 'Enter a key, a URL or a story file');
  if (mode !== 'local' && FILE_PATH.test(input)) throw new HttpError(400, 'A story file path is allowed only in local mode');
  return input;
}

/** Runs a change and writes the audit line. An error becomes a 400. Only an `OrchError` keeps its text, the detail of any other error stays in the log. */
async function change(call: ApiCall, action: WebAction, target: string | undefined, run: () => Promise<unknown>): Promise<unknown> {
  const { env, session, req } = call;
  const remote = addressOf(req, env.trustedProxies);
  const base = { action, ...(target === undefined ? {} : { target }), user: session.user, ...(remote === undefined ? {} : { remote }) };
  if (!roleAllows(roleOf(session.user.groups, env.roles), action)) {
    env.audit({ ...base, ok: false, detail: 'not allowed for the role of the user' });
    throw new HttpError(403, 'You are not allowed to do this');
  }
  try {
    const result = await run();
    env.audit({ ...base, ok: true });
    return result;
  } catch (error) {
    const detail = userMessage(error, env.mask);
    env.audit({ ...base, ok: false, detail });
    throw new HttpError(400, env.isOrchError(error) ? detail : 'The action failed');
  }
}

/** `POST /api/issues` with `{ "input": "..." }`. */
export async function addIssue(call: ApiCall): Promise<void> {
  const body = await readJsonObject(call.req);
  const input = cleanInput(body.input, call.env.mode);
  const result = await change(call, 'add-issue', input.slice(0, 200), () => call.env.control.addIssue(input, call.session.user));
  sendJson(call.res, 200, result);
}

/** `POST /api/issues/{key}/{action}`. */
export async function actOnIssue(call: ApiCall): Promise<void> {
  const [key = '', action = ''] = call.params;
  const known = ACTIONS.find((entry) => entry === action);
  if (!KEY.test(key) || known === undefined) throw new HttpError(404, 'not found');
  await readJsonObject(call.req);
  await change(call, `issue-${known}`, key, () => call.env.control.act(key, known, call.session.user));
  sendJson(call.res, 200, { ok: true });
}

/** `POST /api/kill-switch` with `{ "on": true }`. */
export async function setKillSwitch(call: ApiCall): Promise<void> {
  const body = await readJsonObject(call.req);
  if (typeof body.on !== 'boolean') throw new HttpError(400, 'The field "on" must be true or false');
  const on = body.on;
  await change(call, on ? 'kill-switch-on' : 'kill-switch-off', undefined, () => call.env.control.setKillSwitch(on, call.session.user));
  sendJson(call.res, 200, { ok: true, killSwitch: on });
}

/** `GET /api/failures?open=&story=&since=` with at most 200 records. `since` is a number of hours. */
export async function listFailures({ res, url, env }: ApiCall): Promise<void> {
  const filter: { open?: boolean; story?: string; sinceHours?: number } = {};
  const open = parseBoolean(url.searchParams.get('open'));
  if (open !== undefined) filter.open = open;
  const story = url.searchParams.get('story');
  if (story !== null && story !== '') {
    if (!KEY.test(story)) throw new HttpError(400, 'The story key is not valid');
    filter.story = story;
  }
  const since = url.searchParams.get('since');
  if (since !== null && since !== '') {
    const hours = Number(since);
    if (!Number.isInteger(hours) || hours < 1 || hours > MAX_SINCE_HOURS) throw new HttpError(400, 'The field "since" is a number of hours');
    filter.sinceHours = hours;
  }
  const failures = await env.control.listFailures(filter);
  sendJson(res, 200, { failures: failures.slice(0, MAX_FAILURES) });
}

/** `GET /api/failures/{id}`. The log path is sent in local mode only. */
export async function getFailure({ res, params, env }: ApiCall): Promise<void> {
  const id = params[0] ?? '';
  if (!FAILURE_ID.test(id)) throw new HttpError(404, 'not found');
  const failure = await env.control.getFailure(id);
  if (failure === undefined) throw new HttpError(404, 'not found');
  const { logPath, ...rest } = failure;
  sendJson(res, 200, env.mode === 'local' && logPath !== undefined ? { ...rest, logPath } : rest);
}
