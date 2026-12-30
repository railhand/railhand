import { createHmac, randomBytes } from 'node:crypto';
import type { AuthProvider, AuthRequest, AuthStep, AuthUser, CheckResult, ModuleContext, OrchError } from '@railhand/core-api';
import type { LdapBlock } from './config.ts';
import { SearchRefusedError, TooManyEntriesError, type LdapConnect, type LdapConnection, type LdapEntry } from './connection.ts';
import { groupNames, isAllowed, toUser, userAttributes } from './directory.ts';
import { failureText } from './error-text.ts';
import { andFilters, fillFilter, hasPlaceholder } from './escape.ts';
import { BAD_CREDENTIALS, limiterKey, readCredentials, sourceKey, type Credentials } from './input.ts';
import { LoginGuard, type GuardResult } from './login-guard.ts';
import type { LoginAttempt } from './login-limiter.ts';

/** What the provider needs. */
export interface ProviderDeps {
  config: LdapBlock;
  connect: LdapConnect;
  ctx: Pick<ModuleContext, 'clock' | 'logger' | 'secrets' | 'error' | 'isOrchError'>;
}

interface Session {
  entry: LdapEntry;
  groups: LdapEntry[];
}

const SETUP_ERROR = 'The login service is not set up correctly';

/**
 * The login method `ldap` (FR-1902). A login has these steps: bind with the service account, search the user with
 * `userFilter`, bind with the DN of the user and the typed password on a second connection, then search the groups
 * with the service account. The password is only passed to `bind`. It is never stored, logged or put in an error.
 *
 * Two forms of `groupFilter`. With `{dn}` or `{username}` it is a group search after the login. Without a placeholder
 * it is joined to `userFilter` by AND in the user search, so a user outside the group is not found and is refused
 * like a wrong password (AC-1902.6).
 *
 * Security review needed: a person must review this file before a merge (plan section 7).
 */
export class LdapAuthProvider implements AuthProvider {
  readonly id = 'ldap';
  readonly kind = 'form';
  readonly #deps: ProviderDeps;
  readonly #guard: LoginGuard;
  readonly #logKey = randomBytes(16);

  constructor(deps: ProviderDeps) {
    this.#deps = deps;
    this.#guard = new LoginGuard(deps.ctx.clock);
  }

  begin(): Promise<AuthStep> {
    return Promise.resolve({
      kind: 'form',
      fields: [
        { name: 'username', label: 'User name', type: 'text' },
        { name: 'password', label: 'Password', type: 'password' },
      ],
      saved: {},
    });
  }

  async complete(req: AuthRequest): Promise<AuthUser> {
    const { ctx, config } = this.#deps;
    const credentials = readCredentials(req.form);
    if (typeof credentials === 'string') throw ctx.error('permanent', credentials);
    const who = this.#who(credentials.username);
    const started = this.#guard.begin(limiterKey(credentials.username), sourceKey(req.remoteAddress));
    if (started.locked) throw this.#refusal(started, who);
    let session: Session | undefined;
    try {
      session = await this.#authenticate(credentials, started.attempt);
    } catch (error) {
      started.attempt.release();
      throw this.#serviceError(error);
    }
    if (session === undefined) {
      ctx.logger.warn('ldap login refused', { reason: 'bad-credentials', user: who });
      throw ctx.error('permanent', BAD_CREDENTIALS);
    }
    if (!isAllowed(config, session.groups)) {
      ctx.logger.warn('ldap login refused', { reason: 'not-in-group', user: who });
      throw ctx.error('permanent', 'Access denied');
    }
    ctx.logger.info('ldap login', { user: who, groups: session.groups.length });
    return toUser(config, session.entry, groupNames(config, session.groups));
  }

