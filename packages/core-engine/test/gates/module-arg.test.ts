import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runGates } from '../../src/gates/runner.ts';
import { at, FakeExec, gateDeps, gateInput, makeRepo } from './helpers.ts';

test('a {module} value with spaces and quotes is one argument, put in after the command is parsed', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec();
  const module = 'my "odd" module';
  const input = await gateInput(t, repo, { gates: [3], changedModules: [module, 'api'], profile: { commands: { fastTest: 'mvn -pl {module} -am test' } } });
  const results = await runGates(input, gateDeps({ exec: exec.fn }));
  assert.deepEqual(exec.calls.map((call) => call.args), [['-pl', module, '-am', 'test'], ['-pl', 'api', '-am', 'test']]);
  assert.ok(at(results, 0).checks.filter((check) => check.id.startsWith('tests:')).every((check) => check.status === 'PASSED'));
  assert.ok(at(results, 0).checks[0]?.command?.includes(module));
  assert.deepEqual(at(results, 0).checks.map((check) => check.id).slice(0, 2), [`tests:${module}`, 'tests:api']);
});

test('a {module} value with a space does not add words, a value that looks like an option stays one argument', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec();
  const input = await gateInput(t, repo, { gates: [3], changedModules: ['a b -DskipTests'], profile: { commands: { fastTest: 'mvn -pl {module} test' } } });
  await runGates(input, gateDeps({ exec: exec.fn }));
  assert.deepEqual(at(exec.calls, 0).args, ['-pl', 'a b -DskipTests', 'test']);
});
