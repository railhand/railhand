import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { isOrchError } from '@railhand/core-api';
import { buildAgentRunInput, FakeAgentRunner, tempDir } from '../src/index.ts';

const PATCH = ['diff --git a/hello.txt b/hello.txt', '--- a/hello.txt', '+++ b/hello.txt', '@@ -1 +1 @@', '-hello', '+hello world', ''].join('\n');
const PATCH_TWO = ['diff --git a/hello.txt b/hello.txt', '--- a/hello.txt', '+++ b/hello.txt', '@@ -1 +1 @@', '-hello world', '+hello again', ''].join('\n');

interface Setup {
  root: string;
  scenarioFile: string;
  runDir: string;
  cwd: string;
}

async function setup(scenario: string): Promise<Setup> {
  const root = await tempDir();
  const scenarioFile = join(root, 'scenario.yaml');
  await mkdir(join(root, 'results'), { recursive: true });
  await mkdir(join(root, 'patches'), { recursive: true });
  await writeFile(scenarioFile, scenario);
  await writeFile(join(root, 'results', 'one.json'), '{"summary":"one"}');
  await writeFile(join(root, 'results', 'two.json'), '{"summary":"two"}');
  await writeFile(join(root, 'results', 'three.json'), '{"summary":"three"}');
  await writeFile(join(root, 'patches', 'one.diff'), PATCH);
  await writeFile(join(root, 'patches', 'two.diff'), PATCH_TWO);
  const runDir = join(root, 'run');
  const cwd = join(root, 'checkout');
  await mkdir(runDir);
  await mkdir(cwd);
  await writeFile(join(cwd, 'hello.txt'), 'hello\n');
  return { root, scenarioFile, runDir, cwd };
}

const NEVER = new AbortController().signal;

test('TC-904 a step with a patch changes the file in cwd, writes result.json and reports the cost', async () => {
  const s = await setup(
    ['schemaVersion: 1', 'steps:', '  implement-part#1:', '    - result: results/one.json', '      patch: patches/one.diff', '      costUsd: 0.42', '      turns: 3', '      log:', '        - first line', '        - second line', ''].join('\n'),
  );
  const lines: string[] = [];
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  const outcome = await runner.run(
    buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'implement-part', partNumber: 1, onOutput: (line) => lines.push(line) }),
    NEVER,
  );
  assert.equal(outcome.status, 'completed');
  assert.equal(outcome.costUsd, 0.42);
  assert.equal(outcome.turns, 3);
  assert.equal(await readFile(join(s.cwd, 'hello.txt'), 'utf8'), 'hello world\n');
  assert.equal(await readFile(join(s.runDir, 'result.json'), 'utf8'), '{"summary":"one"}');
  assert.deepEqual(lines, ['first line', 'second line']);
  const log = await readFile(outcome.logFile, 'utf8');
  assert.match(log, /first line/);
  assert.match(log, /second line/);
});

test('TC-904 the scenario can be JSON, a step without a cost has no cost, and the session ID is stable', async () => {
  const s = await setup(JSON.stringify({ schemaVersion: 1, steps: { 'write-spec': [{ result: 'results/two.json' }] } }));
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  const input = buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'write-spec' });
  const outcome = await runner.run(input, NEVER);
  assert.equal(outcome.status, 'completed');
  assert.equal('costUsd' in outcome, false);
  assert.equal(outcome.sessionId, `fake-session-${input.unit.id}`);
  assert.equal(await readFile(join(s.runDir, 'result.json'), 'utf8'), '{"summary":"two"}');
  assert.equal(await readFile(join(s.cwd, 'hello.txt'), 'utf8'), 'hello\n');
});

test('TC-904 a resumed session keeps its ID', async () => {
  const s = await setup('schemaVersion: 1\nsteps:\n  fix-gate:\n    - outcome: stalled\n');
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  const outcome = await runner.run(buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'fix-gate', resumeSessionId: 'abc' }), NEVER);
  assert.equal(outcome.sessionId, 'abc');
});

