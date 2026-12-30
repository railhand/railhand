/** One entry of a directory search. Attribute values are text. */
export interface LdapEntry {
  dn: string;
  attributes: Record<string, string[]>;
}

/**
 * The small seam between the plugin and the `ldapts` library. Only `ldapts-client.ts` knows the library,
 * so tests can use a fake directory.
 */
export interface LdapConnection {
  /** True when the directory accepts the bind, false when it refuses the account or the password. Other problems throw. */
  bind(dn: string, password: string): Promise<boolean>;
  /** A subtree search. At most `limit` entries. Throws `TooManyEntriesError` when there are more, and `SearchRefusedError`. */
  search(baseDn: string, filter: string, attributes: string[], limit: number): Promise<LdapEntry[]>;
  /** Ends the connection. It never throws. */
  close(): Promise<void>;
}

/** Makes a new connection. The connection is opened on first use. */
export type LdapConnect = () => LdapConnection;

/** What a connection needs to know. */
export interface ConnectSettings {
  /** An `ldaps://` URL. */
  url: string;
  timeoutMs: number;
  /** Extra trusted certificates in PEM text. */
  ca?: string[];
}

/** The directory refused the search itself. The setup is wrong: a try again does not help. */
export class SearchRefusedError extends Error {
  constructor() {
    super('The directory refused the search. Check ldap.baseDn and the read rights of the service account');
    this.name = 'SearchRefusedError';
  }
}

/** The search has more entries than the limit. */
export class TooManyEntriesError extends Error {
  constructor() {
    super('The search has more entries than the limit');
    this.name = 'TooManyEntriesError';
  }
}
