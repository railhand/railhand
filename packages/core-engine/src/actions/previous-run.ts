import { isDir } from '../platform/files.ts';
import type { ExecContext } from './context.ts';
import { gitContext, workingState } from './git.ts';
import { readOutcomes } from './outcomes.ts';

/** The prompts that say what to do with the section "Earlier run of this unit" (AC-602.4, AC-2002.5). */
const PROMPTS_WITH_NOTE: readonly string[] = ['implement-part', 'fix-gate', 'fix-findings'];

/** The statuses of a run that was cut off before its end. */
const CUT_OFF: readonly string[] = ['stalled', 'timeout', 'crashed'];

/** At most this many lines of each git text go to the note. */
const MAX_LINES = 40;

/**
 * The facts about the run before, for the variable `previousRun` (AC-602.4). The note exists when the last outcome of the same prompt and part
 * is a failure that was cut off (`stalled`, `timeout`, `crashed`). It has the status and the state of the checkout, and no prompt text:
 * the prompt says what to do with it. It has no log of the earlier run. `undefined` when there is nothing to say.
 */
export async function previousRunNote(ctx: ExecContext, storyKey: string, unit: { promptId: string; partNumber: number }, checkoutDir: string): Promise<string | undefined> {
  if (!PROMPTS_WITH_NOTE.includes(unit.promptId) || !(await isDir(checkoutDir))) return undefined;
  const outcomes = await readOutcomes(ctx.paths.storyDir(storyKey));
  const last = outcomes.filter((outcome) => outcome.promptId === unit.promptId && outcome.partNumber === unit.partNumber).at(-1);
  if (last === undefined || last.ok) return undefined;
  const status = last.failure.outcome ?? '';
  if (!CUT_OFF.includes(status)) return undefined;
  const lines = [`The run before ended with the status: ${status}.`];
  try {
    const state = await workingState(gitContext(ctx, checkoutDir, {}), MAX_LINES);
    lines.push(state.status === '' ? 'The checkout has no change.' : `Changed files in the checkout (git status --short --untracked-files=all):\n${state.status}`);
    if (state.stat !== '') lines.push(`Size of the changes (git diff --stat HEAD):\n${state.stat}`);
  } catch {
    lines.push('The state of the checkout could not be read.');
  }
  return lines.join('\n\n');
}
