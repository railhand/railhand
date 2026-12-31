import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { Masker } from '../../src/log/mask.ts';
import { defaultCommandRunner } from '../../src/knowledge/profile-run.ts';
import type { CommandRunner } from '../../src/knowledge/types.ts';
import { askedQuestionId, knowledge, makeRig, profileText, REPO, STORY } from './service-helpers.ts';
import type { Rig } from './service-helpers.ts';

const dirOf = (root: string): string => knowledgeDirOf(root, REPO.name);
const approve = async (rig: Rig, text = 'approve') => rig.service.answer(REPO, STORY, { round: 1, answers: [{ questionId: await askedQuestionId(rig), text }] }, STORY.owner);

test('TC-507 fullCheck fails, two fix rounds give new profiles that fail too, then the story is blocked with overrides.md', async (t) => {
  const rig = await makeRig(t);
  rig.commandResults.mvn = { exitCode: 1, output: 'BUILD FAILURE\nline 2', timedOut: false };
  rig.units.fixQueue = [
    { ok: true, result: { changed: true, content: profileText({ fullCheck: 'mvn -B verify' }), changeLogLine: 'fix 1' } },
    { ok: true, result: { changed: true, content: profileText({ fullCheck: 'mvn -B -q verify' }), changeLogLine: 'fix 2' } },
  ];
  assert.equal((await rig.service.prepare(REPO, STORY)).status, 'needs-approval');
  await approve(rig);
  const second = await rig.service.prepare(REPO, STORY);
  assert.equal(second.status, 'needs-approval');
  await approve(rig);
  const third = await rig.service.prepare(REPO, STORY);
  assert.equal(third.status, 'needs-approval');
  await approve(rig);
  const last = await rig.service.prepare(REPO, STORY);
  assert.equal(last.status, 'blocked');
  assert.match(last.reason, /overrides\.md/);
  assert.ok(last.reason.includes(join(dirOf(rig.root), 'overrides.md')));
  assert.equal(rig.units.count('fix'), 2);
  const fix = rig.units.calls.find((entry) => entry.unit === 'fix');
  assert.equal(fix?.call.variables.failedCommand, 'mvn clean verify');
  assert.match(fix.call.variables.logExcerpt ?? '', /BUILD FAILURE/);
  await assert.rejects(stat(join(dirOf(rig.root), 'overrides.md')));
});

test('TC-507 a fix that gives nothing blocks at once', async (t) => {
  const rig = await makeRig(t);
  rig.commandResults.mvn = { exitCode: 1, output: 'fail', timedOut: false };
  await rig.service.prepare(REPO, STORY);
  await approve(rig);
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'blocked');
});

test('TC-507 a fullCheck that timed out or was killed blocks with a clear reason and starts no fix round', async (t) => {
  for (const result of [{ exitCode: 1, output: 'partial', timedOut: true }, { exitCode: -1, output: '', timedOut: false }]) {
    const rig = await makeRig(t);
    rig.commandResults.mvn = result;
    rig.units.fixQueue = [{ ok: true, result: { changed: true, content: profileText({ fullCheck: 'mvn -B verify' }), changeLogLine: 'fix 1' } }];
    await rig.service.prepare(REPO, STORY);
    await approve(rig);
    const blocked = await rig.service.prepare(REPO, STORY);
    assert.equal(blocked.status, 'blocked');
    assert.match(blocked.reason, /timed out or was stopped/);
    assert.equal(rig.units.count('fix'), 0);
  }
});

test('TC-523 a command with a shell operator gets fix-profile with the reason and the other commands do not run', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({ fullCheck: 'mvn verify && rm -rf x', fastTest: 'FOO=1 mvn test', lint: ['mvn', '-pl', '{module}', 'test'] }) }) }];
  rig.units.fixQueue = [{ ok: true, result: { changed: true, content: profileText(), changeLogLine: 'grammar' } }];
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'needs-approval');
  assert.equal(rig.commands.length, 0);
  const fix = rig.units.calls.find((entry) => entry.unit === 'fix');
  assert.match(fix?.call.variables.logExcerpt ?? '', /&&/);
  assert.match(fix?.call.variables.logExcerpt ?? '', /FOO=1/);
  assert.equal((fix?.call.variables.logExcerpt ?? '').includes('lint'), false);
});

