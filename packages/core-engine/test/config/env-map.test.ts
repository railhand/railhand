import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { mapEnvEntries } from '../../src/config/env-map.ts';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';

test('TC-207 an env variable maps to a config path with case, underscore and dash differences', () => {
  const result = mapEnvEntries({ RAILHAND__LIMITS__MAX_FIX_ROUNDS: '2' }, CoreConfigSchema, 'linux');
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.entries, [{ envName: 'RAILHAND__LIMITS__MAX_FIX_ROUNDS', path: ['limits', 'maxFixRounds'], value: 2 }]);
  const roles = mapEnvEntries({ RAILHAND__ROLES__QUALITY_ENGINEER__MODEL: 'm2' }, CoreConfigSchema, 'linux', { recordKeys: { roles: ['quality-engineer'] } });
  assert.deepEqual(roles.errors, []);
  assert.deepEqual(roles.entries, [{ envName: 'RAILHAND__ROLES__QUALITY_ENGINEER__MODEL', path: ['roles', 'quality-engineer', 'model'], value: 'm2' }]);
});

test('TC-209 a variable that matches more than one key is an error', () => {
  const schema = z.strictObject({ fooBar: z.string(), foo_bar: z.string() });
  const result = mapEnvEntries({ RAILHAND__FOO_BAR: 'x' }, schema, 'linux');
  assert.deepEqual(result.entries, []);
  assert.equal(result.errors[0]?.path, 'RAILHAND__FOO_BAR');
  assert.match(result.errors[0].message, /ambiguous/);
});

test('TC-209 two variables for one key, an empty segment and a value that is not YAML are errors', () => {
  const twice = mapEnvEntries({ RAILHAND__KILL_SWITCH: 'true', RAILHAND__KILLSWITCH: 'false' }, CoreConfigSchema, 'linux');
  assert.match(twice.errors[0]?.message ?? '', /same key/);
  const empty = mapEnvEntries({ RAILHAND__LIMITS____X: '1' }, CoreConfigSchema, 'linux');
  assert.equal(empty.errors.length, 1);
  const bad = mapEnvEntries({ RAILHAND__EXTRA_CONTEXT: '[a' }, CoreConfigSchema, 'linux');
  assert.match(bad.errors[0]?.message ?? '', /YAML/);
});

test('TC-204 variables without the prefix are ignored and a deeper path under a free map is an error', () => {
  const ignored = mapEnvEntries({ PATH: '/bin', RAILHAND_CONFIG: '/c.yaml' }, CoreConfigSchema, 'linux');
  assert.deepEqual([ignored.entries, ignored.errors, ignored.deferred], [[], [], {}]);
  const deep = mapEnvEntries({ RAILHAND__REPOSITORIES__CATALOG__A: 'x' }, CoreConfigSchema, 'linux');
  assert.equal(deep.errors.length, 1);
});

test('TC-209 lenient mode keeps the variables of other blocks for step 8', () => {
  const mapping = mapEnvEntries({ RAILHAND__MARKDOWN__DIR: 'x', RAILHAND__ROLES__DEVELOPER__MODEL: 'm' }, CoreConfigSchema, 'linux', { lenient: true });
  assert.deepEqual(Object.keys(mapping.deferred).sort(), ['RAILHAND__MARKDOWN__DIR', 'RAILHAND__ROLES__DEVELOPER__MODEL']);
  assert.deepEqual(mapping.errors, []);
});

test('TC-226 a value for a string key stays text when YAML reads it as a number or a boolean', () => {
  const schema = z.strictObject({
    page: z.string(),
    nested: z.strictObject({ flag: z.string().optional() }),
    count: z.number(),
    on: z.boolean(),
    names: z.array(z.string()),
  });
  const env = { RAILHAND__PAGE: ' 1234567890 ', RAILHAND__NESTED__FLAG: 'true', RAILHAND__COUNT: '5', RAILHAND__ON: 'true', RAILHAND__NAMES: '[1, b]' };
  const result = mapEnvEntries(env, schema, 'linux');
  assert.deepEqual(result.errors, []);
  const byName = Object.fromEntries(result.entries.map((entry) => [entry.envName, entry.value]));
  assert.equal(byName.RAILHAND__PAGE, '1234567890', 'a number text for a string key stays text');
  assert.equal(byName.RAILHAND__NESTED__FLAG, 'true', 'a boolean text for a string key stays text');
  assert.equal(byName.RAILHAND__COUNT, 5, 'a number key is still parsed');
  assert.equal(byName.RAILHAND__ON, true, 'a boolean key is still parsed');
  assert.deepEqual(byName.RAILHAND__NAMES, [1, 'b'], 'a list is still parsed as YAML');
  const quoted = mapEnvEntries({ RAILHAND__PAGE: '"0012"' }, schema, 'linux');
  assert.equal(quoted.entries[0]?.value, '0012', 'quotes still work as before');
});
