# Ports

Read this page to learn the 13 ports of `railhand`. After it, you can choose the port that your module implements and you know which methods it needs.

## What a port is

A port is a TypeScript interface for one kind of outside work, for example "read and write issues". An adapter is an object that implements one port for one product, for example Jira. The engine calls only the ports. It does not know which adapter is behind a port.

The package `core-api` has the interfaces and no implementation. A module makes the adapters and returns them from its `create` function. The engine then calls the methods.

Every method can throw an `OrchError`. The Team Lead reads the kind of the error and decides what to do. All times that cross a port are UTC ISO strings. The list `PORT_NAMES` holds the names of all 13 ports.

Figure: the engine calls the ports and each module implements some of them.

```mermaid
flowchart LR
  ENG[core-engine]:::core -->|calls| API[13 ports of core-api]:::core
  TRK[markdown or atlassian: IssueTracker, StateStore, DocsStore]:::module -->|implement| API
  GH[github: CodeHost]:::module -->|implements| API
  AGT[claude-code, cursor-cli, copilot-cli, pi: AgentRunner]:::module -->|implement| API
  NTF[desktop, slack-webhook: Notifier]:::module -->|implement| API
  UI[web-ui: WebUi]:::module -->|implements| API
  LOGIN[auth-oidc, auth-ldap: AuthProvider]:::module -->|implement| API
  BPL[best-practices-library: BestPracticesProvider]:::module -->|implements| API
  COV[coverage-jacoco: CoverageReader]:::module -->|implements| API
  OWN[core-engine itself: RepoLocator, PromptStore, LeadAdvisor]:::core -->|implements| API
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
```

Legend: blue is the core and green is a module.

## The ports at a glance

The column "Implemented by" names the module, and the adapter ID in brackets when it differs from the module name. A company can write its own module for any port.

| Port | Purpose | Implemented by |
|---|---|---|
| `IssueTracker` | Reads stories, signals and answers of people. Writes statuses, comments, questions and sub-tasks. | `markdown` (`markdown`), `atlassian` (`jira`) |
| `StateStore` | Saves the record of each story. | `markdown` (`markdown`), `atlassian` (`jira`) |
| `DocsStore` | Publishes the spec and reads the review of a person. | `markdown` (`markdown`), `atlassian` (`confluence`) |
| `CodeHost` | Repositories, pull requests, checks and review threads. | `github` |
| `RepoLocator` | Finds the folder of a related repository. | `core-engine` |
| `AgentRunner` | Runs one AI coding agent for one unit of work. | `claude-code`, `cursor-cli`, `copilot-cli`, `pi`, or a company module |
| `Notifier` | Tells a person to act. | `core-engine` (`console`), `markdown` (`markdown-attention`), `desktop`, `slack-webhook`, `atlassian` (`jira-mention`), `web-ui` |
| `WebUi` | The optional web page. | `web-ui` |
| `AuthProvider` | The login of the web page. | `web-ui` (`none`), `auth-oidc` (`oidc`), `auth-ldap` (`ldap`) |
| `PromptStore` | Finds prompts, roles and skills. | `core-engine` |
| `BestPracticesProvider` | Lists, reads and writes best practices files. | `best-practices-library` (`library`), `core-engine` (`none`) |
| `CoverageReader` | Reads a coverage report into the coverage model. | `coverage-jacoco` (`jacoco`) |
| `LeadAdvisor` | Gives advice to the Team Lead for a failure that the rules cannot classify. | `core-engine` (`agent` and `none`) |

The tracker setup is special. The three ports `IssueTracker`, `StateStore` and `DocsStore` come from one module, so a story, its saved state and its spec stay together.

## Tracker and state ports

The `IssueTracker` is the largest of these ports. A `Signal` is a status, a label or a file property that a person set. The kinds are `needs-refinement`, `answered`, `approved`, `changes-requested`, `resume`, `cancel`, `final` and `pause`.

| `IssueTracker` method | What it does |
|---|---|
| `findStarts()` | Reads the new stories that people asked for, as `StartRequest` values. It writes nothing. |
| `acceptStart(req)` | Takes a start request and returns the story key. This is a write. |
| `listChanged(sinceIso)` | Returns the keys of the tracked stories that changed since the time. The time can be `undefined`. |
| `readIssue(key)` | Reads one `Issue`: text, status, priority, comments, links and attachments. |
| `readSignals(key, expected)` | Returns the `Signal` values that people set. `expected` is the status and the own labels that `railhand` set last. |
| `setStatus(key, target)` | Sets the status for a story state or a part state. Returns an `ExpectedStatus`. |
| `postMessage(key, message)` | Posts a comment and returns its ID. The `marker` of the message makes the call idempotent. |
| `postQuestions(key, round)` | Posts one `QuestionRound` for a person. |
| `readAnswers(key, round)` | Reads the `RoundAnswers`, or returns `undefined` when there is no answer yet. |
| `upsertSubTask(storyKey, part)` | Creates or finds the sub-task of one part. The story key and the part number make the call idempotent. |
| `closeSubTask(key)` | Closes a sub-task. |
| `setBlockedBy(key, blockedBy)` | Sets the blocking links of a sub-task. |
| `attach(key, files)` | Stores files on an issue. A file with the same name replaces the old one. |
| `findUserByEmail(email)` | Finds a `TrackerUser`, or returns `undefined`. |
| `currentUser?()` | Optional. Gives the tracker account of the configured person. A tracker with no such account leaves it out. |
| `clearRequest?(key)` | Optional. Only the `markdown` tracker has it. |

