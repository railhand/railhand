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

/** The kinds of local path that must not be in the title or the body of a pull request (AC-003.2). */
export type PrPathType = 'drive path' | 'UNC path' | 'user path' | 'file URL' | 'run root';

/** Where the first local path is. It has no part of the path. */
export interface PrTextFinding {
  section: string;
  line: number;
  type: PrPathType;
}

/** A path inside an `http` or `https` URL is allowed (AC-003.9). */
const WEB_URL = /https?:\/\/[^\s<>()"']+/gi;
/** `file:` is a URL scheme only at the start of a name, so `Dockerfile:/app` is not one. */
const FILE_URL = /(?<![A-Za-z0-9._-])file:[\\/]/i;
const DRIVE_PATH = /(?<![A-Za-z0-9])[A-Za-z]:[\\/]/;
const UNC_PATH = /(?<![A-Za-z0-9._-])(?:\\\\|\/\/)[A-Za-z0-9._$-]+[\\/]/;
/**
 * The forms of a user folder path (AC-312.8). Many web routes start with `/users/`, `/home/` or `/root/`, so the word alone is not enough.
 * The folders of the run and the home folder of this computer do not need these forms, because the run root check finds them.
 */
const USER_PATHS = [
  // `/Users/jdoe` with at least one capital letter. `/users/{id}` in lower case is a web route.
  /(?<![A-Za-z0-9._-])[\\/](?!users)[Uu][Ss][Ee][Rr][Ss][\\/]+[\p{L}\p{N}_.]/u,
  // `\users\jdoe` in any case, because a web route has no backslash.
  /(?<![A-Za-z0-9._-])\\users\\+[\p{L}\p{N}_.]/iu,
  // `/home/jdoe/notes`: a name and something below it. `/home/dashboard` is a web route.
  /(?<![A-Za-z0-9._-])[\\/]home[\\/]+[\p{L}\p{N}_.][^\\/\s"'`<>()[\]{},;|?#]*[\\/]+[^\\/\s"'`<>]/iu,
  // `/root/.ssh`, `/root/notes.txt` or `/root/work/notes`: a dot before a name, or a second part. `/root/items` is a web route.
  /(?<![A-Za-z0-9._-])[\\/]root[\\/]+[^\\/\s"'`<>()[\]{},;|?#]*(?:\.[\p{L}\p{N}_]|[\\/]+[^\\/\s"'`<>])/iu,
];
const DECODE_LEVELS = 2;

/**
 * One pattern for each folder of the run: either separator, any letter case, and only as a whole name.
 * A period after the folder is part of the name only when a name character follows, so a sentence end does not hide it (AC-003.6).
 */
function rootPatterns(roots: readonly string[]): RegExp[] {
  return roots
    .map((root) => root.replace(/[\\/]+$/, ''))
    .filter((root) => root !== '')
    .map((root) => {
      const source = root
        .split(/[\\/]/)
        .map((name) => name.replace(/[.*+?^${}()|[\]]/g, '\\$&'))
        .join('[\\\\/]');
      return new RegExp(`(?<![A-Za-z0-9._-])${source}(?![A-Za-z0-9_-]|\\.+[A-Za-z0-9_-])`, 'i');
    });
}

/** The character of a numeric HTML entity. `value` is `NN` or `xHH`. */
function numericEntity(entity: string, value: string): string {
  const code = Number(/^x/i.test(value) ? `0${value}` : value);
  return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
}

/**
 * One level of decoding (DEC-005). The pairs of backslashes go first, so the two backslashes of an encoded UNC path
 * (`%5C%5C`) are still two when this level is checked.
 */
function decodeOnce(text: string): string {
  return text
    .replaceAll('\\\\', '\\')
    .replace(/%(25|3a|2f|5c)/gi, (_match, hex: string) => String.fromCharCode(Number.parseInt(hex, 16)))
    .replaceAll('&colon;', ':')
    .replaceAll('&sol;', '/')
    .replaceAll('&bsol;', '\\')
    .replace(/&#(\d+|[xX][0-9a-fA-F]+);/g, numericEntity);
}

function pathType(text: string, roots: readonly RegExp[]): PrPathType | undefined {
  if (FILE_URL.test(text)) return 'file URL';
  if (roots.some((root) => root.test(text))) return 'run root';
  if (DRIVE_PATH.test(text)) return 'drive path';
  if (UNC_PATH.test(text)) return 'UNC path';
  return USER_PATHS.some((pattern) => pattern.test(text)) ? 'user path' : undefined;
}

/** Checks one line as it is and after each level of decoding. */
function lineType(line: string, roots: readonly RegExp[]): PrPathType | undefined {
  let text = line;
  for (let level = 0; level <= DECODE_LEVELS; level += 1) {
    const type = pathType(text.replace(WEB_URL, 'url'), roots);
    if (type !== undefined) return type;
    text = decodeOnce(text);
  }
  return undefined;
}

/** The section of a line is the heading above it. A heading line itself has the section `body`, so no heading text is repeated. */
function findInBody(body: string, roots: readonly RegExp[]): PrTextFinding | undefined {
  let section = 'body';
  let inFence = false;
  for (const [index, line] of body.split('\n').entries()) {
    const fence = line.trim().startsWith('```');
    if (fence) inFence = !inFence;
    const heading = !fence && !inFence && /^#{1,6}\s+\S/.test(line);
    const type = lineType(line, roots);
    if (type !== undefined) return { section: heading ? 'body' : section, line: index + 1, type };
    if (heading) section = line.replace(/^#{1,6}\s+/, '').trimEnd();
  }
  return undefined;
}

/**
 * The first local path in the title or the body of a pull request (AC-003.1, AC-003.6 to AC-003.9).
 * `roots` are the folders of the current run. The title is checked first.
 */
export function findLocalPath(title: string, body: string, roots: readonly string[]): PrTextFinding | undefined {
  const patterns = rootPatterns(roots);
  const type = lineType(title, patterns);
  return type === undefined ? findInBody(body, patterns) : { section: 'title', line: 1, type };
}

/** The error text of a finding. It never has the matched text (AC-003.2). */
export function localPathError(finding: PrTextFinding): string {
  return `The pull request text has a local path in section "${finding.section}" at line ${String(finding.line)} (type: ${finding.type}).`;
}
