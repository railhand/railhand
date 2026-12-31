import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AdfNode } from '../src/jira/adf-types.ts';
import { markdownToAdf } from '../src/jira/adf.ts';
import { FakeJira } from './fake-jira.ts';
import { makeOnFake } from './helpers.ts';

const INSIDE_ALLOWED = new Set(['paragraph', 'bulletList', 'orderedList', 'codeBlock']);

function textOf(node: AdfNode): string {
  return node.text ?? (node.content ?? []).map(textOf).join('');
}

function inlineNodes(node: AdfNode): AdfNode[] {
  return node.type === 'text' ? [node] : (node.content ?? []).flatMap(inlineNodes);
}

/** Collects the node types that ADF does not allow inside a list item or a block quote. */
function invalidChildren(node: AdfNode): string[] {
  const own = node.type === 'listItem' || node.type === 'blockquote' ? (node.content ?? []).filter((child) => !INSIDE_ALLOWED.has(child.type)).map((child) => child.type) : [];
  return [...own, ...(node.content ?? []).flatMap(invalidChildren)];
}

const hrefsOf = (markdown: string): string[] =>
  markdownToAdf(markdown).content.flatMap(inlineNodes).flatMap((node) => (node.marks ?? []).filter((mark) => mark.type === 'link').map((mark) => mark.attrs?.href as string));

test('TC-1811 a link with the scheme http, https or mailto keeps its link mark', () => {
  assert.deepEqual(hrefsOf('[a](https://x.example/a) [b](http://x.example) [c](mailto:jdoe@yourcompany.example)'), ['https://x.example/a', 'http://x.example', 'mailto:jdoe@yourcompany.example']);
});

test('TC-1811 a link with another scheme or a relative target is written as plain text', () => {
  const markdown = '[a](javascript:alert(1)) [b](docs/a.md) [c](#part) [d](data:text/html;base64,AAAA) [e](vbscript:x) [f](//evil.example/x)';
  const adf = markdownToAdf(markdown);
  assert.deepEqual(hrefsOf(markdown), []);
  assert.equal(textOf(adf.content[0] ?? { type: 'x' }), 'a b c d e f');
});

test('TC-1811 an image with an unsafe or relative address has no link mark and keeps its alt text', () => {
  assert.deepEqual(hrefsOf('![pic](data:image/png;base64,AAAA) ![](docs/b.png)'), []);
  assert.equal(textOf(markdownToAdf('![pic](data:image/png;base64,AAAA)').content[0] ?? { type: 'x' }), 'pic');
  assert.deepEqual(hrefsOf('![pic](https://x.example/i.png)'), ['https://x.example/i.png']);
});

test('TC-1811 a heading, a table or a block quote inside a list item is flattened to paragraphs', () => {
  const adf = markdownToAdf('- item\n\n  ### Title\n\n  | A | B |\n  | - | - |\n  | 1 | 2 |\n\n  > quoted\n\n  ```\n  code\n  ```\n');
  assert.deepEqual(invalidChildren(adf), []);
  const text = textOf(adf);
  for (const part of ['item', 'Title', 'A | B', '1 | 2', 'quoted', 'code']) assert.ok(text.includes(part), part);
  assert.ok(JSON.stringify(adf).includes('codeBlock'));
});

test('TC-1811 a heading, a table, a list or a nested quote inside a block quote is flattened', () => {
  const adf = markdownToAdf('> ### Title\n> text\n>\n> | A | B |\n> | - | - |\n> | 1 | 2 |\n>\n> > nested\n>\n> - point\n>\n> ---\n');
  assert.deepEqual(invalidChildren(adf), []);
  assert.equal(adf.content.length, 1);
  const text = textOf(adf);
  for (const part of ['Title', 'text', 'A | B', 'nested', 'point']) assert.ok(text.includes(part), part);
  assert.ok(JSON.stringify(adf).includes('bulletList'));
});

test('TC-1811 an empty block quote still has one paragraph', () => {
  assert.deepEqual(markdownToAdf('>').content[0]?.content, [{ type: 'paragraph' }]);
});