test('TC-904 an outcome of a step is returned with a message and the step still writes its result', async () => {
  const s = await setup(
    ['schemaVersion: 1', 'steps:', '  fix-gate:', '    - outcome: stalled', '    - outcome: crashed', '      result: results/one.json', '    - outcome: waiting-for-input', '    - result: results/two.json', ''].join('\n'),
  );
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  const input = buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'fix-gate' });
  const statuses: string[] = [];
  for (let i = 0; i < 4; i += 1) {
    const outcome = await runner.run(input, NEVER);
    statuses.push(outcome.status);
    if (i === 0) assert.match(outcome.message ?? '', /stalled/);
  }
  assert.deepEqual(statuses, ['stalled', 'crashed', 'waiting-for-input', 'completed']);
  assert.equal(await readFile(join(s.runDir, 'result.json'), 'utf8'), '{"summary":"two"}');
});

test('TC-904 a run that is aborted before it starts fails and uses no step', async () => {
  const s = await setup('schemaVersion: 1\nsteps:\n  fix-gate:\n    - result: results/one.json\n');
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  const input = buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'fix-gate' });
  const outcome = await runner.run(input, AbortSignal.abort());
  assert.equal(outcome.status, 'failed');
  assert.equal((await runner.run(input, NEVER)).status, 'completed');
});

test('TC-904 the runner has default capabilities, accepts changes of them and gives a version', async () => {
  const s = await setup('schemaVersion: 1\nsteps: {}\n');
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  assert.equal(runner.capabilities.costReport, true);
  assert.equal(await runner.version(), '0.0.0-fake');
  const other = new FakeAgentRunner({ scenarioFile: s.scenarioFile, version: '9.9.9', capabilities: { webSearch: true } });
  assert.equal(other.capabilities.webSearch, true);
  assert.equal(other.capabilities.sessionResume, true);
  assert.equal(await other.version(), '9.9.9');
});

test('TC-904 a patch that does not apply fails the run with an OrchError', async () => {
  const s = await setup('schemaVersion: 1\nsteps:\n  fix-gate:\n    - patch: patches/two.diff\n');
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  await assert.rejects(runner.run(buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'fix-gate' }), NEVER), (error: unknown) => isOrchError(error) && /patches[\\/]two\.diff/.test(error.message));
});

test('TC-905 a prompt ID with no step left fails and names the prompt ID and the scenario file', async () => {
  const s = await setup('schemaVersion: 1\nsteps:\n  write-spec:\n    - result: results/one.json\n');
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  await assert.rejects(runner.run(buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'review-plan' }), NEVER), (error: unknown) => {
    assert.ok(isOrchError(error));
    assert.match(error.message, /review-plan/);
    assert.ok(error.message.includes(s.scenarioFile));
    return true;
  });
});

test('TC-905 a queue that ran out fails the same way', async () => {
  const s = await setup('schemaVersion: 1\nsteps:\n  write-spec:\n    - result: results/one.json\n');
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  const input = buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'write-spec' });
  await runner.run(input, NEVER);
  await assert.rejects(runner.run(input, NEVER), /write-spec.*scenario\.yaml|scenario\.yaml.*write-spec/s);
});

test('TC-905 a scenario that is not valid fails and names the file', async () => {
  const s = await setup('schemaVersion: 2\nsteps: {}\n');
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  await assert.rejects(runner.run(buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'x' }), NEVER), (error: unknown) => isOrchError(error) && error.message.includes(s.scenarioFile));
  const missing = new FakeAgentRunner({ scenarioFile: join(s.root, 'nope.yaml') });
  await assert.rejects(missing.run(buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'x' }), NEVER), /nope\.yaml/);
});

