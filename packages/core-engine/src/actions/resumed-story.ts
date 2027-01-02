import type { StoryRecord } from '@railhand/core-api';
import { loadPatterns } from '../gates/patterns.ts';
import type { ContextFile } from '../runs/types.ts';
import { outsidePlanMarker, resumeEpoch } from '../workflow/part-helpers.ts';
import type { ExecContext } from './context.ts';
import { commentsText } from './unit-inputs.ts';

/** What a person can do to a part with a `resume` (AC-408.11): add a requirement to the story, and let the part follow it. */

/** The prompts that write the code of a part and so get the story again. */
const CODE_PROMPTS: readonly string[] = ['implement-part', 'fix-gate', 'fix-findings'];

/**
 * The text and the comments of the story as they are now, for a part that was resumed. A person may have added a requirement after
 * the block, and `requirements.md` is from the start of the story. A part that was not resumed gets no file.
 */
export async function resumedStoryFiles(ctx: ExecContext, record: StoryRecord, partNumber: number): Promise<ContextFile[]> {
  if (resumeEpoch(record, partNumber) === 0) return [];
  const issue = await ctx.ports.tracker.readIssue(record.key);
  return [{ name: 'story-after-resume.md', content: `# ${issue.title}\n\n${issue.text}\n\n## Comments\n\n${commentsText(issue)}\n` }];
}

/** The same file, only for the units that change the code. */
export async function resumedUnitFiles(ctx: ExecContext, record: StoryRecord, partNumber: number, promptId: string): Promise<ContextFile[]> {
  return CODE_PROMPTS.includes(promptId) ? resumedStoryFiles(ctx, record, partNumber) : [];
}

/**
 * The files that Gate 5 also accepts after the resume of a block for files outside the plan: `.gitignore` files, and the build and
 * lock files (AC-401.6), where a build says what it leaves behind. The plan of the part stays as it is.
 */
export async function extraTouches(record: StoryRecord, partNumber: number): Promise<string[]> {
  if (!record.handled.commentIds.includes(outsidePlanMarker(record.key, partNumber))) return [];
  return ['**/.gitignore', ...(await loadPatterns()).dependencies.flatMap((entry) => entry.files)];
}
