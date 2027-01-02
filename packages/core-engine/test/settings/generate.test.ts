import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { ConfigChange, SettingsChanges, SettingsMessage } from '@railhand/core-api';
import { startFakeHttp } from '@railhand/core-testkit';
import { applyChanges, blockYaml } from '../../src/settings/generate.ts';
import { placementOf } from '../../src/settings/target.ts';
import { fakeProvider, harness, USER } from './helpers.ts';

const PAY = ['jira', 'projects', 'PAY', 'workflow'];
const NEW_FLOW = { story: { HUMAN_REVIEW: 'Code Review' } };
const FULL_YAML = 'jira:\n  projects:\n    PAY:\n      workflow:\n        story:\n          HUMAN_REVIEW: Code Review\n';

/** A section whose `changes` gives what the test puts in `next`. */
function changing(paths: string[], next: { value: SettingsChanges }) {
  return fakeProvider('example.limits', { configPaths: paths, changes: () => Promise.resolve(next.value) });
}

function jiraSection(next: { value: SettingsChanges }) {
  return changing(['jira.projects.*.workflow', 'jira.workflow'], next);
}

function change(path: string[], value?: unknown): ConfigChange {
  return value === undefined ? { path } : { path, value };
}

const errorText = (messages: SettingsMessage[]): string => messages.map((message) => `${message.level}:${message.text}`).join('\n');

test('TC-239 a path that matches no pattern gives foreign-key, names the path and gives no block, also not for the other changes', async (t) => {
  const next = { value: { changes: [change(['example', 'limits'], 5), change(['other', 'x'], 1)], messages: [] } as SettingsChanges };
  const h = await harness(t, { sections: [changing(['example.limits', 'example.items.*.limit'], next)] });
  const first = await h.host.generate('example.limits', {}, USER);
  assert.ok(!first.ok);
  assert.equal(first.error?.code, 'foreign-key');
  assert.match(first.error.message, /other\.x/);
  assert.ok(!('blocks' in first));
  next.value = { changes: [change(['example', 'items', 'a', 'limit'], 3), change(['example', 'items', 'a', 'limit', 'b'], 1)], messages: [] };
  const second = await h.host.generate('example.limits', {}, USER);
  assert.ok(!second.ok);
  assert.equal(second.error?.code, 'foreign-key');
  assert.match(second.error.message, /example\.items\.a\.limit\.b/);
  next.value = { changes: [change(['codeHosts'], [])], messages: [] };
  const third = await h.host.generate('example.limits', {}, USER);
  assert.ok(!third.ok);
  assert.match(third.error?.message ?? '', /codeHosts/);
  assert.deepEqual(h.recheckCalls, []);
});

test('TC-239 a change with an unsafe path is refused as a foreign key', async (t) => {
  const next = { value: { changes: [change(['example', 'a.b'], 1)], messages: [] } as SettingsChanges };
  const h = await harness(t, { sections: [changing(['example.*'], next)] });
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(!result.ok);
  assert.equal(result.error?.code, 'foreign-key');
});

test('TC-240 a message with the level error stops Generate and keeps all messages', async (t) => {
  const messages: SettingsMessage[] = [{ level: 'warning', text: 'careful' }, { level: 'error', text: 'E1 the status is missing' }];
  const next = { value: { changes: [change(['example', 'limits'], 5)], messages } };
  const h = await harness(t, { sections: [changing(['example.limits'], next)] });
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(!result.ok);
  assert.deepEqual(result.messages, messages);
  assert.equal(result.error, undefined);
  assert.deepEqual(h.recheckCalls, []);
});

test('TC-240 a change that the schema refuses gives config-invalid with the step 9 line and no block', async (t) => {
  const next = { value: { changes: [change(['example', 'limits'], 'five')], messages: [] } as SettingsChanges };
  const h = await harness(t, { sections: [changing(['example.limits'], next)] });
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(!result.ok);
  assert.equal(result.error?.code, 'config-invalid');
  assert.match(errorText(result.messages), /error:\[step 9\] example\.limits/);
  assert.match(result.error.message, /\[step 9\] example\.limits/);
  assert.deepEqual(h.recheckCalls, [h.file]);
});

test('TC-240 the check reads the preset of the extends chain and the other keys of the file', async (t) => {
  const next = { value: { changes: [change(['example', 'limits'], 5)], messages: [] } as SettingsChanges };
  const h = await harness(t, {
    yaml: 'extends: ./preset.yaml\nuser: { name: jdoe }\nexample: { max: 2 }\n',
    files: { 'preset.yaml': 'example: { min: 1 }\n' },
    sections: [changing(['example.limits'], next)],
  });
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(result.ok, errorText(result.ok ? [] : result.messages));
  // The key `example` is a map in braces, so no line can be added below it and the block replaces it.
  assert.deepEqual(result.blocks[0]?.placement, { kind: 'replace', firstLine: 3, lastLine: 3 });
  assert.equal(result.blocks[0].yaml, 'example:\n  max: 2\n  limits: 5\n');
  assert.deepEqual(result.target.otherFiles, [h.at('preset.yaml')]);
});

