import assert from 'node:assert/strict';
import { test } from 'node:test';
import { KNOWN_VARIABLES } from '../../src/prompts/variables.ts';
import { packVariableProblems } from './pack-variables.ts';

test('TC-2003 the check of the pack variables finds a variable that the engine did not give, and accepts a full set', () => {
  const given = Object.fromEntries(KNOWN_VARIABLES.map((name) => [name, 'x']));
  assert.deepEqual(packVariableProblems('write-spec', given), []);
  const partial = Object.fromEntries(Object.entries(given).filter(([name]) => name !== 'issueText'));
  const problems = packVariableProblems('write-spec', partial);
  assert.equal(problems.length, 1);
  assert.match(problems[0] ?? '', /write-spec .*issueText/);
  assert.deepEqual(packVariableProblems('a-prompt-of-a-test-pack', {}), []);
  assert.deepEqual(packVariableProblems('implement-part', Object.fromEntries(Object.entries(given).filter(([name]) => name !== 'leadHint'))), []);
});
