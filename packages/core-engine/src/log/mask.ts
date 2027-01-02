/** The replacement text for a secret. */
export const MASK = '***';

const MIN_SECRET_LENGTH = 4;

/** Known token formats (AC-804.2). Each match is replaced as a whole. */
const TOKEN_PATTERNS: RegExp[] = [
  /\bgithub_pat_[A-Za-z0-9_]+/g,
  /\bgh[posur]_[A-Za-z0-9_]+/g,
  /\bxox[a-z]?-[A-Za-z0-9-]+/g,
  /\bsk-ant-[A-Za-z0-9_-]+/g,
];

/** A run of characters that a JWT token can have. The dot joins the parts of a token. */
const DOTTED_RUN = /[A-Za-z0-9_.-]+/g;
/** The start of a JWT token inside one part: `eyJ` that does not go on a word, with at least one more character. */
const JWT_START = /(?<![A-Za-z0-9_])eyJ(?=[A-Za-z0-9_-])/;

const AUTH_HEADER = /\b(Bearer|Basic) +[A-Za-z0-9._~+/=-]+/gi;
/**
 * `@` and the domain of an email address. The part before `@` is read backwards from here, because a pattern that starts
 * with that part takes quadratic time on a long line with no `@`, such as the progress dots of a test run.
 */
const EMAIL_DOMAIN = /@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const EMAIL_LOCAL_CHAR = /[A-Za-z0-9._%+-]/;
/** The most characters before `@`. A whole address has at most 254. */
const MAX_LOCAL_LENGTH = 253;

/**
 * Hides the JWT tokens (`eyJ` header, a dot, a payload, and an optional dot and signature) of one run. It looks at each
 * part between two dots once, so its time grows only with the length.
 */
function maskJwtRun(run: string): string {
  const parts = run.split('.');
  const kept: string[] = [];
  for (let index = 0; index < parts.length; index += 1) {
    const part = parts[index] ?? '';
    const start = (parts[index + 1] ?? '') === '' ? -1 : part.search(JWT_START);
    if (start < 0) {
      kept.push(part);
      continue;
    }
    kept.push(`${part.slice(0, start)}${MASK}`);
    // The payload and the signature are a part of the token.
    index += 2;
  }
  return kept.join('.');
}

/** Where each email address of a text starts, has its `@` and ends. */
function emailSpans(text: string): { start: number; at: number; end: number }[] {
  const spans: { start: number; at: number; end: number }[] = [];
  let done = 0;
  for (const match of text.matchAll(EMAIL_DOMAIN)) {
    const limit = Math.max(done, match.index - MAX_LOCAL_LENGTH);
    let start = match.index;
    while (start > limit && EMAIL_LOCAL_CHAR.test(text.charAt(start - 1))) start -= 1;
    if (start === match.index) continue;
    done = match.index + match[0].length;
    spans.push({ start, at: match.index, end: done });
  }
  return spans;
}

/** The email addresses of a text, in lower case. */
export function emailsIn(text: string): string[] {
  return emailSpans(text).map(({ start, end }) => text.slice(start, end).toLowerCase());
}

/** Keeps the first character of the part before `@` and the domain of each email address (`j***@example.com`). */
function maskEmails(text: string, keep: ReadonlySet<string> | undefined): string {
  let result = '';
  let done = 0;
  for (const { start, at, end } of emailSpans(text)) {
    if (keep?.has(text.slice(start, end).toLowerCase()) === true) continue;
    result += `${text.slice(done, start + 1)}${MASK}${text.slice(at, end)}`;
    done = end;
  }
  return result + text.slice(done);
}

/**
 * Replaces secret values, known token formats, `Bearer` and `Basic` values and email addresses (AC-804.2).
 * Secrets shorter than 4 characters are ignored, because they would damage normal text.
 * The longest secret is replaced first. An email address of `keepEmails` (in lower case) stays readable (AC-313.6).
 * A secret or a token is hidden also when it is in that list.
 */
export function mask(text: string, secrets: readonly string[], keepEmails?: ReadonlySet<string>): string {
  let result = text;
  const usable = secrets.filter((secret) => secret.length >= MIN_SECRET_LENGTH).sort((a, b) => b.length - a.length);
  for (const secret of usable) result = result.split(secret).join(MASK);
  for (const pattern of TOKEN_PATTERNS) result = result.replace(pattern, MASK);
  if (result.includes('eyJ')) result = result.replace(DOTTED_RUN, (run) => (run.includes('eyJ') ? maskJwtRun(run) : run));
  return maskEmails(result.replace(AUTH_HEADER, `$1 ${MASK}`), keepEmails);
}

/** Keeps the secret values that were read in this process, so every log line can hide them. */
export class Masker {
  private readonly secrets = new Set<string>();

  /** Adds a secret value. Empty and missing values are ignored. */
  register(value: string | undefined): void {
    if (value !== undefined && value !== '') this.secrets.add(value);
  }

  /** The registered values. */
  get values(): string[] {
    return [...this.secrets];
  }

  /** Masks a text with the registered secrets and the known formats. */
  mask(text: string, keepEmails?: ReadonlySet<string>): string {
    return mask(text, this.values, keepEmails);
  }
}

/** Masks every string value of a JSON like value (keys stay as they are). */
export function maskValue<T>(value: T, masker: Masker): T {
  return maskAny(value, masker) as T;
}

function maskAny(value: unknown, masker: Masker): unknown {
  if (typeof value === 'string') return masker.mask(value);
  if (Array.isArray(value)) return value.map((item: unknown) => maskAny(item, masker));
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).map(([key, item]) => [key, maskAny(item, masker)] as const);
    return Object.fromEntries(entries);
  }
  return value;
}
