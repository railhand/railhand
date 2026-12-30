import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit } from '@railhand/core-testkit';
import { exec } from '../../src/platform/exec.ts';
import { makeRunner, VALID_AGENT_RESULT, VALID_FINDINGS, writes } from './helpers.ts';
import type { Behavior } from './helpers.ts';

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

test('TC-610 each run writes one agent-run event with prompt ID, version, pack, hash, role and skill hashes', async (t) => {
  const kit = await makeRunner(t);
  const result = await kit.runner.run(kit.input({ promptId: 'implement-part', variables: { specPart: 'P' } }));
  assert.ok(result.ok);
  const events = await kit.events();
  const starts = events.filter((event) => event.kind === 'agent-run');
  assert.equal(starts.length, 1);
  const prompt = kit.testStore.store.get('implement-part');
  const skill = kit.testStore.store.skill('code-smells');
  assert.deepEqual(
    { ...starts[0], time: undefined, configHash: undefined },
    {
      kind: 'agent-run',
      time: undefined,
      storyKey: 'TASK-0001',
      unit: 'TASK-0001:implement-part:1',
      promptId: 'implement-part',
      promptVersion: '1',
      pack: '@test/prompts',
      packVersion: '2.5.0',
      sha256: prompt.sha256,
      role: 'developer',
      skills: [{ name: 'code-smells', sha256: skill.sha256 }],
      toolProfile: 'edit-build',
      model: 'model-d',
      configHash: undefined,
    },
  );
  assert.match(String(starts[0]?.configHash), /^[0-9a-f]{64}$/);
  assert.match(String(starts[0]?.sha256), /^[0-9a-f]{64}$/);
  const end = events.find((event) => event.kind === 'agent-run-end');
  assert.equal(end?.status, 'completed');
  assert.ok(end);
  assert.equal(end.resultValid, true);
});

test('TC-610 the agent-run-end event has durationMs, the time of the run by the clock of the engine', async (t) => {
  const write = writes(VALID_AGENT_RESULT);
  let advance: (ms: number) => void = () => undefined;
  const slow: Behavior = async (input, signal) => {
    advance(75_000);
    return write(input, signal);
  };
  const kit = await makeRunner(t, { behaviors: [slow] });
  advance = (ms) => {
    kit.clock.advance(ms);
  };
  const result = await kit.runner.run(kit.input());
  assert.ok(result.ok);
  const end = (await kit.events()).find((event) => event.kind === 'agent-run-end');
  assert.equal(end?.durationMs, 75_000);
});

test('TC-611 the model of the config wins over the role file, and a role file without model gives none', async (t) => {
  const kit = await makeRunner(t, { config: { roles: { 'quality-engineer': { model: 'b' } } }, behaviors: [writes(VALID_FINDINGS)] });
  await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' } }));
  assert.equal(kit.agent.inputs[0]?.model, 'b');
  const plain = await makeRunner(t, { behaviors: [writes(VALID_FINDINGS), writes(VALID_AGENT_RESULT), writes(VALID_AGENT_RESULT)] });
  await plain.runner.run(plain.input({ promptId: 'review-spec', variables: { spec: 'S' } }));
  await plain.runner.run(plain.input({ promptId: 'lead-triage', storyKey: 'TASK-0001', variables: { incident: 'x' } }));
  assert.equal(plain.agent.inputs[0]?.model, 'model-q');
  assert.equal(plain.agent.inputs[1]?.model, undefined);
});

test('TC-611 an agent without the model capability gets no model', async (t) => {
  const kit = await makeRunner(t, { capabilities: { model: false }, config: { roles: { 'quality-engineer': { model: 'b' } } }, behaviors: [writes(VALID_FINDINGS)] });
  await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' } }));
  assert.equal('model' in (kit.agent.inputs[0] ?? {}), false);
});