test('TC-908 a restarted runner with the same state file goes on with the next step of each queue', async () => {
  const s = await setup(
    ['schemaVersion: 1', 'steps:', '  implement-part#1:', '    - result: results/one.json', '    - result: results/three.json', '  implement-part#2:', '    - result: results/two.json', ''].join('\n'),
  );
  const stateFile = join(s.root, 'state', 'position.json');
  const part1 = buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'implement-part', partNumber: 1 });
  const part2 = buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'implement-part', partNumber: 2 });
  const first = new FakeAgentRunner({ scenarioFile: s.scenarioFile, stateFile });
  await first.run(part1, NEVER);
  assert.equal(await readFile(join(s.runDir, 'result.json'), 'utf8'), '{"summary":"one"}');
  const second = new FakeAgentRunner({ scenarioFile: s.scenarioFile, stateFile });
  await second.run(part2, NEVER);
  assert.equal(await readFile(join(s.runDir, 'result.json'), 'utf8'), '{"summary":"two"}');
  await second.run(part1, NEVER);
  assert.equal(await readFile(join(s.runDir, 'result.json'), 'utf8'), '{"summary":"three"}');
  const saved = JSON.parse(await readFile(stateFile, 'utf8')) as { positions: Record<string, number> };
  assert.deepEqual(saved.positions, { 'implement-part#1': 2, 'implement-part#2': 1 });
});

test('TC-908 a key with the part number is looked up first and the plain prompt ID is the fallback', async () => {
  const s = await setup(
    ['schemaVersion: 1', 'steps:', '  implement-part#2:', '    - result: results/two.json', '  implement-part:', '    - result: results/one.json', ''].join('\n'),
  );
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  await runner.run(buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'implement-part', partNumber: 2 }), NEVER);
  assert.equal(await readFile(join(s.runDir, 'result.json'), 'utf8'), '{"summary":"two"}');
  await runner.run(buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'implement-part', partNumber: 3 }), NEVER);
  assert.equal(await readFile(join(s.runDir, 'result.json'), 'utf8'), '{"summary":"one"}');
});

test('TC-908 without a state file the position stays in memory only', async () => {
  const s = await setup('schemaVersion: 1\nsteps:\n  write-spec:\n    - result: results/one.json\n    - result: results/two.json\n');
  const input = buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'write-spec' });
  const first = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  await first.run(input, NEVER);
  const fresh = new FakeAgentRunner({ scenarioFile: s.scenarioFile });
  await fresh.run(input, NEVER);
  assert.equal(await readFile(join(s.runDir, 'result.json'), 'utf8'), '{"summary":"one"}');
  await first.run(input, NEVER);
  assert.equal(await readFile(join(s.runDir, 'result.json'), 'utf8'), '{"summary":"two"}');
});

test('TC-908 a state file that is not valid fails the run and names the file', async () => {
  const s = await setup('schemaVersion: 1\nsteps:\n  write-spec:\n    - result: results/one.json\n');
  const stateFile = join(s.root, 'position.json');
  await writeFile(stateFile, 'not json');
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile, stateFile });
  await assert.rejects(runner.run(buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'write-spec' }), NEVER), /position\.json/);
});

test('TC-908 two runs of one queue at the same time get two different steps', async () => {
  const s = await setup('schemaVersion: 1\nsteps:\n  write-spec:\n    - result: results/one.json\n    - result: results/two.json\n');
  for (const stateFile of [undefined, join(s.root, 'state', 'position.json')]) {
    const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile, ...(stateFile === undefined ? {} : { stateFile }) });
    const inputs = ['a', 'b'].map((name) => buildAgentRunInput({ runDir: join(s.root, `run-${name}${stateFile === undefined ? '' : '-file'}`), cwd: s.cwd, promptId: 'write-spec' }));
    await Promise.all(inputs.map((input) => runner.run(input, NEVER)));
    const results = await Promise.all(inputs.map((input) => readFile(join(input.runDir, 'result.json'), 'utf8')));
    assert.deepEqual(results.sort(), ['{"summary":"one"}', '{"summary":"two"}']);
  }
});

test('TC-908 a state file that cannot be read for another reason than a missing file fails the run', async () => {
  const s = await setup('schemaVersion: 1\nsteps:\n  write-spec:\n    - result: results/one.json\n');
  const stateFile = join(s.root, 'a-folder-not-a-file');
  await mkdir(stateFile);
  const runner = new FakeAgentRunner({ scenarioFile: s.scenarioFile, stateFile });
  await assert.rejects(runner.run(buildAgentRunInput({ runDir: s.runDir, cwd: s.cwd, promptId: 'write-spec' }), NEVER), (error: unknown) => isOrchError(error) && error.message.includes('a-folder-not-a-file'));
});
