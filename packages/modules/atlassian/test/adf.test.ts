import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { adfToMarkdown } from '../src/jira/adf-read.ts';
import { markdownToAdf } from '../src/jira/adf.ts';
import { fixture } from './helpers.ts';

test('TC-1811 Markdown with a table, lists, code and a mermaid block becomes the expected ADF', async () => {
  const markdown = await readFile(fixture('convert.md'), 'utf8');
  const expected: unknown = JSON.parse(await readFile(fixture('convert.adf.json'), 'utf8'));
  assert.deepEqual(markdownToAdf(markdown), expected);
});

test('TC-1811 a mermaid block stays a code block with the language mermaid', () => {
  const node = markdownToAdf('```mermaid\ngraph TD\n```').content[0];
  assert.deepEqual(node?.attrs, { language: 'mermaid' });
});

test('TC-1811 quotes, rules, task items, nested lists, line breaks, strike and images', () => {
  const adf = markdownToAdf('> quoted\n\n---\n\n- [ ] open\n- [x] done\n  - nested\n\nline one  \nline two ~~old~~ ![alt](https://x.example/i.png)\n\n```\nplain\n```\n\n<b>raw</b> \\* star &amp; `a<b`');
  const types = adf.content.map((node) => node.type);
  assert.deepEqual(types, ['blockquote', 'rule', 'bulletList', 'paragraph', 'codeBlock', 'paragraph']);
  const list = adf.content[2]?.content ?? [];
  assert.equal(list[0]?.content?.[0]?.content?.[0]?.text, '[ ] ');
  assert.equal(list[1]?.content?.[1]?.type, 'bulletList');
  const inline = adf.content[3]?.content ?? [];
  assert.ok(inline.some((node) => node.type === 'hardBreak'));
  assert.ok(inline.some((node) => node.marks?.some((mark) => mark.type === 'strike')));
  assert.ok(inline.some((node) => node.text === 'alt' && node.marks?.[0]?.type === 'link'));
  assert.equal(adf.content[4]?.attrs, undefined);
  const last = JSON.stringify(adf.content[5]);
  assert.match(last, /<b>raw<\/b>/);
  assert.match(last, /\* star/);
  assert.match(last, /a<b/);
});

test('TC-1811 empty text, a heading level above 6 and an empty code block give valid nodes', () => {
  assert.deepEqual(markdownToAdf('').content, []);
  assert.deepEqual(markdownToAdf('```js\n```').content[0], { type: 'codeBlock', attrs: { language: 'js' } });
  assert.equal(markdownToAdf('###### six').content[0]?.attrs?.level, 6);
});

test('TC-1811 ADF is read back to Markdown with lists, tables, code, quotes and cards', async () => {
  const markdown = await readFile(fixture('convert.md'), 'utf8');
  const text = adfToMarkdown(markdownToAdf(markdown));
  assert.match(text, /^# Discount endpoint/);
  assert.match(text, /\*\*fixed\*\* or \*percent\*/);
  assert.match(text, /\[docs\]\(https:\/\/docs\.yourcompany\.example\/discount\)/);
  assert.match(text, /- first item\n- second item with `code`/);
  assert.match(text, /1\. step one\n2\. step two/);
  assert.match(text, /\| Field \| Type \|\n\| --- \| --- \|\n\| amount \| number \|/);
  assert.match(text, /```mermaid\ngraph TD\n {2}A --> B\n```/);
  assert.equal(adfToMarkdown('plain'), 'plain');
  assert.equal(adfToMarkdown(undefined), '');
  const rich = adfToMarkdown({ type: 'doc', version: 1, content: [{ type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'q', marks: [{ type: 'strike' }] }, { type: 'hardBreak' }, { type: 'inlineCard', attrs: { url: 'https://x.example' } }, { type: 'emoji', attrs: { text: ':)' } }] }] }, { type: 'rule' }, { type: 'panel', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'in panel' }] }] }, { type: 'table', content: [] }] });
  assert.equal(rich, '> ~~q~~\n> https://x.example:)\n\n---\n\nin panel');
});

test('TC-1811 an entity inside a code span stays as written in ADF', () => {
  const inline = markdownToAdf('Write `<` as `&lt;` and `&` as `&amp;`, not &amp;').content[0]?.content ?? [];
  assert.deepEqual(inline.filter((node) => node.marks?.[0]?.type === 'code').map((node) => node.text), ['<', '&lt;', '&', '&amp;']);
  assert.equal(inline[inline.length - 1]?.text, ', not &');
});

test('TC-1811 cards, dates, status labels and task lists are read back and not lost', () => {
  const t = (value: string, marks?: { type: string }[]) => ({ type: 'text', text: value, ...(marks === undefined ? {} : { marks }) });
  const p = (...content: unknown[]) => ({ type: 'paragraph', content });
  const item = (state: string, ...content: unknown[]) => ({ type: 'taskItem', attrs: { state }, content });
  const value = {
    type: 'doc',
    version: 1,
    content: [
      { type: 'blockCard', attrs: { url: 'https://github.yourcompany.example/acme/shop' } },
      { type: 'embedCard', attrs: { url: 'https://docs.yourcompany.example/page' } },
      p(t('Deadline: '), { type: 'date', attrs: { timestamp: '1798761600000' } }, t(' state: '), { type: 'status', attrs: { text: 'MUST NOT SHIP', color: 'red' } }),
      p({ type: 'date', attrs: {} }, { type: 'date', attrs: { timestamp: 'soon' } }, t('end')),
      { type: 'taskList', content: [item('DONE', t('Keep '), t('v1', [{ type: 'code' }]), t(' working')), { type: 'taskList', content: [item('TODO', t('nested'))] }, item('TODO', t('Delete old rows'))] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(t('outer')), { type: 'taskList', content: [item('TODO', t('inner'))] }] }] },
    ],
  };
  assert.equal(
    adfToMarkdown(value),
    [
      'https://github.yourcompany.example/acme/shop',
      'https://docs.yourcompany.example/page',
      'Deadline: 2027-01-01 state: MUST NOT SHIP',
      'end',
      '- [x] Keep `v1` working\n  - [ ] nested\n- [ ] Delete old rows',
      '- outer\n  - [ ] inner',
    ].join('\n\n'),
  );
});
