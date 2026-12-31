/**
 * A small reader of source files that finds the comments. It also reads strings and regular expressions, because a text such as
 * `'src/**\/*.ts'` opens no comment. Its time grows with the length of the text only, also for a hostile text: an outside author
 * can write the test files of a pull request, and the reader blocks the process while it runs (AC-408.3).
 */

/** For a literal that is open at a position: the index after its end, or -1 when it has no end. */
type Ends = (from: number) => number;

/** A comment or a literal that starts at a position. */
interface Token {
  end: number;
  comment?: true;
}

/** The token that starts at a position, or `undefined` for an ordinary character. */
type Reader = (at: number) => Token | undefined;

const LINE_BREAK = /[\n\r\u2028\u2029]/;
const NEXT_LINE_BREAK = /[\n\r\u2028\u2029]/g;
/** A `/` of JavaScript after a value is a division, so a regular expression literal can start only at some places. */
const BEFORE_REGEX = /(?<=(?:^|=>|[=(,:;!&|?[{}+*%~^-]|\breturn)[ \t]*\/)/my;

/**
 * The ends of all positions, made once when the first one is asked for. It is read from the end of the text, so each position takes
 * one step. A search from each opener would read the rest of the text again for each opener without an end.
 */
function endsOfAll(text: string, step: (at: number, table: Int32Array) => number | undefined): Ends {
  let table: Int32Array | undefined;
  return (from) => {
    if (table === undefined) {
      table = new Int32Array(text.length + 2).fill(-1);
      for (let at = text.length - 1; at >= 0; at -= 1) table[at] = step(at, table) ?? -1;
    }
    return table[from] ?? -1;
  };
}

/** A literal on one line that ends with `mark`. A backslash takes the next character, but not a line end. `inner` jumps over a part. */
function lineLiteral(text: string, mark: string, inner?: (at: number) => number | undefined): Ends {
  return endsOfAll(text, (at, table) => {
    const char = text.charAt(at);
    if (char === mark) return at + 1;
    if (char === '\n' || char === '\r') return -1;
    if (char === '\\') return at + 1 < text.length && !LINE_BREAK.test(text.charAt(at + 1)) ? table[at + 2] : -1;
    const jump = inner?.(at);
    return table[jump ?? at + 1];
  });
}

/** A regular expression literal, where a `/` inside a class does not end it. */
function regexLiteral(text: string): Ends {
  const classEnds = lineLiteral(text, ']');
  return lineLiteral(text, '/', (at) => (text.charAt(at) === '[' ? classEnds(at + 1) : undefined));
}

/** A template literal of JavaScript. It may have line ends. */
function templateLiteral(text: string): Ends {
  return endsOfAll(text, (at, table) => {
    const char = text.charAt(at);
    return char === '`' ? at + 1 : table[at + (char === '\\' ? 2 : 1)];
  });
}

/** Kotlin and Rust allow a block comment inside a block comment. */
function nestedComment(text: string): Ends {
  return endsOfAll(text, (at, table) => {
    if (text.startsWith('*/', at)) return at + 2;
    if (!text.startsWith('/*', at)) return table[at + 1];
    const inside = table[at + 2] ?? -1;
    return inside < 0 ? -1 : table[inside];
  });
}

/** A literal that ends at the first `mark`. The last one is found once, so a missing mark is not searched for again and again. */
function firstMark(text: string, mark: string): Ends {
  const last = text.lastIndexOf(mark);
  return (from) => (from > last ? -1 : text.indexOf(mark, from) + mark.length);
}

function lineComment(text: string, at: number): Token {
  NEXT_LINE_BREAK.lastIndex = at;
  return { end: NEXT_LINE_BREAK.exec(text)?.index ?? text.length, comment: true };
}

function literal(end: number): Token | undefined {
  return end < 0 ? undefined : { end };
}

/** The reader of a language with C comments. */
function cLikeReader(path: string, text: string): Reader {
  const comment = /\.(?:kts?|rs)$/.test(path) ? nestedComment(text) : firstMark(text, '*/');
  const triple = firstMark(text, '"""');
  const strings = new Map([['"', lineLiteral(text, '"')], ["'", lineLiteral(text, "'")], ['`', templateLiteral(text)]]);
  const regex = regexLiteral(text);
  const slash = (at: number): Token | undefined => {
    const next = text.charAt(at + 1);
    if (next === '/') return lineComment(text, at);
    if (next === '*') {
      const end = comment(at + 2);
      // A block comment without an end stays as it is: such code does not compile, so the reader is wrong at that place.
      return end < 0 ? { end: at + 2 } : { end, comment: true };
    }
    BEFORE_REGEX.lastIndex = at + 1;
    return BEFORE_REGEX.test(text) ? literal(regex(at + 1)) : undefined;
  };
  return (at) => {
    if (text.charAt(at) === '/') return slash(at);
    const end = text.startsWith('"""', at) ? triple(at + 3) : -1;
    return literal(end >= 0 ? end : (strings.get(text.charAt(at))?.(at + 1) ?? -1));
  };
}

/** The reader of Python. Its triple quoted strings work as block comments. */
function pythonReader(text: string): Reader {
  const triples = new Map(['"""', "'''"].map((mark) => [mark, firstMark(text, mark)]));
  const strings = new Map(['"', "'"].map((mark) => [mark, lineLiteral(text, mark)]));
  return (at) => {
    if (text.charAt(at) === '#') return lineComment(text, at);
    const end = triples.get(text.slice(at, at + 3))?.(at + 3) ?? -1;
    return end >= 0 ? { end, comment: true } : literal(strings.get(text.charAt(at))?.(at + 1) ?? -1);
  };
}

/**
 * Replaces the comments of a source file with spaces, so only the active code is left. Line ends stay, so a line keeps its number.
 * The language comes from the name of the file: Python or a language with C comments.
 */
export function stripComments(path: string, text: string): string {
  const python = path.endsWith('.py');
  const read = python ? pythonReader(text) : cLikeReader(path, text);
  const starts = python ? /[#"']/g : /[/"'`]/g;
  let out = '';
  let copied = 0;
  for (let match = starts.exec(text); match !== null; match = starts.exec(text)) {
    const token = read(match.index);
    if (token === undefined) continue;
    starts.lastIndex = token.end;
    if (token.comment !== true) continue;
    out += text.slice(copied, match.index) + text.slice(match.index, token.end).replace(/[^\n]+/g, (run) => ' '.repeat(run.length));
    copied = token.end;
  }
  return out + text.slice(copied);
}
