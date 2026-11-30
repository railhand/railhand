import type { TrackerUser } from '@railhand/core-api';
import { doc, paragraph, text, type AdfDoc, type AdfNode } from './adf-types.ts';
import { markdownToAdf } from './adf.ts';

/** The light grey of the marker paragraph. The marker is for the orchestrator, not for people. */
const MARKER_COLOR = '#a5adba';

/** Makes a `mention` node (FR-1805). */
export function mentionNode(user: TrackerUser): AdfNode {
  return { type: 'mention', attrs: { id: user.id, text: `@${user.name}` } };
}

function greyParagraph(value: string): AdfNode {
  return paragraph([text(value, [{ type: 'textColor', attrs: { color: MARKER_COLOR } }])]);
}

/** The prefix of the paragraph that lists the question IDs of a round. */
export const QUESTION_IDS_PREFIX = 'railhand-questions:';

/** Options of `commentDoc`. */
export interface CommentDocOptions {
  markdown: string;
  mentions?: TrackerUser[];
  marker: string;
  /** The IDs of the questions of a round, in order. */
  questionIds?: string[];
}

/**
 * The ADF of a comment: a paragraph with the mentions, the text, and the hidden marker as the last paragraph
 * (AC-1805.1).
 */
export function commentDoc(options: CommentDocOptions): AdfDoc {
  const blocks: AdfNode[] = [];
  const mentions = options.mentions ?? [];
  if (mentions.length > 0) {
    blocks.push(paragraph(mentions.flatMap((user, index) => (index === 0 ? [mentionNode(user)] : [text(' '), mentionNode(user)]))));
  }
  blocks.push(...markdownToAdf(options.markdown).content);
  if (options.questionIds !== undefined) blocks.push(greyParagraph(`${QUESTION_IDS_PREFIX} ${options.questionIds.join(', ')}`));
  blocks.push(greyParagraph(options.marker));
  return doc(blocks);
}
