import type { Clock, Finding, ModuleLogger, SpecFiles, StoryKind } from '@railhand/core-api';
import type { ContextFile } from '../runs/types.ts';
import { errorGate, isBlocking, isFailure, runFindingsUnit } from './review.ts';
import { gateFromChecks } from './result.ts';
import { checkSpec } from './spec-check.ts';
import type { SpecSettings } from './spec-check.ts';
import type { CheckResult, GateResult, ReviewRunner } from './types.ts';

/** The input of Gate 1. */
export interface Gate1Input {
  storyKey: string;
  round: number;
  /** The folder for the run directory of the review. */
  baseDir: string;
  files: SpecFiles;
  kind: StoryKind;
  /** The text of `decisions.md`. */
  decisions: string;
  settings: SpecSettings;
  /** The knowledge text for `review-spec`. */
  repoKnowledge: string;
  /** The knowledge files for the context of the review. */
  knowledgeFiles?: ContextFile[];
  /** A stop, the kill switch and `cancel` abort it. It stops the run of `review-spec`. */
  signal?: AbortSignal;
}

/** The text of the whole spec for the review: the root document and then each part. */
export function specText(files: SpecFiles): string {
  return [files.index, ...files.parts.map((part) => part.content)].join('\n\n');
}

/**
 * Gate 1 (FR-402): the script checks first. When they pass, `review-spec` reads only the spec and the knowledge files,
 * with no issue text and no comments (AC-402.5). The gate fails on a `CRITICAL` or `HIGH` finding.
 */
export async function runGate1(input: Gate1Input, agents: ReviewRunner, clock: Clock, logger?: ModuleLogger): Promise<GateResult> {
  const started = clock.now().getTime();
  const script: Finding[] = checkSpec(input.files, input.kind, input.decisions, input.settings);
  if (script.length > 0) {
    const check: CheckResult = { id: 'script', status: 'FAILED', reason: `${String(script.length)} script findings, first: ${script[0]?.text ?? ''}` };
    return gateFromChecks(1, [check], clock.now().getTime() - started, [], { scriptFindings: script });
  }
  const scriptCheck: CheckResult = { id: 'script', status: 'PASSED', reason: 'the script checks passed' };
  const outcome = await runFindingsUnit(
    agents,
    {
      storyKey: input.storyKey,
      promptId: 'review-spec',
      round: input.round,
      variables: { spec: specText(input.files), repoKnowledge: input.repoKnowledge },
      ...(input.knowledgeFiles === undefined ? {} : { contextFiles: input.knowledgeFiles }),
      baseDir: input.baseDir,
      ...(input.signal === undefined ? {} : { signal: input.signal }),
    },
    'review-spec',
    'core',
    logger,
  );
  if (isFailure(outcome)) {
    const failed = gateFromChecks(1, [scriptCheck, { id: 'review-spec', status: 'ERROR', reason: outcome.reason }], clock.now().getTime() - started);
    return { ...errorGate(failed, outcome), scriptFindings: [] };
  }
  const blocking = outcome.findings.filter(isBlocking);
  const review: CheckResult =
    blocking.length > 0
      ? { id: 'review-spec', status: 'FAILED', reason: `${String(blocking.length)} CRITICAL or HIGH findings` }
      : { id: 'review-spec', status: 'PASSED', reason: `${String(outcome.findings.length)} findings, none blocking` };
  return gateFromChecks(1, [scriptCheck, review], clock.now().getTime() - started, [], { reviews: [outcome], scriptFindings: [] });
}
