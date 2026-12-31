import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { StoryRecord } from '@railhand/core-api';
import { buildPartRecord, buildStartRequest, tempDir } from '@railhand/core-testkit';
import { QUEUED_MESSAGE } from '../../src/work/requests.ts';
import { ensureWorkDir } from '../../src/work/layout.ts';
import { acquireLock } from '../../src/work/lock.ts';
import { question, readyRecord, review } from '../builders.ts';
import { makeCli } from './helpers.ts';
import type { CliHarness } from './helpers.ts';

const exists = (path: string): Promise<boolean> => stat(path).then(() => true, () => false);

async function until(condition: () => Promise<boolean>): Promise<void> {
  for (let turn = 0; turn < 3000 && !(await condition()); turn += 1) await delay(5);
  assert.ok(await condition(), 'the condition did not become true');
}

async function addStory(cli: CliHarness, record: StoryRecord): Promise<void> {
  await cli.tracker.acceptStart(buildStartRequest({ key: record.key, owner: record.owner }));
  await cli.state.save(record);
}

async function holdLock(cli: CliHarness, pid: number): Promise<void> {
  await ensureWorkDir(cli.workDir);
  const lock = await acquireLock(cli.workDir, pid, cli.clock, () => false);
  assert.ok('heartbeat' in lock);
}

const ALIVE = { isAlive: () => true };

test('TC-805 with a lock that a live process holds, resume only writes a request file and exits 0', async (t) => {
  const cli = await makeCli(t);
  await holdLock(cli, 424242);
  await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0001' }));
  const { code, io } = await cli.run(['resume', 'TASK-0001'], ALIVE);
  assert.equal(code, 0);
  assert.deepEqual(io.lines, [QUEUED_MESSAGE]);
  const files = (await readdir(cli.paths.requestsDir)).filter((name) => name.endsWith('.json'));
  assert.equal(files.length, 1);
  const request = JSON.parse(await readFile(`${cli.paths.requestsDir}/${files[0] ?? ''}`, 'utf8')) as { command: string; args: string[]; user: string };
  assert.deepEqual([request.command, request.args, request.user], ['resume', ['TASK-0001'], 'jdoe']);
  assert.equal((await cli.state.load('TASK-0001'))?.state, 'ANALYZING');
  for (const command of [['check'], ['cancel', 'TASK-0001'], ['knowledge', 'refresh', 'repo-a'], ['knowledge', 'clear', 'repo-a']]) {
    assert.equal((await cli.run(command, ALIVE)).io.lines[0], QUEUED_MESSAGE, command.join(' '));
  }
});

test('TC-805 a queued start of a relative file holds the absolute path', async (t) => {
  const cli = await makeCli(t);
  await holdLock(cli, 424242);
  const folder = await tempDir(t);
  await writeFile(join(folder, 'story.md'), 'A story\n');
  const before = process.cwd();
  process.chdir(folder);
  let expected: string;
  try {
    expected = join(process.cwd(), 'story.md');
    assert.equal((await cli.run(['start', 'story.md'], ALIVE)).code, 0);
    assert.equal((await cli.run(['start', 'TASK-0001'], ALIVE)).code, 0);
  } finally {
    // The temp folder cannot be removed on Windows while it is the current folder.
    process.chdir(before);
  }
  const names = (await readdir(cli.paths.requestsDir)).filter((name) => name.endsWith('.json'));
  const requests = await Promise.all(names.map(async (name) => JSON.parse(await readFile(join(cli.paths.requestsDir, name), 'utf8')) as { args: string[] }));
  assert.deepEqual(requests.map((request) => request.args[0]).sort(), [expected, 'TASK-0001'].sort());
});

test('TC-806 lead status and the other read commands run while a live process holds the lock and leave it alone', async (t) => {
  const cli = await makeCli(t);
  await holdLock(cli, 424242);
  const before = await readFile(cli.paths.lockFile, 'utf8');
  const lead = await cli.run(['lead', 'status'], ALIVE);
  assert.equal(lead.code, 0);
  assert.match(lead.io.lines.join('\n'), /Running units:/);
  assert.equal((await cli.run(['knowledge', 'show'], ALIVE)).code, 0);
  const practices = await cli.run(['best-practices', 'status'], ALIVE);
  assert.equal(practices.code, 0);
  assert.match(practices.io.lines.join('\n'), /No repository has knowledge yet/);
  assert.equal(await readFile(cli.paths.lockFile, 'utf8'), before);
});

test('a command without its argument gives exit code 2 and writes no request', async (t) => {
  const cli = await makeCli(t);
  await holdLock(cli, 424242);
  for (const command of [['resume'], ['cancel'], ['start'], ['review'], ['knowledge', 'refresh'], ['check', 'extra']]) {
    const result = await cli.run(command, ALIVE);
    assert.equal(result.code, 2, command.join(' '));
    assert.match(result.io.errors.join('\n'), /^Usage: railhand /);
  }
  assert.deepEqual((await readdir(cli.paths.requestsDir).catch(() => [])).filter((name) => name.endsWith('.json')), []);
});

