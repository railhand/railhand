# Fakes

This page shows how to use a fake adapter in a test. After it, you can set what a fake answers and read what the code under test did.

## When to use a fake

A fake is an adapter that keeps everything in memory. Use it when the code under test receives a port from outside. For example, a function takes a `Notifier` and sends a notice. The test gives it a `FakeNotifier` and then reads the notices.

Do not use a fake to test your own adapter. Run the [contract test](contract-tests.md) for that. A fake also does not replace the HTTP calls of your adapter. Use the [fake HTTP server](fake-http.md) for those.

Every fake passes the contract of its own port. So it behaves like a real adapter, and a test with a fake is a fair check of your code.

Figure: how a test uses a fake.

```mermaid
flowchart LR
  T[your test]:::module -->|1 set up| F[fake adapter]:::core
  T -->|2 run| U[code under test]:::module
  U -->|3 calls the port| F
  F -->|4 records| L[calls and helper lists]:::data
  T -->|5 read and assert| L
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the fake, green is your test and your code, and yellow is what the fake recorded.

## Use a fake in a test

This test checks a function that takes a `Notifier`. The function is your own code. The fake records each notice and can also fail on purpose:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Notifier } from '@railhand/core-api';
import { buildNotification, FakeNotifier } from '@railhand/core-testkit';

// Your own code under test. It takes a port from outside.
async function askQuestions(notifier: Notifier): Promise<void> {
  await notifier.notify(buildNotification({ kind: 'questions' }));
}

test('one notice is sent and a failure reaches the caller', async () => {
  const notifier = new FakeNotifier();
  await askQuestions(notifier);
  assert.equal(notifier.ofKind('questions').length, 1);
  assert.equal(notifier.calls.methods.length, 1);

  notifier.failWith = new Error('Slack is down');
  await assert.rejects(askQuestions(notifier), /Slack is down/);
});
```

The helper `buildNotification` makes a valid `Notification`. All builders take an `overrides` object, so you change only the field that matters.

## Play the person

A tracker is full of human actions. A person answers questions, adds a comment or approves a spec. `FakeIssueTracker` has helper methods for these actions, so the test plays the person:

```ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildStartRequest, fixedClock, FakeIssueTracker } from '@railhand/core-testkit';

test('a poll sees the answer of a person', async () => {
  const clock = fixedClock('2026-10-28T10:00:00Z');
  const tracker = new FakeIssueTracker({ clock, starts: [] });
  const start = buildStartRequest({ key: 'JIRA-5' });
  tracker.addStart(start);
  const key = await tracker.acceptStart(start);

  const since = clock.now().toISOString();
  clock.advance(1000); // the fake clock only moves when you move it
  tracker.setAnswers(key, { round: 1, answers: [{ questionId: 'Q-1', text: 'USD' }] });

  assert.deepEqual(await tracker.listChanged(since), [key]);
  assert.equal((await tracker.readAnswers(key, 1))?.answers[0]?.text, 'USD');
});
```

The default clock of `FakeIssueTracker` and `FakeCodeHost` never moves. So `listChanged(since)` and `latestBotReview(afterIso)` see a newer change only when you give your own `fixedClock` and call `advance`.

## Use a fake code host

`FakeCodeHost` keeps pull requests, checks and review threads in memory. For each repository it also makes a real bare git repository in a folder that you give. The value `repoInfo(...).cloneUrl` is the path of that repository, so the code under test can clone it and push branches to it:

```ts
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { FakeCodeHost, runGit, tempDir } from '@railhand/core-testkit';

test('a pushed branch gets a draft pull request', async (t) => {
  const host = await FakeCodeHost.create({ dir: await tempDir(t) });
  const repo = { hostId: host.hostId, owner: 'yourcompany', name: 'sample' };
  const work = await tempDir(t);
  await runGit(['clone', (await host.repoInfo(repo)).cloneUrl, work]);
  await runGit(['switch', '--create', 'ai/part-1'], { cwd: work });
  await writeFile(join(work, 'a.txt'), 'hello\n');
  await runGit(['add', 'a.txt'], { cwd: work });
  await runGit(['commit', '--message', 'Add a.txt'], { cwd: work });
  await runGit(['push', 'origin', 'ai/part-1'], { cwd: work });

  const pr = await host.openDraftPullRequest(repo, { title: 'Part 1', body: 'Text', head: 'ai/part-1', base: 'main' });
  assert.equal(pr.draft, true);
  assert.equal(pr.headSha, await host.branchTip(repo, 'ai/part-1'));
  assert.deepEqual(await host.branches(repo), ['ai/part-1', 'main']);
});
```

Without options, `create` makes one repository `yourcompany/sample` with the host ID `fake-github`, the branch `main` and the URL start `https://github.yourcompany.example`. Each repository has one first commit with a `README.md`.

The facts that change (pull requests, threads, checks and logs) are in memory. To keep them elsewhere, for example in a file that two processes share, write a subclass. It gives a `store` with `read` and `update` to the constructor and adds its bare repositories with `useRepository`. The code host of the end-to-end tests (`e2e/plugins/fake-github`) is such a subclass.

A second open pull request for one branch fails with an `OrchError` that has the HTTP status 422, like a real code host. `readPullRequest` does not compute files from git. Set them with `setPullRequestContent`.

## Replay an agent

`FakeAgentRunner` is an `AgentRunner` that starts no AI agent. It replays a scenario file (YAML or JSON). The file has a queue of steps for each prompt ID:

