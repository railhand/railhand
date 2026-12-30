import assert from 'node:assert/strict';
import { SIGNAL_KINDS, STORY_KINDS, type IssueTracker } from '@railhand/core-api';
import { buildQuestionRound, buildSubTaskInput } from '../builders.ts';
import { expectOrchError, registerContract, type ContractCase, type Factory } from './shared.ts';

/** Takes the first pending start request of a fresh tracker and returns the key of the new story. */
async function openStory(tracker: IssueTracker): Promise<string> {
  const first = (await tracker.findStarts())[0];
  assert.ok(first, 'A fresh adapter must have at least one pending start request, so the contract can open a story');
  const key = await tracker.acceptStart(first);
  assert.ok(key.length > 0, 'acceptStart must return a key');
  return key;
}

const MARKER = 'railhand:contract:message-1';

function readCases(): ContractCase<IssueTracker>[] {
  return [
    {
      name: 'findStarts returns valid start requests',
      async run(tracker) {
        const starts = await tracker.findStarts();
        assert.ok(starts.length > 0, 'a fresh adapter must have at least one start request');
        for (const start of starts) {
          assert.ok(start.ref.length > 0 && start.title.length > 0 && start.owner.length > 0);
          assert.ok(STORY_KINDS.includes(start.kind));
          assert.ok(Number.isInteger(start.priority) && start.priority >= 1 && start.priority <= 5);
        }
      },
    },
    {
      name: 'acceptStart returns a key and readIssue shows the story',
      async run(tracker) {
        const key = await openStory(tracker);
        const issue = await tracker.readIssue(key);
        assert.equal(issue.key, key);
        assert.equal(typeof issue.title, 'string');
        assert.equal(typeof issue.text, 'string');
        assert.ok(Number.isInteger(issue.priority) && issue.priority >= 1 && issue.priority <= 5);
        assert.ok(STORY_KINDS.includes(issue.kind));
        for (const list of [issue.comments, issue.links, issue.attachments, issue.labels]) assert.ok(Array.isArray(list));
        assert.equal(typeof issue.isFinal, 'boolean');
        assert.ok(!Number.isNaN(Date.parse(issue.updated)), 'updated must be a time');
      },
    },
    {
      name: 'listChanged without a date includes the accepted story',
      async run(tracker) {
        const key = await openStory(tracker);
        assert.ok((await tracker.listChanged(undefined)).includes(key));
      },
    },
  ];
}

function writeCases(): ContractCase<IssueTracker>[] {
  return [
    {
      name: 'postMessage with the same marker twice gives one message',
      async run(tracker) {
        const key = await openStory(tracker);
        const text = 'Contract message: the first text';
        const first = await tracker.postMessage(key, { marker: MARKER, body: text });
        const second = await tracker.postMessage(key, { marker: MARKER, body: text });
        assert.equal(second.id, first.id, 'the same marker must give the same message ID');
        const issue = await tracker.readIssue(key);
        assert.equal(issue.comments.filter((comment) => comment.body.includes(text)).length, 1, 'the message must exist once');
        const other = await tracker.postMessage(key, { marker: `${MARKER}-other`, body: 'Contract message: another text' });
        assert.notEqual(other.id, first.id, 'another marker must make another message');
      },
    },
    {
      name: 'postQuestions can run twice for one round and no answer exists before a person answers',
      async run(tracker) {
        const key = await openStory(tracker);
        await tracker.postQuestions(key, buildQuestionRound(1));
        const posted = (await tracker.readIssue(key)).comments.length;
        // The engine repeats a write after a stopped process, so the second call must change nothing.
        await tracker.postQuestions(key, buildQuestionRound(1));
        assert.equal((await tracker.readIssue(key)).comments.length, posted, 'the second postQuestions of a round must not add a comment');
        assert.equal(await tracker.readAnswers(key, 1), undefined);
      },
    },
    {
      name: 'upsertSubTask twice gives one sub-task',
      async run(tracker) {
        const key = await openStory(tracker);
        const first = await tracker.upsertSubTask(key, buildSubTaskInput(1));
        const second = await tracker.upsertSubTask(key, buildSubTaskInput(1));
        assert.equal(first.created, true);
        assert.equal(second.created, false, 'the second call must find the sub-task');
        assert.equal(second.key, first.key, 'the same story key and part number must give one sub-task');
        const other = await tracker.upsertSubTask(key, buildSubTaskInput(2));
        assert.notEqual(other.key, first.key, 'another part number must give another sub-task');
      },
    },
    {
      name: 'setBlockedBy and closeSubTask can run twice',
      async run(tracker) {
        const key = await openStory(tracker);
        const first = await tracker.upsertSubTask(key, buildSubTaskInput(1));
        const second = await tracker.upsertSubTask(key, buildSubTaskInput(2, { dependsOn: [1] }));
        await tracker.setBlockedBy(second.key, [first.key]);
        const linked = (await tracker.readIssue(second.key)).links.length;
        await tracker.setBlockedBy(second.key, [first.key]);
        assert.equal((await tracker.readIssue(second.key)).links.length, linked, 'the second setBlockedBy must not add a link');
        await tracker.closeSubTask(first.key);
        await tracker.closeSubTask(first.key);
        assert.equal((await tracker.readIssue(first.key)).isFinal, true, 'a closed sub-task must have a final status');
      },
    },
  ];
}

function statusCases(): ContractCase<IssueTracker>[] {
  return [
    {
      name: 'setStatus returns the expected status and readSignals returns valid signals',
      async run(tracker) {
        const key = await openStory(tracker);
        const expected = await tracker.setStatus(key, 'SPEC_DRAFTING');
        assert.equal(typeof expected.status, 'string');
        for (const signal of await tracker.readSignals(key, expected)) assert.ok(SIGNAL_KINDS.includes(signal.kind));
      },
    },
    {
      name: 'attach with the same name replaces the file',
      async run(tracker) {
        const key = await openStory(tracker);
        await tracker.attach(key, [{ name: 'plan.txt', content: 'one' }]);
        await tracker.attach(key, [{ name: 'plan.txt', content: 'two' }]);
        const files = (await tracker.readIssue(key)).attachments.filter((file) => file.name === 'plan.txt');
        assert.equal(files.length, 1, 'one name must be stored once');
        assert.equal(new TextDecoder().decode(await files[0]?.read()), 'two');
      },
    },
    {
      name: 'findUserByEmail gives undefined for an unknown email',
      async run(tracker) {
        assert.equal(await tracker.findUserByEmail('nobody-at-all@yourcompany.example'), undefined);
      },
    },
    {
      name: 'errors are OrchError with a valid kind',
      async run(tracker) {
        await expectOrchError(() => tracker.readIssue('NOPE-0000'));
        await expectOrchError(() => tracker.setStatus('NOPE-0000', 'DONE'));
      },
    },
  ];
}

/** The checks of the `IssueTracker` contract (FR-901). A fresh adapter must have at least one start request. */
export function issueTrackerContractCases(): ContractCase<IssueTracker>[] {
  return [...readCases(), ...writeCases(), ...statusCases()];
}

/** Registers the `IssueTracker` contract tests. The factory must give a fresh adapter with a pending start request. */
export function describeIssueTrackerContract(name: string, factory: Factory<IssueTracker>): void {
  registerContract(name, factory, issueTrackerContractCases());
}
