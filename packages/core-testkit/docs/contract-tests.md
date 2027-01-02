# Contract tests

This page shows how to run the contract test of a port against your adapter and how to read the result. After it, you can pick the right contract function and set its options.

## What a contract test is

A contract is a list of checks that every adapter of one port must pass. The engine relies on these checks. For example, `postMessage` with the same marker twice must give one message, and a failed call must throw an `OrchError`.

Each port has a function `describe<Port>Contract(name, factory, options?)`. The function registers one `node:test` test for each check. The factory makes your adapter. The contract calls it once for each test, so every check gets a fresh adapter and no state moves from one check to the next.

Figure: what happens when a contract test runs.

```mermaid
flowchart LR
  D[describe function]:::core --> R[one node:test test per check]:::core
  R --> F[call your factory]:::core
  F --> A[fresh adapter]:::module
  A --> C[run the check]:::core
  C -->|all asserts pass| P[test passes]:::done
  C -->|an assert fails| X[test fails with a message]:::blocked
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the testkit, green is your adapter, teal is a pass and red is a failure.

## Run a contract test

1. Write a test file in the `test/` folder of your module. Call the function of your port and give it a factory. The factory must return a new adapter with new storage each time. This example uses a folder on disk:

   ```ts
   import { writeFile } from 'node:fs/promises';
   import { join } from 'node:path';
   import { describeIssueTrackerContract, tempDir } from '@railhand/core-testkit';
   import { createTracker } from '../src/tracker.ts'; // your own code

   describeIssueTrackerContract('my tracker', async () => {
     const folder = await tempDir(); // a new folder for each check
     await writeFile(join(folder, 'first.md'), '# A story\n'); // the one pending start request
     return createTracker({ folder });
   });
   ```

2. Run the file. In this repository, add `--conditions=source`:

   ```bash
   node --test --conditions=source packages/modules/<id>/test/<file>.test.ts
   ```

   In your own plugin project, run `node --test test/<file>.test.ts`.

3. Read the report. Each check is a test, and its name says what it checks. A failed check prints the message of the failed assert. The message names the rule that your adapter broke.

Some ports need more than an adapter. The `CodeHost` contract needs a repository and a branch name. This example uses the options:

```ts
describeCodeHostContract('my code host', () => createHost(), {
  repo: { hostId: 'my-host', owner: 'yourcompany', name: 'sample' },
  head: 'ai/part-1', // a branch that has no pull request yet
  repositoryUrl: 'https://github.yourcompany.example/yourcompany/sample',
});
```

A module usually gives more than one adapter, so it has more than one contract call. The module `markdown` runs the contracts of `IssueTracker`, `StateStore`, `DocsStore`, `Notifier` and `ModuleProvider` in one file.

## All contract tests

Every function is exported from `@railhand/core-testkit`. The column "Factory gives" says what your factory returns.

| Port | Function | Factory gives | Options | What it checks |
|---|---|---|---|---|
| `IssueTracker` | `describeIssueTrackerContract` | An adapter that has **one pending start request** | none | Start requests are valid. `acceptStart` gives a key and `readIssue` shows the story. `listChanged` without a date lists the story. `postMessage` with one marker twice gives one message. `postQuestions` twice for one round adds no second comment. `upsertSubTask` twice gives one sub-task. `setBlockedBy` twice adds no second link, and `closeSubTask` can run twice. `setStatus` gives the expected status and signals are valid. `attach` with one name replaces the file. An unknown email gives `undefined`. Errors are `OrchError` with a valid kind. |
| `StateStore` | `describeStateStoreContract` | An adapter | none | An unknown key and a sub-task key give `undefined`. Save then load gives an equal record and the revision grows by one. A second save grows it again. `load` gives a copy. `listActive` skips `DONE` and `CANCELLED`. |
| `DocsStore` | `describeDocsStoreContract` | An adapter | `storyKey?` (default `TASK-0001`) | `publishSpec` gives a link for the root and for each part. The same files give the same links. A new spec has the decision `pending`. `startNewReview` keeps it `pending`. |
| `CodeHost` | `describeCodeHostContract` | An adapter | `repo`, `head`, `base?`, `repositoryUrl?` (`repo` and `head` are required) | `repoInfo` has a clone URL without credentials. A draft pull request is found by `findPullRequest`. `readPullRequest`, `updatePullRequest` and `markReady` work. `addLabels` twice keeps one label. Reviewer and bot review requests are accepted. Lists and `createReview` work. `parsePullRequestUrl` refuses other text. `parseRepositoryUrl` reads the web URL with and without `.git` (when `repositoryUrl` is set) and refuses other text. `listReviews` shows a review of `createReview` with its body. Errors are `OrchError`. |
| `RepoLocator` | `describeRepoLocatorContract` | An adapter | `knownName?`, `hints?`, `readable?` (`{ path, text }`) | An unknown name gives `undefined`. With `knownName`: `locate` gives a folder and an origin, and `readFile` refuses a path outside the repository and a missing file. For the first of these two checks, the contract writes a file next to the repository folder and removes it again, so that folder must be writable. With `readable`: `readFile` gives the text of that file. |
| `AgentRunner` | `describeAgentRunnerContract` | A function `({ root, runDir, cwd }) => AgentRunner` | `promptId?` (default `contract-check`), `partNumber?`, `files?` | Capabilities are valid and `effortLevels` never holds `default`. `version()` gives text. One scripted run has the status `completed` and an existing log file. A run with an aborted signal rejects or gives another status than `completed`. The scripted run writes nothing outside `runDir` and `cwd`. |
| `Notifier` | `describeNotifierContract` | An adapter | none | The notifier has an `id`. `notify` accepts a notification, also one without a story and without recipients. |
| `LeadAdvisor` | `describeLeadAdvisorContract` | An adapter | none | The advisor has an `id`. `advise` gives a decision that passes `LeadDecisionSchema` and uses an allowed action. |
| `WebUi` | `describeWebUiContract` | An adapter | none | `start` gives a URL that starts with `http` and `stop` can be called. The contract does not call the URL, so test in your own tests that the server answers and that `stop` ends it. |
| `AuthProvider` | `describeAuthProviderContract` | An adapter | none | The provider has an `id` and a valid `kind`. `begin` gives a step that fits the kind. For kind `none`, `complete` gives a user. For other kinds, `complete` refuses empty data with an `OrchError`. |
| `PromptStore` | `describePromptStoreContract` | An adapter | `promptId?`, `roleId?`, `skillName?` | Unknown names fail with an `OrchError`. A known prompt has an existing output schema and a SHA-256. A known role has a charter. A known skill has a folder and a SHA-256. |
| `BestPracticesProvider` | `describeBestPracticesProviderContract` | An adapter | `writable?` (default `true`) | The provider has an `id` and `list` gives references. An unknown file gives `undefined`. A writable provider returns the last text after two writes. A read only provider (`writable: false`) refuses `write` with an `OrchError`. When the provider has `readWithoutOverrides`, it gives `undefined` for an unknown file and the last text after two writes. |
| `CoverageReader` | `describeCoverageReaderContract` | An adapter | `reportPath` (required, a path) | The reader has a `format`. `read` gives a model with at least one file that passes `CoverageModelSchema` with `/` in all paths, so `reportPath` must be a report that names a file. A missing report fails with an `OrchError`. |
| `ModuleProvider` | `describeModuleProviderContract` | The default export of the module | `packageDir` (required), `validConfig?` | The export passes `ModuleProviderSchema`. The `railhand` manifest of `package.json` passes `ManifestSchema`, and its `id` equals the provider `id`. A valid config passes `configSchema`. `configSchema` refuses an unknown key. The `zod` major version of the module equals the one of the core. |

The `Notifier` and `LeadAdvisor` contracts share one source file. So do `WebUi` and `AuthProvider`, and `PromptStore` and `BestPracticesProvider`. This does not change how you call them.

## Notes on the options

- **Pending start request.** The `IssueTracker` contract takes the first start request of the new adapter with `findStarts` and `acceptStart`. If your adapter has none, the contract fails with a message that says so.
- **Revision.** The `StateStore` contract accepts a store that changes `record.revision` of the object it got, and a store that does not. It checks that the stored revision is the old one plus one.
- **The `zod` check.** The major version is read from `peerDependencies`, then `dependencies`, then `devDependencies` of the module. A module that does not name `zod` passes.
- **The scripted run.** For `AgentRunner`, the contract makes a temp folder with `run/`, `checkout/` and a file `canary.txt`. Your factory gets these paths and must set up a runner that does one scripted run of `promptId`. Use `files` to write files into `checkout/` first, for example the file that a patch changes.
- **The `CodeHost` branch.** Use a new branch name in `head`. The contract opens a draft pull request for it, so a branch that already has one makes the check fail.

## Check that a contract fails

Eight contracts also export their list of checks: `issueTrackerContractCases()`, `stateStoreContractCases()`, `codeHostContractCases(options)`, `moduleProviderContractCases(options)`, `repoLocatorContractCases(options?)`, `agentRunnerContractCases(options?)`, `coverageReaderContractCases(options)` and `bestPracticesContractCases(options?)`. Each gives a list of `{ name, run(subject) }`. The function `runContractCase(factory, check)` runs one entry. Use them to prove that a broken adapter fails a check.

Other helpers are `expectOrchError(action)`, which checks that a call throws an `OrchError` with a valid kind, and `registerContract(name, factory, cases)`, which registers your own list of checks.

## Next steps

- [Fakes](fakes.md)
- [Fake HTTP server](fake-http.md)
- [Write a custom module](../../core-engine/docs/guide/write-a-custom-module.md)