test('without a running process cancel takes the lock, acts, releases it and the story is cancelled', async (t) => {
  const cli = await makeCli(t);
  await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0001' }));
  const { code, io } = await cli.run(['cancel', 'TASK-0001']);
  assert.equal(code, 0);
  assert.match(io.lines.join('\n'), /cancel of TASK-0001 saved/);
  assert.equal((await cli.state.load('TASK-0001'))?.state, 'CANCELLED');
  assert.equal(await exists(cli.paths.lockFile), false);
  const unknown = await cli.run(['resume', 'NOPE-1']);
  assert.equal(unknown.code, 2);
  assert.match(unknown.io.errors.join('\n'), /not the key of a story/);
  assert.equal(await exists(cli.paths.lockFile), false);
});

test('without a running process check polls, and start, review and knowledge refresh report their usage errors with code 2', async (t) => {
  const cli = await makeCli(t);
  const check = await cli.run(['check']);
  assert.equal(check.code, 0);
  assert.match(check.io.lines.join('\n'), /run-once done/);
  assert.equal(cli.tracker.calls.of('findStarts').length, 1);
  const start = await cli.run(['start', 'NOPE-9']);
  assert.equal(start.code, 2);
  assert.match(start.io.errors.join('\n'), /is not a story file/);
  const review = await cli.run(['review', 'https://github.yourcompany.example/o/r/pull/1']);
  assert.equal(review.code, 2);
  assert.match(review.io.errors.join('\n'), /cannot make a review request/);
  assert.equal((await cli.run(['knowledge', 'refresh', 'unknown-repo'])).code, 2);
  assert.equal((await cli.run(['best-practices', 'update', 'java'])).code, 2);
});

test('a start of a known issue key is accepted by one tick', async (t) => {
  const cli = await makeCli(t);
  await cli.tracker.acceptStart(buildStartRequest({ key: 'TASK-0007', owner: 'jdoe' }));
  const issue = { key: 'TASK-0007' };
  cli.knowledge.queuePrepare({ status: 'ready', versions: {} });
  cli.units.queue('analyze-requirements', review({ questions: [question('Q1')] }));
  const { code, io } = await cli.run(['start', issue.key]);
  assert.equal(code, 0);
  assert.match(io.lines.join('\n'), new RegExp(`Start of ${issue.key} saved`));
  assert.ok((await cli.state.load(issue.key)) !== undefined);
});

test('TC-803 serve stops with exit code 1 and the PID when a live process holds the lock', async (t) => {
  const cli = await makeCli(t);
  await holdLock(cli, 424242);
  const { code, io } = await cli.run(['serve'], ALIVE);
  assert.equal(code, 1);
  assert.match(io.errors.join('\n'), /PID 424242/);
  assert.equal((await cli.run(['run-once'], ALIVE)).code, 1);
});

test('serve with --dry-run is a usage error', async (t) => {
  const cli = await makeCli(t);
  assert.equal((await cli.run(['serve', '--dry-run'])).code, 2);
});

test('TC-821 serve writes the heartbeat, records the crash of a stale lock, and SIGTERM ends it with code 0 and no lock', async (t) => {
  const cli = await makeCli(t);
  await holdLock(cli, 999_999);
  const done = cli.run(['serve'], { isAlive: (pid) => pid === process.pid });
  await until(() => exists(cli.paths.heartbeatFile));
  assert.equal(await exists(cli.paths.lockFile), true);
  cli.proc.emit('SIGTERM');
  const { code } = await done;
  assert.equal(code, 0);
  assert.equal(await exists(cli.paths.lockFile), false);
  assert.match(await readFile(cli.paths.processLog, 'utf8'), /process crash/);
});

test('TC-821 SIGINT ends serve with exit code 130', async (t) => {
  const cli = await makeCli(t);
  const done = cli.run(['serve']);
  await until(() => exists(cli.paths.heartbeatFile));
  cli.proc.emit('SIGINT');
  assert.equal((await done).code, 130);
});

test('TC-821 serve calls exit after the 20 s limit when a unit ignores the stop', async (t) => {
  const cli = await makeCli(t);
  await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0001' }));
  cli.knowledge.queuePrepare({ status: 'ready', versions: {} });
  let running = false;
  cli.services.units = { run: () => new Promise<never>(() => { running = true; }) };
  let code: number | undefined;
  void cli.run(['serve']).then((result) => { code = result.code; });
  // The unit runs and the first tick is over: `serve` sleeps until the next poll.
  await until(() => Promise.resolve(running && cli.clock.pendingSleeps() === 1));
  cli.proc.emit('SIGTERM');
  await until(() => Promise.resolve(cli.clock.pendingSleeps() === 1));
  cli.clock.advance(20_000);
  await until(() => Promise.resolve(code !== undefined));
  assert.equal(code, 0);
  assert.deepEqual(cli.proc.exitCodes, [0], 'the process ends, because the unit keeps Node.js alive');
  assert.equal(await exists(cli.paths.lockFile), false);
});

