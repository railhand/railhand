/**
 * A small reader of source files that finds the comments. It also reads strings and regular expressions, because a text such as
 * `'src/**\/*.ts'` opens no comment. The loops are unrolled, so a long line cannot make the expressions slow.
 */
const C_LIKE = new RegExp(
  [
    String.raw`\/\/.*`,
    String.raw`\/\*`,
    String.raw`"""[\s\S]*?"""`,
    String.raw`"[^"\\\r\n]*(?:\\.[^"\\\r\n]*)*"`,
    String.raw`'[^'\\\r\n]*(?:\\.[^'\\\r\n]*)*'`,
    String.raw`\x60[^\x60\\]*(?:\\[\s\S][^\x60\\]*)*\x60`,
    // A regular expression literal of JavaScript. A `/` after a value is a division, so only some places can start one.
    String.raw`\/(?<=(?:^|=>|[=(,:;!&|?[{}+*%~^-]|\breturn)[ \t]*\/)[^\/\\\r\n[]*(?:(?:\\.|\[[^\]\\\r\n]*(?:\\.[^\]\\\r\n]*)*\])[^\/\\\r\n[]*)*\/`,
  ].join('|'),
  'gm',
);

const PYTHON = /#.*|"""[\s\S]*?"""|'''[\s\S]*?'''|"[^"\\\r\n]*(?:\\.[^"\\\r\n]*)*"|'[^'\\\r\n]*(?:\\.[^'\\\r\n]*)*'/g;

/** The index after the end of the block comment that was opened before `from`, or `undefined` when it has no end. */
function blockEnd(text: string, from: number, nested: boolean): number | undefined {
  const marks = /\/\*|\*\//g;
  marks.lastIndex = from;
  let depth = 1;
  for (let match = marks.exec(text); match !== null; match = marks.exec(text)) {
    if (match[0] === '*/') depth -= 1;
    else if (nested) depth += 1;
    if (depth === 0) return marks.lastIndex;
  }
  return undefined;
}

/**
 * Replaces the comments of a source file with spaces, so only the active code is left. Line ends stay, so a line keeps its number.
 * The language comes from the name of the file: Python (also its triple quoted strings, which work as block comments) or a language
 * with C comments. A block comment without an end stays as it is: such code does not compile, so the reader is wrong at that place.
 */
export function stripComments(path: string, text: string): string {
  const python = path.endsWith('.py');
  const tokens = python ? PYTHON : C_LIKE;
  const isComment = python ? /^(?:#|"""|''')/ : /^\/\//;
  // Kotlin and Rust allow a block comment inside a block comment.
  const nested = /\.(?:kts?|rs)$/.test(path);
  let out = '';
  let copied = 0;
  tokens.lastIndex = 0;
  for (let match = tokens.exec(text); match !== null; match = tokens.exec(text)) {
    let end = tokens.lastIndex;
    if (match[0] === '/*') {
      const close = blockEnd(text, end, nested);
      if (close === undefined) continue;
      end = close;
      tokens.lastIndex = close;
    } else if (!isComment.test(match[0])) continue;
    out += text.slice(copied, match.index) + text.slice(match.index, end).replace(/[^\n]/g, ' ');
    copied = end;
  }
  return out + text.slice(copied);
}