test('TC-240 a target file that is not valid YAML gives config-invalid', async (t) => {
  const next = { value: { changes: [change(['example', 'limits'], 5)], messages: [] } as SettingsChanges };
  const h = await harness(t, { sections: [changing(['example.limits'], next)] });
  await writeFile(h.file, 'user: { name: jdoe }\nexample: [unclosed\n');
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(!result.ok);
  assert.equal(result.error?.code, 'config-invalid');
});

const MAIN = ['user: { name: jdoe }', 'jira:', '  workflow:', '    story:', '      DONE: Closed', '  projects:', '    PAY:', '      workflow:', '        story:', '          HUMAN_REVIEW: Done', '          DONE: Closed', '', '# the end', ''].join('\n');

test('TC-241 the block of an existing path is replaced, with its first and last line', async (t) => {
  const next = { value: { changes: [change(PAY, NEW_FLOW)], messages: [] } as SettingsChanges };
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection(next)] });
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(result.ok, errorText(result.ok ? [] : result.messages));
  assert.equal(result.blocks.length, 1);
  assert.deepEqual(result.blocks[0], {
    path: 'jira.projects.PAY.workflow',
    action: 'replace',
    // The YAML starts at the key `workflow` with the indent that the key has in the file.
    yaml: FULL_YAML.split('\n').slice(3).join('\n'),
    placement: { kind: 'replace', firstLine: 8, lastLine: 11 },
    instruction: `In ${h.file}, replace lines 8 to 11 (the block jira.projects.PAY.workflow) with the YAML below.`,
    warnings: [],
  });
  assert.equal(result.target.file, h.file);
  assert.equal(result.target.exists, true);
});

test('TC-241 a parent key with an empty map in braces is replaced with the parent and its block', async (t) => {
  const next = { value: { changes: [change(PAY, NEW_FLOW)], messages: [] } as SettingsChanges };
  const h = await harness(t, { yaml: '# config\nuser: { name: jdoe }\njira: {}\n', sections: [jiraSection(next)] });
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(result.ok, errorText(result.ok ? [] : result.messages));
  const block = result.blocks[0];
  assert.deepEqual(block?.placement, { kind: 'replace', firstLine: 3, lastLine: 3 });
  assert.equal(block.instruction, `In ${h.file}, replace lines 3 to 3 (the block jira) with the YAML below.`);
  assert.equal(block.yaml, FULL_YAML);
});

test('TC-241 the deepest parent that exists is used', async (t) => {
  const next = { value: { changes: [change(PAY, NEW_FLOW)], messages: [] } as SettingsChanges };
  const h = await harness(t, { yaml: 'user: { name: jdoe }\njira:\n  projects:\n    OTHER:\n      workflow: {}\n', sections: [jiraSection(next)] });
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(result.ok, errorText(result.ok ? [] : result.messages));
  const block = result.blocks[0];
  assert.deepEqual(block?.placement, { kind: 'add-under', parentPath: 'jira.projects', line: 3 });
  assert.equal(block.instruction, `In ${h.file}, add the lines below under jira.projects (line 3). Do not add a second top-level \`jira:\` key.`);
  assert.equal(block.yaml, FULL_YAML.split('\n').slice(2).join('\n'));
});

test('TC-241 a file without the top key gets add-top-level, and a missing file gets new-file', async (t) => {
  const next = { value: { changes: [change(PAY, NEW_FLOW)], messages: [] } as SettingsChanges };
  const withFile = await harness(t, { sections: [jiraSection(next)] });
  const top = await withFile.host.generate('example.limits', {}, USER);
  assert.ok(top.ok);
  assert.deepEqual(top.blocks[0]?.placement, { kind: 'add-top-level' });
  assert.equal(top.blocks[0].instruction, `In ${withFile.file}, add the YAML below at the top level.`);
  assert.equal(top.blocks[0].yaml, FULL_YAML);
  const noFile = await harness(t, { yaml: null, sections: [jiraSection(next)] });
  const created = await noFile.host.generate('example.limits', {}, USER);
  assert.ok(created.ok, errorText(created.ok ? [] : created.messages));
  assert.deepEqual(created.blocks[0]?.placement, { kind: 'new-file' });
  assert.equal(created.blocks[0].instruction, `Create ${noFile.file} with the YAML below.`);
  assert.equal(created.blocks[0].yaml, FULL_YAML);
  assert.equal(created.target.exists, false);
  assert.deepEqual(created.target.otherFiles, []);
});