  /**
   * The error of a try that a limit stopped, and the log line. The source limit gives the text of a wrong password
   * and no wait time, so a client learns nothing about the user names. The log has no address.
   */
  #refusal(refused: Extract<GuardResult, { locked: true }>, who: string): OrchError {
    const { ctx } = this.#deps;
    if (refused.scope === 'source') {
      ctx.logger.warn('ldap login refused', { reason: 'source-limit', user: who });
      return ctx.error('permanent', BAD_CREDENTIALS);
    }
    ctx.logger.warn('ldap login refused', { reason: 'locked', user: who });
    const minutes = Math.ceil(refused.retryAfterMs / 60_000);
    return ctx.error('permanent', `Too many failed logins for this user. Try again in ${String(minutes)} minutes.`, { retryAfterMs: refused.retryAfterMs });
  }

  /** Binds the service account and reports the result. It changes nothing in the directory. */
  async checkService(): Promise<CheckResult> {
    const { config, connect, ctx } = this.#deps;
    const host = new URL(config.url).host;
    const password = await ctx.secrets.get(config.bindPasswordEnv);
    if (password === undefined) return { ok: false, message: `The environment variable ${config.bindPasswordEnv} is not set` };
    let connection: LdapConnection | undefined;
    try {
      connection = connect();
      const accepted = await connection.bind(config.bindDn, password);
      return accepted ? { ok: true, message: `The service account can bind to ${host}` } : { ok: false, message: `The directory at ${host} refused the service account` };
    } catch (error) {
      return { ok: false, message: `The directory at ${host} is not reachable: ${failureText(error)}` };
    } finally {
      await connection?.close();
    }
  }

  /** A short code for a user name. It uses a key that exists only in this process, so the logs never hold the typed text. */
  #who(username: string): string {
    return createHmac('sha256', this.#logKey).update(limiterKey(username)).digest('hex').slice(0, 12);
  }

  #serviceError(error: unknown): OrchError {
    const { ctx } = this.#deps;
    if (ctx.isOrchError(error)) return error;
    if (error instanceof SearchRefusedError) return this.#setupError(error.message);
    ctx.logger.warn('ldap directory problem', { error: error instanceof Error ? error.name : 'unknown', message: failureText(error) });
    return ctx.error('transient', 'The directory is not reachable, try again later');
  }

  #setupError(reason: string): OrchError {
    this.#deps.ctx.logger.error('ldap service account problem', { reason });
    return this.#deps.ctx.error('permanent', SETUP_ERROR);
  }

  async #authenticate(credentials: Credentials, attempt: LoginAttempt): Promise<Session | undefined> {
    const { config, connect, ctx } = this.#deps;
    const servicePassword = await ctx.secrets.get(config.bindPasswordEnv);
    if (servicePassword === undefined) throw this.#setupError('the bind password variable is not set');
    const service = connect();
    try {
      if (!(await service.bind(config.bindDn, servicePassword))) throw this.#setupError('the directory refused the service account');
      const entry = await this.#findUser(service, credentials.username);
      if (entry === undefined || !(await this.#userBind(entry.dn, credentials.password))) return undefined;
      attempt.succeed();
      return { entry, groups: await this.#findGroups(service, entry.dn, credentials.username) };
    } finally {
      await service.close();
    }
  }

  /** The user filter. A groupFilter without placeholder is joined to it by AND: only group members can be found. */
  #userSearchFilter(username: string): string {
    const { config } = this.#deps;
    const userPart = fillFilter(config.userFilter, { username });
    return config.groupFilter === undefined || hasPlaceholder(config.groupFilter) ? userPart : andFilters(userPart, config.groupFilter);
  }

  async #findUser(service: LdapConnection, username: string): Promise<LdapEntry | undefined> {
    const { config, ctx } = this.#deps;
    const filter = this.#userSearchFilter(username);
    let found: LdapEntry[];
    try {
      found = await service.search(config.baseDn, filter, userAttributes(config), 2);
    } catch (error) {
      if (!(error instanceof TooManyEntriesError)) throw error;
      found = [];
      ctx.logger.warn('ldap user filter is not unique', { user: this.#who(username) });
    }
    if (found.length > 1) ctx.logger.warn('ldap user filter is not unique', { user: this.#who(username) });
    const [entry] = found;
    return found.length === 1 && entry !== undefined && entry.dn !== '' ? entry : undefined;
  }

  async #userBind(dn: string, password: string): Promise<boolean> {
    const connection = this.#deps.connect();
    try {
      return await connection.bind(dn, password);
    } finally {
      await connection.close();
    }
  }

  async #findGroups(service: LdapConnection, dn: string, username: string): Promise<LdapEntry[]> {
    const { config } = this.#deps;
    if (config.groupFilter === undefined || !hasPlaceholder(config.groupFilter)) return [];
    const filter = fillFilter(config.groupFilter, { dn, username });
    return service.search(config.baseDn, filter, [config.groupNameAttribute], 1000);
  }
}
