import type { ReviewThread } from '@railhand/core-api';
import { emailsIn, mask } from '../log/mask.ts';
import { HIDDEN_MARKER_START } from '../workflow/ids.ts';
import type { ExecContext } from './context.ts';

/**
 * A text for the code host without secrets, tokens and email addresses (AC-804.8). The caller adds its hidden keys and
 * links after this call, so the mask never changes them.
 */
export function publicText(ctx: ExecContext, text: string, keepEmails?: ReadonlySet<string>): string {
  return ctx.options.mask === undefined ? mask(text, [], keepEmails) : ctx.options.mask(text, keepEmails);
}

/**
 * The email addresses that people wrote in a thread, in lower case (AC-313.6). The pull request shows them already, so a
 * reply in this thread may repeat them. Comments of bots and of the orchestrator do not count.
 */
export function emailsOfPeople(thread: ReviewThread | undefined): Set<string> {
  const comments = thread?.comments.filter((comment) => comment.authorType === 'User' && !comment.body.includes(HIDDEN_MARKER_START)) ?? [];
  return new Set(comments.flatMap((comment) => emailsIn(comment.body)));
}
