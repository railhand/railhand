import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changedModulesOf } from '../../src/gates/modules.ts';

test('changedModulesOf maps files to the longest module folder', () => {
  const table = ['api', 'services/billing', 'services'];
  assert.deepEqual(changedModulesOf(['api/src/A.kt', 'services/billing/B.kt', 'services/other/C.kt'], table), ['api', 'services', 'services/billing']);
  assert.deepEqual(changedModulesOf(['api'], table), ['api']);
  assert.deepEqual(changedModulesOf(['apix/A.kt'], table), []);
});

test('a file outside every module needs the root module in the table, and an empty diff gives no module', () => {
  assert.deepEqual(changedModulesOf(['pom.xml', 'api/A.kt'], ['api']), []);
  assert.deepEqual(changedModulesOf(['pom.xml', 'api/A.kt'], ['api', '.']), ['.', 'api']);
  assert.deepEqual(changedModulesOf(['src/A.kt'], ['./']), ['.']);
  assert.deepEqual(changedModulesOf([], ['api', '.']), []);
});