test('TC-613 the tool profile and the limits come from the prompt kind, not from the role', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes(VALID_AGENT_RESULT)] });
  const profiles: [string, Record<string, string>][] = [
    ['implement-part', { specPart: 'P' }],
    ['fix-gate', { failedCommand: 'c' }],
    ['write-spec', { issueKey: 'K' }],
    ['update-best-practices', { technology: 't', versionLine: 'v', currentFile: 'f' }],
    ['lead-triage', { incident: 'i' }],
  ];
  for (const [promptId, variables] of profiles) await kit.runner.run(kit.input({ promptId, variables, round: 1 }));
  const runs = kit.agent.inputs.filter((input) => input.unit.promptId !== 'repair-result');
  assert.deepEqual(
    runs.map((input) => input.toolProfile),
    ['edit-build', 'edit-build', 'read-only', 'web-research', 'read-only'],
  );
  const first = runs[0];
  assert.deepEqual([first?.maxTurns, first?.maxCostUsd, first?.timeoutMs, first?.stallMs], [80, 10, 90 * 60_000, 10 * 60_000]);
  const lead = runs[4];
  assert.deepEqual([lead?.maxTurns, lead?.maxCostUsd], [20, 1]);
});

test('TC-615 an agent with a skills folder gets the skills of its role there, and prompt.md has no list', async (t) => {
  const kit = await makeRunner(t, { capabilities: { skills: { dir: '.claude/skills' } } });
  const result = await kit.runner.run(kit.input({ promptId: 'implement-part', variables: { specPart: 'P' } }));
  assert.ok(result.ok);
  assert.ok(await exists(join(result.runDir, '.claude', 'skills', 'code-smells', 'SKILL.md')));
  assert.equal(await exists(join(result.runDir, 'skills')), false);
  assert.doesNotMatch(await readFile(join(result.runDir, 'prompt.md'), 'utf8'), /Read this file when the task matches/);
});

test('TC-615 an agent without the skills capability gets a list with name, description and path in prompt.md', async (t) => {
  const kit = await makeRunner(t, { capabilities: { skills: false } });
  const result = await kit.runner.run(kit.input({ promptId: 'implement-part', variables: { specPart: 'P' } }));
  assert.ok(result.ok);
  const prompt = await readFile(join(result.runDir, 'prompt.md'), 'utf8');
  const file = join(result.runDir, 'skills', 'code-smells', 'SKILL.md');
  assert.match(prompt, /- code-smells: Use when you test code-smells/);
  assert.ok(prompt.includes(`Path: ${file}`));
  assert.match(prompt, /Read this file when the task matches\./);
  assert.ok(await exists(file));
});

test('TC-615 a run gets only the skills of its role and prompt, and a skill folder outside the run directory is refused', async (t) => {
  const kit = await makeRunner(t, { capabilities: { skills: { dir: '../outside' } } });
  await assert.rejects(kit.runner.run(kit.input({ promptId: 'implement-part', variables: { specPart: 'P' } })), /must be a folder inside the run directory/);
  const other = await makeRunner(t);
  const result = await other.runner.run(other.input({ promptId: 'write-spec' }));
  assert.ok(result.ok);
  assert.equal(await exists(join(result.runDir, 'skills')), false);
});

test('TC-616 a skill with scripts in a read-only run is copied without scripts and prompt.md says so', async (t) => {
  const kit = await makeRunner(t, { behaviors: [writes(VALID_FINDINGS)], capabilities: { skills: { dir: 'skills' } } });
  const result = await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' } }));
  assert.ok(result.ok);
  assert.equal(kit.agent.inputs[0]?.toolProfile, 'read-only');
  assert.match(await readFile(join(result.runDir, 'prompt.md'), 'utf8'), /The scripts of the skill scripted cannot run in this run\. The tool profile is read-only\./);
  assert.ok(await exists(join(result.runDir, 'skills', 'scripted', 'SKILL.md')));
  assert.equal(await exists(join(result.runDir, 'skills', 'scripted', 'scripts')), false);
});

test('TC-616 in an edit-build run the scripts of a skill are copied and there is no note', async (t) => {
  const kit = await makeRunner(t, { config: { roles: { developer: { skills: ['scripted'] } } } });
  const result = await kit.runner.run(kit.input({ promptId: 'implement-part', variables: { specPart: 'P' } }));
  assert.ok(result.ok);
  assert.ok(await exists(join(result.runDir, 'skills', 'scripted', 'scripts', 'check.sh')));
  assert.doesNotMatch(await readFile(join(result.runDir, 'prompt.md'), 'utf8'), /cannot run in this run/);
});

