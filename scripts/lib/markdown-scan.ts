/** A heading outside code fences. `line` is 1-based. */
export interface Heading {
  readonly level: number;
  readonly text: string;
  readonly line: number;
}

/** A fenced code block. `line` is the line of the opening marker. */
export interface Fence {
  readonly lang: string;
  readonly line: number;
  readonly body: string[];
}

/** A relative link. The target has no fragment, no query and no title. */
export interface Link {
  readonly target: string;
  readonly line: number;
}

/** One line of prose text, cleaned of code, links and marks. The text is empty when the line is not prose. */
export interface ProseLine {
  readonly line: number;
  readonly text: string;
  /** True when the line starts a list item. */
  readonly start: boolean;
}

/** What the documentation checks need to know about one Markdown file. */
export interface MdDoc {
  readonly lineCount: number;
  readonly headings: Heading[];
  readonly fences: Fence[];
  readonly links: Link[];
  /** HTTP and HTTPS links outside code spans and fences, without fragment or query. */
  readonly externalLinks: Link[];
  /** One entry for each line of the file. */
  readonly prose: ProseLine[];
  /** The trimmed text of the last non-blank line before the given 1-based line. */
  previousLine(line: number): string | undefined;
}

const FENCE_OPEN = /^\s*(```|~~~)\s*([\w-]*)/;
const HEADING = /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/;
const LINK = /!?\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/;

function linksOf(line: string, number: number): { relative: Link[]; external: Link[] } {
  const relative: Link[] = [];
  const external: Link[] = [];
  for (const match of line.replace(/`[^`]*`/g, '').matchAll(LINK)) {
    const raw = match[1] ?? '';
    if (raw.startsWith('#')) continue;
    const target = raw.replace(/[#?].*$/, '');
    if (target === '') continue;
    if (/^https?:/i.test(raw)) external.push({ target, line: number });
    else if (!/^[a-z][a-z0-9+.-]*:/i.test(raw)) relative.push({ target, line: number });
  }
  return { relative, external };
}

function cleanProse(line: string): { text: string; start: boolean } {
  let text = line
    .replace(/`[^`]*`/g, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&\w+;/g, '');
  const item = LIST_ITEM.exec(text);
  if (item !== null) text = item[1] ?? '';
  text = text.replace(/^\s*>\s?/, '').replace(/\*+/g, '');
  return { text: text.replace(/\s+/g, ' ').trim(), start: item !== null };
}

/**
 * Reads a Markdown text. It knows fenced blocks (``` and ~~~), HTML comments, headings, tables, lists and links.
 * Code, tables, headings and comments give no prose. An unclosed fence runs to the end of the file.
 */
export function scanMarkdown(text: string): MdDoc {
  const raw = text.split('\n');
  if (raw.at(-1) === '') raw.pop();
  const headings: Heading[] = [];
  const fences: Fence[] = [];
  const links: Link[] = [];
  const externalLinks: Link[] = [];
  const prose: ProseLine[] = [];
  let fence: { marker: string; lang: string; line: number; body: string[] } | undefined;
  let comment = false;
  const blank = (line: number): void => {
    prose.push({ line, text: '', start: false });
  };
  raw.forEach((line, index) => {
    const number = index + 1;
    if (fence !== undefined) {
      const trimmed = line.trim();
      if (trimmed.startsWith(fence.marker) && trimmed.replace(/[`~]/g, '') === '') {
        fences.push({ lang: fence.lang, line: fence.line, body: fence.body });
        fence = undefined;
      } else {
        fence.body.push(line);
      }
      blank(number);
      return;
    }
    const open = FENCE_OPEN.exec(line);
    if (open !== null) {
      fence = { marker: open[1] ?? '```', lang: open[2] ?? '', line: number, body: [] };
      blank(number);
      return;
    }
    if (comment || line.trimStart().startsWith('<!--')) {
      comment = !line.includes('-->');
      blank(number);
      return;
    }
    const found = linksOf(line, number);
    links.push(...found.relative);
    externalLinks.push(...found.external);
    const heading = HEADING.exec(line);
    if (heading !== null) {
      headings.push({ level: heading[1]?.length ?? 1, text: heading[2] ?? '', line: number });
      blank(number);
    } else if (line.trimStart().startsWith('|')) {
      blank(number);
    } else {
      const cleaned = cleanProse(line);
      prose.push({ line: number, text: cleaned.text, start: cleaned.start });
    }
  });
  if (fence !== undefined) fences.push({ lang: fence.lang, line: fence.line, body: fence.body });
  return {
    lineCount: raw.length,
    headings,
    fences,
    links,
    externalLinks,
    prose,
    previousLine(line: number): string | undefined {
      for (let index = line - 2; index >= 0; index -= 1) {
        const text = raw[index]?.trim() ?? '';
        if (text !== '') return text;
      }
      return undefined;
    },
  };
}

/** Splits a text into sentences at `.`, `?` or `!` when the next sentence starts with a capital letter, a digit or a quote. */
export function sentencesOf(text: string): string[] {
  return text
    .trim()
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'([])/)
    .filter((sentence) => sentence !== '');
}

/** The links of the section that starts at the `##` heading with this title and ends at the next `##` heading. */
export function sectionLinks(doc: MdDoc, title: string, includeExternal = false): Link[] | undefined {
  const index = doc.headings.findIndex((heading) => heading.level === 2 && heading.text === title);
  if (index < 0) return undefined;
  const start = doc.headings[index]?.line ?? 0;
  const end = doc.headings.slice(index + 1).find((heading) => heading.level <= 2)?.line ?? Infinity;
  const pool = includeExternal ? [...doc.links, ...doc.externalLinks] : doc.links;
  return pool.filter((link) => link.line > start && link.line < end);
}