test('TC-242 a variable and a preset that set the block give two warnings, and no value of the variable is shown', async (t) => {
  const next = { value: { changes: [change(['jira', 'workflow'], NEW_FLOW)], messages: [] } as SettingsChanges };
  const h = await harness(t, {
    yaml: 'extends: ./preset.yaml\nuser: { name: jdoe }\n',
    files: { 'preset.yaml': 'jira:\n  workflow:\n    subTask: { DONE: Closed }\n' },
    env: { RAILHAND__JIRA__WORKFLOW__STORY: '{HUMAN_REVIEW: Done}' },
    sections: [jiraSection(next)],
  });
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(result.ok, errorText(result.ok ? [] : result.messages));
  assert.deepEqual(result.blocks[0]?.warnings, [
    'The variable RAILHAND__JIRA__WORKFLOW__STORY sets a value here. A change in the file does not change this value while the variable is set',
    `The preset ${h.at('preset.yaml')} also sets this block. The main file wins key by key, so a key that you remove here still comes from the preset`,
  ]);
  assert.ok(!JSON.stringify(result).includes('Done'));
});

test('TC-243 generate writes no file, makes no external call, and says that a restart is needed', async (t) => {
  const server = await startFakeHttp([{ method: 'GET', path: '/x', status: 200, body: '{}' }], t);
  const next = { value: { changes: [change(PAY, NEW_FLOW)], messages: [] } as SettingsChanges };
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection(next)] });
  const before = { bytes: await readFile(h.file), mtime: (await stat(h.file)).mtimeMs };
  const configBefore = structuredClone(h.loaded.config);
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(result.ok);
  assert.deepEqual(await readFile(h.file), before.bytes);
  assert.equal((await stat(h.file)).mtimeMs, before.mtime);
  assert.equal(server.requests.length, 0);
  assert.equal(result.note, 'Restart railhand to use the change.');
  // From T-51 the host has Save (AC-215.9), and Generate only reports whether it is available.
  assert.deepEqual(result.target.save, { available: true });
  assert.equal(typeof h.host.save, 'function');
  assert.deepEqual(h.loaded.config, configBefore);
});

test('TC-243 open and run give the same target', async (t) => {
  const h = await harness(t, { yaml: MAIN, sections: [fakeProvider('example.limits')] });
  const opened = await h.host.open('example.limits', USER);
  assert.ok(opened.ok);
  assert.equal(opened.target.file, h.file);
  assert.equal(opened.target.exists, true);
  assert.equal(opened.target.save.available, true);
  assert.match(opened.target.fileHash ?? '', /^[0-9a-f]{64}$/);
  const ran = await h.host.run('example.limits', 'load', {}, USER);
  assert.ok(ran.ok);
  assert.deepEqual(ran.target, opened.target);
});

test('TC-244 a change without a value removes the block that the file has, and gives no block when no file has it', async (t) => {
  const next = { value: { changes: [change(PAY)], messages: [] } as SettingsChanges };
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection(next)] });
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(result.ok, errorText(result.ok ? [] : result.messages));
  assert.deepEqual(result.blocks, [
    {
      path: 'jira.projects.PAY.workflow',
      action: 'remove',
      yaml: '',
      placement: { kind: 'replace', firstLine: 8, lastLine: 11 },
      instruction: `In ${h.file}, remove lines 8 to 11 (the block jira.projects.PAY.workflow).`,
      warnings: [],
    },
  ]);
  const without = await harness(t, { sections: [jiraSection(next)] });
  const none = await without.host.generate('example.limits', {}, USER);
  assert.ok(none.ok);
  assert.deepEqual(none.blocks, []);
});

test('TC-244 a block that only a preset has is reported with a warning and a plain instruction', async (t) => {
  const next = { value: { changes: [change(['jira', 'workflow'])], messages: [] } as SettingsChanges };
  const h = await harness(t, {
    yaml: 'extends: ./preset.yaml\nuser: { name: jdoe }\n',
    files: { 'preset.yaml': 'jira:\n  workflow:\n    subTask: { DONE: Closed }\n' },
    sections: [jiraSection(next)],
  });
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(result.ok, errorText(result.ok ? [] : result.messages));
  assert.equal(result.blocks.length, 1);
  const block = result.blocks[0];
  assert.equal(block?.action, 'remove');
  assert.equal(block.yaml, '');
  assert.match(block.instruction, /nothing to remove/i);
  assert.match(block.warnings[0] ?? '', /preset/);
});

