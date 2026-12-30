import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AuthUser, Clock } from '@railhand/core-api';
import type { WebBlock } from './config.ts';

// The cookie is base64url of this JSON (4/3 larger) plus signature and attributes, and must stay under 4096 bytes.
const MAX_PAYLOAD_BYTES = 2800;
const MAX_FIELD_CHARS = 200;
const MAX_GROUPS = 20;
const LOGIN_MINUTES = 10;

/** An HMAC SHA-256 of the text, as base64url. */
export function hmac(key: Buffer, text: string): string {
  return createHmac('sha256', key).update(text).digest('base64url');
}

/** Compares two texts in constant time. */
export function sameText(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Signs a JSON value: `<base64url JSON>.<HMAC>`. */
export function seal(key: Buffer, value: unknown): string {
  const body = Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${body}.${hmac(key, body)}`;
}

/** Checks the signature and parses the value. Returns `undefined` for any change or error. */
export function unseal(key: Buffer, token: string): unknown {
  const dot = token.lastIndexOf('.');
  if (dot < 1) return undefined;
  const body = token.slice(0, dot);
  if (!sameText(token.slice(dot + 1), hmac(key, body))) return undefined;
  try {
    return JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}

/** Finds one cookie by name in a `Cookie` header. */
export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of (header ?? '').split(';')) {
    const index = part.indexOf('=');
    if (index > 0 && part.slice(0, index).trim() === name) return part.slice(index + 1).trim();
  }
  return undefined;
}

/** A valid session. */
export interface Session {
  sid: string;
  user: AuthUser;
  /** Epoch seconds. */
  exp: number;
}

interface Payload extends Session {
  kind: 'session';
}

interface LoginPayload {
  kind: 'login';
  saved: Record<string, string>;
  exp: number;
}

function isStringRecord(value: unknown): value is Record<string, string> {
  return typeof value === 'object' && value !== null && Object.values(value).every((entry) => typeof entry === 'string');
}

function isUser(value: unknown): value is AuthUser {
  if (typeof value !== 'object' || value === null) return false;
  const user = value as Partial<AuthUser>;
  const email = user.email === undefined || typeof user.email === 'string';
  return typeof user.id === 'string' && typeof user.name === 'string' && email && Array.isArray(user.groups);
}

/** Options of `SessionManager`. */
export interface SessionOptions {
  key: Buffer;
  clock: Clock;
  hours: number;
  /** Service mode: `Secure` cookies with the `__Host-` prefix. */
  secure: boolean;
  /** The `web.roles` block. When it is set, a session keeps only the groups that give the role. */
  roles?: WebBlock['roles'];
}

/** The groups that decide the role: one admin group and one operator group of the user, with their full names. */
function roleGroups(groups: readonly string[], roles: NonNullable<WebBlock['roles']>): string[] {
  return [roles.admin, roles.operator].flatMap((names) => groups.find((group) => names.includes(group)) ?? []);
}

/** Makes and checks the signed cookies of the session and of a login in progress (AC-1702.1). */
export class SessionManager {
  readonly sessionCookie: string;
  readonly loginCookie: string;
  readonly #options: SessionOptions;
  readonly #revoked = new Map<string, number>();

  constructor(options: SessionOptions) {
    this.#options = options;
    const prefix = options.secure ? '__Host-' : '';
    this.sessionCookie = `${prefix}aio_session`;
    this.loginCookie = `${prefix}aio_login`;
  }

  #now(): number {
    return Math.floor(this.#options.clock.now().getTime() / 1000);
  }

  #attributes(sameSite: 'Strict' | 'Lax', maxAge: number): string {
    return `Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${String(maxAge)}${this.#options.secure ? '; Secure' : ''}`;
  }

  /** Makes a session and the `Set-Cookie` value for it. */
  create(user: AuthUser): { session: Session; setCookie: string } {
    const seconds = Math.round(this.#options.hours * 3600);
    const session: Session = { sid: randomBytes(16).toString('base64url'), user: this.#limited(user), exp: this.#now() + seconds };
    const token = seal(this.#options.key, { kind: 'session', ...session } satisfies Payload);
    return { session, setCookie: `${this.sessionCookie}=${token}; ${this.#attributes('Strict', seconds)}` };
  }

  /**
   * A user as small as possible for a cookie. Only the role reads the groups, so with `web.roles` only the groups
   * that give the role stay. A cut list would lose a role group that is far down or has a long name.
   * Without roles the list is cut. Groups are dropped when the cookie would be too big.
   */
  #limited(user: AuthUser): AuthUser {
    const { roles } = this.#options;
    const groups = roles === undefined ? user.groups.slice(0, MAX_GROUPS).map((group) => group.slice(0, 100)) : roleGroups(user.groups, roles);
    const cut = (text: string): string => text.slice(0, MAX_FIELD_CHARS);
    const copy: AuthUser = { id: cut(user.id), name: cut(user.name), groups, ...(user.email === undefined ? {} : { email: cut(user.email) }) };
    return Buffer.byteLength(JSON.stringify(copy)) > MAX_PAYLOAD_BYTES ? { ...copy, groups: [] } : copy;
  }

  /** Reads the session of a `Cookie` header. Returns `undefined` for a missing, changed, expired or ended session. */
  read(cookieHeader: string | undefined): Session | undefined {
    const token = readCookie(cookieHeader, this.sessionCookie);
    if (token === undefined) return undefined;
    const value = unseal(this.#options.key, token) as Partial<Payload> | undefined;
    if (value?.kind !== 'session' || typeof value.sid !== 'string' || typeof value.exp !== 'number' || !isUser(value.user)) return undefined;
    if (value.exp <= this.#now() || this.#revoked.has(value.sid)) return undefined;
    return { sid: value.sid, user: value.user, exp: value.exp };
  }

  /** Ends a session on the server and gives the `Set-Cookie` value that removes the cookie. */
  end(session: Session | undefined): string {
    if (session !== undefined) {
      this.#revoked.set(session.sid, session.exp);
      for (const [sid, exp] of this.#revoked) if (exp <= this.#now()) this.#revoked.delete(sid);
    }
    return `${this.sessionCookie}=; ${this.#attributes('Strict', 0)}`;
  }

  /** The CSRF token of a session (AC-1702.2). */
  csrfToken(session: Session): string {
    return hmac(this.#options.key, `csrf:${session.sid}`);
  }

  /** True when the token is the CSRF token of the session. */
  checkCsrf(session: Session, token: string | undefined): boolean {
    return token !== undefined && sameText(token, this.csrfToken(session));
  }

  /** The cookie that keeps the state of a login. It is `Lax` because the identity provider sends the browser back from another site. */
  createLogin(saved: Record<string, string>): string {
    const exp = this.#now() + LOGIN_MINUTES * 60;
    return `${this.loginCookie}=${seal(this.#options.key, { kind: 'login', saved, exp } satisfies LoginPayload)}; ${this.#attributes('Lax', LOGIN_MINUTES * 60)}`;
  }

  /** Reads the saved state of a login. */
  readLogin(cookieHeader: string | undefined): Record<string, string> | undefined {
    const token = readCookie(cookieHeader, this.loginCookie);
    if (token === undefined) return undefined;
    const value = unseal(this.#options.key, token) as Partial<LoginPayload> | undefined;
    if (value?.kind !== 'login' || typeof value.exp !== 'number' || value.exp <= this.#now()) return undefined;
    return isStringRecord(value.saved) ? value.saved : undefined;
  }

  /** The `Set-Cookie` value that removes the login cookie. */
  clearLogin(): string {
    return `${this.loginCookie}=; ${this.#attributes('Lax', 0)}`;
  }
}
