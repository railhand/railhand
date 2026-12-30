import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

interface Rule {
  readonly pattern: RegExp;
  readonly replacement: string;
}

const TOKEN = 'REDACTED_TOKEN';

/** Order matters: tokens first, then emails, then home folders. */
const RULES: readonly Rule[] = [
  { pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, replacement: TOKEN },
  { pattern: /\bgithub_pat_[A-Za-z0-9_]{20,}/g, replacement: TOKEN },
  { pattern: /\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/g, replacement: TOKEN },
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: TOKEN },
  { pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}/g, replacement: TOKEN },
  { pattern: /\bnpm_[A-Za-z0-9]{20,}/g, replacement: TOKEN },
  { pattern: /\b(https:\/\/hooks\.slack\.com\/services\/)[A-Za-z0-9]+\/[A-Za-z0-9]+\/[A-Za-z0-9]+/g, replacement: `$1${TOKEN}` },
  { pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, replacement: TOKEN },
  { pattern: /\b(Bearer )[A-Za-z0-9._~+/=-]{20,}/g, replacement: `$1${TOKEN}` },
  { pattern: /\b(Authorization["']?\s*[:=]\s*["']?Basic )(?!REDACTED_TOKEN)[A-Za-z0-9+/=]{8,}/gi, replacement: `$1${TOKEN}` },
  { pattern: /[A-Za-z0-9._%+-]+@(?!example\.com\b)[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g, replacement: 'user@example.com' },
  { pattern: /\/Users\/(?!user\b)[^/\\\s"']+/g, replacement: '/Users/user' },
  { pattern: /\/home\/(?!user\b)[^/\\\s"']+/g, replacement: '/home/user' },
  { pattern: /([A-Za-z]:)(\\\\|\\)Users\2(?!user\b)[^\\/\s"']+/g, replacement: '$1$2Users$2user' },
];

/** A home folder path, as the last three rules find it. The group is the user name. */
const HOME_NAME = /(?:\/(?:Users|home)\/|[A-Za-z]:(?:\\\\|\\)Users(?:\\\\|\\))(?!user\b)([^/\\\s"']+)/g;

/**
 * Claude Code writes a project path as one folder name, with `-` for each character that is not a letter or digit,
 * for example `-Users-jdoe-project`. Gives the rules for this form of the user names that the text has in home folder paths.
 */
function encodedNameRules(input: string): Rule[] {
  const names = new Set([...input.matchAll(HOME_NAME)].map((match) => (match[1] ?? '').replace(/[^A-Za-z0-9]/g, '-')));
  // The longest name first, so that `jdoe-x` is replaced as a whole and not only its part `jdoe`.
  return [...names]
    .filter((name) => /[A-Za-z0-9]/.test(name))
    .sort((a, b) => b.length - a.length)
    .map((name) => ({ pattern: new RegExp(`(?<=-(?:Users|home)-)${name}(?![A-Za-z0-9])`, 'g'), replacement: 'user' }));
}

/** Result of a scrub: the new text and the number of replacements. */
export interface ScrubResult {
  readonly text: string;
  readonly count: number;
}

/**
 * Replaces tokens, email addresses and home folder paths with placeholders (AC-1307.3), also the user name in an
 * encoded project path.
 * The result is stable: scrubbing it again changes nothing.
 */
export function scrubText(input: string): ScrubResult {
  let text = input;
  let count = 0;
  for (const { pattern, replacement } of [...RULES, ...encodedNameRules(input)]) {
    count += text.match(pattern)?.length ?? 0;
    text = text.replace(pattern, replacement);
  }
  return { text, count };
}

async function collectFiles(path: string): Promise<string[]> {
  if (!(await stat(path)).isDirectory()) return [path];
  const files: string[] = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const next = join(path, entry.name);
    if (entry.isDirectory()) files.push(...(await collectFiles(next)));
    else if (entry.isFile()) files.push(next);
  }
  return files.sort();
}

/**
 * Command line: `scrub-fixture [--check] <file or folder>...`
 * Rewrites the files in place. With `--check` it only reports and returns 1 when a file needs a scrub.
 */
export async function main(argv: string[], log: Log): Promise<number> {
  const check = argv.includes('--check');
  const paths = argv.filter((arg) => arg !== '--check');
  if (paths.length === 0) {
    log('Usage: npm run scrub-fixture -- [--check] <file or folder>...');
    return 2;
  }
  let dirty = 0;
  for (const path of paths) {
    let files: string[];
    try {
      files = await collectFiles(path);
    } catch {
      log(`Cannot read ${path}`);
      return 2;
    }
    for (const file of files) {
      const { text, count } = scrubText(await readFile(file, 'utf8'));
      if (count === 0) continue;
      dirty += 1;
      log(`${check ? 'needs scrub' : 'scrubbed'} ${file} (${String(count)} replacements)`);
      if (!check) await writeFile(file, text);
    }
  }
  return check && dirty > 0 ? 1 : 0;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), consoleLog);
}
