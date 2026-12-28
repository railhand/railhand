/** `127.0.0.0/8` in the dotted form that `URL` gives for every way to write an IPv4 address. */
const IPV4_LOOPBACK = /^127(?:\.\d{1,3}){3}$/;
/** `::1`, and `127.0.0.0/8` mapped into IPv6, in the form that `URL` gives. */
const IPV6_LOOPBACK = /^\[(?:::1|::ffff:7f[0-9a-f]{2}:[0-9a-f]{1,4})\]$/;

/** True for a host that points to the computer of the reader, so another person cannot open the link. */
function isLoopback(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  return IPV4_LOOPBACK.test(host) || IPV6_LOOPBACK.test(host);
}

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
  if (isLoopback(url.hostname)) return fallback;
  return value;
}
