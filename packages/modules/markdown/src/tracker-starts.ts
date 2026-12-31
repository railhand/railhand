import { mkdir, rename, rmdir } from 'node:fs/promises';
import { basename, dirname, join, parse as parsePath, resolve } from 'node:path';
import type { StartRequest } from '@railhand/core-api';
import { permanent, type Env } from './env.ts';
import { isMissing, listNames, readRaw, statOrUndefined, writeText } from './files.ts';
import { parseDocument, setFrontMatterValue, toLf, yamlScalar } from './front-matter.ts';
import { readTemplate } from './first-start.ts';
import { checkedStoryKey } from './keys.ts';
import { formatKey } from './layout.ts';
import { checkStoryFile, isDraft, PRIORITY_NUMBERS } from './story-file.ts';

/** Reads one inbox file and says what it is: a start request, a draft or a problem. */
async function readInboxFile(env: Env, path: string): Promise<{ start?: StartRequest; problem?: string }> {
  const loaded = await env.cache.load(path);
  if (loaded.kind === 'missing') return {};
  if (loaded.kind === 'invalid') return { problem: loaded.reason };
  if (isDraft(loaded.doc)) return {};
  const checked = checkStoryFile(loaded.doc);
  if (!checked.ok) return { problem: checked.reason };
  const story = checked.story;
  const start: StartRequest = {
    ref: path,
    title: story.title,
    kind: story.type,
    owner: story.owner ?? env.config.owner,
    priority: PRIORITY_NUMBERS[story.priority],
  };
  if (story.repository !== undefined) start.repository = story.repository;
  if (story.pullRequest !== undefined) start.pullRequestUrl = story.pullRequest;
  return { start };
}

/** The paths of the inbox files. Only `*.md` files count. */
async function inboxFiles(env: Env): Promise<string[]> {
  const names = await listNames(env.layout.inbox);
  return names.filter((name) => name.toLowerCase().endsWith('.md')).map((name) => join(env.layout.inbox, name));
}

/**
 * Finds the inbox files with `status: ready` (AC-1102.1). It writes nothing and logs nothing, because `run-once --list-due`
 * and `--dry-run` call it. `checkInbox` reports the files that cannot be used.
 */
export async function findStarts(env: Env): Promise<StartRequest[]> {
  const starts: StartRequest[] = [];
  for (const path of await inboxFiles(env)) {
    const { start } = await readInboxFile(env, path);
    if (start !== undefined) starts.push(start);
  }
  return starts;
}

/** Notes each inbox file that cannot be used, for `ATTENTION.md` and the log (AC-1102.3). The poll of changes calls it. */
export async function checkInbox(env: Env): Promise<void> {
  const broken = new Set<string>();
  for (const path of await inboxFiles(env)) {
    const { problem } = await readInboxFile(env, path);
    if (problem === undefined) continue;
    const location = env.layout.rel(path);
    broken.add(location);
    if (env.attention.report(location, problem)) env.ctx.logger.warn('Invalid inbox file', { file: location, reason: problem });
  }
  for (const problem of [...env.attention.problems]) {
    if (problem.path.startsWith('inbox/') && !broken.has(problem.path)) env.attention.resolve(problem.path);
  }
}

async function claimFolder(env: Env): Promise<string> {
  for (;;) {
    const key = formatKey(env.config.keyPrefix, await env.layout.nextNumber(env.config.keyPrefix));
    try {
      await mkdir(env.layout.storyDir(key));
      return key;
    } catch (error) {
      if ((error as { code?: unknown }).code !== 'EEXIST') {
        if (isMissing(error)) await mkdir(env.layout.stories, { recursive: true });
        else throw error;
      }
    }
  }
}

/** Takes a start: gives the next key, moves the file to `stories/<KEY>/story.md` and adds `key` (AC-1102.1). */
export async function acceptStart(env: Env, req: StartRequest): Promise<string> {
  // A start with a key was taken before (a crash between this call and the first save of `state.json`): it is the same story.
  if (req.key !== undefined) {
    const key = checkedStoryKey(env, req.key);
    if ((await statOrUndefined(join(env.layout.storyDir(key), 'story.md'))) !== undefined) return key;
  }
  const source = resolve(req.ref);
  if (dirname(source) !== resolve(env.layout.inbox)) throw permanent(env, 'A start request must be a file in the inbox folder', { ref: req.ref });
  return env.locks.run('accept', async () => {
    const result = await readInboxFile(env, source);
    if (result.start === undefined) throw permanent(env, `The inbox file ${basename(source)} is not ready to start`, { ref: req.ref });
    const key = await claimFolder(env);
    const target = join(env.layout.storyDir(key), 'story.md');
    await rename(source, target).catch(async (error: unknown) => {
      // The new folder is still empty. When it stays, each failed try leaves one more folder and uses one more key.
      await rmdir(env.layout.storyDir(key)).catch(() => undefined);
      throw error;
    });
    const raw = (await readRaw(target)) ?? '';
    await writeText(env.ctx, target, setFrontMatterValue(toLf(raw), 'key', key));
    env.cache.forget(source);
    await env.overview.refresh();
    return key;
  });
}

