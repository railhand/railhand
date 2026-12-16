import { readFile, writeFile } from 'node:fs/promises';
import { join, posix, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/cli.ts';
import { listRepoFiles } from './lib/files.ts';
import type { Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/** One target repository of the 1.0 split (architecture section 2). */
export interface RepoEntry {
  /** Repository name, for example `railhand-core`. */
  readonly name: string;
  /** Public web URL of the repository without a trailing slash. */
  readonly url: string;
  /** Default branch name for `/blob/<branch>/` URLs. Defaults to `main`. */
  readonly branch?: string;
  /** Repository-relative folder or file prefixes that belong to this repository. */
  readonly folders: readonly string[];
}

/**
 * Folder mapping for splitting the monorepo into public repositories (FR-2310, architecture section 2).
 * Paths under `shared` are copied into every repository, so links to them stay relative.
 */
export interface RepoMapping {
  readonly repos: readonly RepoEntry[];
  readonly shared?: readonly string[];
  /** Repository name used for files that live in `shared`, such as the root `README.md`. */
  readonly currentRepo?: string;
}

/** Options for building the default 1.0 split mapping of architecture section 2. */
export interface DefaultMappingOptions {
  /** GitHub organization or owner name. Defaults to `railhand`. */
  readonly org?: string;
  /** Default branch name. Defaults to `main`. */
  readonly branch?: string;
  /** Current repository name for shared files such as the root `README.md`. */
  readonly currentRepo?: string;
}

const DEFAULT_ORG = 'railhand';
const DEFAULT_BRANCH = 'main';
const FENCE_OPEN = /^\s*(```|~~~)/;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const INLINE_OR_LINK = /(`[^`]*`)|(!?\[(?:[^\]`]|`[^`]*`)*\]\()([^)\s]+)((?:\s+"[^"]*")?\))/g;

/** Builds the four-repository split mapping from `docs/spec/architecture.md` section 2. */
export function defaultRepoMapping(options: DefaultMappingOptions = {}): RepoMapping {
  const org = options.org ?? DEFAULT_ORG;
  const branch = options.branch ?? DEFAULT_BRANCH;
  const repo = (name: string, folders: readonly string[]): RepoEntry => ({
    name,
    url: `https://github.com/${org}/${name}`,
    branch,
    folders,
  });
  return {
    repos: [
      repo('railhand-core', ['packages/core-api', 'packages/core-engine', 'packages/core-testkit', 'docs/identities.md', 'docs/IMPLEMENTATION-STATUS.md']),
      repo('railhand-modules', ['packages/cli', 'packages/modules', 'e2e', 'fixtures']),
      repo('railhand-prompts', ['packages/packs/prompts']),
      repo('railhand-best-practices', ['packages/packs/best-practices']),
    ],
    shared: ['docs/spec', 'scripts', 'AGENTS.md', 'LICENSE', 'README.md', 'THIRD_PARTY_LICENSES.md'],
    ...(options.currentRepo === undefined ? {} : { currentRepo: options.currentRepo }),
  };
}

/** True when `path` is a documentation Markdown file that `rewrite-doc-links` processes. */
export function isDocFile(path: string): boolean {
  if (path === 'README.md') return true;
  if (!path.startsWith('packages/') || !path.endsWith('.md')) return false;
  if (path.includes('/test/') || path.includes('/docs/examples/')) return false;
  return path.endsWith('/README.md') || path.includes('/docs/');
}

function normalizePath(path: string): string {
  return path.replace(/\\/g, '/').replace(/^\.\//, '');
}

function matchesPrefix(path: string, prefix: string): boolean {
  const clean = normalizePath(prefix).replace(/\/+$/, '');
  return path === clean || path.startsWith(`${clean}/`);
}

function repoForPath(path: string, repos: readonly RepoEntry[]): RepoEntry | undefined {
  let best: { entry: RepoEntry; length: number } | undefined;
  for (const entry of repos) {
    for (const folder of entry.folders) {
      const clean = normalizePath(folder).replace(/\/+$/, '');
      if (matchesPrefix(path, clean) && (best === undefined || clean.length > best.length)) {
        best = { entry, length: clean.length };
      }
    }
  }
  return best?.entry;
}

function sourceRepoOf(filePath: string, mapping: RepoMapping): string | undefined {
  return repoForPath(filePath, mapping.repos)?.name ?? mapping.currentRepo;
}

function decodeSafe(value: string): string {
  try {
    return decodeURI(value);
  } catch {
    return value;
  }
}

function resolveRelative(filePath: string, raw: string): { resolved: string; suffix: string; isDir: boolean } | undefined {
  if (SCHEME.test(raw) || raw.startsWith('#')) return undefined;
  const splitAt = raw.search(/[?#]/);
  const pathPart = splitAt < 0 ? raw : raw.slice(0, splitAt);
  if (pathPart === '') return undefined;
  const resolved = posix.normalize(posix.join(posix.dirname(filePath), decodeSafe(pathPart))).replace(/\/+$/, '');
  if (resolved === '' || resolved === '.' || resolved === '..' || resolved.startsWith('../')) return undefined;
  return { resolved, suffix: splitAt < 0 ? '' : raw.slice(splitAt), isDir: pathPart.endsWith('/') };
}

function rewriteTarget(filePath: string, raw: string, sourceRepo: string, mapping: RepoMapping): string {
  const parsed = resolveRelative(filePath, raw);
  if (parsed === undefined) return raw;
  if ((mapping.shared ?? []).some((prefix) => matchesPrefix(parsed.resolved, prefix))) return raw;
  const targetRepo = repoForPath(parsed.resolved, mapping.repos);
  if (targetRepo === undefined || targetRepo.name === sourceRepo) return raw;
  const baseUrl = targetRepo.url.replace(/\/+$/, '');
  const branch = targetRepo.branch ?? DEFAULT_BRANCH;
  const kind = parsed.isDir ? 'tree' : 'blob';
  return `${baseUrl}/${kind}/${branch}/${encodeURI(parsed.resolved)}${parsed.suffix}`;
}

function rewriteLine(filePath: string, line: string, sourceRepo: string, mapping: RepoMapping): string {
  return line.replace(INLINE_OR_LINK, (full, code: string | undefined, open: string | undefined, target: string | undefined, close: string | undefined) => {
    if (code !== undefined || open === undefined || target === undefined || close === undefined) return full;
    const next = rewriteTarget(filePath, target, sourceRepo, mapping);
    return `${open}${next}${close}`;
  });
}

function rewriteMarkdown(filePath: string, text: string, sourceRepo: string, mapping: RepoMapping): string {
  let fence: string | undefined;
  let comment = false;
  return text
    .split('\n')
    .map((line) => {
      if (fence !== undefined) {
        const trimmed = line.trim();
        if (trimmed.startsWith(fence) && trimmed.replace(/[`~]/g, '') === '') fence = undefined;
        return line;
      }
      const open = FENCE_OPEN.exec(line);
      if (open !== null) {
        fence = open[1] ?? '```';
        return line;
      }
      if (comment || line.trimStart().startsWith('<!--')) {
        comment = !line.includes('-->');
        return line;
      }
      return rewriteLine(filePath, line, sourceRepo, mapping);
    })
    .join('\n');
}

/**
 * Rewrites relative Markdown links that leave the target repository into absolute public repository URLs
 * on the default branch, leaving links inside the repository and to shared files unchanged (FR-2310, AC-2310.1).
 */
export function rewriteDocLinks(files: ReadonlyMap<string, string>, mapping: RepoMapping): Map<string, string> {
  const result = new Map<string, string>();
  for (const [key, text] of files) {
    const filePath = normalizePath(key);
    const sourceRepo = sourceRepoOf(filePath, mapping);
    result.set(key, sourceRepo === undefined ? text : rewriteMarkdown(filePath, text, sourceRepo, mapping));
  }
  return result;
}

interface CliOptions {
  readonly root: string;
  readonly repo: string | undefined;
  readonly org: string;
  readonly branch: string;
  readonly check: boolean;
}

function parseCli(argv: string[], log: Log): CliOptions | undefined {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        root: { type: 'string' },
        repo: { type: 'string' },
        org: { type: 'string' },
        branch: { type: 'string' },
        check: { type: 'boolean', default: false },
      },
      allowPositionals: false,
    });
    return {
      root: values.root === undefined ? REPO_ROOT : resolve(values.root),
      repo: values.repo,
      org: values.org ?? DEFAULT_ORG,
      branch: values.branch ?? DEFAULT_BRANCH,
      check: values.check,
    };
  } catch (error) {
    log(`Usage: node scripts/rewrite-doc-links.ts [--root <folder>] [--repo <name>] [--org <org>] [--branch <branch>] [--check]`);
    log((error as Error).message);
    return undefined;
  }
}

/**
 * Command line: `rewrite-doc-links [--root <folder>] [--repo <name>] [--org <org>] [--branch <branch>] [--check]`.
 * Rewrites documentation Markdown files in place. With `--check` it only reports and returns 1 when any file needs a rewrite.
 */
export async function main(argv: string[], log: Log): Promise<number> {
  const options = parseCli(argv, log);
  if (options === undefined) return 2;
  const mapping = defaultRepoMapping({
    org: options.org,
    branch: options.branch,
    ...(options.repo === undefined ? {} : { currentRepo: options.repo }),
  });
  if (options.repo !== undefined && !mapping.repos.some((entry) => entry.name === options.repo)) {
    const known = mapping.repos.map((entry) => entry.name).join(', ');
    log(`Unknown repository "${options.repo}". Expected one of: ${known}`);
    return 2;
  }
  const paths = (await listRepoFiles(options.root)).filter(isDocFile);
  const input = new Map<string, string>();
  for (const path of paths) input.set(path, await readFile(join(options.root, path), 'utf8'));
  const output = rewriteDocLinks(input, mapping);
  let changed = 0;
  for (const [path, next] of output) {
    if (next === input.get(path)) continue;
    changed += 1;
    log(`${options.check ? 'needs rewrite' : 'rewrote'} ${path}`);
    if (!options.check) await writeFile(join(options.root, path), next);
  }
  return options.check && changed > 0 ? 1 : 0;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), consoleLog);
}
