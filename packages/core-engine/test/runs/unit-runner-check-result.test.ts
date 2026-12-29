import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { makeRunner, VALID_AGENT_RESULT, writes } from './helpers.ts';

test('TC-636 a valid result that the extra check refuses gets one repair run with the problems as errors', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes(VALID_AGENT_RESULT), writes(VALID_AGENT_RESULT, { costUsd: 0.5 })] });
  const seen: unknown[] = [];
  const checkResult = (value: unknown): string[] => {
    seen.push(value);
    return seen.length === 1 ? ['summary: add the section "Change log"'] : [];
  };
  const result = await kit.runner.run(kit.input({ checkResult }));
  assert.ok(result.ok);
  assert.equal(result.repaired, true);
  assert.equal(result.runs, 2);
  assert.equal(kit.agent.inputs.length, 2);
  assert.equal(seen.length, 2);
  assert.deepEqual(seen[0], { summary: 'done', changedFiles: [], notes: [] });
  const repairRun = kit.agent.inputs[1];
  assert.ok(repairRun);
  assert.equal(repairRun.unit.promptId, 'repair-result');
  const repairPrompt = await readFile(repairRun.promptFile, 'utf8');
  assert.match(repairPrompt, /- summary: add the section "Change log"/);
  assert.match(repairPrompt, /"summary":\s*"done"/);
});

test('TC-636 a result that the extra check refuses twice fails after exactly 2 runs and the message has the problems', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes(VALID_AGENT_RESULT), writes(VALID_AGENT_RESULT)] });
  const result = await kit.runner.run(kit.input({ checkResult: () => ['summary: still wrong'] }));
  assert.ok(!result.ok);
  assert.equal(result.error.kind, 'agent');
  assert.equal(result.outcome, 'invalid-result');
  assert.equal(result.runs, 2);
  assert.equal(kit.agent.inputs.length, 2);
  assert.match(result.error.message, /not valid after one repair run: summary: still wrong/);
});

test('TC-636 a result that passes the extra check, or a unit without one, gets no repair run', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes(VALID_AGENT_RESULT)] });
  let calls = 0;
  const result = await kit.runner.run(
    kit.input({
      checkResult: () => {
        calls += 1;
        return [];
      },
    }),
  );
  assert.ok(result.ok);
  assert.equal(result.repaired, false);
  assert.equal(kit.agent.inputs.length, 1);
  assert.equal(calls, 1);
  const plain = await makeRunner(t, { behaviors: [writes(VALID_AGENT_RESULT)] });
  assert.ok((await plain.runner.run(plain.input())).ok);
  assert.equal(plain.agent.inputs.length, 1);
});

test('TC-636 the extra check never sees a result that failed the schema', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes('{"summary": 1}'), writes(VALID_AGENT_RESULT)] });
  const seen: unknown[] = [];
  const result = await kit.runner.run(
    kit.input({
      checkResult: (value) => {
        seen.push(value);
        return [];
      },
    }),
  );
  assert.ok(result.ok);
  assert.equal(result.runs, 2);
  assert.deepEqual(seen, [{ summary: 'done', changedFiles: [], notes: [] }]);
});

test('TC-636 the failure keeps the newest refused result that passed the schema, and none after a run that did not complete', async (t) => {
  const second = JSON.stringify({ summary: 'second', changedFiles: [], notes: [] });
  const refuse = (): string[] => ['summary: still wrong'];
  const cases = [
    { behaviors: [writes(VALID_AGENT_RESULT), writes(second)], summary: 'second' },
    { behaviors: [writes(VALID_AGENT_RESULT), writes('{"summary": 1}')], summary: 'done' },
    { behaviors: [writes('{"summary": 1}'), writes(second)], summary: 'second' },
    { behaviors: [writes('{"summary": 1}'), writes('{"summary": 2}')], summary: undefined },
    { behaviors: [writes(VALID_AGENT_RESULT), () => ({ status: 'failed' as const })], summary: undefined },
  ];
  for (const { behaviors, summary } of cases) {
    const kit = await makeRunner(t, { behaviors });
    const result = await kit.runner.run(kit.input({ checkResult: refuse }));
    assert.ok(!result.ok);
    assert.equal((result.refusedResult as { summary: string } | undefined)?.summary, summary);
  }
});

test('TC-636 the repair run of a long result gets the whole result, so no part of it is lost', async (t) => {
  // The four knowledge files of `analyze-repository` can make a result much longer than 50,000 characters.
  const long = JSON.stringify({ summary: 'done', changedFiles: [], notes: ['a'.repeat(120_000), 'last note of the result'] });
  const kit = await makeRunner(t, { behaviors: [writes(long), writes(VALID_AGENT_RESULT)] });
  let calls = 0;
  const checkResult = (): string[] => {
    calls += 1;
    return calls === 1 ? ['summary: The file has 41000 bytes, the limit is 40960 bytes'] : [];
  };
  const result = await kit.runner.run(kit.input({ checkResult }));
  assert.ok(result.ok);
  assert.equal(result.runs, 2);
  const repairPrompt = await readFile(kit.agent.inputs[1]?.promptFile ?? '', 'utf8');
  assert.ok(repairPrompt.includes('last note of the result'), 'the repair prompt has the end of the earlier result');
  assert.ok(repairPrompt.includes(long), 'the repair prompt has the whole earlier result');
});

test('TC-603 a result with no text to repair gets no repair run, so an empty answer cannot replace it', async (t) => {
  // An empty file and a file over 5 MB give no text. A repair run would invent the content, for example an empty list of findings.
  for (const text of ['', '   \n', JSON.stringify({ summary: 'a'.repeat(5_000_001), changedFiles: [], notes: [] })]) {
    const kit = await makeRunner(t, { behaviors: [writes(text), writes(VALID_AGENT_RESULT)] });
    const result = await kit.runner.run(kit.input());
    assert.ok(!result.ok, `length ${String(text.length)}`);
    assert.equal(result.outcome, 'invalid-result');
    assert.equal(result.runs, 1);
    assert.equal(kit.agent.inputs.length, 1);
  }
});
