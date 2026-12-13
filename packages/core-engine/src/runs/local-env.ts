const PROXY_NAMES = ['http_proxy', 'https_proxy', 'all_proxy'];
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'];

/** True when the env has a proxy variable with a value, in any case (AC-608.3). */
function hasProxy(env: Record<string, string>): boolean {
  return Object.entries(env).some(([name, value]) => PROXY_NAMES.includes(name.toLowerCase()) && value.trim() !== '');
}

/** The hosts that the no-proxy list must have for this server: the loopback names for a loopback address, else the host name (AC-608.3 step 4). */
function hostsOf(baseUrl: string): string[] {
  const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, '');
  return LOOPBACK.includes(host) ? LOOPBACK : [host];
}

/**
 * Adds the host of the local server to `NO_PROXY` and `no_proxy` when the env has a proxy variable (AC-608.3), so a request to the
 * server does not go through the proxy. The list is trimmed, cleaned and without repeats. A `*` entry keeps the list as it is.
 * Without a proxy variable the env is returned unchanged.
 */
export function withLocalNoProxy(env: Record<string, string>, baseUrl: string): Record<string, string> {
  if (!hasProxy(env)) return env;
  const start = env.NO_PROXY ?? env.no_proxy ?? '';
  const entries = [...new Set(start.split(',').map((entry) => entry.trim()).filter((entry) => entry !== ''))];
  if (!entries.includes('*')) {
    for (const host of hostsOf(baseUrl)) if (!entries.includes(host)) entries.push(host);
  }
  const value = entries.join(',');
  return { ...env, NO_PROXY: value, no_proxy: value };
}

/**
 * Removes the cloud credentials from the env of a run (AC-608.2). On `win32` the names are compared without case.
 * `keep` is a name that stays, the variable of the key of the local server.
 */
export function dropCredentials(env: Record<string, string>, names: readonly string[], platform: NodeJS.Platform, keep?: string): Record<string, string> {
  const norm = (name: string): string => (platform === 'win32' ? name.toUpperCase() : name);
  const dropped = new Set(names.map(norm));
  const kept = keep === undefined ? undefined : norm(keep);
  return Object.fromEntries(Object.entries(env).filter(([name]) => norm(name) === kept || !dropped.has(norm(name))));
}
