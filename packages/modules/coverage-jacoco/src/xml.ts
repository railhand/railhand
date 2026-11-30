/** The attributes of one element, with decoded values. */
export type XmlAttrs = ReadonlyMap<string, string>;

/** The callbacks of `parseXml`. A self closing element calls `open` and then `close`. */
export interface XmlHandlers {
  open(name: string, attrs: XmlAttrs): void;
  close(name: string): void;
}

/** A syntax error. The reader turns it into an `OrchError`. */
export class XmlError extends Error {
  override readonly name = 'XmlError';
}

const ENTITY = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g;
const ATTRIBUTE = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/y;
const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function decodeEntity(whole: string, body: string): string {
  const named = NAMED[body];
  if (named !== undefined) return named;
  const code = body.startsWith('#x') ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
  const valid = code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff);
  return valid ? String.fromCodePoint(code) : whole;
}

/**
 * Decodes the five XML entities and numeric character references.
 * Any other entity is kept as text, so an external entity is never loaded.
 */
export function decodeEntities(value: string): string {
  return value.includes('&') ? value.replace(ENTITY, decodeEntity) : value;
}

function fail(message: string, offset: number): never {
  throw new XmlError(`${message} at offset ${String(offset)}`);
}

function skipTo(text: string, from: number, end: string): number {
  const at = text.indexOf(end, from);
  if (at < 0) fail(`Missing "${end}"`, from);
  return at + end.length;
}

/** Skips a `<!DOCTYPE ...>` with an internal subset. Nothing in it is read or loaded. */
function skipDoctype(text: string, start: number): number {
  let depth = 0;
  let quote = '';
  for (let pos = start; pos < text.length; pos += 1) {
    const char = text[pos];
    if (quote !== '') {
      if (char === quote) quote = '';
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (text.startsWith('<!--', pos)) {
      pos = skipTo(text, pos + 4, '-->') - 1;
    } else if (char === '[') {
      depth += 1;
    } else if (char === ']') {
      depth -= 1;
    } else if (char === '>' && depth <= 0) {
      return pos + 1;
    }
  }
  return fail('Unterminated declaration', start);
}

function isSpace(code: number): boolean {
  return code === 32 || code === 10 || code === 13 || code === 9;
}

function skipSpaces(text: string, from: number): number {
  let pos = from;
  while (pos < text.length && isSpace(text.charCodeAt(pos))) pos += 1;
  return pos;
}

interface StartTag {
  name: string;
  attrs: Map<string, string>;
  selfClosing: boolean;
  next: number;
}

function readAttribute(text: string, pos: number, attrs: Map<string, string>): number {
  ATTRIBUTE.lastIndex = pos;
  const match = ATTRIBUTE.exec(text);
  if (match === null) return fail('Bad attribute', pos);
  attrs.set(match[1] ?? '', decodeEntities(match[2] ?? match[3] ?? ''));
  return ATTRIBUTE.lastIndex;
}

function readStartTag(text: string, start: number): StartTag {
  let pos = start + 1;
  while (pos < text.length && !isSpace(text.charCodeAt(pos)) && text[pos] !== '/' && text[pos] !== '>') pos += 1;
  const name = text.slice(start + 1, pos);
  if (name === '') fail('Missing element name', start);
  const attrs = new Map<string, string>();
  for (;;) {
    pos = skipSpaces(text, pos);
    const char = text[pos];
    if (char === undefined) return fail('Unterminated tag', start);
    if (char === '>') return { name, attrs, selfClosing: false, next: pos + 1 };
    if (char === '/') {
      if (text[pos + 1] !== '>') fail('Bad tag end', pos);
      return { name, attrs, selfClosing: true, next: pos + 2 };
    }
    pos = readAttribute(text, pos, attrs);
  }
}

/** Skips a comment, CDATA, processing instruction or declaration. Returns the next position, or -1 for a tag. */
function skipMarkup(text: string, pos: number): number {
  if (text.startsWith('<!--', pos)) return skipTo(text, pos + 4, '-->');
  if (text.startsWith('<![CDATA[', pos)) return skipTo(text, pos + 9, ']]>');
  if (text.startsWith('<?', pos)) return skipTo(text, pos + 2, '?>');
  if (text.startsWith('<!', pos)) return skipDoctype(text, pos + 2);
  return -1;
}

/**
 * A small tokenizer for elements and attributes. Text is ignored. It never loads an entity or a file.
 * Throws `XmlError` for a tag that is not closed or does not match.
 */
export function parseXml(text: string, handlers: XmlHandlers): void {
  const stack: string[] = [];
  let pos = 0;
  for (;;) {
    pos = text.indexOf('<', pos);
    if (pos < 0) break;
    const skipped = skipMarkup(text, pos);
    if (skipped >= 0) {
      pos = skipped;
    } else if (text.charCodeAt(pos + 1) === 47) {
      const end = text.indexOf('>', pos);
      if (end < 0) fail('Unterminated end tag', pos);
      const name = text.slice(pos + 2, end).trim();
      if (stack.pop() !== name) fail(`Unexpected end tag "${name}"`, pos);
      handlers.close(name);
      pos = end + 1;
    } else {
      const tag = readStartTag(text, pos);
      handlers.open(tag.name, tag.attrs);
      if (tag.selfClosing) handlers.close(tag.name);
      else stack.push(tag.name);
      pos = tag.next;
    }
  }
  if (stack.length > 0) fail(`Element "${stack[stack.length - 1] ?? ''}" is not closed`, text.length);
}
