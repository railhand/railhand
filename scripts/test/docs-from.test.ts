import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkDocs } from '../check-docs.ts';
import { goodRepo, lineOf, page } from './docs-helpers.ts';
import { makeTree } from './helpers.ts';

const DONE = { tasksDone: ['T-39', 'T-42'] };
const MD = 'packages/modules/markdown';
const PAGE = `${MD}/docs/how-it-works.md`;
const SOURCE = `${MD}/src/sample.ts`;
const CODE = "export const answer = 42;\nexport const name = 'sample';";

/** The files of a valid repository, with a source file and a page that copies it in a block. */
function repoWith(marker: string, block = CODE, source = `${CODE}\n`): Record<string, string> {
  const files = goodRepo();
  const text = page({ h2: ['Main flow', 'Functions', 'Files and data', 'Limits and safety'], figures: 1 });
  const fence = `${marker}\n\`\`\`ts\n${block}\n\`\`\`\n`;
  files[PAGE] = text.replace('## Functions', `${fence}\n## Functions`);
  files[SOURCE] = source;
  return files;
}

test('TC-2309 a block that equals its file passes, also with CRLF and without a last line break', async (t) => {
  const root = await makeTree(t, repoWith('<!-- from: ../src/sample.ts -->', CODE, CODE.replaceAll('\n', '\r\n')));
  assert.deepEqual(await checkDocs(root, DONE), []);
});

test('TC-2309 a block that differs from its file gives one finding with the page, the line and the path', async (t) => {
  const files = repoWith('<!-- from: ../src/sample.ts -->', CODE, "export const answer = 43;\nexport const name = 'sample';\n");
  const root = await makeTree(t, files);
  const line = lineOf(files[PAGE] ?? '', '```ts');
  assert.deepEqual(await checkDocs(root, DONE), [`${PAGE}:${String(line)}: the code block differs from ../src/sample.ts`]);
});

test('TC-2309 a block with a marker for a missing file gives a finding', async (t) => {
  const files = repoWith('<!-- from: ../src/none.ts -->');
  const root = await makeTree(t, files);
  const line = lineOf(files[PAGE] ?? '', '```ts');
  assert.deepEqual(await checkDocs(root, DONE), [`${PAGE}:${String(line)}: the file ../src/none.ts of the marker "from" does not exist`]);
});

test('TC-2309 a marker with a path outside the repository gives a finding and reads nothing', async (t) => {
  const files = repoWith('<!-- from: ../../../../../etc/hosts -->');
  const root = await makeTree(t, files);
  const line = lineOf(files[PAGE] ?? '', '```ts');
  assert.deepEqual(await checkDocs(root, DONE), [`${PAGE}:${String(line)}: the path ../../../../../etc/hosts of the marker "from" is outside the repository`]);
});

test('TC-2309 a block without a marker, and a marker that is not directly before a block, are not checked', async (t) => {
  const files = repoWith('A sentence before the block.', 'export const other = 1;');
  files[PAGE] = (files[PAGE] ?? '').replace('## Functions', '<!-- from: ../src/sample.ts -->\n\nA sentence between.\n\n```ts\nexport const other = 2;\n```\n\n## Functions');
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, DONE), []);
});
