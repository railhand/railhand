/**
 * True when a link target may go to Jira as a link (AC-1806.3): an absolute `http` or `https` address, or `mailto`.
 * Every other scheme and every relative target is not safe. The text of such a link is written without the link.
 *
 * `src/confluence/storage.ts` has its own `safeHref`. That one also accepts relative targets, because a
 * Confluence page can use them. Jira needs an absolute address in a link mark, so this rule is stricter.
 */
export function isSafeAbsoluteHref(href: string): boolean {
  return /^(https?:\/\/|mailto:)\S/i.test(href);
}
