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

const API_V3 = '/api/v3';
/** The API host of Enterprise Cloud with data residency. Another `api.` host is refused, so a typing error never gets the token. */
const RESIDENCY_HOST = /^api\.[^.]+\.ghe\.com$/;

function build(apiUrl: string, graphqlUrl: string, webOrigin: string): Site {
  return { apiUrl, graphqlUrl, webOrigin, webHost: new URL(webOrigin).host };
}

/**
 * Derives the site URLs from `apiUrl` (AC-1201.1).
 * Supported: `https://api.github.com`, Enterprise Server `https://<host>/api/v3`
 * and Enterprise Cloud with data residency `https://api.<name>.ghe.com`.
 * Returns `undefined` for any other URL.
 */
export function deriveSite(apiUrl: string): Site | undefined {
  let url: URL;
  try {
    url = new URL(apiUrl.replace(/\/+$/, ''));
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return undefined;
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
