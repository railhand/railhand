import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import type { ConfigChange, GeneratedBlock } from '@railhand/core-api';
import { parse } from 'yaml';
import { spotOf } from '../../src/settings/target.ts';
import { fakeProvider, harness, USER } from './helpers.ts';
import type { Harness } from './helpers.ts';

const PAY = ['jira', 'projects', 'PAY', 'workflow'];
const FLOW = { story: { DONE: 'Closed' } };

/** Does what the instruction of one block says, line by line, like a person in an editor. */
function follow(text: string, block: GeneratedBlock): string {
  const lines = text.split('\n');
  const yaml = block.yaml === '' ? [] : block.yaml.replace(/\n$/, '').split('\n');
  const place = block.placement;
  if (place.kind === 'new-file') return block.yaml;
  if (place.kind === 'add-top-level') return `${text}${text === '' || text.endsWith('\n') ? '' : '\n'}${block.yaml}`;
  if (place.kind === 'add-under') lines.splice(place.line, 0, ...yaml);
  else lines.splice(place.firstLine - 1, place.lastLine - place.firstLine + 1, ...yaml);
  return lines.join('\n');
}

async function generate(t: TestContext, yaml: string | null, changes: ConfigChange[]) {
  const provider = fakeProvider('example.limits', {
    configPaths: ['example.limits', 'example.max', 'jira.workflow', 'jira.projects.*.workflow'],
    changes: () => Promise.resolve({ changes, messages: [] }),
  });
  const h: Harness = await harness(t, { yaml, sections: [provider] });
  return h.host.generate('example.limits', {}, USER);
}

/** The values of the file after a person followed all blocks in the shown order. */
async function pasted(t: TestContext, yaml: string | null, changes: ConfigChange[]): Promise<{ values: unknown; blocks: GeneratedBlock[] }> {
  const result = await generate(t, yaml, changes);
  assert.ok(result.ok, JSON.stringify(result));
  const text = result.blocks.reduce(follow, yaml ?? '');
  return { values: parse(text.replace(/^\uFEFF/, '')), blocks: result.blocks };
}

const USER_BLOCK = { name: 'jdoe' };

test('TC-298 the YAML of a replaced nested block starts at the indent of the old key', async (t) => {
  const yaml = 'user: { name: jdoe }\njira:\n    projects:\n        PAY:\n            workflow:\n                story: { DONE: Done }\n        OTHER:\n            workflow: {}\n';
  const { values, blocks } = await pasted(t, yaml, [{ path: PAY, value: FLOW }]);
  assert.equal(blocks[0]?.yaml, '            workflow:\n              story:\n                DONE: Closed\n');
  assert.deepEqual(values, { user: USER_BLOCK, jira: { projects: { PAY: { workflow: FLOW }, OTHER: { workflow: {} } } } });
});

test('TC-298 an added block gets the indent of the keys that the parent already has', async (t) => {
  const yaml = 'user: { name: jdoe }\njira:\n    workflow: {}\n';
  const { values, blocks } = await pasted(t, yaml, [{ path: PAY, value: FLOW }]);
  assert.equal(blocks[0]?.yaml, '    projects:\n      PAY:\n        workflow:\n          story:\n            DONE: Closed\n');
  assert.deepEqual(values, { user: USER_BLOCK, jira: { workflow: {}, projects: { PAY: { workflow: FLOW } } } });
});

test('TC-298 a map in braces is replaced as a whole and keeps its other keys', async (t) => {
  const yaml = 'user: { name: jdoe }\nexample: { max: 2 } # limits\njira: {}\n';
  const { values, blocks } = await pasted(t, yaml, [{ path: ['example', 'limits'], value: 5 }]);
  assert.deepEqual(blocks[0]?.placement, { kind: 'replace', firstLine: 2, lastLine: 2 });
  assert.equal(blocks[0].path, 'example.limits');
  assert.match(blocks[0].instruction, /replace lines 2 to 2 \(the block example\)/);
  assert.deepEqual(values, { user: USER_BLOCK, example: { max: 2, limits: 5 }, jira: {} });
});

test('TC-298 lines go below a key with nothing after it, and replace a value that takes no lines', () => {
  assert.deepEqual(spotOf('a:\n  b:\n', ['a', 'b', 'c']), { placement: { kind: 'add-under', parentPath: 'a.b', line: 2 }, key: ['a', 'b', 'c'], column: 4 });
  for (const value of ['null', '~', '{}', '[]', 'text']) {
    assert.deepEqual(spotOf(`a:\n    b: ${value}\n`, ['a', 'b', 'c']), { placement: { kind: 'replace', firstLine: 2, lastLine: 2 }, key: ['a', 'b'], column: 4 }, value);
  }
});

test('TC-298 two changes below a missing key give two blocks that can be pasted one after the other', async (t) => {
  const changes = [{ path: ['jira', 'workflow'], value: FLOW }, { path: PAY, value: FLOW }];
  const { values, blocks } = await pasted(t, 'user: { name: jdoe }\n', changes);
  assert.deepEqual(blocks.map((block) => block.placement.kind), ['add-top-level', 'add-under']);
  assert.match(blocks[1]?.instruction ?? '', /^First follow the blocks above\. In /);
  assert.deepEqual(values, { user: USER_BLOCK, jira: { workflow: FLOW, projects: { PAY: { workflow: FLOW } } } });
});

test('TC-298 two changes without a config file give one new file and then an addition to it', async (t) => {
  const changes = [{ path: ['example', 'limits'], value: 5 }, { path: ['example', 'max'], value: 6 }];
  const { values, blocks } = await pasted(t, null, changes);
  assert.deepEqual(blocks.map((block) => block.placement.kind), ['new-file', 'add-under']);
  assert.deepEqual(values, { example: { limits: 5, max: 6 } });
});

test('TC-298 a file with CRLF line ends and a byte order mark, as on Windows', async (t) => {
  const yaml = '\uFEFFexample:\r\n  max: 2\r\nuser: { name: jdoe }\r\n';
  const { values } = await pasted(t, yaml, [{ path: ['example', 'max'], value: 9 }]);
  assert.deepEqual(values, { example: { max: 9 }, user: USER_BLOCK });
});

test('TC-298 a removal inside braces replaces the map and keeps its other keys', async (t) => {
  const yaml = 'user: { name: jdoe }\nexample: { max: 2, limits: 3 }\n';
  const { values, blocks } = await pasted(t, yaml, [{ path: ['example', 'limits'] }]);
  assert.equal(blocks[0]?.action, 'replace');
  assert.deepEqual(values, { user: USER_BLOCK, example: { max: 2 } });
});

test('TC-298 a file that cannot be changed safely by lines gives no block and asks for a change by hand', async (t) => {
  // The first file is one map in braces. In the second, the map to replace holds an address that the shown YAML would mask.
  const cases: [string, string[], unknown][] = [
    ['{ user: { name: jdoe } }\n', ['example', 'limits'], 5],
    ['user: { name: jdoe, email: jane@yourcompany.example }\n', ['user', 'name'], 'jane'],
  ];
  for (const [yaml, path, value] of cases) {
    const provider = fakeProvider('example.limits', { configPaths: ['example.limits', 'user.name'], changes: () => Promise.resolve({ changes: [{ path, value }], messages: [] }) });
    const h = await harness(t, { yaml, sections: [provider] });
    const result = await h.host.generate('example.limits', {}, USER);
    assert.ok(!result.ok, JSON.stringify(result));
    assert.equal(result.error?.code, 'config-invalid');
    assert.match(result.error.message, /Change the config file by hand/);
    assert.ok(!('blocks' in result));
  }
});
