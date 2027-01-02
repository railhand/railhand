import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SpecFiles } from '@railhand/core-api';
import { checkGate0, checkSpec } from '../../src/gates/spec-check.ts';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';

import { at } from './helpers.ts';

const CFG = CoreConfigSchema.parse({}).gates.spec;

const FEATURE_BODY = ['API Endpoints', 'Data Models', 'Error Handling', 'Test Scenarios', 'Acceptance Criteria', 'Out of Scope']
  .map((name) => `## ${name}\n\nSomething about ${name.toLowerCase()} with 3 items.\n`)
  .join('\n');

function spec(content: string, index = '# Index\n'): SpecFiles {
  return { index, parts: [{ number: 1, title: 'One', slug: 'one', content }] };
}

test('TC-403 gate 0 fails when one dorCheck is not passed or a question is open', () => {
  const ok = { id: 'goal', passed: true, note: '' };
  const bad = { id: 'repo', passed: false, note: 'no target repository' };
  const failed = checkGate0({ dorChecks: [ok, bad], questions: [] });
  assert.equal(failed.gate, 0);
  assert.equal(failed.status, 'FAILED');
  assert.match(failed.reason, /repo/);
  const open = checkGate0({ dorChecks: [ok], questions: [{ id: 'Q1', title: 'Which API?', context: '', options: [], recommended: '' }] });
  assert.equal(open.status, 'FAILED');
  assert.equal(checkGate0({ dorChecks: [ok], questions: [] }).status, 'PASSED');
});

test('TC-404 a feature spec without Data Models fails and names the section', () => {
  const without = FEATURE_BODY.replace('## Data Models\n\nSomething about data models with 3 items.\n', '');
  const findings = checkSpec(spec(without), 'feature', '', CFG);
  assert.equal(findings.length, 1, JSON.stringify(findings));
  assert.match(at(findings, 0).text, /Data Models/);
  assert.equal(at(findings, 0).severity, 'HIGH');
});

test('TC-404 a section with "Not applicable: reason" passes, an empty section does not', () => {
  const na = FEATURE_BODY.replace('Something about data models with 3 items.', 'Not applicable: no data');
  assert.deepEqual(checkSpec(spec(na), 'feature', '', CFG), []);
  const empty = FEATURE_BODY.replace('Something about data models with 3 items.', '');
  const findings = checkSpec(spec(empty), 'feature', '', CFG);
  assert.equal(findings.length, 1);
  assert.match(at(findings, 0).text, /Data Models/);
});

test('TC-404 a bug spec uses the bug sections and gates.spec.sections replaces the defaults', () => {
  const bug = ['Symptom', 'Root Cause', 'Fix', 'Verification'].map((name) => `# ${name}\n\nText ${name} 2.\n`).join('\n');
  assert.deepEqual(checkSpec(spec(bug), 'bug', '', CFG), []);
  assert.equal(checkSpec(spec(bug.replace('# Fix', '# Other')), 'bug', '', CFG).length, 1);
  const custom = { ...CFG, sections: { feature: ['Goal'], bug: CFG.sections.bug } };
  assert.deepEqual(checkSpec(spec('## Goal\n\nDo 1 thing.\n'), 'feature', '', custom), []);
});

test('TC-404 the root document is checked when the spec has no parts', () => {
  const findings = checkSpec({ index: FEATURE_BODY.replace('## Out of Scope', '## Other'), parts: [] }, 'feature', '', CFG);
  assert.equal(findings.length, 1);
  assert.match(at(findings, 0).text, /Out of Scope/);
});

test('TC-405 a vague word without a number is a finding, with a number it is not', () => {
  const vague = checkSpec(spec(`${FEATURE_BODY}\nThe API must be fast.\n`), 'feature', '', CFG);
  assert.equal(vague.length, 1, JSON.stringify(vague));
  assert.match(at(vague, 0).quote, /must be fast/);
  const fine = checkSpec(spec(`${FEATURE_BODY}\nThe API must be fast: p95 under 200 ms.\n`), 'feature', '', CFG);
  assert.deepEqual(fine, []);
});

