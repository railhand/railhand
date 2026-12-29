/** The replacement text for a secret. */
export const MASK = '***';

const MIN_SECRET_LENGTH = 4;

/** Known token formats (AC-804.2). Each match is replaced as a whole. */
const TOKEN_PATTERNS: RegExp[] = [
  /\bgithub_pat_[A-Za-z0-9_]+/g,
  /\bgh[posur]_[A-Za-z0-9_]+/g,
  /\bxox[a-z]?-[A-Za-z0-9-]+/g,
  /\bsk-ant-[A-Za-z0-9_-]+/g,
  /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]*)?/g,
];

const AUTH_HEADER = /\b(Bearer|Basic) +[A-Za-z0-9._~+/=-]+/gi;
/**
 * The part before `@` has a length limit of 253 (a whole address has at most 254). Without it, the search on a long line
 * with no `@`, such as the progress dots of a test run, takes quadratic time and blocks the process.
 */
const EMAIL = /([A-Za-z0-9._%+-])[A-Za-z0-9._%+-]{0,252}@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;

/**
 * Replaces secret values, known token formats, `Bearer` and `Basic` values and email addresses (AC-804.2).
 * Secrets shorter than 4 characters are ignored, because they would damage normal text.
 * The longest secret is replaced first.
 */
export function mask(text: string, secrets: readonly string[]): string {
  let result = text;
  const usable = secrets.filter((secret) => secret.length >= MIN_SECRET_LENGTH).sort((a, b) => b.length - a.length);
  for (const secret of usable) result = result.split(secret).join(MASK);
  for (const pattern of TOKEN_PATTERNS) result = result.replace(pattern, MASK);
  result = result.replace(AUTH_HEADER, `$1 ${MASK}`);
  return result.replace(EMAIL, `$1${MASK}@$2`);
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
  mask(text: string): string {
    return mask(text, this.values);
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
