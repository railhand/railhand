import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { markdownToStorage } from '../src/confluence/storage.ts';
import { storageToText } from '../src/confluence/storage-read.ts';
import { fixture } from './helpers.ts';

test('TC-1811 Markdown with a table, lists, code and a mermaid block becomes the expected storage format', async () => {
  const markdown = await readFile(fixture('convert.md'), 'utf8');
  const expected = (await readFile(fixture('convert.storage.xml'), 'utf8')).trimEnd();
  assert.equal(markdownToStorage(markdown), expected);
});

test('TC-1811 a mermaid block uses the macro of confluence.mermaidMacro when it is set (AC-1806.2)', () => {
  const xml = markdownToStorage('```mermaid\ngraph TD\n```', { mermaidMacro: 'mermaid-macro' });
  assert.equal(xml, '<ac:structured-macro ac:name="mermaid-macro" ac:schema-version="1"><ac:plain-text-body><![CDATA[graph TD]]></ac:plain-text-body></ac:structured-macro>');
  assert.match(markdownToStorage('```mermaid\ngraph TD\n```'), /<ac:parameter ac:name="language">mermaid<\/ac:parameter>/);
});

test('TC-1811 text and attributes are escaped and a CDATA end inside code is split', () => {
  const xml = markdownToStorage('a < b & c > d "q" <b>raw</b> [x](https://x.example/?a=1&b="2")\n\n```\nx ]]> y\n```');
  assert.match(xml, /<p>a &lt; b &amp; c &gt; d "q" &lt;b&gt;raw&lt;\/b&gt; <a href="https:\/\/x\.example\/\?a=1&amp;b=&quot;2&quot;">x<\/a><\/p>/);
  assert.match(xml, /<!\[CDATA\[x \]\]\]\]><!\[CDATA\[> y\]\]>/);
  assert.doesNotMatch(xml, /ac:name="language"/);
});

test('TC-1811 quotes, rules, nested and task lists, line breaks, strike, images and start numbers', () => {
  const xml = markdownToStorage('> quoted\n\n---\n\n- [ ] open\n- [x] done\n  - nested\n\n3. three\n4. four\n\nline one  \nline two ~~old~~ ![alt](https://x.example/i.png) ![local](a/b.png)\n\n# H1\n\n####### seven');
  assert.match(xml, /<blockquote><p>quoted<\/p><\/blockquote>\n<hr \/>/);
  assert.match(xml, /<ul><li>\[ \] open<\/li><li>\[x\] done<ul><li>nested<\/li><\/ul><\/li><\/ul>/);
  assert.match(xml, /<ol start="3"><li>three<\/li><li>four<\/li><\/ol>/);
  assert.match(xml, /line one<br \/>line two <del>old<\/del>/);
  assert.match(xml, /<ac:image ac:alt="alt"><ri:url ri:value="https:\/\/x\.example\/i\.png" \/><\/ac:image>/);
  assert.match(xml, /local/);
  assert.doesNotMatch(xml, /ac:image ac:alt="local"/);
  assert.match(xml, /<h1>H1<\/h1>/);
});

test('TC-1811 loose list items keep their paragraphs, empty input gives an empty page', () => {
  assert.match(markdownToStorage('- one\n\n- two\n'), /<ul><li><p>one<\/p><\/li><li><p>two<\/p><\/li><\/ul>/);
  assert.equal(markdownToStorage(''), '');
  assert.equal(markdownToStorage('```js\n```'), '<ac:structured-macro ac:name="code" ac:schema-version="1"><ac:parameter ac:name="language">js</ac:parameter><ac:plain-text-body><![CDATA[]]></ac:plain-text-body></ac:structured-macro>');
});

test('TC-1813 the text of a storage body is read back for comments', () => {
  const xml = '<p>One &amp; two<br/>three</p><ul><li>a</li><li>b <strong>bold</strong></li></ul><ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[x < y]]></ac:plain-text-body></ac:structured-macro><p>&lt;done&gt; &#39;q&#39; &quot;d&quot; &nbsp;end</p>';
  assert.equal(storageToText(xml), 'One & two\nthree\n\n- a\n- b bold\n\nx < y\n\n<done> \'q\' "d"  end');
  assert.equal(storageToText(''), '');
});

test('a link with an unsafe scheme is written as plain text and a safe link keeps its anchor', () => {
  const xml = markdownToStorage('[bad](javascript:alert(1)) [tab](java\tscript:x) [data](data:text/html,x) [mail](mailto:a@b.example) [up](#top) [rel](docs/a.md) [web](http://x.example/)');
  assert.doesNotMatch(xml, /href="(javascript|java|data):/i);
  assert.match(xml, /bad/);
  assert.match(xml, /<a href="mailto:a@b\.example">mail<\/a>/);
  assert.match(xml, /<a href="#top">up<\/a>/);
  assert.match(xml, /<a href="docs\/a\.md">rel<\/a>/);
  assert.match(xml, /<a href="http:\/\/x\.example\/">web<\/a>/);
});

test('TC-1811 an entity inside a code span stays as written in the storage format', () => {
  assert.equal(markdownToStorage('Write `<` as `&lt;`, not &amp;'), '<p>Write <code>&lt;</code> as <code>&amp;lt;</code>, not &amp;</p>');
});

test('TC-1811 a task list with empty lines between the items shows each box once in the storage format', () => {
  assert.equal(markdownToStorage('- [ ] a\n\n- [x] b'), '<ul><li><p>[ ] a</p></li><li><p>[x] b</p></li></ul>');
});
