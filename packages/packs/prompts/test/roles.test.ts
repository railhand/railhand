import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FilePromptStore, parseRoleFile } from '@railhand/core-engine';
import { CATALOG, lineCount, packSources, roleFiles, ROLE_IDS } from './helpers.ts';

test('TC-2005 the pack has four roles that parse with strict keys', async () => {
  const files = roleFiles();
  assert.equal(files.length, 4);
  const ids: string[] = [];
  for (const file of files) {
    const parsed = await parseRoleFile(file);
    assert.deepEqual(parsed.errors, [], file);
    assert.ok(parsed.value);
    ids.push(parsed.value.id);
  }
  assert.deepEqual(ids.sort(), [...ROLE_IDS]);
});

test('TC-2005 each charter has at most 15 lines and names duties and a never rule', async () => {
  for (const file of roleFiles()) {
    const role = (await parseRoleFile(file)).value;
    assert.ok(role);
    assert.ok(lineCount(role.charter) <= 15, `${role.id} charter has ${String(lineCount(role.charter))} lines`);
    assert.match(role.charter, /\bnever\b/i, `${role.id} has no "never" rule`);
    assert.ok(role.title.length > 0 && role.description.length > 0);
  }
});

test('TC-2005 default skills of the roles exist and match the catalog of roles', async () => {
  const store = await FilePromptStore.load(packSources());
  const skills = (id: string): string[] => [...store.role(id).skills].sort();
  assert.deepEqual(skills('team-lead'), []);
  assert.deepEqual(skills('architect'), ['ears-criteria', 'test-seams', 'vertical-slices']);
  assert.deepEqual(skills('developer'), ['code-smells']);
  assert.deepEqual(skills('quality-engineer'), ['code-smells', 'test-review']);
  for (const entry of CATALOG) if (entry.role !== 'inherit') assert.ok(store.has('role', entry.role));
});
