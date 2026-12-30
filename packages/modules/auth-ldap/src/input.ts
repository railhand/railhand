import { isIPv6 } from 'node:net';

/** The most characters of a user name that the plugin accepts. */
export const MAX_USERNAME = 256;
/** The most characters of a password that the plugin accepts. */
export const MAX_PASSWORD = 1024;

/** The text of a refused login for a wrong user name or password. It is the same for both on purpose. */
export const BAD_CREDENTIALS = 'Wrong user name or password';

/** The values of the login form. */
export interface Credentials {
  username: string;
  password: string;
}

function hasControlCharacter(text: string): boolean {
  return Array.from(text).some((char) => {
    const code = char.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

/**
 * Reads the form fields. Returns the credentials, or the text of the problem for the user.
 * An empty password is refused here, because a simple bind with an empty password is an anonymous bind
 * on many servers and would look like a good login.
 */
export function readCredentials(form: Record<string, string>): Credentials | string {
  const username = (form.username ?? '').trim();
  const password = form.password ?? '';
  if (username === '' || password === '') return 'Enter your user name and password';
  if (username.length > MAX_USERNAME || hasControlCharacter(username)) return 'The user name is not valid';
  if (password.length > MAX_PASSWORD || password.includes('\u0000')) return 'The password is not valid';
  return { username, password };
}

/**
 * The key of the lockout table: the same user name in other letter case or form is the same key.
 * A directory ignores extra spaces inside a name, so a run of spaces counts as one space.
 */
export function limiterKey(username: string): string {
  return username.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ');
}

const DOTTED_TAIL = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/** The eight 16-bit groups of an IPv6 address, or `undefined` when the text is not an IPv6 address. */
function ipv6Groups(text: string): number[] | undefined {
  const address = text.split('%')[0] ?? '';
  if (!isIPv6(address)) return undefined;
  const dotted = DOTTED_TAIL.exec(address);
  const plain = dotted === null ? address : `${dotted[1] ?? ''}${((Number(dotted[2]) << 8) + Number(dotted[3])).toString(16)}:${((Number(dotted[4]) << 8) + Number(dotted[5])).toString(16)}`;
  const [head = '', tail] = plain.split('::');
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const fill = tail === undefined ? [] : Array.from({ length: 8 - left.length - right.length }, () => '0');
  return [...left, ...fill, ...right].map((group) => Number.parseInt(group, 16));
}

/**
 * The key of the source tables, or `undefined` when the request has no address.
 * The same address in other letter case, or as an IPv4 address mapped into IPv6, is the same key.
 * An IPv6 address is grouped by its first 64 bits, because one client usually owns a whole /64 (AC-1902.8).
 */
export function sourceKey(address: string | undefined): string | undefined {
  const text = (address ?? '').trim().toLowerCase();
  if (text === '') return undefined;
  const groups = ipv6Groups(text);
  if (groups === undefined) return text;
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const octets = [groups[6] ?? 0, groups[7] ?? 0].flatMap((group) => [group >> 8, group & 255]);
    return octets.map(String).join('.');
  }
  return `${groups.slice(0, 4).map((group) => group.toString(16)).join(':')}::/64`;
}
