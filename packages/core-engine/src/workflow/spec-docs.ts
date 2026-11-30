import { createHash } from 'node:crypto';
import { isPartSlug, OrchError } from '@railhand/core-api';
import type { Finding, Spec, SpecComment, SpecFiles, SpecPart } from '@railhand/core-api';

/** Returns the slug when it is a plain name, else throws a `permanent` error. The slug comes from an agent result and becomes a file name. */
export function checkedSlug(slug: string): string {
  if (!isPartSlug(slug)) throw new OrchError('permanent', `The part slug "${slug}" is not allowed. Use lower case letters, digits and hyphens only`, { system: 'engine' });
  return slug;
}

/** The file name of a part document: `NN-<slug>.md` (AC-305.1). */
export function partFileName(part: Pick<SpecPart, 'number' | 'slug'>): string {
  return `${String(part.number).padStart(2, '0')}-${checkedSlug(part.slug)}.md`;
}

/** The SHA-256 of a part document. A changed hash sends a part back to planning (AC-317.2). */
export function specHashOf(part: Pick<SpecPart, 'content'>): string {
  return createHash('sha256').update(part.content).digest('hex');
}

/** The documents that `DocsStore.publishSpec` and Gate 1 take. */
export function toSpecFiles(spec: Spec, decisions: string): SpecFiles {
  return {
    index: spec.index,
    parts: spec.parts.map((part) => ({ number: part.number, title: part.title, slug: part.slug, content: part.content })),
    ...(decisions.trim() === '' ? {} : { clarifications: decisions }),
  };
}

/** The whole spec as one Markdown text, for the prompt variable `spec`. */
export function specMarkdown(spec: Spec): string {
  const parts = spec.parts.map((part) => `<!-- file: ${partFileName(part)} -->\n${part.content}`);
  return [`<!-- file: index.md -->\n${spec.index}`, ...parts].join('\n\n');
}

/** The findings of a gate as the text of the prompt variable `findings`. */
export function findingsText(findings: readonly Finding[]): string {
  return JSON.stringify(findings, null, 2);
}

/** The comments of a person on the spec as the text of the prompt variable `findings` (AC-306.3). */
export function commentsText(comments: readonly SpecComment[]): string {
  return comments.map((comment) => `- ${comment.file === undefined || comment.file === '' ? 'Whole spec' : comment.file}: ${comment.text}`).join('\n');
}