test('TC-1811 a text over 30000 characters is cut and ends with a short note', () => {
  const adf = markdownToAdf('word '.repeat(10_000));
  const last = adf.content[adf.content.length - 1];
  assert.match(textOf(last ?? { type: 'x' }), /cut/);
  assert.ok(adf.content.map(textOf).join('').length < 30_200);
  assert.equal(markdownToAdf('short text').content.length, 1);
  const open = markdownToAdf(`\`\`\`\n${'x'.repeat(40_000)}`);
  assert.equal(open.content[0]?.type, 'codeBlock');
  assert.equal(open.content[1]?.type, 'paragraph');
});

test('TC-1810 a comment with a long text is posted below the Jira limit and keeps the marker as the last paragraph', async (t) => {
  const fake = new FakeJira();
  fake.addIssue({ key: 'PAY-1' });
  const { tracker, server } = await makeOnFake(t, fake);
  await tracker.postMessage('PAY-1', { marker: 'railhand:PAY-1:blocked-1', body: 'long '.repeat(12_000) });
  const body = (server.requestsTo('POST', '/rest/api/3/issue/PAY-1/comment')[0]?.json as { body: AdfNode }).body;
  const content = body.content ?? [];
  assert.ok(textOf(body).length < 32_767);
  assert.equal(textOf(content[content.length - 1] ?? { type: 'x' }), 'railhand:PAY-1:blocked-1');
});

/** All nodes of a document, the root included. */
function allNodes(node: AdfNode): AdfNode[] {
  return [node, ...(node.content ?? []).flatMap(allNodes)];
}

test('TC-1811 a task list with empty lines between the items shows each box once', () => {
  const adf = markdownToAdf('- [ ] a\n\n- [x] b');
  assert.deepEqual(allNodes(adf).filter((node) => node.type === 'paragraph').map(textOf), ['[ ] a', '[x] b']);
});

test('TC-1811 a table with an empty cell inside a list item gives no empty text node', () => {
  const adf = markdownToAdf('- | |\n  |-|\n  | |');
  assert.deepEqual(allNodes(adf).filter((node) => node.type === 'text' && node.text === ''), []);
});

test('TC-1811 a list item that starts with a nested list gets an empty paragraph first', () => {
  const adf = markdownToAdf('- - nested first');
  const item = adf.content[0]?.content?.[0];
  assert.deepEqual(item?.content?.map((node) => node.type), ['paragraph', 'bulletList']);
});

test('TC-1811 a linked image keeps only the outer link', () => {
  const adf = markdownToAdf('[![build](https://img.yourcompany.example/b.svg)](https://ci.yourcompany.example/run)');
  assert.deepEqual(allNodes(adf).filter((node) => node.type === 'text').map((node) => [node.text, node.marks]), [['build', [{ type: 'link', attrs: { href: 'https://ci.yourcompany.example/run' } }]]]);
});

test('TC-1832 a mark inside the same mark gives one mark, because Jira refuses a text with two', () => {
  const marksOf = (markdown: string): { text: string | undefined; marks: string[] }[] =>
    markdownToAdf(markdown).content.flatMap(inlineNodes).map((node) => ({ text: node.text, marks: (node.marks ?? []).map((mark) => mark.type) }));
  assert.deepEqual(marksOf('**a __b__ c**'), [{ text: 'a b c', marks: ['strong'] }]);
  assert.deepEqual(marksOf('*a _b_ c*'), [{ text: 'a b c', marks: ['em'] }]);
  assert.deepEqual(marksOf('~~a ~b~ c~~'), [{ text: 'a b c', marks: ['strike'] }]);
  assert.deepEqual(marksOf('**a _b __c__ d_ e**'), [
    { text: 'a ', marks: ['strong'] },
    { text: 'b c d', marks: ['strong', 'em'] },
    { text: ' e', marks: ['strong'] },
  ]);
  // The bold of a table cell and of a list item is converted by the same function.
  assert.deepEqual(marksOf('- **a __b__**'), [{ text: 'a b', marks: ['strong'] }]);
});
