import { mkdir, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { errorMessage, parseRepoRef } from '@railhand/core-api';
import type { Issue, StoryRecord } from '@railhand/core-api';
import { sourceDirOf } from '../knowledge/kinds.ts';
import { isDir } from '../platform/files.ts';
import type { ContextFile, UnitInput } from '../runs/types.ts';
import type { RunUnitAction } from '../workflow/actions.ts';
import type { ExecContext } from './context.ts';
import { knowledgeContextFiles } from './part-context.ts';
import { readStoryKnowledge } from './knowledge-read.ts';
import { relatedContext } from './related-repositories.ts';
import { readStoryText } from './review-files.ts';
import { readTextOr } from './json-file.ts';

const DEFAULT_MAX_ATTACHMENT_BYTES = 2_000_000;

/**
 * The knowledge of the target repository as two texts: all rule files, and the glossary. A missing file is left out.
 * The files are the versions that the story recorded (AC-501.2).
 */
export async function readKnowledge(ctx: ExecContext, record: StoryRecord): Promise<{ repoKnowledge: string; glossary: string }> {
  const found = await readStoryKnowledge(ctx, record);
  return { repoKnowledge: found?.repoKnowledge ?? '', glossary: found?.glossary ?? '' };
}

function commentsText(issue: Issue): string {
  return issue.comments.map((comment) => `### ${comment.author?.name ?? 'unknown'} (${comment.created})\n${comment.body}`).join('\n\n');
}

function linksText(issue: Issue): string {
  return issue.links.map((link) => `- ${link.relation === undefined ? '' : `${link.relation}: `}${link.key ?? link.url}${link.title === undefined ? '' : ` (${link.title})`}`).join('\n');
}

/** Two names can look the same after the clean up (`a b.txt` and `a_b.txt`). The later one gets `-2`, `-3` and so on before the extension. */
function uniqueName(name: string, taken: ReadonlySet<string>): string {
  if (!taken.has(name)) return name;
  const dot = name.lastIndexOf('.');
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : '';
  let number = 2;
  while (taken.has(`${stem}-${String(number)}${extension}`)) number += 1;
  return `${stem}-${String(number)}${extension}`;
}

/** Saves the attachments of the issue as files and returns them as context files. Large files and files that cannot be read are listed as skipped. */
async function attachmentFiles(ctx: ExecContext, storyKey: string, issue: Issue): Promise<{ files: ContextFile[]; notes: string[] }> {
  const dir = join(ctx.paths.storyDir(storyKey), 'attachments');
  const max = ctx.options.maxAttachmentBytes ?? DEFAULT_MAX_ATTACHMENT_BYTES;
  const files: ContextFile[] = [];
  const notes: string[] = [];
  const taken = new Set<string>();
  for (const attachment of issue.attachments) {
    if ((attachment.sizeBytes ?? 0) > max) {
      notes.push(`${attachment.name}: skipped, larger than ${String(max)} bytes`);
      continue;
    }
    const name = uniqueName(basename(attachment.name).replaceAll(/[^A-Za-z0-9._-]/g, '_'), taken);
    taken.add(name);
    try {
      await mkdir(dir, { recursive: true });
      await writeFile(join(dir, name), await attachment.read());
      files.push({ name: `attachments/${name}`, from: join(dir, name) });
    } catch (error) {
      notes.push(`${attachment.name}: skipped, ${errorMessage(error)}`);
    }
  }
  return { files, notes };
}

/** The folder of the target repository as a line for `repositories.md`, and the folder itself (AC-808.7). */
async function locatedRepositories(ctx: ExecContext, record: StoryRecord): Promise<{ line: string; path?: string }> {
  const ref = record.repository === undefined ? undefined : parseRepoRef(record.repository);
  const folder = record.repository === undefined ? undefined : (ctx.options.repoFolder?.(record.repository) ?? ref?.name);
  if (ref === undefined || folder === undefined) return { line: '' };
  const source = sourceDirOf(ctx.paths.checkoutsDir, folder);
  if (!(await isDir(source))) return { line: '' };
  return { line: `- ${ref.name}: ${source} (clone)`, path: source };
}

/**
 * Builds the input of a unit from the ports and the story folder (AC-303.1).
 * The run context has the description, the comments, the links, the attachments, the requirements and the decisions.
 * Variables from the rule win over the ones that are built here.
 */
export async function buildUnitInput(ctx: ExecContext, record: StoryRecord, action: RunUnitAction): Promise<UnitInput> {
  const issue = await ctx.ports.tracker.readIssue(record.key);
  const storyDir = ctx.paths.storyDir(record.key);
  const knowledge = await readKnowledge(ctx, record);
  const attachments = await attachmentFiles(ctx, record.key, issue);
  const requirements = await readTextOr(join(storyDir, 'requirements.md'), '');
  const decisions = await readTextOr(join(storyDir, 'decisions.md'), '');
  const target = await locatedRepositories(ctx, record);
  const related = await relatedContext(ctx.ports.locator, record, storyDir, action.promptId, target.path);
  const repositories = [target.line, ...related.lines].filter((line) => line !== '').join('\n');
  // The analysis of a review request reads the pull request too (AC-320.3). The text is saved by `review-read`.
  const pullRequest = record.kind === 'review' ? await readStoryText(storyDir) : '';
  const named: [string, string][] = [
    ['pull-request.md', pullRequest],
    ['issue.md', `# ${issue.title}\n\nKey: ${issue.key}\nType: ${issue.type}\nStatus: ${issue.status}\n\n${issue.text}`],
    ['comments.md', commentsText(issue)],
    ['links.md', linksText(issue)],
    ['requirements.md', requirements],
    ['decisions.md', decisions],
    ['repositories.md', repositories],
    ['attachments.md', attachments.notes.join('\n')],
  ];
  const contextFiles: ContextFile[] = [...named.filter(([, content]) => content.trim() !== '').map(([name, content]) => ({ name, content })), ...attachments.files, ...related.files, ...(action.promptId === 'fix-spec' ? await knowledgeContextFiles(ctx, record) : [])];
  const variables = { issueKey: issue.key, issueText: `${issue.title}\n\n${issue.text}`, comments: commentsText(issue), ...knowledge, ...action.variables };
  return {
    storyKey: record.key,
    promptId: action.promptId,
    round: action.round,
    variables,
    contextFiles,
    baseDir: storyDir,
    ...(action.partNumber === undefined ? {} : { partNumber: action.partNumber }),
  };
}
