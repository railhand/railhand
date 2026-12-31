import assert from 'node:assert/strict';
import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { expectOrchError, tempDir } from '@railhand/core-testkit';
import { parseDocument, setFrontMatterValue } from '../src/front-matter.ts';
import { brokenFiles } from '../src/person-files.ts';
import { at, makeFixture, put, read, storyText } from './helpers.ts';
import type { Runtime } from '../src/runtime.ts';

/** What a tick of the engine does with the tracker: it searches the starts, then it polls the changes. */
async function poll(runtime: Runtime) {
  const starts = await runtime.tracker.findStarts();
  await runtime.tracker.listChanged(undefined);
  return starts;
}

test('TC-1102 the next key is one more than the highest key in stories and archive', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await mkdir(join(dir, 'stories/TASK-0007'), { recursive: true });
  await mkdir(join(dir, 'archive/TASK-0009'), { recursive: true });
  await put(dir, 'inbox/my-story.md', storyText({ priority: 'high' }));
  const starts = await runtime.tracker.findStarts();
  assert.equal(starts.length, 1);
  assert.equal(at(starts).title, 'Add discount endpoint');
  assert.equal(at(starts).priority, 2);
  assert.equal(at(starts).owner, 'jdoe');
  assert.deepEqual(await readdir(join(dir, 'inbox')), ['my-story.md']);
  const key = await runtime.tracker.acceptStart(at(starts));
  assert.equal(key, 'TASK-0010');
  assert.deepEqual(await readdir(join(dir, 'inbox')), []);
  const story = await read(dir, 'stories/TASK-0010/story.md');
  assert.match(story, /^key: TASK-0010$/m);
  assert.match(story, /## Goal/);
});

test('TC-1102 a folder with another letter case of the prefix counts for the next key', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await mkdir(join(dir, 'stories/task-0001'), { recursive: true });
  // Checked first, because a wrong number makes acceptStart loop for ever on a disk that ignores the letter case.
  assert.equal(await runtime.env.layout.nextNumber('TASK'), 2);
  await put(dir, 'inbox/a.md', storyText());
  assert.equal(await runtime.tracker.acceptStart(at(await runtime.tracker.findStarts())), 'TASK-0002');
});

test('TC-1102 two starts get two different keys', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await put(dir, 'inbox/a.md', storyText({ title: 'A' }));
  await put(dir, 'inbox/b.md', storyText({ title: 'B' }));
  const starts = await runtime.tracker.findStarts();
  const keys = await Promise.all(starts.map((start) => runtime.tracker.acceptStart(start)));
  assert.deepEqual([...keys].sort(), ['TASK-0001', 'TASK-0002']);
});

test('TC-1102 acceptStart refuses a file outside the inbox', async (t) => {
  const { runtime } = await makeFixture(t);
  const other = await tempDir(t);
  await writeFile(join(other, 'x.md'), storyText());
  await expectOrchError(() => runtime.tracker.acceptStart({ ref: join(other, 'x.md'), title: 'x', kind: 'feature', owner: 'a', priority: 3 }));
});

test('TC-1103 a draft is ignored and an invalid file stays with a reason in ATTENTION.md', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await put(dir, 'inbox/draft.md', storyText({ status: 'draft' }));
  await put(dir, 'inbox/epic.md', storyText({ type: 'epic' }));
  await put(dir, 'inbox/ok.md', storyText({ title: 'Fine' }));
  const starts = await poll(runtime);
  assert.deepEqual(starts.map((start) => start.title), ['Fine']);
  assert.deepEqual((await readdir(join(dir, 'inbox'))).sort(), ['draft.md', 'epic.md', 'ok.md']);
  const attention = await read(dir, 'ATTENTION.md');
  assert.match(attention, /inbox\/epic\.md/);
  assert.match(attention, /type must be feature, bug, review or pr-fix/);
  assert.doesNotMatch(attention, /draft\.md/);
  assert.ok((runtime.env.ctx as unknown as { logs: { level: string }[] }).logs.some((entry) => entry.level === 'warn'));
  await put(dir, 'inbox/epic.md', storyText({ type: 'bug' }));
  assert.equal((await poll(runtime)).length, 2);
  assert.match(await read(dir, 'ATTENTION.md'), /Nothing waits for you now/);
});

test('TC-1103 an inbox entry that cannot be read does not stop the poll of the stories', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await put(dir, 'inbox/ok.md', storyText());
  const [start] = await runtime.tracker.findStarts();
  const key = await runtime.tracker.acceptStart(at(start === undefined ? [] : [start]));
  await mkdir(join(dir, 'inbox/folder.md'));
  await assert.rejects(runtime.tracker.findStarts(), { code: 'EISDIR' });
  assert.deepEqual(await runtime.tracker.listChanged(undefined), [key]);
});