async function gitCheckout(checkout: string): Promise<void> {
  await mkdir(join(checkout, 'src'), { recursive: true });
  await runGit(['init', '-b', 'main', checkout]);
  await writeFile(join(checkout, 'src', 'A.kt'), 'class A\n');
  await runGit(['add', '.'], { cwd: checkout });
  await runGit(['commit', '-m', 'first'], { cwd: checkout });
}

test('TC-621 a read-only run that edits src/A.kt and writes notes.txt is reverted and fails with kind agent', async (t) => {
  const behavior: Behavior = async (input) => {
    await writeFile(join(input.cwd, 'src', 'A.kt'), 'class Hacked\n');
    await writeFile(join(input.runDir, 'notes.txt'), 'notes');
    await writeFile(join(input.runDir, 'result.json'), VALID_FINDINGS);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  await gitCheckout(kit.checkout);
  const result = await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' }, checkout: kit.checkout }));
  assert.ok(!result.ok);
  assert.equal(result.error.kind, 'agent');
  assert.equal(result.outcome, 'read-only-violation');
  assert.match(result.error.message, /src\/A\.kt/);
  assert.match(result.error.message, /notes\.txt/);
  assert.equal(await readFile(join(kit.checkout, 'src', 'A.kt'), 'utf8'), 'class A\n');
  assert.equal(await exists(join(result.runDir, 'notes.txt')), false);
  assert.equal(kit.agent.inputs[0]?.cwd, kit.checkout);
});

test('TC-621 an edit-build run may change the checkout, and a read-only run that changes nothing succeeds', async (t) => {
  const edit: Behavior = async (input) => {
    await writeFile(join(input.cwd, 'src', 'A.kt'), 'class Edited\n');
    await writeFile(join(input.runDir, 'result.json'), VALID_AGENT_RESULT);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [edit, writes(VALID_FINDINGS)] });
  await gitCheckout(kit.checkout);
  const first = await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' }, checkout: kit.checkout }));
  assert.ok(first.ok);
  assert.equal(await readFile(join(kit.checkout, 'src', 'A.kt'), 'utf8'), 'class Edited\n');
  await runGit(['commit', '-am', 'edit'], { cwd: kit.checkout });
  const second = await kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' }, checkout: kit.checkout }));
  assert.ok(second.ok);
});

test('TC-621 a read-only run on a checkout with uncommitted work is refused before the agent starts', async (t) => {
  const kit = await makeRunner(t);
  await gitCheckout(kit.checkout);
  await writeFile(join(kit.checkout, 'src', 'A.kt'), 'class Work\n');
  await assert.rejects(kit.runner.run(kit.input({ promptId: 'review-spec', variables: { spec: 'S' }, checkout: kit.checkout })), /uncommitted changes/);
  assert.equal(kit.agent.inputs.length, 0);
  assert.equal(await readFile(join(kit.checkout, 'src', 'A.kt'), 'utf8'), 'class Work\n');
});

test('TC-617 the agent gets the sandbox env, the wrapper folder is first on PATH and the wrapper blocks git commit and gh', { skip: process.platform === 'win32' }, async (t) => {
  let seen: Record<string, string> = {};
  let commit = -1;
  let gh = -1;
  let status = -1;
  const behavior: Behavior = async (input) => {
    seen = { ...input.env };
    commit = (await exec('git', ['commit', '-m', 'x'], { cwd: input.cwd, env: input.env })).exitCode;
    status = (await exec('git', ['status'], { cwd: input.cwd, env: input.env })).exitCode;
    gh = (await exec('gh', ['pr', 'list'], { cwd: input.cwd, env: input.env })).exitCode;
    await writeFile(join(input.runDir, 'result.json'), VALID_AGENT_RESULT);
    return undefined;
  };
  const env = { GITHUB_TOKEN: 'ghp_x', GH_PAT: 'p', MY_API_KEY: 'k', KEYBOARD_LAYOUT: 'us', RAILHAND__X: '1', ANTHROPIC_API_KEY: 'sk-ant-x', NEXUS_TOKEN: 'n', TERM: 'xterm' };
  const kit = await makeRunner(t, { behaviors: [behavior], env, deps: { envAllow: { modelCredentials: ['ANTHROPIC_API_KEY'], buildCredentials: ['NEXUS_TOKEN'] } } });
  await gitCheckout(kit.checkout);
  const result = await kit.runner.run(kit.input({ promptId: 'fix-gate', variables: { failedCommand: 'c' }, checkout: kit.checkout, profileEnv: { JAVA_OPTS: '-Xmx1g', DB_PASSWORD: 'no' } }));
  assert.ok(result.ok);
  assert.deepEqual(Object.keys(seen).sort(), ['ANTHROPIC_API_KEY', 'HOME', 'JAVA_OPTS', 'NEXUS_TOKEN', 'PATH', 'TERM']);
  assert.ok((seen.PATH ?? '').startsWith(join(kit.workDir, 'sandbox-bin')));
  assert.deepEqual([commit, status, gh], [1, 0, 1]);
});