test('TC-244 a result with several changes has one block for each change in order', async (t) => {
  const next = { value: { changes: [change(['jira', 'workflow'], NEW_FLOW), change(PAY, NEW_FLOW)], messages: [{ level: 'info', text: 'two blocks' }] } as SettingsChanges };
  const h = await harness(t, { sections: [jiraSection(next)] });
  const result = await h.host.generate('example.limits', {}, USER);
  assert.ok(result.ok, errorText(result.ok ? [] : result.messages));
  assert.deepEqual(result.blocks.map((block) => block.path), ['jira.workflow', 'jira.projects.PAY.workflow']);
  assert.deepEqual(result.messages, [{ level: 'info', text: 'two blocks' }]);
});

test('applyChanges sets and deletes values, keeps comments and replaces an empty parent key', () => {
  const text = '# top\nuser: { name: jdoe } # who\njira:\nexample:\n  max: 1\n';
  const edited = applyChanges(text, [change(PAY, NEW_FLOW), change(['example', 'max'])]);
  assert.ok(edited.text.startsWith('# top\nuser: { name: jdoe } # who\n'));
  assert.match(edited.text, /jira:\n {2}projects:\n {4}PAY:\n {6}workflow:\n {8}story:\n {10}HUMAN_REVIEW: Code Review\n/);
  assert.ok(!edited.text.includes('max'));
  assert.equal(edited.document.getIn(['jira', 'projects', 'PAY', 'workflow', 'story', 'HUMAN_REVIEW']), 'Code Review');
});

test('applyChanges works on an empty text and refuses a path through a list', () => {
  assert.equal(applyChanges('', [change(['a', 'b'], 1)]).text, 'a:\n  b: 1\n');
  assert.throws(() => applyChanges('a:\n  - 1\n', [change(['a', 'b'], 1)]));
  assert.throws(() => applyChanges('a: [unclosed\n', [change(['a'], 1)]));
});

test('applyChanges refuses a path through a YAML alias, because the other keys of the alias would be lost', () => {
  const text = 'jira:\n  projects:\n    PAY: &project\n      workflow: { story: { DONE: Closed } }\n    SHOP: *project\n';
  assert.throws(() => applyChanges(text, [{ path: ['jira', 'projects', 'SHOP', 'workflow'], value: { story: {} } }]), /goes through the YAML alias jira\.projects\.SHOP/);
  // A change of the alias itself replaces the whole block on purpose.
  assert.match(applyChanges(text, [{ path: ['jira', 'projects', 'SHOP'], value: {} }]).text, /SHOP: \{\}/);
});

test('blockYaml nests the value from the top key with indent 2 and no line width limit', () => {
  assert.equal(blockYaml(['a', 'b'], { c: 'x'.repeat(100) + ' ' + 'y'.repeat(100) }), `a:\n  b:\n    c: ${'x'.repeat(100)} ${'y'.repeat(100)}\n`);
  assert.equal(blockYaml(['a'], ['x', 'y']), 'a:\n  - x\n  - y\n');
  assert.equal(blockYaml(['a'], 1), 'a: 1\n');
});

test('placementOf finds the lines of a block, a scalar and a flow map, and the deepest parent', () => {
  const text = 'a:\n  b:\n    c: 1\n    d:\n      - x\n      - y\n  e: { f: 1 }\nz: 2\n';
  assert.deepEqual(placementOf(text, ['a']), { kind: 'replace', firstLine: 1, lastLine: 7 });
  assert.deepEqual(placementOf(text, ['a', 'b']), { kind: 'replace', firstLine: 2, lastLine: 6 });
  assert.deepEqual(placementOf(text, ['a', 'b', 'c']), { kind: 'replace', firstLine: 3, lastLine: 3 });
  assert.deepEqual(placementOf(text, ['a', 'b', 'd']), { kind: 'replace', firstLine: 4, lastLine: 6 });
  assert.deepEqual(placementOf(text, ['a', 'e']), { kind: 'replace', firstLine: 7, lastLine: 7 });
  assert.deepEqual(placementOf(text, ['z']), { kind: 'replace', firstLine: 8, lastLine: 8 });
  assert.deepEqual(placementOf(text, ['a', 'b', 'x', 'y']), { kind: 'add-under', parentPath: 'a.b', line: 2 });
  assert.deepEqual(placementOf(text, ['q', 'r']), { kind: 'add-top-level' });
  assert.deepEqual(placementOf('', ['q']), { kind: 'add-top-level' });
  assert.deepEqual(placementOf('# only a comment\n', ['q']), { kind: 'add-top-level' });
});
