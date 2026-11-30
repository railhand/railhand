import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import type { StoryRecord } from '@railhand/core-api';
import { collectDiff } from '../gates/diff.ts';
import type { UnitInput } from '../runs/types.ts';
import type { RunUnitAction } from '../workflow/actions.ts';
import type { ExecContext } from './context.ts';
import { knowledgeContextFiles } from './part-context.ts';
import { readCheckResults, readFacts, readStoryText } from './review-files.ts';
import { readKnowledge } from './unit-inputs.ts';

const MAX_DIFF_CHARS = 200_000;

/** True when the diff of the pull request is over the size limit, so the review runs get it cut. The posted review says so. */
export async function diffIsCut(checkout: string, baseBranch: string): Promise<boolean> {
  return (await collectDiff(checkout, `origin/${baseBranch}`)).text.length > MAX_DIFF_CHARS;
}

/** True for a review unit of a review request. The rule sets `reviewTarget: pull-request` in the variables (AC-320.3). */
export function isReviewUnit(action: RunUnitAction): boolean {
  return action.variables?.reviewTarget === 'pull-request';
}

/**
 * Builds the input of a review run for a pull request: the diff against the base, the text of the pull request and of the linked issue
 * as `specPart`, the check results and the knowledge. The run is read only and works in the checkout of the pull request.
 */
export async function buildReviewUnitInput(ctx: ExecContext, record: StoryRecord, action: RunUnitAction): Promise<UnitInput> {
  const storyDir = ctx.paths.storyDir(record.key);
  const facts = await readFacts(storyDir);
  if (facts === undefined) throw new OrchError('permanent', `Review request ${record.key} has no saved pull request facts`, { system: 'engine' });
  const diff = (await collectDiff(facts.checkout, `origin/${facts.baseBranch}`)).text;
  const gateResults = await readCheckResults(storyDir);
  const specPart = await readStoryText(storyDir);
  const knowledge = await readKnowledge(ctx, record);
  // The requirements of the analysis (AC-320.3). Missing when the analysis result was not valid.
  const requirements = await readFile(join(storyDir, 'requirements.md'), 'utf8').catch(() => '');
  const cut = diff.length <= MAX_DIFF_CHARS ? diff : `${diff.slice(0, MAX_DIFF_CHARS)}\n... (the diff is cut)`;
  return {
    storyKey: record.key,
    promptId: action.promptId,
    round: action.round,
    variables: { specPart, diff: cut, gateResults, ...(action.promptId === 'review-code-spec' ? {} : { repoKnowledge: knowledge.repoKnowledge }), ...action.variables },
    contextFiles: [
      { name: 'gate-results.md', content: gateResults },
      { name: 'pull-request.md', content: specPart },
      ...(requirements.trim() === '' ? [] : [{ name: 'requirements.md', content: requirements }]),
      ...(await knowledgeContextFiles(ctx, record)),
    ],
    baseDir: storyDir,
    checkout: facts.checkout,
    // The checkout holds the pull request of another person, so the agent must not load its settings, rules or skills.
    untrustedCheckout: true,
  };
}