test('TC-221 a failed module check stops serve with exit code 2 and run-once still runs', async (t) => {
  const cli = await makeCli(t, { withBadCheck: true });
  const serve = await cli.run(['serve']);
  assert.equal(serve.code, 2);
  assert.match(serve.io.errors.join('\n'), /Module badmod: no access/);
  assert.equal(await exists(cli.paths.lockFile), false);
  assert.equal((await cli.run(['run-once'])).code, 0);
});

test('TC-220 a start problem of the config stops serve and run-once with exit code 2', async (t) => {
  const cli = await makeCli(t, { allowed: ['other'] });
  const { code, io } = await cli.run(['run-once']);
  assert.equal(code, 2);
  assert.match(io.errors.join('\n'), /Start problem: Module markdown is not in modules\.allowed/);
});

test('TC-826 run-once through the CLI accepts the start, runs both stories, saves the state and exits 0', async (t) => {
  const cli = await makeCli(t);
  await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0001' }));
  await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0002' }));
  cli.tracker.addStart(buildStartRequest({ ref: 'inbox/story-3.md', title: 'A new story from a file' }));
  for (let index = 0; index < 3; index += 1) {
    cli.knowledge.queuePrepare({ status: 'ready', versions: {} });
    cli.units.queue('analyze-requirements', review({ questions: [question('Q1')] }));
  }
  const { code, io } = await cli.run(['run-once']);
  assert.equal(code, 0);
  const active = await cli.state.listActive();
  assert.equal(active.length, 3);
  for (const key of active) assert.equal((await cli.state.load(key))?.state, 'NEEDS_REFINEMENT', key);
  assert.match(io.lines.join('\n'), /run-once done/);
  assert.equal(await exists(cli.paths.lockFile), false);
});

test('run-once --issue handles one story, and --dry-run prints JSON lines without a lock', async (t) => {
  const cli = await makeCli(t);
  await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0001' }));
  await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0002' }));
  const before = [cli.state, cli.tracker, cli.docs].map((fake) => fake.calls.calls.length);
  const dry = await cli.run(['run-once', '--dry-run', '--issue', 'TASK-0002']);
  assert.equal(dry.code, 0);
  const json = dry.io.lines.filter((line) => line.startsWith('{') && line.includes('"kind"'));
  assert.ok(json.length > 0);
  assert.equal(cli.units.calls.of('run').length, 0);
  assert.equal(await exists(cli.paths.lockFile), false);
  const writes = [cli.state, cli.tracker, cli.docs].flatMap((fake, index) => fake.calls.methods.slice(before[index])).filter((method) => /^(save|acceptStart|setStatus|publish)/.test(method));
  assert.deepEqual(writes, [], 'a dry run writes nothing to the state, the tracker or the docs');
  cli.knowledge.queuePrepare({ status: 'ready', versions: {} });
  cli.units.queue('analyze-requirements', review({ questions: [question('Q1')] }));
  assert.equal((await cli.run(['run-once', '--issue', 'TASK-0002'])).code, 0);
  assert.equal((await cli.state.load('TASK-0002'))?.state, 'NEEDS_REFINEMENT');
  assert.equal((await cli.state.load('TASK-0001'))?.state, 'ANALYZING');
});

test('TC-875 resume and cancel with --issue run only that story, so the folder of no other story is needed', async (t) => {
  for (const command of ['resume', 'cancel']) {
    const cli = await makeCli(t);
    await addStory(cli, readyRecord('BLOCKED', { key: 'TASK-0001', stateBefore: 'ANALYZING' }));
    // This story has a unit that is ready. A pass without a limit would run it.
    await addStory(cli, readyRecord('ANALYZING', { key: 'TASK-0002' }));
    cli.knowledge.queuePrepare({ status: 'ready', versions: {} });
    cli.units.queue('analyze-requirements', review({ questions: [question('Q1')] }));
    assert.equal((await cli.run([command, 'TASK-0001', '--issue', 'TASK-0001'])).code, 0, command);
    assert.notEqual((await cli.state.load('TASK-0001'))?.state, 'BLOCKED', command);
    assert.equal((await cli.state.load('TASK-0002'))?.state, 'ANALYZING', command);
  }
});

test('TC-875 resume with --issue refuses a key that is not this story, so the signal is not lost without a message', async (t) => {
  const cli = await makeCli(t);
  const part = buildPartRecord({ number: 1, state: 'BLOCKED', stateBefore: 'CODING', subTaskKey: 'TASK-0001-01' });
  await addStory(cli, readyRecord('IMPLEMENTING', { key: 'TASK-0001', parts: [part] }));
  const { code, io } = await cli.run(['resume', 'TASK-0001-01', '--issue', 'TASK-0001-01']);
  assert.equal(code, 2);
  assert.match(io.errors.join('\n'), /TASK-0001-01 belongs to the story TASK-0001/);
  assert.equal((await cli.state.load('TASK-0001'))?.parts[0]?.state, 'BLOCKED');
});