The two other ports of the tracker setup are small.

| Port and method | What it does |
|---|---|
| `StateStore.load(key)` | Reads the `StoryRecord` of a story, or returns `undefined`. |
| `StateStore.save(record)` | Writes the record atomically and increases `record.revision`. |
| `StateStore.listActive()` | Returns the keys of the stories that are not `DONE` or `CANCELLED`. |
| `DocsStore.publishSpec(key, spec)` | Publishes the `SpecFiles` and returns the `SpecLinks`: a link for the root, one for each part and one for the clarifications. |
| `DocsStore.readReview(key)` | Returns a `SpecReview` with a decision (`pending`, `approved` or `changes-requested`) and the comments. |
| `DocsStore.startNewReview(key)` | Starts a new review of the spec. |

## Code host ports

The `CodeHost` port works with one host, for example `github`. The module `github` makes one adapter for each entry of its config key `codeHosts`. The `RepoRef` of each call names the host in `hostId`.

| `CodeHost` member | What it does |
|---|---|
| `hostId` | The ID of the host. |
| `repoInfo(repo)` | Gives the default branch, the clone URL without credentials, the required checks and the up-to-date rule. |
| `gitAuthEnv(repo)` | Gives the environment variables for the git calls that the orchestrator runs itself. |
| `findPullRequest(repo, branch)` | Finds the pull request of a branch, or returns `undefined`. |
| `openDraftPullRequest(repo, input)` | Opens a draft pull request. |
| `updatePullRequest(repo, n, input)` | Changes the title, the body or the branches of a pull request. |
| `markReady(repo, n)` | Turns a draft into a pull request that is ready for review. |
| `requestReviewers(repo, n, users, teams)` | Asks people and teams for a review. |
| `requestBotReview(repo, n)` | Asks the bot reviewer. Returns `requested` or `disabled`. |
| `latestBotReview(repo, n, afterIso)` | Returns the newest bot review after the time, or `undefined`. |
| `listReviews(repo, n)` | Lists the submitted reviews with their bodies, oldest first. A pending review is not listed. A caller looks for a hidden marker before it posts a review. |
| `readPullRequest(repo, n)` | Reads the `PullRequestDetails`: state, head SHA, files with patches, commits and body. |
| `listChecks(repo, sha)` | Lists the `CheckRun` values of a commit. |
| `readCheckLog(repo, check, maxLines)` | Reads the log of a check, with a line limit. |
| `listReviewThreads(repo, n)` | Lists the review threads of a pull request. |
| `replyToThread(repo, n, threadId, body)` | Writes a reply in a thread. |
| `resolveThread(repo, threadId)` | Marks a thread as resolved. |
| `createReview(repo, n, review)` | Posts one review with inline comments. The event is always `COMMENT`. Returns the URL. |
| `addLabels(repo, n, labels)` | Adds labels to a pull request. |
| `searchCode(query)` | Searches code and returns `CodeSearchHit` values with a repository and a path. |
| `parsePullRequestUrl(url)` | Reads a pull request URL into a repository and a number, or returns `undefined`. |
| `parseRepositoryUrl(url)` | Reads `https://<web host>/<owner>/<name>` for the web host of this adapter. An adapter can serve only some owners. Other text gives `undefined`. |

The `RepoLocator` port finds the folder of a related repository by its name.

| `RepoLocator` method | What it does |
|---|---|
| `locate(name, hints)` | Returns a `LocatedRepo`, or `undefined`. The hints can have `catalogRef` and `hostId`. The `origin` of the result is `local` or `clone`. |
| `readFile(located, path)` | Reads one text file. A link or a special file is refused and the file must be inside the repository. It rejects when the file does not exist. |

When `LocatedRepo.readFromRemote` is `true`, the folder is the checkout of the user. Read its files with `readFile` and never from disk.

## Agent and notification ports

An `AgentRunner` runs one AI coding agent CLI. The engine gives it an `AgentRunInput` and reads the `AgentRunOutcome`.

| `AgentRunner` member | What it does |
|---|---|
| `capabilities` | Says what the agent can do: `webSearch`, `model`, `effortLevels?`, `skills` (a folder or `false`), `costReport` and `localModelApis?` (the APIs that the module can use with a local server, without it the module cannot use a local model). |
| `version()` | Gives the version of the agent CLI. |
| `run(input, signal)` | Runs the unit and returns the outcome. The engine reads the file `result.json` itself. |