async function freeName(dir: string, name: string): Promise<string> {
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : '';
  for (let number = 1; ; number += 1) {
    const candidate = number === 1 ? name : `${stem}-${String(number)}${ext}`;
    if ((await statOrUndefined(join(dir, candidate))) === undefined) return candidate;
  }
}

/** The name of the inbox copy. `findStarts` reads only `*.md`, so another ending is replaced by `.md`. */
function inboxName(file: string): string {
  const name = basename(file);
  return name.toLowerCase().endsWith('.md') ? name : `${parsePath(name).name}.md`;
}

/** `railhand start <file>`: copies the file into `inbox/` with `status: ready` (AC-1102.4). Returns the new path. */
export async function addStartFile(env: Env, file: string): Promise<string> {
  // A leading `~` is the home folder. The shells of Windows do not replace it (AC-806.5).
  const raw = await readRaw(resolve(env.ctx.paths.expand(file)));
  if (raw === undefined) throw permanent(env, `The file ${file} does not exist`, { file });
  let text = toLf(raw);
  const doc = parseDocument(text);
  if (!doc.hasFrontMatter) {
    const heading = /^#\s+(.+)$/m.exec(text)?.[1] ?? basename(file).replace(/\.[^.]*$/, '');
    text = `---\nstatus: ready\ntype: feature\ntitle: ${yamlScalar(heading.trim())}\n---\n${text}`;
  } else {
    text = setFrontMatterValue(text, 'status', 'ready');
  }
  const checked = checkStoryFile(parseDocument(text));
  if (!checked.ok) throw permanent(env, `The story file is not valid: ${checked.reason}`, { file });
  const path = join(env.layout.inbox, await freeName(env.layout.inbox, inboxName(file)));
  await writeText(env.ctx, path, text);
  return path;
}

/** The host and the path of a pull request URL. A last `/`, a query or another letter case give the same text. */
function pullRequestId(url: URL): string {
  return [url.host, ...url.pathname.split('/').filter((part) => part !== '')].join('/').toLowerCase();
}

/**
 * The inbox file for a review request: the file that already asks for this pull request, else a free name.
 * Two pull requests can give the same name, for example `a-b/c` and `a/b-c`.
 */
async function reviewFile(env: Env, slug: string, url: URL): Promise<{ path: string; exists: boolean }> {
  for (let number = 1; ; number += 1) {
    const suffix = number === 1 ? '' : `-${String(number)}`;
    const path = join(env.layout.inbox, `review-${slug}${suffix}.md`);
    const loaded = await env.cache.load(path);
    if (loaded.kind === 'missing') return { path, exists: false };
    const other = loaded.kind === 'ok' ? loaded.doc.data.pullRequest : undefined;
    if (typeof other === 'string' && URL.canParse(other) && pullRequestId(new URL(other)) === pullRequestId(url)) return { path, exists: true };
  }
}

/** `railhand review <pr-url>`: makes an inbox file from `templates/review.md` (AC-1102.4). Returns the new path. */
export async function addReviewRequest(env: Env, url: string): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw permanent(env, `"${url}" is not a pull request URL`, { url });
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') throw permanent(env, `"${url}" is not a pull request URL`, { url });
  const parts = parsed.pathname.split('/').filter((part) => part !== '');
  const slug = parts.join('-').replace(/[^A-Za-z0-9._-]/g, '-').toLowerCase() || 'pull-request';
  const { path, exists } = await reviewFile(env, slug, parsed);
  if (exists) return path;
  const custom = await readRaw(join(env.layout.templates, 'review.md'));
  let text = toLf(custom ?? (await readTemplate('review.md')));
  text = setFrontMatterValue(text, 'pullRequest', url);
  text = setFrontMatterValue(text, 'type', 'review');
  text = setFrontMatterValue(text, 'status', 'ready');
  text = setFrontMatterValue(text, 'title', `Review of ${parts.slice(-3).join('/') || url}`);
  await writeText(env.ctx, path, text);
  return path;
}
