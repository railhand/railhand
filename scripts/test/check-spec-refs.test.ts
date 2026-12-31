import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkSpecRefs } from '../check-spec-refs.ts';
import { makeTree } from './helpers.ts';

/**
 * An ID that the small spec below does not define. It is built from parts, because the check also reads this file and
 * would report the ID as a broken reference of the repository.
 */
const id = (kind: string, number: string): string => `${kind}-${number}`;

const SPEC = {
  'docs/spec/README.md': [
    'The numbers D-02 to D-03 are not used.',
    '',
    '| ID | Decision |',
    '|---|---|',
    '| D-01 | One |',
    '| D-04 | Two |',
    '| OD-01 | A question |',
    '| A-01 | An assumption |',
  ].join('\n'),
  'docs/spec/requirements.md': '- **NFR-01 Name.** Text.\n  - AC-N01.1 WHEN a THE b SHALL c.\n',
  'docs/spec/plan.md': [
    '| ID | Task | Files | Covers | Depends on | Risk | Done when | Parallel |',
    '|---|---|---|---|---|---|---|---|',
    '| T-00 | Setup | root | NFR-01 | none | LOW | G-01 | |',
    '',
    '| Task | Operation |',
    '|---|---|',
    `| ${id('T', '77')} | a gate of a task that the task table does not have |`,
  ].join('\n'),
  'docs/spec/packages/a.md': [
    '#### FR-101 Name',
    '- AC-101.1 One.',
    '- AC-101.2 Two.',
    '- AC-101.3 Three.',
    '',
    '| ID | Covers |',
    '|---|---|',
    '| TC-101 | AC-101.1 |',
    '| TC-104 | AC-101.2 |',
  ].join('\n'),
};

const PLAN_GATE = `docs/spec/plan.md:7: ${id('T', '77')} is not defined in the spec`;

test('TC-2320 defined IDs, story examples and the sentence about unused numbers give no finding', async (t) => {
  const root = await makeTree(t, {
    ...SPEC,
    'docs/spec/plan.md': '| ID | Covers | Done when |\n|---|---|---|\n| T-00 | NFR-01 | G-01 |\n',
    'packages/a/src/a.ts': '// FR-101, AC-101 and AC-N01 for all criteria of one requirement, AC-101.1, AC-N01.1, NFR-01, TC-101, D-01, D-04, OD-01, T-00, A-01\n',
    // Story IDs of D-33 start below 100, and words that only look like an ID are not one.
    'fixtures/scenarios/story.md': 'FR-001 AC-001.1 TC-002, UTF-8, SHA-256, ISO-8601, TC-11xx, BP-KOTLIN-007, PROJ-0001\n',
  });
  assert.deepEqual(await checkSpecRefs(root, {}), { name: 'check-spec-refs', findings: [] });
});

test('TC-2320 an ID that the spec does not define is a finding with the file, the line and the ID', async (t) => {
  const root = await makeTree(t, {
    ...SPEC,
    'docs/guide.md': `# Guide\n\nSee ${id('D', '02')} and ${id('OD', '09')}.\n`,
    'packages/a/src/a.ts': `// ${id('FR', '102')} and ${id('AC', '101.9')}, twice ${id('AC', '101.9')}\nexport {}; // ${id('AC', '109')}\n`,
    'packages/a/test/a.test.ts': `test('${id('TC', '199')} a name', () => {});\n// ${id('NFR', '09')} ${id('A', '02')} ${id('AC', 'N01.2')}\n`,
  });
  assert.deepEqual((await checkSpecRefs(root, {})).findings, [
    `docs/guide.md:3: ${id('D', '02')} is not defined in the spec`,
    `docs/guide.md:3: ${id('OD', '09')} is not defined in the spec`,
    PLAN_GATE,
    `packages/a/src/a.ts:1: ${id('FR', '102')} is not defined in the spec`,
    `packages/a/src/a.ts:1: ${id('AC', '101.9')} is not defined in the spec`,
    `packages/a/src/a.ts:2: ${id('AC', '109')} is not defined in the spec`,
    `packages/a/test/a.test.ts:1: ${id('TC', '199')} is not defined in the spec`,
    `packages/a/test/a.test.ts:2: ${id('NFR', '09')} is not defined in the spec`,
    `packages/a/test/a.test.ts:2: ${id('A', '02')} is not defined in the spec`,
    `packages/a/test/a.test.ts:2: ${id('AC', 'N01.2')} is not defined in the spec`,
  ]);
});

test('TC-2320 both ends of a range, each ID of a list and the short forms are read', async (t) => {
  const root = await makeTree(t, {
    ...SPEC,
    'docs/ok.md': 'TC-101 to TC-104. AC-101.1 to AC-101.3. AC-101.1 to .3. AC-101.1, 101.2 and .3. TC-101 to 104.\n',
    'docs/bad.md': [
      `TC-101 to ${id('TC', '105')}`,
      `TC-101, ${id('TC', '102')} and TC-104`,
      'AC-101.1 to .' + '7',
      'AC-101.1, ' + '101.8 and .' + '9',
      'TC-101 to ' + '106.',
    ].join('\n'),
  });
  assert.deepEqual((await checkSpecRefs(root, {})).findings, [
    `docs/bad.md:1: ${id('TC', '105')} is not defined in the spec`,
    `docs/bad.md:2: ${id('TC', '102')} is not defined in the spec`,
    `docs/bad.md:3: ${id('AC', '101.7')} is not defined in the spec`,
    `docs/bad.md:4: ${id('AC', '101.8')} is not defined in the spec`,
    `docs/bad.md:4: ${id('AC', '101.9')} is not defined in the spec`,
    `docs/bad.md:5: ${id('TC', '106')} is not defined in the spec`,
    PLAN_GATE,
  ]);
});

test('TC-2320 the reports of the first review and binary files are not read', async (t) => {
  const root = await makeTree(t, {
    ...SPEC,
    'docs/spec/plan.md': '',
    'docs/validation/01.md': `${id('A', '08')}\n`,
    'assets/icon.bin': `\0${id('TC', '999')}\n`,
  });
  assert.deepEqual((await checkSpecRefs(root, {})).findings, []);
});
