import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOverride, splitRules } from '../src/rules.ts';
import { COMMON_BODY, libraryFile } from './helpers.ts';

test('TC-1403 splitRules finds rule IDs and ignores headings in code fences', () => {
  const text = libraryFile('2026-10-02', COMMON_BODY);
  const parts = splitRules(text);
  assert.deepEqual(parts.filter((part) => part.id !== undefined).map((part) => part.id), ['BP-KOTLIN-001', 'BP-KOTLIN-003', 'BP-KOTLIN-005']);
  assert.equal(parts.map((part) => part.lines.join('\n')).join('\n'), text);
});

test('TC-1403 applyOverride replaces only the rule that exists in both files', () => {
  const override = ['### BP-KOTLIN-003 Prefer data classes', 'CHANGED text.', '', '### BP-KOTLIN-999 Only in the override', 'Not added.', ''].join('\n');
  const result = applyOverride(libraryFile('2026-10-02', COMMON_BODY), override);
  assert.ok(result.includes('CHANGED text.'));
  assert.ok(!result.includes('Use `data class` for plain values.'));
  assert.ok(!result.includes('BP-KOTLIN-999'));
  assert.ok(result.includes('Declare variables with `val`.'));
  assert.ok(result.includes('Do not use the not-null operator.'));
  assert.ok(result.includes('## Change log'));
  assert.ok(result.includes('### BP-KOTLIN-005 Avoid !!\n'));
});

test('TC-1403 applyOverride keeps the library text when no rule matches or the override is empty', () => {
  const library = libraryFile('2026-10-02', COMMON_BODY);
  assert.equal(applyOverride(library, ''), library);
  assert.equal(applyOverride(library, '### BP-OTHER-001 x\ntext\n'), library);
});

test('TC-1403 an override file with a BOM still replaces the rule', () => {
  const override = '\uFEFF### BP-KOTLIN-003 Prefer data classes\nCHANGED text.\n';
  const result = applyOverride(libraryFile('2026-10-02', COMMON_BODY), override);
  assert.ok(result.includes('CHANGED text.'));
  assert.ok(!result.includes('\uFEFF'));
});
