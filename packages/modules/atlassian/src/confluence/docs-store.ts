import type { DocsStore, SpecComment, SpecFiles, SpecLinks, SpecReview } from '@railhand/core-api';
import { marked, type Tokens } from 'marked';
import type { JiraSession } from '../jira/session.ts';
import { readPageComments } from './comments.ts';
import { baseSpace, basePageIdOf, listChildren, pageLink, requireKnownVersion, upsertPage, type PageRef } from './pages.ts';
import { decisionOf, readPageStatus, setPageStatus } from './states.ts';
import { markdownToStorage } from './storage.ts';

const MAX_TITLE = 255;
const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;
const CLARIFICATIONS_FILE = 'decisions.md';
const NO_CLARIFICATIONS = '# Clarifications log\n\nNo clarifications yet.\n';

/** Confluence refuses a page title of more than 255 characters. A cut never leaves half of a surrogate pair. */
function titleOf(text: string): string {
  return text.slice(0, MAX_TITLE).replace(/[\uD800-\uDBFF]$/, '');
}

function twoDigits(number: number): string {
  return String(number).padStart(2, '0');
}

/**
 * The text of the first Markdown heading, for the title of the root page. The lexer reads it, so a `#` line in a code
 * block is not a heading and a long text from an agent takes no extra time.
 */
function headingOf(markdown: string): string | undefined {
  const heading = marked.lexer(markdown).find((token) => token.type === 'heading' && (token as Tokens.Heading).text !== '');
  return (heading as Tokens.Heading | undefined)?.text;
}

/** The title of the root page: `<key>: <heading>`. The key is not repeated when the heading starts with it as a whole word (AC-1808.1). */
function rootTitle(key: string, heading: string | undefined): string {
  if (heading === undefined) return `${key}: Spec`;
  const start = heading.slice(0, key.length);
  const next = heading.charAt(key.length);
  const hasKey = start.toLowerCase() === key.toLowerCase() && !/[\w-]/.test(next);
  return hasKey ? heading : `${key}: ${heading}`;
}

/**
 * The `DocsStore` for Confluence Cloud (FR-1808). `publishSpec` makes one root page under `confluence.basePageId`,
 * one child page for each part and the child page "Clarifications log". The pages are found again by the page
 * property `railhand-key`. The review is the status of the root page and the comments of all spec pages.
 */
export class ConfluenceDocsStore implements DocsStore {
  private readonly session: JiraSession;

  constructor(session: JiraSession) {
    this.session = session;
  }

  /**
   * A title or a body without the home folder (AC-1805.30). The client hides it too. It is done here first, so the
   * content hash and the search for a page by its title see the same text as Confluence.
   */
  private hidden(text: string): string {
    return this.session.ctx.paths.hideHome(text);
  }

  private storage(markdown: string): string {
    return this.hidden(markdownToStorage(markdown, { mermaidMacro: this.session.config.confluence.mermaidMacro }));
  }

  /** The root page of a story, or `undefined` when it was never published. */
  private async findRoot(key: string): Promise<PageRef | undefined> {
    const children = await listChildren(this.session, basePageIdOf(this.session));
    requireKnownVersion(this.session, children, key);
    return children.find((page) => page.prop?.key === key && page.prop.role === 'root');
  }

  private async requireRoot(key: string): Promise<PageRef> {
    const root = await this.findRoot(key);
    if (root === undefined) throw this.session.ctx.error('permanent', `The spec of ${key} was not published to Confluence, so it has no review yet.`, { story: key });
    return root;
  }

  async publishSpec(key: string, spec: SpecFiles): Promise<SpecLinks> {
    const session = this.session;
    // The slug comes from an agent result. It is saved in a page property and used as a file name in review comments.
    for (const part of spec.parts) {
      if (!SLUG.test(part.slug)) throw session.ctx.error('permanent', `The part slug "${part.slug}" is not allowed. Use lower case letters, digits and hyphens only`, { story: key, slug: part.slug });
    }
    const baseId = basePageIdOf(session);
    const space = await baseSpace(session);
    const root = await upsertPage(session, {
      parentId: baseId,
      spaceKey: space.key,
      title: titleOf(this.hidden(rootTitle(key, headingOf(spec.index)))),
      body: this.storage(spec.index),
      mark: { key, role: 'root' },
      siblings: await listChildren(session, baseId),
    });
    const siblings = await listChildren(session, root);
    const parts: SpecLinks['parts'] = [];
    for (const part of spec.parts) {
      const id = await upsertPage(session, {
        parentId: root,
        spaceKey: space.key,
        title: titleOf(this.hidden(`${key} part ${twoDigits(part.number)}: ${part.title}`)),
        body: this.storage(part.content),
        mark: { key, role: 'part', number: part.number, slug: part.slug },
        siblings,
      });
      parts.push({ number: part.number, link: pageLink(session, id) });
    }
    const clarifications = await upsertPage(session, {
      parentId: root,
      spaceKey: space.key,
      title: `${key} Clarifications log`,
      body: this.storage(spec.clarifications ?? NO_CLARIFICATIONS),
      mark: { key, role: 'clarifications' },
      siblings,
    });
    await setPageStatus(session, root, space.key, session.config.confluence.status.review);
    return { root: pageLink(session, root), parts, clarifications: pageLink(session, clarifications) };
  }

  async readReview(key: string): Promise<SpecReview> {
    const root = await this.requireRoot(key);
    const decision = decisionOf(this.session, await readPageStatus(this.session, root.id));
    const comments: SpecComment[] = await readPageComments(this.session, root.id, undefined);
    const pages = await listChildren(this.session, root.id);
    requireKnownVersion(this.session, pages, key);
    for (const page of pages) {
      if (page.prop?.key !== key) continue;
      const file = page.prop.role === 'part' ? `${twoDigits(page.prop.number ?? 0)}-${page.prop.slug ?? 'part'}.md` : CLARIFICATIONS_FILE;
      comments.push(...(await readPageComments(this.session, page.id, file)));
    }
    return { decision, comments };
  }

  /** Sets the status of the root page back to `confluence.status.review`, so the new round starts as `pending`. */
  async startNewReview(key: string): Promise<void> {
    const root = await this.requireRoot(key);
    const space = await baseSpace(this.session);
    await setPageStatus(this.session, root.id, space.key, this.session.config.confluence.status.review);
  }
}
