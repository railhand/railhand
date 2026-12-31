import assert from 'node:assert/strict';
import { test } from 'node:test';
import { markdownToStorage } from '../src/confluence/storage.ts';

/** The characters that XML 1.0 does not allow, also not inside CDATA. Tab, line feed and carriage return are allowed. */
function invalidXmlChars(text: string): string[] {
  return Array.from(text).filter((char) => {
    const code = char.charCodeAt(0);
    return code <= 0x08 || code === 0x0b || code === 0x0c || (code >= 0x0e && code <= 0x1f);
  });
}

test('TC-1811 control characters that XML does not allow are removed from text, ANSI colours and code blocks', () => {
  const markdown = 'a\u0001b \u001b[31mred\u001b[0m \u0000\u0008\u000b\u000c\u000e\u001f end\ttab\n\n```\nx\u001b[31my \u0001 ]]> z\n```\n\n`in\u0002line`';
  const xml = markdownToStorage(markdown);
  assert.deepEqual(invalidXmlChars(xml), []);
  assert.match(xml, /<p>ab \[31mred\[0m {2}end\ttab<\/p>/);
  assert.match(xml, /<!\[CDATA\[x\[31my {2}\]\]\]\]><!\[CDATA\[> z\]\]>/);
  assert.match(xml, /<code>inline<\/code>/);
});

test('TC-1811 control characters are removed from the text of a mermaid macro and a heading too', () => {
  const xml = markdownToStorage('# T\u0003itle\n\n```mermaid\ngraph\u001b TD\n```', { mermaidMacro: 'mermaid-macro' });
  assert.deepEqual(invalidXmlChars(xml), []);
  assert.match(xml, /<h1>Title<\/h1>/);
  assert.match(xml, /<!\[CDATA\[graph TD\]\]>/);
});

test('TC-1811 the macro name and the parameters of a macro are escaped like other storage text', () => {
  const xml = markdownToStorage('```mermaid\ngraph TD\n```', { mermaidMacro: 'm"><x a="1' });
  assert.match(xml, /^<ac:structured-macro ac:name="m&quot;&gt;&lt;x a=&quot;1" ac:schema-version="1">/);
  assert.doesNotMatch(xml, /<x /);
  const code = markdownToStorage('```a<b&c\nx\n```');
  assert.match(code, /<ac:parameter ac:name="language">a&lt;b&amp;c<\/ac:parameter>/);
});

const UNSAFE_TARGET = /(href|ri:value)="[^"]*(javascript|data|vbscript):/i;

test('TC-1811 AC-1806.3 a link or an image with an unsafe scheme is written as text only, in every Markdown form', () => {
  const cases: Record<string, string> = {
    'angle bracket URL with a tab': '[a](<java\tscript:alert(1)>)',
    'angle bracket URL': '[a](<javascript:alert(1)>)',
    'upper case scheme': '[a](JAVASCRIPT:alert(1))',
    'scheme after a space': '[a]( javascript:alert(1))',
    vbscript: '[a](vbscript:x)',
    'data link': '[a](data:text/html,x)',
    autolink: '<javascript:alert(1)>',
    'reference link': '[a][r]\n\n[r]: javascript:alert(1)',
    'javascript image': '![a](javascript:alert(1))',
    'data image': '![a](data:image/png;base64,AAAA)',
  };
  for (const [name, markdown] of Object.entries(cases)) {
    const xml = markdownToStorage(markdown);
    assert.doesNotMatch(xml, UNSAFE_TARGET, name);
    assert.doesNotMatch(xml, /<a |<ac:image/, name);
  }
});

test('TC-1811 AC-1806.3 a link with a safe scheme or no scheme keeps its anchor and a quote in the URL cannot leave the attribute', () => {
  const xml = markdownToStorage('[web](https://x.example/) [mail](MAILTO:a@b.example) [up](#top) [q](http://x.example/"onmouseover="alert(1))');
  assert.match(xml, /<a href="https:\/\/x\.example\/">web<\/a>/);
  assert.match(xml, /<a href="MAILTO:a@b\.example">mail<\/a>/);
  assert.match(xml, /<a href="#top">up<\/a>/);
  assert.match(xml, /href="http:\/\/x\.example\/&quot;onmouseover=&quot;alert\(1\)"/);
  assert.doesNotMatch(xml, /"onmouseover="/);
});
