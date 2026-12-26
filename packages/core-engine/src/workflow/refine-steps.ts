import type { Action, DecisionEntry } from './actions.ts';
import { chosenOption, optionLines } from './choice.ts';
import { answeredMarker, decisionId, isHandled, marker, nextDecisionNumber, openRound, reminderUnit } from './ids.ts';
import type { PostedRound } from './ids.ts';
import { repositoryFromAnswers } from './repository-answer.ts';
import { notify, setState } from './step-helpers.ts';
import type { StepContext } from './step-helpers.ts';

/** The state that asked the question. A story that has none returns to `ANALYZING` (AC-317.1). */
function askedFrom(ctx: StepContext): 'ANALYZING' | 'SPEC_DRAFTING' | 'SPEC_REVIEW' {
  const before = ctx.record.stateBefore;
  return before === 'SPEC_DRAFTING' || before === 'SPEC_REVIEW' ? before : 'ANALYZING';
}

/** One decision for each answer, with the exact words of the person, the question with its context and options, and the chosen option (AC-304.2). */
function decisionEntries(ctx: StepContext): DecisionEntry[] {
  const questions = new Map((ctx.obs.roundQuestions ?? []).map((question) => [question.id, question]));
  const first = nextDecisionNumber(ctx.obs.decisionsText);
  return (ctx.obs.answers?.answers ?? []).map((answer, index) => {
    const asked = questions.get(answer.questionId);
    const chosen = asked === undefined ? undefined : chosenOption(asked, answer.text);
    return {
      id: decisionId(first + index),
      questionId: answer.questionId,
      question: asked?.title ?? answer.questionId,
      ...(asked === undefined ? {} : { context: asked.context, options: optionLines(asked) }),
      answer: answer.text,
      ...(chosen === undefined ? {} : { chosen }),
    };
  });
}

/** One reminder per round, when the working days have passed without an answer (AC-304.4). */
function reminder(ctx: StepContext, round: PostedRound): Action[] {
  const { record, now } = ctx;
  const due = record.due.find((entry) => entry.unit === reminderUnit(record.key, round.number));
  const key = marker(record.key, 'reminder', round.number);
  if (due === undefined || isHandled(record, key) || now.getTime() < Date.parse(due.time)) return [];
  const text = { title: `Reminder: ${record.key} waits for your answer`, action: 'Answer the questions' };
  return [notify(ctx, 'reminder', key, text)];
}

/** The rule of the state `NEEDS_REFINEMENT` (FR-304, AC-303.5). */
export function decideRefinement(ctx: StepContext): Action[] {
  const { record, obs } = ctx;
  const round = openRound(record);
  if (round === undefined) return [];
  const answered = obs.signals.some((signal) => signal.kind === 'answered') && obs.answers?.round === round.number;
  if (!answered) return reminder(ctx, round);
  const handle = [answeredMarker(round.marker)];
  const reason = `round ${String(round.number)} answered`;
  if (round.kind === 'questions') {
    const entries = decisionEntries(ctx);
    const repository = repositoryFromAnswers(obs.answers?.answers, (value) => ctx.cfg.resolveRepository(value));
    const back = setState(ctx, askedFrom(ctx), reason, { handle, ...(repository === undefined ? {} : { patch: { repository } }) });
    return [{ kind: 'record-decisions', storyKey: record.key, entries, idempotencyKey: marker(record.key, 'decisions', round.number) }, back];
  }
  const back = setState(ctx, askedFrom(ctx), reason, { handle });
  const number = (obs.rounds.knowledge ?? 0) + 1;
  if (record.repository === undefined) return [back];
  return [{ kind: 'prepare-knowledge', storyKey: record.key, repository: record.repository, round: number, ...(obs.answers === undefined ? {} : { answers: obs.answers }) }, back];
}
