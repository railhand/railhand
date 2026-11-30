/** Reading and writing the paths of a `git diff` header. Git writes a path in C-style quotes when it has a quote, a backslash or a control character. */

const ESCAPES: Record<string, number> = { a: 7, b: 8, t: 9, n: 10, v: 11, f: 12, r: 13, '"': 34, '\\': 92 };

/** Decodes the inside of a C-quoted path (without the outer quotes). Octal escapes are UTF-8 bytes. */
function decodeQuoted(inner: string): string | undefined {
  const bytes: number[] = [];
  for (let index = 0; index < inner.length; index += 1) {
    const char = inner.charAt(index);
    if (char !== '\\') {
      bytes.push(...Buffer.from(char, 'utf8'));
      continue;
    }
    const next = inner.charAt(index + 1);
    const octal = /^[0-3][0-7]{2}/u.exec(inner.slice(index + 1, index + 4));
    if (octal !== null) {
      bytes.push(parseInt(octal[0], 8));
      index += 3;
    } else if (next in ESCAPES) {
      bytes.push(ESCAPES[next] ?? 0);
      index += 1;
    } else return undefined;
  }
  return Buffer.from(bytes).toString('utf8');
}

/** The end index (exclusive) of the quoted token that starts at `start`, or `undefined` when it has no closing quote. */
function quotedEnd(text: string, start: number): number | undefined {
  for (let index = start + 1; index < text.length; index += 1) {
    if (text.charAt(index) === '\\') index += 1;
    else if (text.charAt(index) === '"') return index + 1;
  }
  return undefined;
}

/** Turns the path of a `---`, `+++`, `rename from` or `rename to` line into a plain path. Git adds a tab after a path with a space. */
export function readPathToken(token: string): string | undefined {
  const text = token.replace(/\t$/u, '');
  if (!text.startsWith('"')) return text;
  return text.length >= 2 && quotedEnd(text, 0) === text.length ? decodeQuoted(text.slice(1, -1)) : undefined;
}

function needsQuote(char: string): boolean {
  const code = char.charCodeAt(0);
  return char === '"' || char === '\\' || code < 32 || code === 127;
}

/** Quotes a path like git does, when it needs it. */
export function quotePath(path: string): string {
  const chars = Array.from(path);
  if (!chars.some(needsQuote)) return path;
  const escaped = chars.map((char) => {
    const code = char.charCodeAt(0);
    const name = Object.entries(ESCAPES).find(([, value]) => value === code)?.[0];
    if (name !== undefined) return `\\${name}`;
    return code < 32 || code === 127 ? `\\${code.toString(8).padStart(3, '0')}` : char;
  });
  return `"${escaped.join('')}"`;
}

/** The two paths of a `diff --git` header, with the `a/` and `b/` prefixes removed. */
export interface HeaderPaths {
  oldPath: string;
  newPath: string;
}

function dropPrefix(path: string | undefined, prefix: string): string | undefined {
  return path?.startsWith(prefix) === true ? path.slice(prefix.length) : undefined;
}

function plainPair(rest: string): HeaderPaths | undefined {
  const half = (rest.length - 1) / 2;
  if (Number.isInteger(half) && rest.charAt(half) === ' ') {
    const first = dropPrefix(rest.slice(0, half), 'a/');
    const second = dropPrefix(rest.slice(half + 1), 'b/');
    if (first !== undefined && first === second) return { oldPath: first, newPath: second };
  }
  const match = /^a\/(.+) b\/(.+)$/u.exec(rest);
  return match === null ? undefined : { oldPath: match[1] ?? '', newPath: match[2] ?? '' };
}

/**
 * Reads the text after `diff --git `. It handles quoted paths and paths with spaces. Gives `undefined` when it cannot read the line,
 * so the caller can fail instead of using a wrong path.
 */
export function parseHeaderPaths(rest: string): HeaderPaths | undefined {
  let first: string | undefined;
  let tail: string;
  if (rest.startsWith('"')) {
    const end = quotedEnd(rest, 0);
    if (end === undefined || rest.charAt(end) !== ' ') return undefined;
    first = readPathToken(rest.slice(0, end));
    tail = rest.slice(end + 1);
  } else {
    const split = rest.indexOf(' "b/');
    if (split < 0) return plainPair(rest);
    first = rest.slice(0, split);
    tail = rest.slice(split + 1);
  }
  const second = readPathToken(tail);
  const oldPath = dropPrefix(first, 'a/');
  const newPath = dropPrefix(second, 'b/');
  return oldPath === undefined || newPath === undefined ? undefined : { oldPath, newPath };
}
