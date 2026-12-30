import {
  Client,
  ConstraintViolationError,
  FilterParser,
  InappropriateAuthError,
  InsufficientAccessError,
  InvalidCredentialsError,
  NoSuchObjectError,
  SizeLimitExceededError,
  UnwillingToPerformError,
} from 'ldapts';
import type { ClientOptions, Entry, SearchOptions, SearchResult } from 'ldapts';
import { isLdapsUrl } from './config.ts';
import { SearchRefusedError, TooManyEntriesError, type ConnectSettings, type LdapConnect, type LdapConnection, type LdapEntry } from './connection.ts';

/** The part of the `ldapts` `Client` that this plugin uses. A test can give a fake. */
export interface LdaptsClient {
  bind(dn: string, password?: string): Promise<void>;
  search(baseDn: string, options?: SearchOptions): Promise<SearchResult>;
  unbind(): Promise<void>;
}

function texts(value: Entry[string]): string[] {
  const list = Array.isArray(value) ? value : [value];
  return list.map((item) => (typeof item === 'string' ? item : item.toString('utf8')));
}

function toEntry(entry: Entry): LdapEntry {
  const attributes: Record<string, string[]> = {};
  for (const [name, value] of Object.entries(entry)) {
    if (name !== 'dn') attributes[name] = texts(value);
  }
  return { dn: entry.dn, attributes };
}

/**
 * The answers that refuse a bind. Besides wrong credentials, a directory can refuse an account that is inactive or
 * locked by its password policy with another result code. These tries are failed logins too.
 */
const BIND_REFUSALS = [InvalidCredentialsError, InappropriateAuthError, UnwillingToPerformError, ConstraintViolationError];

/** The error of the seam for an error of a search. */
function searchError(error: unknown): unknown {
  if (error instanceof SizeLimitExceededError) return new TooManyEntriesError();
  if (error instanceof NoSuchObjectError || error instanceof InsufficientAccessError) return new SearchRefusedError();
  return error;
}

/**
 * True when `ldapts` can read the filter. Do not pass on the error of the parser: its text holds the whole filter,
 * and a filled filter has the typed user name, which is sometimes a password that was typed in the wrong field.
 */
export function isReadableFilter(filter: string): boolean {
  try {
    FilterParser.parseString(filter);
    return true;
  } catch {
    return false;
  }
}

/** The largest limit that the server gets as `sizeLimit`. The user search asks for 2 entries only. */
const MAX_SERVER_LIMIT = 2;
/** The page size of a longer search. */
const PAGE_SIZE = 500;

/**
 * How to limit a search. With a `sizeLimit`, `ldapts` gives a cut list without an error when the server stops at a
 * limit. For the user search this is fine, because a cut list still shows that the filter is not unique. A group list
 * must be complete, so it is read in pages without `sizeLimit`. Then a cut is an error.
 */
function sizeOptions(limit: number): SearchOptions {
  return limit <= MAX_SERVER_LIMIT ? { sizeLimit: limit } : { paged: { pageSize: PAGE_SIZE } };
}

function connectionOf(client: LdaptsClient, timeoutMs: number): LdapConnection {
  return {
    async bind(dn, password) {
      if (dn === '' || password === '') return false;
      try {
        await client.bind(dn, password);
        return true;
      } catch (error) {
        if (BIND_REFUSALS.some((refusal) => error instanceof refusal)) return false;
        throw error;
      }
    },
    async search(baseDn, filter, attributes, limit) {
      if (!isReadableFilter(filter)) throw new Error('The search filter cannot be read');
      const options: SearchOptions = { scope: 'sub', filter, attributes, ...sizeOptions(limit), timeLimit: Math.ceil(timeoutMs / 1000), derefAliases: 'never' };
      let found: Entry[];
      try {
        found = (await client.search(baseDn, options)).searchEntries;
      } catch (error) {
        throw searchError(error);
      }
      if (found.length > limit) throw new TooManyEntriesError();
      return found.map(toEntry);
    },
    async close() {
      try {
        await client.unbind();
      } catch {
        // The connection is closed or never opened. There is nothing to clean up.
      }
    },
  };
}

/**
 * The only place that creates an `ldapts` client (AC-1902.5). The URL must be `ldaps://`. The certificate and
 * the host name are always checked and TLS 1.2 is the oldest version. There is no setting to turn that off.
 */
export function createLdaptsConnect(settings: ConnectSettings, make: (options: ClientOptions) => LdaptsClient = (options) => new Client(options)): LdapConnect {
  if (!isLdapsUrl(settings.url)) throw new Error('The LDAP URL must start with ldaps://');
  return () => {
    const tlsOptions: NonNullable<ClientOptions['tlsOptions']> = { rejectUnauthorized: true, minVersion: 'TLSv1.2' };
    if (settings.ca !== undefined) tlsOptions.ca = settings.ca;
    return connectionOf(make({ url: settings.url, timeout: settings.timeoutMs, connectTimeout: settings.timeoutMs, tlsOptions }), settings.timeoutMs);
  };
}
