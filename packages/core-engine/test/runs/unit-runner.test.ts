import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit, tempDir } from '@railhand/core-testkit';
import { resultAs } from '../../src/runs/result.ts';
import { formatUnitId, runDirOf } from '../../src/runs/unit-id.ts';
import { makeRunner, VALID_AGENT_RESULT, VALID_FINDINGS, writes } from './helpers.ts';
import type { Behavior } from './helpers.ts';

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

test('TC-601 a unit makes the run directory with prompt.md, context, output-schema.json and the skills', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes(VALID_AGENT_RESULT)] });
  const result = await kit.runner.run(
    kit.input({
      promptId: 'implement-part',
      partNumber: 1,
      variables: { specPart: 'Part text' },
      contextFiles: [
        { name: 'issue.md', content: 'The story' },
        { name: 'related/lib.txt', content: 'Library notes' },
      ],
    }),
  );
  assert.equal(result.ok, true);
  const runDir = join(kit.baseDir, 'logs', 'agents', 'TASK-0001-01-implement-part-1');
  assert.equal(result.runDir, runDir);
  assert.equal(result.unitId, 'TASK-0001-01:implement-part:1');
  assert.ok((await readdir(runDir)).includes('prompt.md'));
  assert.deepEqual((await readdir(join(runDir, 'context'), { recursive: true })).sort(), ['issue.md', 'related', join('related', 'lib.txt')]);
  assert.equal(await readFile(join(runDir, 'context', 'issue.md'), 'utf8'), 'The story');
  const schema = JSON.parse(await readFile(join(runDir, 'output-schema.json'), 'utf8')) as { properties: Record<string, unknown> };
  assert.deepEqual(Object.keys(schema.properties).sort(), ['changedFiles', 'notes', 'planProblem', 'summary']);
  const prompt = await readFile(join(runDir, 'prompt.md'), 'utf8');
  assert.match(prompt, /Implement Part text\./);
  assert.match(prompt, /Developer charter\./);
  assert.ok(prompt.includes(join(runDir, 'context', 'issue.md')));
  assert.ok(prompt.includes(`Result file: ${join(runDir, 'result.json')}`));
  assert.ok(await exists(join(runDir, 'skills', 'code-smells', 'SKILL.md')));
  const [input] = kit.agent.inputs;
  assert.ok(input);
  assert.equal(input.cwd, runDir);
  assert.equal(input.promptFile, join(runDir, 'prompt.md'));
  assert.equal(input.toolProfile, 'edit-build');
});

test('TC-601 the unit ID and the run folder follow core-api, and a context name outside context/ is refused', async (t) => {
  assert.equal(formatUnitId({ storyKey: 'TASK-0001', promptId: 'write-spec', round: 2 }), 'TASK-0001:write-spec:2');
  assert.equal(formatUnitId({ storyKey: 'TASK-0001', partNumber: 3, promptId: 'fix-gate', round: 1 }), 'TASK-0001-03:fix-gate:1');
  assert.equal(runDirOf('/w/stories/K', 'K-01:fix-gate:1'), join('/w/stories/K', 'logs', 'agents', 'K-01-fix-gate-1'));
  const kit = await makeRunner(t);
  await assert.rejects(kit.runner.run(kit.input({ contextFiles: [{ name: '../escape.md', content: 'x' }] })), /relative path inside context/);
  await assert.rejects(kit.runner.run(kit.input({ contextFiles: [{ name: 'x.md' }] })), /exactly one of/);
  await assert.rejects(kit.runner.run(kit.input({ variables: {} })), /\{\{issueKey\}\}, but no value was given/);
  await assert.rejects(kit.runner.run(kit.input({ promptId: 'no-such-prompt' })), /prompt "no-such-prompt" does not exist/);
});

test('TC-601 a context file can be copied from a folder', async (t) => {
  const kit = await makeRunner(t);
  const source = await tempDir(t);
  await mkdir(join(source, 'sub'), { recursive: true });
  await writeFile(join(source, 'sub', 'a.txt'), 'A');
  const result = await kit.runner.run(kit.input({ contextFiles: [{ name: 'repo-b', from: source }] }));
  assert.equal(result.ok, true);
  assert.equal(await readFile(join(result.runDir, 'context', 'repo-b', 'sub', 'a.txt'), 'utf8'), 'A');
});

test('TC-602 valid JSON on stdout without result.json is a failure of kind agent', async (t) => {
  const behavior: Behavior = (input) => {
    input.onOutput(VALID_AGENT_RESULT);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  const result = await kit.runner.run(kit.input());
  assert.equal(result.ok, false);
  assert.ok(!result.ok);
  assert.equal(result.error.kind, 'agent');
  assert.equal(result.outcome, 'missing-result');
  assert.equal(result.runs, 1);
  assert.match(result.error.message, /stdout is not read/);
  assert.equal(kit.agent.inputs.length, 1);
});

test('TC-602 a result that passes the schema of the prompt is the success, and resultAs gives its type', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes(VALID_FINDINGS)] });
  const result = await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' } }));
  assert.ok(result.ok);
  assert.equal(result.outputSchema, 'findings');
  assert.deepEqual(resultAs(result, 'findings'), { findings: [], summary: 'ok' });
  assert.throws(() => resultAs(result, 'plan'), /gave the output schema findings, not plan/);
});

