import assert from 'node:assert/strict';
import { test } from 'node:test';
import { configCommand, configSchemaCommand, configShowCommand } from '../../src/commands/config.ts';
import { CONFIG, output, prepare } from './helpers.ts';

test('TC-216 config schema prints a JSON Schema that has the block of the installed module', async (t) => {
  const { prepared } = await prepare(t, CONFIG);
  const out = output();
  assert.equal(configSchemaCommand(prepared, out), 0);
  const schema = JSON.parse(out.lines.join('\n')) as { properties: Record<string, { properties?: Record<string, unknown> }> };
  assert.ok(schema.properties.markdown);
  assert.ok(schema.properties.markdown.properties?.pollSeconds);
  assert.ok(schema.properties.limits);
});

test('TC-216 config show prints each value with its source and the defaults of the selected module', async (t) => {
  const { prepared, root } = await prepare(t, CONFIG, { RAILHAND__LIMITS__MAX_FIX_ROUNDS: '2' });
  const out = output();
  assert.equal(configShowCommand(prepared, out, 'linux', '/home/j'), 0);
  assert.ok(out.lines.length > 20);
  for (const line of out.lines) assert.match(line, / {2}# (default|argument|env:\w+|file:.+)$/);
  assert.ok(out.lines.includes(`markdown.pollSeconds: 30  # file:${root}/config.yaml`));
  assert.ok(out.lines.includes('markdown.dir: /home/j/railhand  # default'));
  assert.ok(out.lines.includes('limits.maxFixRounds: 2  # env:RAILHAND__LIMITS__MAX_FIX_ROUNDS'));
  assert.ok(out.lines.includes('mode: local  # default'));
  assert.ok(out.lines.includes('user.name: jdoe  # file:' + root + '/config.yaml'));
});

test('TC-216 config dispatches show and schema, and a wrong sub-command exits 2', async (t) => {
  const { prepared } = await prepare(t, CONFIG);
  const shown = output();
  assert.equal(configCommand(['show'], prepared, shown, 'linux', '/home/j'), 0);
  assert.ok(shown.lines.length > 0);
  const schema = output();
  assert.equal(configCommand(['schema'], prepared, schema, 'linux', '/home/j'), 0);
  const wrong = output();
  assert.equal(configCommand(['nope'], prepared, wrong, 'linux', '/home/j'), 2);
  assert.match(wrong.errors.join(''), /Usage/);
});

test('TC-216 a list of objects keeps the source of each value when a module lists the key', async (t) => {
  const yaml = CONFIG.replace('coverage: []', 'coverage: [], extensions: [hosts]') + 'codeHosts:\n  - { id: public, type: github, apiUrl: "https://api.github.com", auth: { tokenEnv: GH_TOKEN } }\n';
  const { prepared, root } = await prepare(t, yaml, {}, { withHosts: true });
  const out = output();
  configShowCommand(prepared, out, 'linux', '/home/j');
  assert.ok(out.lines.includes(`codeHosts[0].id: public  # file:${root}/config.yaml`), out.lines.filter((line) => line.startsWith('codeHosts')).join('\n'));
  assert.ok(out.lines.includes(`codeHosts[0].auth.tokenEnv: GH_TOKEN  # file:${root}/config.yaml`));
  assert.ok(out.lines.includes(`codeHosts[0].botReviewer: none  # file:${root}/config.yaml`), 'a list is one leaf, so its defaults have the source of the list');
});
