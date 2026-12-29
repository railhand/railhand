import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fixedClock } from '@railhand/core-testkit';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { withChangeLog } from '../../src/knowledge/save.ts';
import { approveAndPrepare, makeRig, REPO, rulesText, STORY } from './service-helpers.ts';

/** The entries `- entry 1` to `- entry <count>`, the oldest first. */
function entries(count: number): string[] {
  return Array.from({ length: count }, (_, index) => `- entry ${String(index + 1)}`);
}

function entriesOf(text: string): string[] {
  return text.split('\n').filter((line) => line.startsWith('- '));
}

test('TC-514 a refresh keeps the last 20 entries of the change log', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);
  rig.clock.advance(8 * 86_400_000);
  const content = rulesText('standards', 'STD-001').replace('- 2026-10-01: first version', entries(25).join('\n'));
  rig.units.refreshQueue = [
    (call) => ({ ok: true, result: call.variables.currentFile?.includes('# standards') === true ? { changed: true, content, changeLogLine: 'New rule' } : { changed: false } }),
  ];
  assert.equal((await rig.service.prepare(REPO, STORY)).status, 'ready');
  const text = await readFile(join(knowledgeDirOf(rig.root, REPO.name), 'standards.md'), 'utf8');
  assert.deepEqual(entriesOf(text), [...entries(25).slice(6), '- 2026-11-05: New rule']);
});

test('TC-514 the limit removes whole entries and keeps the other text of the file', () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const log = ['Newest last.', '', '- entry 1', '  more text of entry 1', ...entries(20).slice(1), ''];
  const content = ['---', 'kind: glossary', '---', '# Glossary', '', '- a list item outside of the log', '', '## Change log', '', ...log, '## Notes', '', '- a note', ''].join('\n');
  const result = withChangeLog(content, { clock }, 'added');
  assert.ok(!result.includes('- entry 1\n'));
  assert.ok(!result.includes('more text of entry 1'));
  assert.ok(result.includes('## Change log\n\nNewest last.\n\n- entry 2\n'));
  assert.ok(result.includes('- entry 20\n- 2026-10-28: added\n\n## Notes\n\n- a note\n'));
  assert.ok(result.includes('- a list item outside of the log'));
});