test('TC-603 an invalid first result and a valid repair give a success after one repair run', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes('{"summary": 1}'), writes(VALID_AGENT_RESULT, { costUsd: 0.5 })] });
  const result = await kit.runner.run(kit.input());
  assert.ok(result.ok);
  assert.equal(result.repaired, true);
  assert.equal(result.runs, 2);
  assert.equal(kit.agent.inputs.length, 2);
  const [firstRun, repairRun] = kit.agent.inputs;
  assert.ok(firstRun && repairRun);
  assert.equal(repairRun.unit.promptId, 'repair-result');
  assert.equal(repairRun.unit.id, 'TASK-0001:repair-result:1');
  assert.equal(result.costUsd, 0.5);
  const repairPrompt = await readFile(repairRun.promptFile, 'utf8');
  assert.match(repairPrompt, /Repair \{"summary": 1\} because/);
  assert.match(repairPrompt, /- summary: /);
  assert.match(repairPrompt, /- changedFiles: /);
  assert.match(repairPrompt, /Architect charter\./);
  assert.equal(repairRun.toolProfile, firstRun.toolProfile);
  assert.equal(await exists(join(kit.baseDir, 'logs', 'agents', 'TASK-0001-write-spec-1', 'result.invalid.json')), true);
});

test('TC-603 two invalid results fail after exactly 2 runs with kind agent', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes('{"summary": 1}'), writes('not json')] });
  const result = await kit.runner.run(kit.input());
  assert.ok(!result.ok);
  assert.equal(result.error.kind, 'agent');
  assert.equal(result.outcome, 'invalid-result');
  assert.equal(result.runs, 2);
  assert.equal(kit.agent.inputs.length, 2);
  assert.match(result.error.message, /not valid after one repair run: result\.json is not valid JSON/);
});

test('TC-603 a repair run for a read-only prompt is a read-only run too, and a repair that stalls fails with the outcome', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes('{"findings": 5}'), writes('', { status: 'failed', message: 'max turns' })] });
  const result = await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' } }));
  assert.ok(!result.ok);
  assert.equal(result.outcome, 'failed');
  assert.equal(kit.agent.inputs[1]?.toolProfile, 'read-only');
  assert.equal(result.runs, 2);
});

test('TC-603 a run that did not complete is a failure with its outcome and gets no repair', async (t) => {
  for (const status of ['failed', 'crashed', 'waiting-for-input', 'timeout'] as const) {
    const kit = await makeRunner(t, { behaviors: [writes('{"summary": 1}', { status, message: `scripted ${status}` })] });
    const result = await kit.runner.run(kit.input());
    assert.ok(!result.ok);
    assert.equal(result.outcome, status);
    assert.equal(result.error.kind, 'agent');
    assert.equal(result.error.message, `scripted ${status}`);
    assert.equal(kit.agent.inputs.length, 1);
    assert.equal(result.dropSession, status === 'crashed' || status === 'timeout');
  }
});

test('TC-603 an agent that throws is a crashed run, the OrchError text is kept', async (t) => {
  const kit = await makeRunner(t, {
    behaviors: [
      () => {
        throw new Error('spawn failed');
      },
    ],
  });
  const result = await kit.runner.run(kit.input());
  assert.ok(!result.ok);
  assert.equal(result.outcome, 'crashed');
  assert.equal(result.error.message, 'spawn failed');
  assert.match(await readFile(join(result.runDir, 'agent.log'), 'utf8'), /run TASK-0001:write-spec:1/);
});

test('TC-619 a checkout made from a URL with a token has an origin without credentials', async (t) => {
  const { createCheckout } = await import('../../src/work/checkouts.ts');
  const source = await tempDir(t);
  await runGit(['init', '-b', 'main', source]);
  await writeFile(join(source, 'a.txt'), 'a');
  await runGit(['add', '.'], { cwd: source });
  await runGit(['commit', '-m', 'first'], { cwd: source });
  const workDir = await tempDir(t);
  const url = 'https://oauth2:ghp_abcdef1234567890@github.yourcompany.example/team/repo.git';
  const { dir } = await createCheckout({ workDir, subTaskKey: 'TASK-0001-01', sourceUrl: source, remoteUrl: url, baseBranch: 'main' });
  const origin = (await runGit(['remote', 'get-url', 'origin'], { cwd: dir })).trim();
  assert.equal(origin.includes('@'), false);
  assert.equal(origin, 'https://github.yourcompany.example/team/repo.git');
  assert.equal(await readFile(join(dir, '.git', 'config'), 'utf8').then((text) => text.includes('ghp_')), false);
});
