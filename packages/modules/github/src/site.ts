/** The URLs of one GitHub site. */
export interface Site {
  /** The REST base URL without a trailing slash. */
  apiUrl: string;
  graphqlUrl: string;
  /** For example `https://github.com`. Used for pull request URLs and for the git extra header. */
  webOrigin: string;
  /** The host (with port) of `webOrigin`. */
  webHost: string;
}

/** What the config check says about a refused `apiUrl`. */
export const API_URL_HELP = 'Use https://api.github.com or https://<host>/api/v3. Plain http is accepted only for 127.0.0.1, localhost and [::1]';

const API_V3 = '/api/v3';
/** The names of this computer, as `URL.hostname` writes them. The same list as in `auth-oidc`. */
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
/** The API host of Enterprise Cloud with data residency. Another `api.` host is refused, so a typing error never gets the token. */
const RESIDENCY_HOST = /^api\.[^.]+\.ghe\.com$/;

/**
 * True for `https`, and for `http` to this computer only (AC-1202.7, D-147). The token goes to the REST URL, the GraphQL URL
 * and the web origin of the site, and all three take the scheme and the host of `apiUrl` (or, for data residency, its parent host).
 */
function keepsTokenPrivate(url: URL): boolean {
  return url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname));
}

function build(apiUrl: string, graphqlUrl: string, webOrigin: string): Site {
  return { apiUrl, graphqlUrl, webOrigin, webHost: new URL(webOrigin).host };
}

/**
 * Derives the site URLs from `apiUrl` (AC-1201.1).
 * Supported: `https://api.github.com`, Enterprise Server `https://<host>/api/v3`
 * and Enterprise Cloud with data residency `https://api.<name>.ghe.com`.
 * Returns `undefined` for any other URL, also for plain `http` to another computer (AC-1202.7).
 */
export function deriveSite(apiUrl: string): Site | undefined {
  let url: URL;
  try {
    url = new URL(apiUrl.replace(/\/+$/, ''));
  } catch {
    return undefined;
  }
  if (!keepsTokenPrivate(url)) return undefined;
  const path = url.pathname.replace(/\/+$/, '');
  const base = `${url.protocol}//${url.host}`;
  if (url.host === 'api.github.com' && path === '') return build(base, `${base}/graphql`, 'https://github.com');
  if (path.endsWith(API_V3)) {
    const prefix = path.slice(0, -API_V3.length);
    return build(`${base}${path}`, `${base}${prefix}/api/graphql`, `${base}${prefix}`);
  }
  if (RESIDENCY_HOST.test(url.hostname) && path === '') {
    return build(base, `${base}/graphql`, `${url.protocol}//${url.host.slice('api.'.length)}`);
  }
  return undefined;
}
