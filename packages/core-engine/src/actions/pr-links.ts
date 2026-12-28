/** Hosts that a browser cannot reach from another computer. */
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

/**
 * The text after a link label of a pull request (AC-312.3).
 * It gives `value` unchanged only for an absolute `http` or `https` URL with a host, no user, no password
 * and a host that is not loopback. Every other value gives `fallback` unchanged, so a local path never reaches a pull request.
 */
export function safePrLink(value: string, fallback: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return fallback;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return fallback;
  if (url.hostname === '') return fallback;
  if (url.username !== '' || url.password !== '') return fallback;
  if (LOOPBACK_HOSTS.has(url.hostname.toLowerCase())) return fallback;
  return value;
}