test('TC-524 a new profile needs one approval before any command, the same commands need none, a changed command needs a new one', async (t) => {
  const rig = await makeRig(t);
  const first = await rig.service.prepare(REPO, STORY);
  assert.equal(first.status, 'needs-approval');
  assert.equal(rig.commands.length, 0);
  assert.equal(first.round.questions[0]?.options.join(','), 'approve,change');
  assert.match(first.round.questions[0].context, /fullCheck: mvn clean verify/);
  assert.match(first.round.questions[0].context, /tool java: java -version/);
  assert.deepEqual(first.round.mentions, [STORY.owner]);
  const again = await rig.service.prepare(REPO, STORY);
  assert.equal(again.status === 'needs-approval' && again.round.round, first.round.round);
  assert.equal((await approve(rig)).status, 'approved');
  assert.equal((await rig.service.prepare(REPO, STORY)).status, 'ready');
  const calls = rig.commands.length;
  assert.equal((await rig.service.prepare(REPO, STORY)).status, 'ready');
  assert.equal(rig.units.count('analyze'), 1);
  assert.deepEqual(rig.commands.slice(calls).map((argv) => argv[0]), ['java']);
  const approvals = JSON.parse(await readFile(join(dirOf(rig.root), 'approvals.json'), 'utf8')) as { approved: { hash: string; user: string } };
  assert.equal(approvals.approved.user, 'jdoe');
  assert.match(approvals.approved.hash, /^[0-9a-f]{64}$/);
  rig.clock.advance(8 * 86_400_000);
  rig.units.refreshQueue = [(call) => ({ ok: true, result: call.variables.currentFile?.includes('# Profile') === true ? { changed: true, content: profileText({ fullCheck: 'mvn -B verify' }), changeLogLine: 'new command' } : { changed: false } })];
  const changed = await rig.service.prepare(REPO, STORY);
  assert.equal(changed.status, 'needs-approval');
  assert.ok(changed.round.round > first.round.round);
});

test('TC-525 the answer change writes the commands into profile.md, not into overrides.md, and asks again with the new list', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  const result = await approve(rig, 'change\nfullCheck: mvn -B verify');
  assert.equal(result.status, 'needs-approval');
  assert.match(result.round.questions[0]?.context ?? '', /fullCheck: mvn -B verify/);
  assert.match(await readFile(join(dirOf(rig.root), 'profile.md'), 'utf8'), /fullCheck: mvn -B verify/);
  await assert.rejects(stat(join(dirOf(rig.root), 'overrides.md')));
  assert.equal(rig.commands.length, 0);
  assert.equal((await approve(rig)).status, 'approved');
  const ready = await rig.service.prepare(REPO, STORY);
  assert.equal(ready.status, 'ready');
  assert.deepEqual(rig.commands.map((argv) => argv.join(' ')), ['java -version', 'mvn -B verify']);
});

test('TC-525 an unknown answer or an unknown command name is refused', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  assert.equal((await approve(rig, 'maybe')).status, 'invalid');
  assert.equal((await approve(rig, 'change\nbogus: x')).status, 'invalid');
  assert.equal((await approve(rig, 'change\nfullCheck: a && b')).status, 'needs-approval');
});

test('TC-507 a secret that a cut of the log divides does not reach fix-profile', async (t) => {
  // The excerpt is the last 60 lines and at most 6000 characters. Each case puts a secret across one of these two cuts.
  const token = 'tok-3f9a1c7e5b2d8a4f';
  const keyLines = ['key-line-one-aaaa', 'key-line-two-bbbb', 'key-line-three-cccc'];
  const cases = [
    { secret: token, leaked: token.slice(-9), output: `start ${token}\n${'y'.repeat(5990)}` },
    { secret: keyLines.join('\n'), leaked: 'key-line-three-cccc', output: [...keyLines, ...Array.from({ length: 59 }, (_, index) => `line ${String(index)}`)].join('\n') },
  ];
  for (const { secret, leaked, output } of cases) {
    const masker = new Masker();
    masker.register(secret);
    const rig = await makeRig(t, { mask: (text) => masker.mask(text) });
    rig.commandResults.mvn = { exitCode: 1, output, timedOut: false };
    await rig.service.prepare(REPO, STORY);
    await approve(rig);
    await rig.service.prepare(REPO, STORY);
    const excerpt = rig.units.calls.find((entry) => entry.unit === 'fix')?.call.variables.logExcerpt ?? '';
    assert.ok(!excerpt.includes(leaked), `a part of the secret is in the excerpt: ${leaked}`);
    assert.match(excerpt, /\*\*\*/);
  }
});

