import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseDocument } from '../src/front-matter.ts';
import { parseAnswers, renderRound } from '../src/questions.ts';

const guide = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'core-engine', 'docs', 'guide', 'getting-started-local.md');

/** The example round file of the section "Answer questions", without the indent of the list item. */
async function exampleOfTheGuide(): Promise<string> {
  const section = (await readFile(guide, 'utf8')).split('\n## Answer questions\n')[1] ?? '';
  const block = /^ {3}```markdown\n([\s\S]*?)^ {3}```$/m.exec(section)?.[1];
  assert.ok(block !== undefined, 'the section has a Markdown example');
  return block.replace(/^ {3}/gm, '');
}

test('TC-1105 the example round file of the getting started guide is a real round file, and its answer is read', async () => {
  const example = await exampleOfTheGuide();
  const { data, body } = parseDocument(example);
  assert.deepEqual(parseAnswers(body, ['Q-1']), [{ questionId: 'Q-1', text: 'A' }]);
  const real = renderRound(
    'TASK-0001',
    {
      round: 1,
      marker: 'railhand:TASK-0001:round-1',
      questions: [{ id: 'Q-1', title: 'Which number format does the discount use?', context: 'The story does not say how to round a percent.', options: ['Integer percent from 0 to 100', 'Decimal with two places'], recommended: 'Integer percent from 0 to 100' }],
    },
    String(data.created),
  );
  assert.equal(example.trimEnd(), real.replace('status: open', 'status: answered').replace('\nAnswer:\n', '\nAnswer: A\n').trimEnd());
});