```yaml
schemaVersion: 1
steps:
  implement-part#1:              # the key <prompt ID>#<part number> is looked up first
    - result: results/impl-1.json   # copied to <runDir>/result.json
      patch: patches/part-1.diff    # applied to cwd with git apply
      costUsd: 0.42
      turns: 3
      log: ["line one", "line two"] # given to onOutput and written to agent.log
  fix-gate:                      # then the key <prompt ID> alone
    - outcome: stalled
    - result: results/fix-1.json
```

Paths are relative to the folder of the scenario file. A step can have these keys, and all are optional:

| Key | Meaning |
|---|---|
| `result` | A file that is copied to `result.json` in the run folder. |
| `patch` | A diff file that is applied to `cwd` with `git apply`. |
| `outcome` | `stalled`, `crashed`, `waiting-for-input`, `failed` or `timeout`. Without it the status is `completed`. |
| `costUsd`, `turns` | Numbers that the outcome reports. |
| `log` | Lines that go to `onOutput` and to `agent.log` in the run folder. |

Each run takes the next step of its queue. A queue that is used up makes the run fail with an `OrchError`, and the message names the prompt ID and the scenario file. A step with `outcome` still writes its result and applies its patch. This test uses the second queue above:

```ts
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { buildAgentRunInput, FakeAgentRunner, tempDir } from '@railhand/core-testkit';

test('a stalled run is followed by a good run', async (t) => {
  const scenarioFile = join(import.meta.dirname, 'scenarios', 'fix.yaml');
  const runner = new FakeAgentRunner({ scenarioFile });
  const input = buildAgentRunInput({ runDir: await tempDir(t), cwd: await tempDir(t), promptId: 'fix-gate' });
  const never = new AbortController().signal;

  assert.equal((await runner.run(input, never)).status, 'stalled');
  assert.equal((await runner.run(input, never)).status, 'completed');
  assert.match(await readFile(join(input.runDir, 'result.json'), 'utf8'), /fixed/);
});
```

Set `stateFile` in the options when a test restarts the process. The runner saves the position of each queue in that file after each step. A new runner with the same file goes on with the next step. The test kit writes the file with a temp file and a rename, so a kill never leaves half a file.

## Read what happened

Every fake except `FakeAuthProvider` has a property `calls`. It is a `CallLog` with the calls in order.

| Member | What it gives |
|---|---|
| `calls.methods` | The method names in order, for a short check. |
| `calls.of(method?)` | A list of `{ method, args }` for one method, or for all calls. |

The fakes also keep lists that are easier to read than raw calls, such as `notifications`, `incidents` or `createdReviews(repo, n)`. See the next table.

## All fakes

| Fake | Replaces | What you can set | What you can read |
|---|---|---|---|
| `FakeIssueTracker` | `IssueTracker` | Constructor `{ clock?, starts? }`. Without `starts` it has one start request. Methods `addStart`, `addUser` (needs an email), `setCurrentUser`, `addComment`, `pushSignal`, `clearSignals`, `setAnswers`, `addForeignLink`. | `questionRounds(key)`, `subTaskKeys(storyKey)`, `blockedBy(key)`, `storedFiles(key)`, `calls`. Keys look like `TASK-0001` and sub-tasks like `TASK-0001-01`. A message with the same marker is stored once. Signals stay until `clearSignals`. |
| `FakeStateStore` | `StateStore` | Nothing. Use `save`. A record that fails `parseStoryRecord` is refused. Each save adds one to `record.revision`, also on your object. | `size`, `calls`. `load` gives a copy. |
| `FakeDocsStore` | `DocsStore` | `setReview(key, decision, comments?)` | `published(key)`, `calls`. Links look like `fake-docs://<key>/01-<slug>.md`. A key with no review gives `pending`. |
| `FakeCodeHost` | `CodeHost` | `await FakeCodeHost.create({ dir, repos?, hostId?, defaultBranch?, baseUrl?, botReview?, clock? })`. Then `setPullRequest`, `setPullRequestContent`, `setChecks`, `setCheckLog`, `addThread`, `addBotReview`, `setSearchHits`. `botReview: false` makes `requestBotReview` answer `disabled`. | `bareRepoPath(repo)`, `branches(repo)`, `branchTip(repo, branch)`, `createdReviews`, `reviewerRequests`, `botReviewRequests`, `pullRequests(repo)`, `calls`. `listReviews` gives bot reviews and reviews of `createReview` (ID `review-<n>`, author `railhand`). |
| `FakeNotifier` | `Notifier` | `new FakeNotifier(id?)` (default `fake-notifier`). `failWith` makes `notify` fail. | `notifications`, `ofKind(kind)`, `calls`. |
| `FakeAdvisor` | `LeadAdvisor` | `new FakeAdvisor(id?)` (default `fake-advisor`). `queue(decision)` for the next answers. Without a queued decision it takes the first allowed action. | `incidents`, `calls`. |
| `FakeAgentRunner` | `AgentRunner` | `new FakeAgentRunner({ scenarioFile, stateFile?, version?, capabilities? })` and the scenario file. | `calls`, `<runDir>/result.json`, `<runDir>/agent.log` and the file `stateFile`. |
| `FakeControlApi` | `ControlApi` | The property `killSwitch`. Every method answers empty. Replace a method to change its answer. | `calls`. |
| `FakeAuthProvider` | `AuthProvider` | Nothing. It has kind `none`. | `user` (`local`, `Local user`). |
| `FakeWebUi` | `WebUi` | Nothing. `start` answers `http://127.0.0.1:8787`. | `running`, `control`, `calls`. |

The last three fakes are small. The `WebUi` contract and the web tests of the engine use them.

## Next steps

- [Fake HTTP server](fake-http.md)
- [Contract tests](contract-tests.md)
- [Overview of core-testkit](overview.md)