test('TC-1103 a draft with a wrong or missing field is ignored, also by the check of doctor', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await put(dir, 'inbox/no-title.md', '---\nstatus: draft\n---\nNot ready yet.\n');
  await put(dir, 'inbox/no-url.md', storyText({ status: 'draft', type: 'review' }));
  assert.deepEqual(await poll(runtime), []);
  assert.deepEqual(runtime.env.attention.problems, []);
  assert.deepEqual(await brokenFiles(runtime.env, ['no-title.md', 'no-url.md'], []), []);
});

test('TC-1103 a review story needs a pull request URL and a file without front matter is invalid', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await put(dir, 'inbox/r.md', storyText({ type: 'review' }));
  await put(dir, 'inbox/plain.md', '# Just text\n');
  await put(dir, 'inbox/notes.txt', 'ignored');
  assert.deepEqual(await poll(runtime), []);
  const attention = await read(dir, 'ATTENTION.md');
  assert.match(attention, /needs the URL of the pull request/);
  assert.match(attention, /no front matter/);
});

test('TC-1103 a pr-fix story needs a pull request URL in the front matter or in the text', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await put(dir, 'inbox/none.md', storyText({ type: 'pr-fix' }, 'Look at all comments of the pull request and fix the code.\n'));
  await put(dir, 'inbox/issue.md', storyText({ type: 'pr-fix', title: 'Wrong URL' }, 'See https://github.com/o/r/issues/5 please.\n'));
  assert.deepEqual(await poll(runtime), []);
  const attention = await read(dir, 'ATTENTION.md');
  assert.match(attention, /inbox\/none\.md/);
  assert.match(attention, /inbox\/issue\.md/);
  assert.match(attention, /type pr-fix needs the URL of the pull request/);
});

test('TC-1104 start copies a file to the inbox with status ready', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  const source = await tempDir(t);
  await writeFile(join(source, 'idea.md'), storyText({ status: 'draft' }));
  const path = await runtime.tracker.startFromFile(join(source, 'idea.md'));
  assert.equal(path, join(dir, 'inbox/idea.md'));
  assert.match(await read(dir, 'inbox/idea.md'), /^status: ready$/m);
  const again = await runtime.tracker.startFromFile(join(source, 'idea.md'));
  assert.equal(again, join(dir, 'inbox/idea-2.md'));
  await writeFile(join(source, 'plain.md'), '# My plain story\n\nText.\n');
  await runtime.tracker.startFromFile(join(source, 'plain.md'));
  const starts = await runtime.tracker.findStarts();
  assert.ok(starts.some((start) => start.title === 'My plain story'));
  await expectOrchError(() => runtime.tracker.startFromFile(join(source, 'missing.md')));
  await writeFile(join(source, 'bad.md'), storyText({ type: 'epic' }));
  await expectOrchError(() => runtime.tracker.startFromFile(join(source, 'bad.md')));
});

test('TC-1104 start of a file without the ending .md makes a .md inbox file that findStarts returns', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  const source = await tempDir(t);
  for (const [name, title] of [['story.txt', 'From text'], ['notes.markdown', 'From markdown'], ['plain', 'From plain']] as const) {
    await writeFile(join(source, name), storyText({ title }));
    await runtime.tracker.startFromFile(join(source, name));
  }
  assert.deepEqual((await readdir(join(dir, 'inbox'))).sort(), ['notes.md', 'plain.md', 'story.md']);
  assert.deepEqual((await runtime.tracker.findStarts()).map((start) => start.title).sort(), ['From markdown', 'From plain', 'From text']);
});

test('TC-1104 review makes an inbox file with type review and the pull request URL', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  const path = await runtime.tracker.startReview('https://github.com/o/r/pull/42');
  assert.equal(path, join(dir, 'inbox/review-o-r-pull-42.md'));
  const text = await read(dir, 'inbox/review-o-r-pull-42.md');
  assert.match(text, /^type: review/m);
  assert.match(text, /^status: ready/m);
  assert.match(text, /^pullRequest: https:\/\/github\.com\/o\/r\/pull\/42/m);
  const starts = await runtime.tracker.findStarts();
  assert.equal(at(starts).kind, 'review');
  assert.equal(at(starts).pullRequestUrl, 'https://github.com/o/r/pull/42');
  assert.equal(await runtime.tracker.startReview('https://github.com/o/r/pull/42'), path);
  await expectOrchError(() => runtime.tracker.startReview('not a url'));
  await expectOrchError(() => runtime.tracker.startReview('ftp://x/y'));
});