test('TC-405 placeholders, etc. and code spans', () => {
  const text = `${FEATURE_BODY}\nTBD later.\nTODO write.\nWhat is it ???\nUse <...> here.\nSupport A, B, etc. for now.\nThe value \`fast\` is a code word.\n\`\`\`\nrobust TBD\n\`\`\`\n`;
  const findings = checkSpec(spec(text), 'feature', '', CFG);
  const quotes = findings.map((finding) => finding.quote).join('|');
  assert.match(quotes, /TBD later/);
  assert.match(quotes, /TODO write/);
  assert.match(quotes, /\?\?\?/);
  assert.match(quotes, /<\.\.\.>/);
  assert.match(quotes, /etc\./);
  assert.equal(findings.length, 5, quotes);
});

test('TC-406 an AC without a test case and a DEC that is not referenced give two findings', () => {
  const body = `${FEATURE_BODY}
### Requirements
- AC-001.1 The list shows 3 items. See DEC-001.
- AC-002.1 The list is sorted by 1 key.

| ID | Covers | Given |
|---|---|---|
| TC-001 | AC-001.1 | one |
`;
  const findings = checkSpec(spec(body), 'feature', 'DEC-001 yes\nDEC-003 no\n', { ...CFG });
  const text = findings.map((finding) => finding.text).join('\n');
  assert.equal(findings.length, 2, text);
  assert.match(text, /AC-002\.1/);
  assert.match(text, /DEC-003/);
});

test('TC-406 a DEC that is referenced and an AC with a test case are fine, a TC without an AC is not', () => {
  const body = `${FEATURE_BODY}
- AC-001.1 The list shows 3 items. See DEC-001 and DEC-003.

| ID | Covers | Given |
|---|---|---|
| TC-001 | AC-001.1 | one |
| TC-002 | none | two |
`;
  const findings = checkSpec(spec(body), 'feature', 'DEC-001 yes\nDEC-003 no\n', CFG);
  assert.equal(findings.length, 1, JSON.stringify(findings));
  assert.match(at(findings, 0).text, /TC-002/);
});

test('TC-406 a detail heading of a test case is not a Covers row, the table row is', () => {
  const body = `${FEATURE_BODY}
- AC-001.1 The list shows 3 items.

| ID | Covers | Given |
|---|---|---|
| TC-001 | AC-001.1 | one |

### TC-001 (detail of the case)
- Covers: AC-001.1
- Given one item.
`;
  assert.deepEqual(checkSpec(spec(body), 'feature', '', CFG), []);
});

test('TC-406 a prose line that starts with a TC range is not a test case, a list item is', () => {
  const body = `${FEATURE_BODY}
- AC-001.1 The list shows 3 items.

| ID | Covers | Given |
|---|---|---|
| TC-001 | AC-001.1 | one |

TC-001 to TC-001 give full coverage of the list.
`;
  assert.deepEqual(checkSpec(spec(body), 'feature', '', CFG), []);
  const item = checkSpec(spec(`${body}\n- TC-002 an item without a criterion\n`), 'feature', '', CFG);
  assert.equal(item.length, 1, JSON.stringify(item));
  assert.match(at(item, 0).text, /TC-002/);
});

test('TC-406 the fix text of a list item test case says that a list item is a test case too and how to fix it', () => {
  const body = `${FEATURE_BODY}
- AC-001.1 The list shows 3 items.

- TC-001 \`listShowsThreeItems\`

| ID | Covers | Given |
|---|---|---|
| TC-001 | AC-001.1 | one |
`;
  const finding = at(checkSpec(spec(body), 'feature', '', CFG), 0);
  assert.equal(finding.ruleId, 'spec/tc-without-ac');
  assert.match(finding.fix, /list item/);
  assert.match(finding.fix, /remove the list item/i);
});

test('TC-465 two parts with one number give a HIGH finding that names the number and the titles', () => {
  const part = (number: number, title: string): SpecFiles['parts'][number] => ({ number, title, slug: title.toLowerCase(), content: FEATURE_BODY });
  const findings = checkSpec({ index: '# Index\n', parts: [part(1, 'Endpoint'), part(2, 'Docs'), part(1, 'Screen')] }, 'feature', '', CFG);
  assert.equal(findings.length, 1, JSON.stringify(findings));
  const finding = at(findings, 0);
  assert.equal(finding.ruleId, 'spec/duplicate-part');
  assert.equal(finding.severity, 'HIGH');
  assert.equal(finding.quote, 'Endpoint, Screen');
  assert.match(finding.text, /number 1/);
  assert.match(finding.fix, /dependsOn/);
  assert.deepEqual(checkSpec({ index: '# Index\n', parts: [part(1, 'Endpoint'), part(2, 'Docs'), part(3, 'Screen')] }, 'feature', '', CFG), []);
});
