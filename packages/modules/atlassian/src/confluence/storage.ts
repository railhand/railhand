import { marked, type Token, type Tokens } from 'marked';
import { unescapeMarkdown } from '../text-escape.ts';

/** Options of `markdownToStorage`. */
export interface StorageOptions {
  /** The name of a Mermaid macro of a Confluence app (`confluence.mermaidMacro`). Empty: a code macro with language `mermaid`. */
  mermaidMacro?: string;
}

/** Escapes text for the content of an XML element. */
export function escapeXml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Escapes text for the value of an XML attribute in double quotes. */
export function escapeAttr(value: string): string {
  return escapeXml(value).replace(/"/g, '&quot;');
}

/** Wraps text in CDATA. The end mark `]]>` inside the text is split over two sections. */
function cdata(value: string): string {
  return `<![CDATA[${value.replace(/\]\]>/g, ']]]]><![CDATA[>')}]]>`;
}

function macro(name: string, parameters: Record<string, string>, body: string | undefined): string {
  const params = Object.entries(parameters).map(([key, value]) => `<ac:parameter ac:name="${escapeAttr(key)}">${escapeXml(value)}</ac:parameter>`);
  const content = body === undefined ? '' : `<ac:plain-text-body>${cdata(body)}</ac:plain-text-body>`;
  return `<ac:structured-macro ac:name="${escapeAttr(name)}" ac:schema-version="1">${params.join('')}${content}</ac:structured-macro>`;
}

function plain(value: string): string {
  return escapeXml(unescapeMarkdown(value));
}

function image(token: Tokens.Image): string {
  if (!/^https?:\/\//i.test(token.href)) return plain(token.text === '' ? token.href : token.text);
  return `<ac:image ac:alt="${escapeAttr(unescapeMarkdown(token.text))}"><ri:url ri:value="${escapeAttr(token.href)}" /></ac:image>`;
}

/** A link target is safe when it has no scheme or the scheme is `http`, `https` or `mailto`. */
function safeHref(href: string): boolean {
  return /^(https?|mailto):/i.test(href) || !/^[^/?#]*:/.test(href);
}

function link(token: Tokens.Link): string {
  const text = inline(token.tokens);
  return safeHref(token.href) ? `<a href="${escapeAttr(token.href)}">${text}</a>` : text;
}

/** True for a text that is only an HTML comment. The orchestrator writes its hidden markers this way, and a person must not see them on a page. */
function isHtmlComment(raw: string): boolean {
  return /^\s*<!--[\s\S]*?-->\s*$/.test(raw);
}

/** Converts inline tokens to storage format. */
function inline(tokens: Token[] | undefined): string {
  let out = '';
  for (const token of tokens ?? []) {
    switch (token.type) {
      case 'strong':
        out += `<strong>${inline((token as Tokens.Strong).tokens)}</strong>`;
        break;
      case 'em':
        out += `<em>${inline((token as Tokens.Em).tokens)}</em>`;
        break;
      case 'del':
        out += `<del>${inline((token as Tokens.Del).tokens)}</del>`;
        break;
      case 'link':
        out += link(token as Tokens.Link);
        break;
      case 'codespan':
        // Code is shown as written, so an entity such as `&lt;` is not decoded.
        out += `<code>${escapeXml((token as Tokens.Codespan).text)}</code>`;
        break;
      case 'br':
        out += '<br />';
        break;
      case 'checkbox':
        // The box of a task item in a list with empty lines. `listItem` writes it, so it would show twice.
        break;
      case 'image':
        out += image(token as Tokens.Image);
        break;
      case 'text': {
        const inner = (token as Tokens.Text).tokens;
        out += inner === undefined ? plain((token as Tokens.Text).text) : inline(inner);
        break;
      }
      case 'escape':
        out += plain((token as Tokens.Escape).text);
        break;
      default:
        if (!isHtmlComment(token.raw)) out += escapeXml(token.raw);
    }
  }
  return out;
}

function listItem(item: Tokens.ListItem, options: StorageOptions): string {
  const parts: string[] = [];
  for (const token of item.tokens) {
    if (token.type === 'text') parts.push(inline((token as Tokens.Text).tokens ?? [token]));
    else parts.push(...blocks([token], options));
  }
  if (item.task) {
    const box = item.checked === true ? '[x] ' : '[ ] ';
    // A list with empty lines has paragraphs. The box goes into the first one, so it stays on the line of the text.
    if (parts[0]?.startsWith('<p>') === true) parts[0] = `<p>${box}${parts[0].slice('<p>'.length)}`;
    else parts.unshift(box);
  }
  return `<li>${parts.join('')}</li>`;
}

function list(token: Tokens.List, options: StorageOptions): string {
  const items = token.items.map((item) => listItem(item, options)).join('');
  if (!token.ordered) return `<ul>${items}</ul>`;
  const start = typeof token.start === 'number' && token.start !== 1 ? ` start="${String(token.start)}"` : '';
  return `<ol${start}>${items}</ol>`;
}

function table(token: Tokens.Table): string {
  const cell = (tag: string, value: Tokens.TableCell): string => `<${tag}><p>${inline(value.tokens)}</p></${tag}>`;
  const rows = [`<tr>${token.header.map((value) => cell('th', value)).join('')}</tr>`];
  for (const row of token.rows) rows.push(`<tr>${row.map((value) => cell('td', value)).join('')}</tr>`);
  return `<table><tbody>${rows.join('')}</tbody></table>`;
}

/** A code block is the code macro. A `mermaid` block is the macro of `options.mermaidMacro` when it is set (AC-1806.2). */
function code(token: Tokens.Code, options: StorageOptions): string {
  const language = (token.lang ?? '').trim().split(/\s+/)[0] ?? '';
  if (language === 'mermaid' && options.mermaidMacro !== undefined && options.mermaidMacro !== '') {
    return macro(options.mermaidMacro, {}, token.text);
  }
  return macro('code', language === '' ? {} : { language }, token.text);
}

/** Converts block tokens to storage format. Each block is one entry. */
function blocks(tokens: Token[], options: StorageOptions): string[] {
  const out: string[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case 'heading':
        out.push(`<h${String((token as Tokens.Heading).depth)}>${inline((token as Tokens.Heading).tokens)}</h${String((token as Tokens.Heading).depth)}>`);
        break;
      case 'paragraph':
      case 'text':
        out.push(`<p>${inline((token as Tokens.Text).tokens ?? [token])}</p>`);
        break;
      case 'list':
        out.push(list(token as Tokens.List, options));
        break;
      case 'table':
        out.push(table(token as Tokens.Table));
        break;
      case 'code':
        out.push(code(token as Tokens.Code, options));
        break;
      case 'blockquote':
        out.push(`<blockquote>${blocks((token as Tokens.Blockquote).tokens, options).join('')}</blockquote>`);
        break;
      case 'hr':
        out.push('<hr />');
        break;
      case 'space':
      case 'checkbox':
        break;
      default:
        if (token.raw.trim() !== '' && !isHtmlComment(token.raw)) out.push(`<p>${escapeXml(token.raw.trim())}</p>`);
    }
  }
  return out;
}

/** True for the control characters that XML 1.0 does not allow, also not inside CDATA. Tab, line feed and carriage return are allowed. */
function invalidInXml(char: string): boolean {
  const code = char.charCodeAt(0);
  return code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f);
}

/** Removes the control characters that make the body invalid, for example the colour codes of a pasted terminal log. */
function stripInvalidXml(text: string): string {
  let out = '';
  for (const char of text) {
    if (!invalidInXml(char)) out += char;
  }
  return out;
}

/**
 * Converts Markdown to the Confluence storage format with the `marked` lexer (AC-1806.1). Each block is on its own line.
 * A `mermaid` code block becomes a code macro with the language `mermaid`, or the macro of `options.mermaidMacro` (AC-1806.2).
 * Control characters that XML does not allow are removed first, because Confluence refuses a body with them.
 */
export function markdownToStorage(markdown: string, options: StorageOptions = {}): string {
  return blocks(marked.lexer(stripInvalidXml(markdown)), options).join('\n');
}