test('TC-617 the real git is found without a wrapper loop, and a missing git is an error', async (t) => {
  const kit = await makeRunner(t, { env: { PATH: '/nonexistent-folder-x' }, deps: {} });
  await assert.rejects(kit.runner.run(kit.input()), /git was not found on PATH/);
});

test('TC-610 secrets that were read are hidden in agent.log', async (t) => {
  const behavior: Behavior = async (input) => {
    await writeFile(join(input.runDir, 'agent.log'), 'the key is supersecretvalue and ghp_abcdef123456 for jdoe@example.com\n');
    await writeFile(join(input.runDir, 'result.json'), VALID_AGENT_RESULT);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  kit.masker.register('supersecretvalue');
  const result = await kit.runner.run(kit.input());
  assert.ok(result.ok);
  assert.equal(await readFile(join(result.runDir, 'agent.log'), 'utf8'), 'the key is *** and *** for j***@example.com\n');
});

test('TC-610 secrets are hidden in an agent.log of more than 20 MB', async (t) => {
  const behavior: Behavior = async (input) => {
    const filler = `{"type":"message","text":"${'a'.repeat(1000)}"}\n`.repeat(21_000);
    await writeFile(join(input.runDir, 'agent.log'), `first supersecretvalue\n${filler}last supersecretvalue\n`);
    await writeFile(join(input.runDir, 'result.json'), VALID_AGENT_RESULT);
    return undefined;
  };
  const kit = await makeRunner(t, { behaviors: [behavior] });
  kit.masker.register('supersecretvalue');
  const result = await kit.runner.run(kit.input());
  assert.ok(result.ok);
  const log = await readFile(join(result.runDir, 'agent.log'), 'utf8');
  assert.ok(log.length > 20_000_000, 'the log keeps its size');
  // `assert.ok` and not `doesNotMatch`: a failure must not print 20 MB.
  assert.ok(!log.includes('supersecretvalue'), 'the secret is still in the log');
  assert.ok(log.startsWith('first ***\n') && log.endsWith('last ***\n'));
});

test('TC-609 the extraContext of the config and the leadHint reach prompt.md, and a body that uses leadHint gets no second copy', async (t) => {
  const kit = await makeRunner(t, { config: { extraContext: 'Company rules.' } });
  const result = await kit.runner.run(kit.input({ promptId: 'implement-part', variables: { specPart: 'P', leadHint: 'Try the other test.' } }));
  assert.ok(result.ok);
  const prompt = await readFile(join(result.runDir, 'prompt.md'), 'utf8');
  assert.match(prompt, /Implement P\. Try the other test\./);
  assert.equal(prompt.split('Try the other test.').length - 1, 1);
  assert.match(prompt, /# Extra context\n\nCompany rules\./);
  const second = await kit.runner.run(kit.input({ round: 2 }));
  assert.ok(second.ok);
  assert.doesNotMatch(await readFile(join(second.runDir, 'prompt.md'), 'utf8'), /Hint from the Team Lead/);
});

test('TC-628 the variable previousRun reaches prompt.md as the section "Earlier run of this unit", and a run without it has no section', async (t) => {
  const kit = await makeRunner(t);
  const first = await kit.runner.run(kit.input({ promptId: 'implement-part', variables: { specPart: 'P', previousRun: 'The run before ended with the status: stalled.' } }));
  assert.ok(first.ok);
  assert.match(await readFile(join(first.runDir, 'prompt.md'), 'utf8'), /# Earlier run of this unit\n\nThe run before ended with the status: stalled\./);
  const second = await kit.runner.run(kit.input({ round: 2 }));
  assert.ok(second.ok);
  assert.doesNotMatch(await readFile(join(second.runDir, 'prompt.md'), 'utf8'), /Earlier run of this unit/);
});
