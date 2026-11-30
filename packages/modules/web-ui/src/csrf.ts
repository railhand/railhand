import type { IncomingHttpHeaders } from 'node:http';

/** What the server accepts as its own address. */
export interface Origins {
  /** The accepted `Host` header values, in lower case. */
  hosts: string[];
  /** The scheme of the origin, `http` or `https`. */
  scheme: 'http' | 'https';
}

/** Local mode: only `127.0.0.1:<port>` and `localhost:<port>` (AC-1702.3). */
export function localOrigins(port: number): Origins {
  return { hosts: [`127.0.0.1:${String(port)}`, `localhost:${String(port)}`], scheme: 'http' };
}

/** Service mode: only the host of `web.publicUrl`. */
export function publicOrigins(publicUrl: string): Origins {
  const url = new URL(publicUrl);
  return { hosts: [url.host.toLowerCase()], scheme: url.protocol === 'https:' ? 'https' : 'http' };
}

/** True when the `Host` header is one of the accepted values. */
export function hostAllowed(headers: IncomingHttpHeaders, origins: Origins): boolean {
  const host = headers.host;
  return typeof host === 'string' && origins.hosts.includes(host.toLowerCase());
}

/** The origin of the server for a checked `Host` header, for example `http://127.0.0.1:8787`. */
export function originOf(host: string, origins: Origins): string {
  return `${origins.scheme}://${host.toLowerCase()}`;
}

/**
 * True when the `Origin` header is the origin of this server (AC-1702.2).
 * A missing `Origin` is refused: browsers send it with every `POST`.
 */
export function originAllowed(headers: IncomingHttpHeaders, origins: Origins): boolean {
  const origin = headers.origin;
  const host = headers.host;
  if (typeof origin !== 'string' || typeof host !== 'string') return false;
  return origin === originOf(host, origins);
}