test('TC-1104 review of two pull requests with the same file name makes two inbox files', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  const urls = ['https://github.com/a-b/c/pull/1', 'https://github.com/a/b-c/pull/1', 'https://github.yourcompany.example/a-b/c/pull/1'];
  const paths = [];
  for (const url of urls) paths.push(await runtime.tracker.startReview(url));
  assert.deepEqual(paths, ['', '-2', '-3'].map((suffix) => join(dir, `inbox/review-a-b-c-pull-1${suffix}.md`)));
  assert.deepEqual((await runtime.tracker.findStarts()).map((start) => start.pullRequestUrl).sort(), [...urls].sort());
  // The same pull request gives its own file again, also with a last "/" or another letter case.
  assert.equal(await runtime.tracker.startReview('https://github.com/A/B-c/pull/1/'), paths[1]);
  assert.equal((await readdir(join(dir, 'inbox'))).length, 3);
});

test('TC-1114 a CRLF story is read and every written file uses LF', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  await put(dir, 'inbox/crlf.md', storyText({ priority: 'high' }, '## Goal\nDo it.\n', '\r\n'));
  const starts = await runtime.tracker.findStarts();
  assert.equal(at(starts).priority, 2);
  const key = await runtime.tracker.acceptStart(at(starts));
  const issue = await runtime.tracker.readIssue(key);
  assert.equal(issue.priority, 2);
  assert.equal(issue.text, '## Goal\nDo it.\n');
  await runtime.tracker.setStatus(key, 'ANALYZING');
  for (const rel of [`stories/${key}/story.md`, `stories/${key}/status.md`, 'BOARD.md', 'ATTENTION.md', 'README.md']) {
    assert.ok(!(await read(dir, rel)).includes('\r'), rel);
  }
});

test('TC-1114 a pr-fix story takes its pull request from the front matter, else from the first pull request URL of the text', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  const first = 'https://github.com/o/r/pull/7';
  await put(dir, 'inbox/front.md', storyText({ type: 'pr-fix', title: 'Front', pullRequest: first }, 'Fix the comments of https://github.com/o/r/pull/9.\n'));
  await put(dir, 'inbox/text.md', storyText({ type: 'pr-fix', title: 'Text' }, `Look at all comments of the pull request ${first}, and https://github.com/o/r/pull/9. Then fix the code.\n`));
  const starts = await runtime.tracker.findStarts();
  const byTitle = new Map(starts.map((start) => [start.title, start]));
  assert.deepEqual([byTitle.get('Front')?.kind, byTitle.get('Front')?.pullRequestUrl], ['pr-fix', first]);
  assert.deepEqual([byTitle.get('Text')?.kind, byTitle.get('Text')?.pullRequestUrl], ['pr-fix', first]);
  const key = await runtime.tracker.acceptStart(byTitle.get('Text') ?? at(starts));
  assert.match((await runtime.tracker.readIssue(key)).text, /Look at all comments/);
});

test('TC-1114 priority words map to 1 to 5 and the default is medium', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  const words = ['highest', 'high', 'medium', 'low', 'lowest'];
  for (const word of words) await put(dir, `inbox/${word}.md`, storyText({ priority: word, title: word }));
  await put(dir, 'inbox/none.md', storyText({ title: 'none' }).replace('title: none', 'title: none\nowner: bob'));
  const starts = await runtime.tracker.findStarts();
  const byTitle = new Map(starts.map((start) => [start.title, start]));
  assert.deepEqual(words.map((word) => byTitle.get(word)?.priority), [1, 2, 3, 4, 5]);
  assert.equal(byTitle.get('none')?.priority, 3);
  assert.equal(byTitle.get('none')?.owner, 'bob');
});

test('setFrontMatterValue keeps a real trailing comment and does not copy # from inside a quoted value', () => {
  const quoted = '---\ntitle: "Fix #123 bug"\nstatus: draft  # keep\n---\nBody\n';
  const updated = setFrontMatterValue(setFrontMatterValue(quoted, 'title', 'New title'), 'status', 'ready');
  assert.equal(updated, '---\ntitle: New title\nstatus: ready  # keep\n---\nBody\n');
  assert.equal(parseDocument(updated).data.title, 'New title');
  const singleQuoted = "---\ntitle: 'Fix #456 bug' # real comment\n---\nBody\n";
  assert.equal(setFrontMatterValue(singleQuoted, 'title', 'Other'), '---\ntitle: Other # real comment\n---\nBody\n');
});

test('TC-863 the module command start reads a file path with ~ from the home folder', async (t) => {
  const { runtime, dir } = await makeFixture(t);
  const { home } = runtime.env.ctx.paths;
  await mkdir(home, { recursive: true });
  await writeFile(join(home, 'home-story.md'), storyText({ status: 'draft' }));
  assert.equal(await runtime.tracker.startFromFile('~/home-story.md'), join(dir, 'inbox/home-story.md'));
});