| `AgentRunInput` field | Meaning |
|---|---|
| `unit` | The identity of the unit: `id`, `promptId`, `partNumber?` and `round`. |
| `runDir`, `cwd` | The run folder, and the folder where the agent works. |
| `promptFile` | The file with the rendered prompt. |
| `toolProfile` | `read-only`, `edit-build` or `web-research`. |
| `model?`, `effort?` | The model, and one of `effortLevels`. |
| `maxTurns`, `maxCostUsd`, `timeoutMs`, `stallMs` | The limits of the run. |
| `env` | The full allowed environment. The module never uses `process.env`. |
| `untrustedCheckout?` | `true` when the checkout holds code of another person. The module must not load settings, rules or skills from it. |
| `onOutput(line)` | Called for each output line, so the engine sees that the run is alive. |
| `onToolState?(running)` | Tells the engine if a tool of the agent runs now. While one runs, the stall time does not count. Without this call, a long command that prints nothing can stop the run as stalled. |
| `localModel?` | The local server of the run (`LocalModelTarget`). Set for every run when `localModel` has no `roles` list, or only for runs whose role is in `localModel.roles`. |

The `status` of the outcome is `completed`, `failed`, `stalled`, `timeout`, `waiting-for-input` or `crashed`. The optional field `usage` has the tokens of the run (`inputTokens`, `outputTokens`, `cacheReadTokens?`, `cacheWriteTokens?`). A module sets it only when the CLI reports the numbers.

| Port and method | What it does |
|---|---|
| `Notifier.id` | The ID of the notifier. |
| `Notifier.notify(n)` | Tells a person something. A failing notifier never fails a step. |
| `LeadAdvisor.id` | The ID of the advisor. |
| `LeadAdvisor.advise(incident, signal)` | Reads an `Incident` and returns a `LeadDecision`. Code checks the advice. |

A `Notification` has a `kind`, a `title`, an `action` (what to do), a `where` (a path or a URL) and the `recipients`. The kinds are `questions`, `spec-review`, `blocked`, `pr-ready`, `story-ready`, `best-practices-missing`, `reminder`, `breaker` and `process-crash`.

## Web and platform ports

These ports serve the web page, the prompts, the best practices and the coverage report.

| Port and method | What it does |
|---|---|
| `WebUi.start(control, auth)` | Starts the web page with a `ControlApi` and an `AuthProvider`. Returns the URL. |
| `WebUi.stop()` | Stops the web page. |
| `AuthProvider.id` and `kind` | The ID (`none`, `oidc` or `ldap`) and the kind (`none`, `redirect` or `form`). |
| `AuthProvider.begin(req)` | Starts a login. The result is a redirect URL or a form, with `saved` values that the web server keeps. |
| `AuthProvider.complete(req, saved)` | Ends the login and returns an `AuthUser`. |
| `PromptStore.get(id)` | Returns a `Prompt`. |
| `PromptStore.role(id)` | Returns a `Role`. |
| `PromptStore.skill(name)` | Returns a `Skill`. |
| `BestPracticesProvider.writable` | Optional. `false` means that `best-practices update` stops before the agent run. Without it the provider counts as writable. |
| `BestPracticesProvider.list()` | Lists the `LibraryFileRef` values of the library. |
| `BestPracticesProvider.read(ref)` | Reads one file, or returns `undefined`. |
| `BestPracticesProvider.readWithoutOverrides(ref)` | Optional. Reads one file as the library holds it, without local override rules. `best-practices update` uses it. A provider whose `read` changes the stored text must have it. Without it `update` uses `read`. |
| `BestPracticesProvider.write(ref, content)` | Writes one file. Call it only when the provider is writable. |
| `CoverageReader.format` | The name of the report format, for example `jacoco`. |
| `CoverageReader.read(reportPath)` | Reads a report into a `CoverageModel`. |

The `PromptStore` looks for an item in this order: the override folder, a replacing plugin, then the pack. The `BestPracticesProvider` never merges files.

## Write and test an adapter

A small adapter is an object that has the members of the port. This notifier keeps each notification in a list:

```ts
import type { Notification, Notifier } from '@railhand/core-api';

const seen: Notification[] = [];

const notifier: Notifier = {
  id: 'memory',
  notify(n) {
    seen.push(n);
    return Promise.resolve();
  },
};
```

The package `core-testkit` has one contract test for each port. Run it on your adapter and you know that it behaves as the engine expects.

| Port | Contract test of `core-testkit` |
|---|---|
| `IssueTracker` | `describeIssueTrackerContract` |
| `StateStore` | `describeStateStoreContract` |
| `DocsStore` | `describeDocsStoreContract` |
| `CodeHost` | `describeCodeHostContract` |
| `RepoLocator` | `describeRepoLocatorContract` |
| `AgentRunner` | `describeAgentRunnerContract` |
| `Notifier` | `describeNotifierContract` |
| `WebUi` | `describeWebUiContract` |
| `AuthProvider` | `describeAuthProviderContract` |
| `PromptStore` | `describePromptStoreContract` |
| `BestPracticesProvider` | `describeBestPracticesProviderContract` |
| `CoverageReader` | `describeCoverageReaderContract` |
| `LeadAdvisor` | `describeLeadAdvisorContract` |

## Next steps

- [Manifest and provider](manifest-and-provider.md)
- [Module context](module-context.md)
- [Replace modules](../../core-engine/docs/guide/replace-modules.md)