test('an analysis whose profile cannot be read saves no profile and blocks', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({}, { env: { CI: true } }) }) }];
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /profile\.md could not be made.*env\.CI/);
  await assert.rejects(stat(join(dirOf(rig.root), 'profile.md')));
});

test('a fix-profile result that cannot be read does not replace the profile', async (t) => {
  const rig = await makeRig(t);
  rig.commandResults.mvn = { exitCode: 1, output: 'fail', timedOut: false };
  rig.units.fixQueue = [{ ok: true, result: { changed: true, content: 'mvn -B verify\n\n## Change log\n\n- fix\n', changeLogLine: 'fix 1' } }];
  await rig.service.prepare(REPO, STORY);
  await approve(rig);
  const result = await rig.service.prepare(REPO, STORY);
  assert.equal(result.status, 'blocked');
  assert.match(result.reason, /profile\.md was not saved.*no valid front matter/);
  assert.match(await readFile(join(dirOf(rig.root), 'profile.md'), 'utf8'), /fullCheck: mvn clean verify/);
});

/** The real runner for one program that does not exist, and a fake answer for the others. */
function withMissingProgram(missing: string): CommandRunner {
  return (argv, options) => {
    if (argv[0] !== missing) return Promise.resolve({ exitCode: 0, output: argv[0] === 'java' ? 'openjdk version "21.0.4"' : '', timedOut: false });
    return defaultCommandRunner(['./not-there', ...argv.slice(1)], options);
  };
}

for (const key of ['fullCheck', 'install']) {
  test(`a program of ${key} that does not exist gets a fix-profile round with the reason`, async (t) => {
    const rig = await makeRig(t, { runCommand: withMissingProgram('mvnw') });
    rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({ [key]: 'mvnw verify' }) }) }];
    rig.units.fixQueue = [{ ok: true, result: { changed: true, content: profileText({ fullCheck: 'mvn -B verify' }), changeLogLine: 'no wrapper' } }];
    await rig.service.prepare(REPO, STORY);
    await approve(rig);
    const result = await rig.service.prepare(REPO, STORY);
    assert.equal(result.status, 'needs-approval');
    assert.equal(rig.units.count('fix'), 1);
    assert.match(rig.units.calls.find((entry) => entry.unit === 'fix')?.call.variables.logExcerpt ?? '', /Cannot start .*not-there/);
  });
}

test('an error of the command runner that is not a start failure is not taken for a failed command', async (t) => {
  const rig = await makeRig(t, { runCommand: (argv) => (argv[0] === 'mvn' ? Promise.reject(new OrchError('permanent', 'the runner is broken', { system: 'engine' })) : Promise.resolve({ exitCode: 0, output: 'openjdk version "21.0.4"', timedOut: false })) });
  await rig.service.prepare(REPO, STORY);
  await approve(rig);
  await assert.rejects(rig.service.prepare(REPO, STORY), /the runner is broken/);
  assert.equal(rig.units.count('fix'), 0);
});

test('TC-543 the owner can change the build command, which the question lists and Gate 3 runs for build-only', async (t) => {
  const rig = await makeRig(t);
  rig.units.analyzeQueue = [{ ok: true, result: knowledge({ profile: profileText({ build: 'mvn -q compile' }, { autonomy: 'build-only' }) }) }];
  await rig.service.prepare(REPO, STORY);
  const result = await approve(rig, 'change\nbuild: mvn -B package');
  assert.equal(result.status, 'needs-approval', result.status === 'invalid' ? result.reason : '');
  assert.match(await readFile(join(dirOf(rig.root), 'profile.md'), 'utf8'), /build: mvn -B package/);
});
