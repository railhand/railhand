---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# core-engine: Workflow

| Field | Value |
|---|---|
| Package | `@railhand/core-engine`, folders `src/workflow/`, `src/actions/` |
| Milestone | M1 (tasks T-06, T-07), review requests M2 (task T-23) |
| Index | [README](../../README.md) |

## 1. Purpose

The deterministic state machines of a story, a part and a review request, and the actions that move them. The state machine says which work is ready and what the next state is. The Team Lead ([team-lead](../../packages/core-engine/team-lead.md)) says when ready work runs and what happens after a failure.

## 2. State machines

States are internal. Tracker modules map them to their own statuses.

```mermaid
stateDiagram-v2
  [*] --> ANALYZING: start
  ANALYZING --> NEEDS_REFINEMENT: questions
  SPEC_DRAFTING --> NEEDS_REFINEMENT: questions or needs refinement
  SPEC_REVIEW --> NEEDS_REFINEMENT: questions or needs refinement
  PLANNING --> NEEDS_REFINEMENT: needs refinement
  IMPLEMENTING --> NEEDS_REFINEMENT: needs refinement
  HUMAN_REVIEW --> NEEDS_REFINEMENT: needs refinement
  NEEDS_REFINEMENT --> ANALYZING: answers
  NEEDS_REFINEMENT --> SPEC_DRAFTING: answers
  NEEDS_REFINEMENT --> SPEC_REVIEW: answers
  ANALYZING --> SPEC_DRAFTING: requirements clear, Gate 0 passed
  ANALYZING --> IMPLEMENTING: pr-fix, pull request adopted
  ANALYZING --> REVIEWING: review request
  SPEC_DRAFTING --> SPEC_REVIEW: Gate 1 passed
  SPEC_REVIEW --> SPEC_REVIEW: changes requested, spec fixed and published again
  SPEC_REVIEW --> PLANNING: approved, sub-tasks created
  PLANNING --> IMPLEMENTING: a part starts coding
  IMPLEMENTING --> PLANNING: no part is past PLANNED
  IMPLEMENTING --> HUMAN_REVIEW: PR of every part ready or merged
  HUMAN_REVIEW --> IMPLEMENTING: a part needs work again
  IMPLEMENTING --> DONE: all parts DONE
  HUMAN_REVIEW --> DONE: all parts DONE
```

```mermaid
stateDiagram-v2
  [*] --> PLANNING
  [*] --> PR_REVIEW: pr-fix story, pull request adopted
  PLANNING --> PLAN_REVIEW: plan written
  PLAN_REVIEW --> PLANNING: findings
  PLAN_REVIEW --> PLANNED: plan passed
  PLANNED --> CODING: all first plans passed, blocking parts DONE
  CODING --> PLANNING: planProblem and Team Lead action replan
  CODING --> GATES
  GATES --> FIXING: gate failed
  GATES --> AI_REVIEW: gates passed
  GATES --> PR_REVIEW: pr-fix, gates passed and pushed
  AI_REVIEW --> FIXING: findings
  FIXING --> GATES
  FIXING --> PLANNING: planProblem and Team Lead action replan
  FIXING --> PR_REVIEW: comment answered without a change
  AI_REVIEW --> PR_REVIEW: PR opened or updated
  AI_REVIEW --> REBASING: default branch moved, before the PR
  PR_REVIEW --> FIXING: CI check failed or bot comment
  PR_REVIEW --> HUMAN_REVIEW: CI passed, bot review done
  PR_REVIEW --> REBASING: PR behind or in conflict
  PR_REVIEW --> DONE: PR merged
  HUMAN_REVIEW --> REBASING: PR behind or in conflict
  HUMAN_REVIEW --> FIXING: CI check failed
  REBASING --> AI_REVIEW: rebased, gates passed, before the PR
  REBASING --> PR_REVIEW: rebased, gates passed
  REBASING --> HUMAN_REVIEW: rebased, gates passed
  REBASING --> PLANNING: planProblem and Team Lead action replan
  HUMAN_REVIEW --> DONE: PR merged
```

WHEN Gate 5 finds a changed file that another running part plans to change, the part with the higher number of the two goes back to `PLANNED` from any running state (AC-408.6).

```mermaid
stateDiagram-v2
  [*] --> ANALYZING: start of a review request
  ANALYZING --> REVIEWING: the story is a review request
  REVIEWING --> NEEDS_REFINEMENT: approval of profile commands
  NEEDS_REFINEMENT --> ANALYZING: answers
  REVIEWING --> REVIEWED: review published, no finding, or PR closed or merged
  REVIEWED --> ANALYZING: resume, review again
```

General rules: a story that is not `DONE` or `CANCELLED` can go to `CANCELLED` with its open parts (a person). A working state of a story or a part can go to `BLOCKED` (a limit or an error). `resume` returns to `stateBefore`. `REBASING` always returns to the state before it. The states `PLANNING`, `IMPLEMENTING`, `HUMAN_REVIEW` and `DONE` of a story follow its parts (AC-315.1). A part whose spec part changed goes back to `PLANNING` from any state except `DONE` and `CANCELLED` (AC-317.2).

## 3. Requirements

#### FR-301 Pure decision function
- AC-301.1 THE function `decide(record: StoryRecord, obs: Observation, cfg: WorkflowConfig, now: Date): Action[]` SHALL do no I/O and SHALL return the same actions for the same input.
- AC-301.2 THE `Action` type SHALL be a discriminated union, and THE executor SHALL handle each kind through a table that is keyed by the kind (`HANDLERS`, and `META` for the system and the weight of the kind), typed so that a missing kind is a compile error.
- AC-301.3 WHEN the command has `--dry-run` THE executor SHALL print each action as one JSON line and SHALL NOT call any write method of a port. Only `run-once` accepts `--dry-run` (AC-801.1).

#### FR-302 Start
- AC-302.1 WHEN the tracker reports a new start request THE orchestrator SHALL call `acceptStart`, save `state: ANALYZING` with the owner and the repository in the form `host:owner/name` (AC-814.2), set the tracker status of `ANALYZING`, and log the start.
- AC-302.2 WHEN a start request comes for a story that already has a record THE orchestrator SHALL change nothing and log `duplicate-start`.
- AC-302.3 IF the issue is in a final status THEN THE orchestrator SHALL NOT start it and SHALL post one message with the reason.
- AC-302.4 WHILE the mode is `local` THE orchestrator SHALL work only on the stories of the configured person. The tracker module does the filtering: `findStarts`, `listChanged` and `listActive` give only those stories (with `atlassian`: AC-1801.31, with `markdown`: every story, because the files belong to the person). THE orchestrator SHALL NOT filter by the owner. `user.email` is the e-mail of the git author and SHALL NOT be used to find a tracker account (AC-213.1).
- AC-302.5 WHILE the mode is `github-actions` or `service` THE owner SHALL be the user who added the start label, or the logged-in web UI user for a story added in the web UI. In these modes the owner of a story started with `railhand start <key>` SHALL be the reporter of the issue. WHILE the mode is `local` it SHALL be the configured person: the account of `currentUser`, else `user.name`.
- AC-302.6 A start request from a request file or from `railhand start <key>` SHALL stay in the memory of the process until it is accepted or refused. WHEN the issue cannot be read THE orchestrator SHALL NOT decide the start. After a failure the next poll SHALL try again, and only a `permanent` error ends the request.
- AC-302.7 A start that a person adds by name (`railhand start <key>` or the web page) SHALL have `explicit: true` in the start request, so the tracker can keep the story for this person.
- AC-302.8 WHEN an explicit start names a story that has a record with the same owner, is not `DONE` or `CANCELLED` and is not in `listActive` THE orchestrator SHALL call `acceptStart` again and SHALL keep the record. The web page SHALL NOT refuse such a key as already tracked.
- AC-302.49 WHEN the orchestrator makes the start request of a story from its issue (a key of `listChanged` without a record, or `start <key>`), THE request SHALL have the `repository` of the issue and the URL of its link with the relation `pull request`, WHEN the issue has them.

#### FR-303 Analyze requirements and Gate 0
- AC-303.1 WHEN a story is `ANALYZING` THE orchestrator SHALL read the description, all comments, links and attachments into the run `context/`, locate the target and related repositories (FR-808) and run `analyze-requirements`. WHEN the story has a target repository THE orchestrator SHALL load or refresh the repository knowledge (FR-501) first. Without one the analysis runs without knowledge, and the knowledge step runs in `SPEC_DRAFTING`. An attachment gets a name of safe characters only, and a repeated name gets `-2`, `-3` before the extension, so no file is overwritten (D-53). An attachment larger than 2,000,000 bytes, or one that cannot be read, is skipped and listed in `attachments.md`.
- AC-303.2 WHEN the result has `kind: review` THE orchestrator SHALL treat the story as a review request (FR-320) only IF `pullRequestUrl` is in the story text and `parsePullRequestUrl` of a configured code host accepts it, ELSE it SHALL ask a question.
- AC-303.3 WHEN Gate 0 passes and there are no questions THE story SHALL move to `SPEC_DRAFTING`.
- AC-303.4 IF Gate 0 fails and the result has no questions THEN THE orchestrator SHALL post one question round made from the notes of the failed `dorChecks`, and IF no failed check has a note THEN THE story SHALL become `BLOCKED`.
- AC-303.5 WHEN the knowledge service returns `needs-approval` (FR-512) THE orchestrator SHALL post its approval round, set `NEEDS_REFINEMENT`, and after the answer continue the knowledge step. Approval rounds SHALL NOT count in `limits.maxRefinementRounds`, and their answers SHALL NOT become `DEC` entries.

#### FR-304 Question rounds
- AC-304.1 WHEN a result has questions THE orchestrator SHALL post one round with all of them, notify the reporter and the assignee (with `markdown`: the owner), and set `NEEDS_REFINEMENT`.
- AC-304.2 WHEN the "answered" signal comes THE orchestrator SHALL write each answer to `decisions.md` with a new ID `DEC-NNN` and the exact words of the person, and return to the state that asked (`ANALYZING`, `SPEC_DRAFTING`, or `SPEC_REVIEW` for questions of `fix-spec`). A round of `needs-refinement` returns to `ANALYZING` (AC-317.1).
- AC-304.3 IF the number of rounds reaches `limits.maxRefinementRounds` (default 5) and new questions come THEN THE story SHALL become `BLOCKED`.
- AC-304.4 WHEN `notify.reminderWorkingDays` working days (Monday to Friday, UTC) pass without an answer THE orchestrator SHALL send one reminder per round.
- AC-304.5 THE entry of `DEC-NNN` in `decisions.md` SHALL be readable without another file. It SHALL have the question ID and title, the context, all options with the letters that the tracker shows (the last letter is "other"), the exact words of the person (`Answer:`) and, WHEN the answer starts with the letter of an option (any case, with or without the word `option` before it, and an optional note after `:`, `.`, `,`, `)` or `-`), the line `Chosen option:` with the text of that option and the note. The letter of "other" gives the text of the person. An answer in free words has no `Chosen option:` line.

#### FR-305 Write the story spec and Gate 1
- AC-305.1 WHEN a story is `SPEC_DRAFTING` THE orchestrator SHALL run `write-spec`, write `spec/index.md` and `spec/NN-<slug>.md` in the story directory, and run Gate 1 (FR-402).
- AC-305.2 WHEN Gate 1 fails THE orchestrator SHALL run `fix-spec` with the findings, at most `limits.maxFixRounds` rounds, then `BLOCKED`.
- AC-305.3 WHEN Gate 1 passes THE orchestrator SHALL publish the spec with `DocsStore.publishSpec` and move to `SPEC_REVIEW`.

#### FR-306 Spec review by a person
- AC-306.1 WHEN a story enters `SPEC_REVIEW` THE orchestrator SHALL notify the reporter and the assignee (with `markdown`: the owner).
- AC-306.2 WHILE a story is `SPEC_REVIEW` THE orchestrator SHALL NOT act on new comments alone.
- AC-306.3 WHEN the decision is `changes-requested` THE orchestrator SHALL pass the comments to `fix-spec`, publish again, call `startNewReview`, and stay in the review loop.
- AC-306.4 WHEN the decision is `approved` THE orchestrator SHALL create or update the sub-tasks (FR-307) and set every new or changed part to `PLANNING` (AC-317.2). IF the approved spec has no part THEN THE story SHALL become `BLOCKED`.

#### FR-307 Sub-tasks
- AC-307.1 THE orchestrator SHALL create one sub-task per part with the title `[AI] NN <part title>` and a description with the goal, the requirement IDs and the link to the spec part.
- AC-307.2 WHEN the creation is retried after a crash THE tracker SHALL return the existing sub-task (key from story key and part number), so no second sub-task exists.
- AC-307.3 WHEN a changed spec removes a part THE orchestrator SHALL close its sub-task and SHALL NOT delete it.
- AC-307.42 (D-162) IF the approved spec has a part number that is used more than once THEN THE orchestrator SHALL NOT create, update or close a sub-task, and THE story SHALL become `BLOCKED` with a reason that names the number and `spec/spec.json`. This check does not depend on Gate 1, because `spec/spec.json` can hold a spec that did not pass it.

#### FR-308 Dependencies
- AC-308.1 THE orchestrator SHALL add a "blocked by" link for each `dependsOn` of the spec and for each pair of parts whose plans touch the same file (the lower part number first). Build and config files count.
- AC-308.2 WHEN a new plan touches a file of a part that is past `PLANNED` THE new plan SHALL depend on that part, whatever the part numbers are.
- AC-308.3 THE orchestrator SHALL NOT remove a dependency that it did not create.
- AC-308.4 WHEN a plan that passed its review gives a cycle in the dependency graph THE orchestrator SHALL run `fix-plan` for that part, and IF the cycle stays after `limits.maxFixRounds` rounds THEN THE part SHALL become `BLOCKED`.
- AC-308.5 THE orchestrator SHALL ignore paths matching `generatedPaths` of `profile.md` when computing file-overlap dependencies between parts.

#### FR-309 Plan and plan review
- AC-309.1 WHEN a part is `PLANNING` THE orchestrator SHALL run `write-plan` and write `plan.md` and `tasks.json` to the sub-task directory.
- AC-309.2 THE code check SHALL pass only WHEN every requirement ID and every required test case ID of the part is in a task, the task graph has no cycle and no task depends on an unknown task.
- AC-309.3 WHEN the code check passes THE orchestrator SHALL run `review-plan` in a separate run, and the plan SHALL pass only with no `CRITICAL` or `HIGH` finding.
- AC-309.4 WHEN the plan passes THE orchestrator SHALL attach `spec-NN-<slug>.md`, `plan-NN-<slug>-vV.md` and `tasks-NN-<slug>-vV.json` to the sub-task and set `PLANNED`.
- AC-309.5 WHEN the code check or the plan review fails THE orchestrator SHALL run `fix-plan`, at most `limits.maxFixRounds` times, and then THE part SHALL become `BLOCKED`.
- AC-309.42 (D-162) THE code check of a plan SHALL NOT pass WHEN two or more tasks have the same ID.

#### FR-310 Implement
- AC-310.1 THE orchestrator SHALL start coding a part only WHEN the first plan of every part has passed and every blocking part is `DONE`, and at most `limits.maxParallelParts` parts of the story are then past `PLANNED` and before `HUMAN_REVIEW`, without the `BLOCKED` parts (AC-310.4).
- AC-310.2 WHEN a part starts coding THE orchestrator SHALL create its checkout (FR-803) on a new branch `ai/<sub-task key>-<slug>` in lower case from the current default branch, or from the pushed branch WHEN the part has a pull request already, and run `implement-part`.
- AC-310.3 WHEN the result of `implement-part`, `fix-gate` or `fix-findings` has `planProblem` THE orchestrator SHALL report a failure of kind `agent` to the Team Lead and keep the part in its state until the Team Lead decides (AC-704.3).
- AC-310.4 A `BLOCKED` part SHALL NOT count for `limits.maxParallelParts`, so a part that does not depend on it can start while it waits for a person (D-157). It starts no unit, so it takes no slot of `limits.maxParallelRuns`. A unit of the part that still runs holds its slots until it ends.
- AC-310.5 WHEN a `resume` puts a part back to work and other parts use all slots THE part SHALL return to its state before (AC-318.2), and the other parts SHALL go on. More than `limits.maxParallelParts` parts can then be past `PLANNED` and before `HUMAN_REVIEW`. THE Team Lead SHALL still run units of at most `limits.maxParallelParts` parts of the story at a time, and no new part SHALL start coding until fewer parts than the limit count. A resumed part SHALL take its slot before a new part starts in the same tick.

#### FR-311 Gates and fix loop
- AC-311.1 WHEN coding ends THE orchestrator SHALL run Gates 2 to 5 with `fastTest`, then Gates 2 to 5 again with `fullCheck` (FR-401), commit without a push, and run Gate 6 (not for a `pr-fix` story, AC-321.5). WHEN a gate is `FAILED` or a finding is `CRITICAL` or `HIGH` it SHALL run `fix-gate` or `fix-findings`, then the gates again.
- AC-311.2 IF the round counter of the loop reaches `limits.maxFixRounds` THEN THE part SHALL become `BLOCKED`.
- AC-311.3 WHEN a unit of the loop fails and its failure kind is not `transient`, THE failure SHALL count as a round of that loop (AC-702.4).

#### FR-312 Draft PR and CI
- AC-312.1 WHEN all gates pass THE orchestrator SHALL push the branch. THE commit SHALL use the repository format (`commitFormat` with `{type}`, `{title}` and `{key}`, default `<type>: <title> (<sub-task key>)`, type `feat` for a feature story and `fix` for the others) and is made before Gate 6.
- AC-312.2 THE orchestrator SHALL look for an open PR of the branch before it opens one, and SHALL open a draft PR only when none exists, else it SHALL update the existing PR.
- AC-312.3 THE PR body SHALL have the result of `write-pr-description`, links to the sub-task, the story, the spec part and the PRs of blocking parts, the gate report and no tool watermark (the commit trailer of section 4.2 is an idempotency key, not a watermark), with each link printed as the source value only WHEN it is an absolute `http` or `https` URL with a host, no user, no password and a non-loopback host, else as the sub-task key, the story key or `<story key>, part <number>`.
- AC-312.4 WHEN a required check fails THE orchestrator SHALL move the part to `FIXING` with at most 200 log lines of the failed job.
- AC-312.5 IF a required check has not started after `ci.waitMinutes` THEN THE orchestrator SHALL write it in the PR report and in a tracker message, and continue.
- AC-312.6 WHERE the profile has `autonomy: unverified` THE PR SHALL get the label `not-verified`, and WHEN the PR changes a file in an area that the AI instruction files name for human review THE PR SHALL get the label `ai-needs-human`.
- AC-312.7 WHERE the profile has `autonomy: build-only` Gate 3 SHALL run `commands.build` instead of the test commands, the report SHALL list the tests as "not run (build-only)", and the PR SHALL get the label `not-verified`.
- AC-312.8 WHEN the final title or body has a Windows drive path, a UNC path, a user folder path, a `file:` URL, a run root folder or an encoded form of them THE orchestrator SHALL fail with a permanent error that names the section, the 1-based line number and the finding type without the value, and call neither `openDraftPullRequest` nor `updatePullRequest`. A user folder path is `/Users/<name>` with at least one capital letter in `Users`, `\Users\<name>` with backslashes in any ASCII case, `/home/<name>/<more>` in any ASCII case, or `/root/` in any ASCII case before a hidden name, a file name with an extension, or two or more path segments. A web route such as `/users/{id}`, `/home/dashboard` or `/root/items` is not a user folder path. A path inside an `http` or `https` URL is allowed (D-108). The run root folders are the story folder, `workDir`, the home folder, the checkout root and the part checkout.

#### FR-313 Bot review and bot comments
- AC-313.1 WHERE `botReviewer` is `copilot` THE orchestrator SHALL request the bot review once for each head commit, after the required checks, and the review is finished WHEN a new bot review exists after the push time. WHEN the code host has no bot review THE orchestrator SHALL skip the bot steps and the PR report SHALL say so.
- AC-313.2 WHEN an unresolved bot thread exists THE orchestrator SHALL run `handle-pr-comment`, and WHEN the action is `fix` it SHALL fix, run the gates, push, reply with the commit link and resolve the thread. WHEN the action is `reply` it SHALL reply and change nothing. WHEN the action is `reply` and `needsHuman` is true (D-100) THE orchestrator SHALL still post the reply, record the thread in the delivery facts of the part, answer any remaining open threads, and then set the part to `BLOCKED` with a notice naming those threads instead of moving to `HUMAN_REVIEW`. `resume` of the part SHALL clear the saved `needsHuman` list.
- AC-313.3 THE orchestrator SHALL resolve only threads opened by bots and SHALL save the IDs of handled threads.
- AC-313.4 WHEN the bot loop reaches `limits.maxFixRounds` THE part SHALL continue to `HUMAN_REVIEW` and the open comments SHALL be listed in the PR body and the tracker message. Each `handle-pr-comment` run counts as one round, except a run that failed with a `transient` error (AC-702.4). The one exception to `HUMAN_REVIEW` is AC-313.7.
- AC-313.7 WHEN the bot loop is at its limit and a saved `needsHuman` thread waits (AC-313.2) THE orchestrator SHALL set the part to `BLOCKED` and not to `HUMAN_REVIEW`. The reason SHALL name these threads and the comments that are still open (D-154).
- AC-313.5 WHERE `botReviewer` is `none` THE orchestrator SHALL request no bot review and SHALL NOT handle threads, and the PR report SHALL say so.
- AC-313.6 A reply to a review thread SHALL keep an email address WHEN a comment of that thread by a person has the same address, compared without regard to letter case. A comment of a bot and a comment with the hidden marker `<!-- railhand:` (the orchestrator) do not count. Every other email address of the reply SHALL be masked. A secret and a token SHALL be masked also when a comment of the thread has it. The address is masked in every other text, also in the body of the pull request (AC-804.8).

#### FR-314 Human review of a part
- AC-314.1 WHEN the required checks pass and the bot review is finished THE orchestrator SHALL keep the PR as a draft, request reviewers, set the sub-task status of `HUMAN_REVIEW`, write the PR link to the sub-task, notify the owner, and remove the checkout (FR-803). A person marks the PR ready and merges it. The orchestrator never marks a PR ready and never merges.
- AC-314.2 WHEN the PR is merged THE part SHALL become `DONE`. WHEN it is closed without merge THE part SHALL become `BLOCKED`.
- AC-314.49 A notification about a part (`pr-ready` of AC-314.1, and `blocked` of the workflow and of the Team Lead) SHALL have the number of the part in `part`. A notification about the whole story SHALL NOT have it.

#### FR-315 Derived story state and end
- AC-315.1 AFTER the sub-tasks exist THE story state SHALL be computed by `deriveStoryState(ownState, parts)` at each tick (the record keeps the last value only for display): `DONE` when every part is `DONE`, `PLANNING` when no part is past `PLANNED`, `HUMAN_REVIEW` when every part is `HUMAN_REVIEW` or `DONE`, else `IMPLEMENTING`. Removed parts do not count, and a `BLOCKED` part counts with its `stateBefore`.
- AC-315.2 WHEN `ownState` is `ANALYZING`, `NEEDS_REFINEMENT`, `SPEC_DRAFTING`, `SPEC_REVIEW`, `BLOCKED` or `CANCELLED`, or no part counts, THE function SHALL return `ownState`.
- AC-315.3 WHEN the derived state becomes `HUMAN_REVIEW` THE orchestrator SHALL post one message with the links of all PRs and notify the owner. The notice lists the same links, and when the story has one PR its place (`where`) is the link of that PR, else the story. WHEN every part is `DONE` THE story SHALL become `DONE` and the tracking SHALL stop.

#### FR-316 Rebase
- AC-316.1 WHEN the code host reports a conflict, or "behind" and the repository requires an up-to-date branch, THE part SHALL move to `REBASING`.
- AC-316.2 IN `REBASING` THE orchestrator SHALL run `git fetch` and `git rebase origin/<default>` in the checkout (a new one when it was removed), run `resolve-conflicts` for conflicted files, `git add --all` and `git rebase --continue`. WHEN a conflicted file still has conflict markers THE rebase SHALL NOT continue, and the file is a conflict of the next round. WHEN `resolve-conflicts` reports a `planProblem` THE part SHALL become `BLOCKED` with the reason and the files. A `continue` step that runs again after the rebase has ended (no open rebase, and the default branch is in the branch) SHALL end clean.
- AC-316.3 AFTER the rebase of a part with a pull request THE orchestrator SHALL run Gates 2 to 5, push with `--force-with-lease=<branch>:<commit>` to the part branch only, where `<commit>` is the last head of the remote branch that the checkout has (AC-316.7), post a PR comment with the conflicted files, and return to the state before.
- AC-316.4 IF the rebase rounds reach `limits.maxFixRounds` THEN THE part SHALL become `BLOCKED` with the list of unresolved files. THE rebase rounds count the `resolve-conflicts` runs of one rebase, so WHEN the part returns from `REBASING` the counter SHALL go back to 0, and a later conflict has its own rounds.
- AC-316.5 WHEN Gate 6 passes for a part without a pull request THE orchestrator SHALL check the default branch again before the push and the pull request description. WHEN the default branch moved, the part SHALL move to `REBASING`, resolve the conflicts, and run Gates 2 to 5 again before the push. The part SHALL stop checking after `3 * limits.maxFixRounds` rebase steps (checks, starts and continues). The conflict rounds keep the limit of AC-316.4, and the counter goes back to 0 when the part returns to `AI_REVIEW`. The earlier check before Gate 6 (section 4.5, "Moved default branch before the PR exists") stays, so a rebase also runs before the last tests.
- AC-316.6 THE orchestrator SHALL NOT run Gate 6 again after a rebase of work that passed it, also when the rebase had conflicts or a gate fix (D-110). This is true for a part with a pull request, and for a part without one whose Gate 6 passed after its latest `implement-part` run. A part whose Gate 6 did not pass yet, or that was implemented again, SHALL run Gate 6.
- AC-316.7 THE orchestrator SHALL NOT remove a commit that it did not create (D-114). BEFORE agent work from the pushed branch of a part (`create-checkout` from `branch` with a checkout that exists) and BEFORE a rebase THE orchestrator SHALL fetch the part branch. WHEN the local branch is an ancestor of the remote branch it SHALL fast forward. WHEN both have commits that the other does not have, and the remote head is not the last head that the orchestrator knows (`delivery.headSha`), or a push is refused because the remote branch moved, THE part SHALL become `BLOCKED` with a message that says how to bring the branches together. A merge commit of the branch with own changes (for example a solved conflict) SHALL block the rebase too, because a rebase would drop these changes.
- AC-316.36 WHEN the process stops after `remove-checkout` of a part in `REBASING` and before the save of its new state, THE next run SHALL NOT block the part (D-156). At the end of a rebase from `HUMAN_REVIEW` it SHALL make the checkout again from the pushed branch and repeat the last step of the rebase: the push, the PR comment (posted once), the removal of the checkout and the state change. A part that goes back to `PLANNED` (AC-803.9) needs no checkout for this.

#### FR-317 Needs refinement at any time, spec change
- AC-317.1 WHEN the "needs refinement" signal comes for a story that is not `ANALYZING`, `NEEDS_REFINEMENT`, `BLOCKED`, `REVIEWING`, `REVIEWED`, `DONE` or `CANCELLED` THE orchestrator SHALL post one question round, set `NEEDS_REFINEMENT`, let the running units finish, and return to `ANALYZING` after the answer. The round counts in `limits.maxRefinementRounds`.
- AC-317.2 WHEN a changed spec is approved THE orchestrator SHALL compare the SHA-256 of each part with `specHash`, and only changed parts that are not `DONE` SHALL go back to `PLANNING`. An open PR of such a part SHALL be updated, not opened again.
- AC-317.3 WHEN a state change answers a request of a person in the tracker (`NEEDS_REFINEMENT` after `refine`, `CANCELLED` after `cancel`, or a `resume`) THE orchestrator SHALL call `clearRequest` of the tracker, when the tracker has it, after it set the status. A failure of `clearRequest` SHALL only be logged. Without it, `request: refine` of `markdown` stays in `story.md`, and each answer round starts a new round of questions.
- AC-317.4 WHEN a status write to the tracker fails after the state was saved THE orchestrator SHALL write the status again at a later tick, while the process runs also for a finished story, until it works. A used request of a person SHALL NOT resume a block or a review that came after it. Only a newer `resume` signal does.

#### FR-318 Cancel and resume
- AC-318.1 WHEN `cancel` comes THE orchestrator SHALL stop the runs of the parts first, then the story, remove the local checkouts by the rule of AC-803.3, leave remote branches and open PRs unchanged, post the PR comment "Stopped by cancel" on each open PR, and set `CANCELLED`. A failed comment is only logged.
- AC-318.2 WHEN `resume` comes for a `BLOCKED` story or part THE orchestrator SHALL return to `stateBefore`. For a part it SHALL set to 0 each loop counter at `limits.maxFixRounds`, or the highest counter when none is at the limit. For a story it SHALL set to 0 `refinementRounds` at its limit and `specFixRounds`. A `resume` of the story SHALL also resume its blocked parts.
- AC-318.3 WHEN `railhand resume <key>` or `railhand cancel <key>` names a story that is already `DONE` or `CANCELLED`, or `resume` names a sub-task whose part is already `DONE` or `CANCELLED`, THE command SHALL refuse it with exit code 2 and a clear message (and a queued request file SHALL move to `requests/failed/` with that reason) instead of silently saving a signal.
- AC-318.4 WHEN `cancel` names a sub-task THE command SHALL refuse it with exit code 2 and say that only a whole story can be cancelled (D-155). A queued request file SHALL move to `requests/failed/` with that reason, and `ControlApi.act` SHALL refuse it with the same reason and write no request file.
- AC-318.39 WHEN the tick cannot read `delivery.json`, `tasks.json`, `spec/spec.json` or an outcome file of a story, because the file is broken or has the wrong shape, THE orchestrator SHALL still read the signals of the story, so `cancel`, `resume` and `needs-refinement` work. A story that is not `BLOCKED`, `CANCELLED` or `DONE` SHALL become `BLOCKED` with a notification that names the broken files inside the story folder and no path of the computer. A `resume` SHALL NOT resume a part whose `delivery.json` is still broken (D-159).

#### FR-319 Bug fix variant
- AC-319.1 WHEN the story kind is `bug` (the issue type is in `gates.spec.bugIssueTypes`, with `markdown` `type: bug`, or `analyze-requirements` returns `kind: bug`) THE Gate 1 sections SHALL be `gates.spec.sections.bug` (default `Symptom`, `Root Cause`, `Fix`, `Verification`), and the Developer role SHALL get the skill `bug-fix-test-first`.

#### FR-320 Review request (M2)
- AC-320.1 WHEN a review request starts THE orchestrator SHALL read the PR (title, body, branch, base, head SHA, files with patch, commits, threads, required checks), and IF the PR is closed or merged THEN it SHALL stop with a message.
- AC-320.2 THE orchestrator SHALL find issue keys in the PR title, branch, body and commit messages and read them. The key of the review request itself is left out. THE orchestrator SHALL try at most 20 keys and read at most 5 issues. WHEN no issue can be read THE review SHALL use the PR text and the story text and say so.
- AC-320.3 THE orchestrator SHALL fetch `pull/<n>/head` into its own checkout, load the knowledge, run `analyze-requirements` without question rounds, run the diff-only checks of Gate 5 (secret scan, deleted or weaker tests, protected paths and new dependencies, with no license program, and each violation is a `HIGH` finding) and the results of the required CI checks, then run `review-code-spec`, `review-code-standards` and the review checks that apply with `reviewTarget: pull-request`.
- AC-320.4 THE orchestrator SHALL NOT build or run code of the PR.
- AC-320.5 THE orchestrator SHALL publish only findings with severity at least `review.minSeverity`, skip findings whose marker `<!-- railhand:review:<fingerprint> -->` is already in a thread, and create one review with event `COMMENT` (never `APPROVE` or `REQUEST_CHANGES`). A finding on a line of the patch is an inline comment, all others and those over `review.maxComments` go to the review body. THE orchestrator SHALL also skip a fingerprint of an earlier review body or of the saved list of posted findings. THE review body SHALL stay under 65000 characters: the least severe findings are left out, are not saved as posted, and a later review posts them. The diff of a review run is cut after 200000 characters, and then the review says so. The text of a finding is masked, cannot hold a hidden marker or a mention, and has at most 2000 characters. With no finding left and no cut diff, it SHALL post nothing on the PR.
- AC-320.6 THE fingerprint SHALL be the first 16 hex characters of SHA-256 over `ruleId`, `path` and the quote with whitespace collapsed.
- AC-320.7 WHEN the review is done THE orchestrator SHALL post a tracker message with the count per severity and the review link (or "No problems found") and set `REVIEWED`. The notice goes to the owner only. Its place (`where`) is the review link, or the link of the pull request when no review was posted. WHEN `resume` comes, it SHALL review again and post only new findings.
- AC-320.8 WHERE the tracker is not `markdown` THE command `railhand review <url>` SHALL exit with code 2 and print a message with the sentence "Create an issue with the PR URL and the label railhand" (D-30).

#### FR-321 Pull request fix request
- AC-321.1 WHEN a story has the kind `pr-fix` (with `markdown`: `type: pr-fix`) THE orchestrator SHALL take the pull request from `pullRequestUrl`, which a configured code host must accept (`parsePullRequestUrl`). THE repository of the story SHALL be the repository of that URL (AC-814.2). THE orchestrator SHALL NOT run `analyze-requirements`, a spec or a plan, because the story text is the instruction of the person. The output `kind` of `analyze-requirements` stays `feature`, `bug` or `review`. IF no accepted URL exists THEN THE story SHALL become `BLOCKED` with a message that says so.
- AC-321.2 AFTER the knowledge step (FR-501, FR-512) THE orchestrator SHALL adopt the pull request: read it, make one sub-task, save one part in the state `PR_REVIEW` with the branch of the pull request and the pull request itself, and set `IMPLEMENTING`. THE story SHALL become `BLOCKED` with a `permanent` error and a message that names the reason IF the pull request is closed or merged, IF its head branch is in another repository (a fork, `PullRequestDetails.headRepo`), IF its head branch is its base branch, or IF its base branch is not the default branch of the repository. THE time of the adoption SHALL count as the time of the last push for the waits of FR-312. The sub-task is titled `[AI] 01 Answer the comments of pull request <n>`, and the part has the slug `pr-fix`. The orchestrator pushes only to a branch of the repository itself, and it does not guard against two `pr-fix` stories for one pull request (the second push is refused).
- AC-321.3 IN the state `PR_REVIEW` of such a part THE orchestrator SHALL handle the open review threads of any author, one at a time, with `handle-pr-comment` (AC-313.2). A thread is open WHEN it is not resolved, its ID is not in `handledThreadIds`, and its newest comment has no hidden marker `<!-- railhand:` (the reply of the orchestrator). The marker keeps the thread closed for a new `pr-fix` story until a person writes a newer comment. Inside one story the saved `handledThreadIds` keep it closed. THE orchestrator handles threads of every author, so a person SHALL use `pr-fix` only on a pull request whose commenters are trusted (the agent runs in the sandbox of FR-606 and the prompt treats a comment as data). THE input `specPart` of the run SHALL be the story text. THE orchestrator reads review threads only (`listReviewThreads`), not the general conversation of the pull request. IT SHALL NOT request a bot review, and `limits.maxFixRounds` SHALL NOT limit the number of threads, because each thread is handled once.
- AC-321.4 THE orchestrator SHALL answer each handled thread, with the commit link when the code changed. It SHALL resolve only threads that a bot opened (AC-313.3).
- AC-321.5 THE orchestrator SHALL NOT change the title or the body of the pull request, SHALL NOT run Gate 6 and SHALL NOT request reviewers. It SHALL run Gates 2 to 5 before each push (the `touches` rule of Gate 5 accepts every path, because the story has no plan), use the commit type `fix`, and push to the branch of the pull request. A push after a rebase uses `--force-with-lease` (AC-316.3). A required check that does not start in time (AC-312.5) gives only the tracker message and the delivery warning, never a change of the pull request.
- AC-321.6 WHEN no open thread is left and the required checks pass THE part SHALL become `HUMAN_REVIEW`, the owner SHALL be notified, and the checkout SHALL be removed (AC-314.1). Then FR-314 and FR-316 apply: a merged pull request ends the story, and a conflict starts a rebase. New comments are handled by a new `pr-fix` story.

## 4. Design

### 4.1 Observation and actions

`Observation`: the outcomes that are not used yet, the highest round of each prompt, the tracker signals, the issue facts, the open question round and its answers, the spec review (only in `SPEC_REVIEW`), `decisions.md`, the last spec, the generated paths, and for each part the plan, the delivery facts, signals, pull request, checks and logs, review threads and bot review. `now` is a separate argument.

`Action` kinds: `accept-start`, `adopt-pr`, `set-state`, `set-part-state`, `update-record`, `run-unit` (prompt ID, round, part number), `prepare-knowledge`, `run-gates`, `run-code-gates`, `post-questions`, `post-message`, `record-decisions`, `write-requirements`, `write-spec-files`, `publish-spec`, `start-new-review`, `upsert-subtasks`, `close-subtask`, `write-plan-files`, `set-dependencies`, `attach-plan`, `create-checkout`, `remove-checkout`, `commit-push`, `open-or-update-pr`, `request-reviewers`, `request-bot-review`, `reply-thread` (also resolves), `post-pr-comment`, `update-delivery`, `rebase`, `stop-runs`, `review-read`, `review-gates`, `create-review`, `notify`, `record-limit` (the failure record of a block at a round limit, AC-702.13), `report-failure`, `schedule` (due time), `log` and `lead` (a Team Lead action). A write that must not happen twice has an `idempotencyKey`.

### 4.2 Idempotency keys

| Write | Key and lookup |
|---|---|
| Question round, story message | Hidden marker `railhand:<key>:<kind>-<n>` in the comment or file |
| Sub-task | Story key and part number in the sub-task property or file |
| Draft PR | Branch name: `findPullRequest` before `openDraftPullRequest` |
| Commit | The commit message ends with the trailer `Railhand-Unit: <unit id>`, so a retry finds it with `git log` |
| Thread reply | Thread ID in `handledThreadIds`, and the hidden marker `<!-- <idempotencyKey> -->` at the end of the reply. Before the write the action reads `listReviewThreads` and skips the reply when a comment of the thread has the marker |
| PR comment (the rebase comment and the cancel comment) | The same marker at the end of the review body. Before the write the action reads `listReviews` and skips the post when a review body has the marker |
| Review comment | Fingerprint marker (AC-320.6) |
| Review of a review request | Hidden key at the end of the review body. `listReviews` first |
| Notification, spec publish, new spec review, dependency links | The key in `handled.commentIds` |
| Decisions | Hidden key after the entries in `decisions.md` |

A write that is not idempotent and that the engine cannot find in the external system is sent once and is not repeated by the HTTP helper (`retries: 0`, AC-812.2): the PR review create (also its second call of AC-1208.2), the thread reply, the draft PR create, the Jira sub-task create, the Jira comment and the Jira attachment upload. When such a write fails, the engine repeats the whole action, and the lookup of the table above finds the marker of a write that did happen (D-47).

Persisted story files (D-20): A JSON file that the engine wrote in the story folder (`delivery.json`, the outcome files, `tasks.json`, `spec/spec.json`, `spec/links.json`, `gate-reports.json`) and that is broken or has the wrong shape is a `permanent` error that names the file. Only a missing file means "empty". A broken `delivery.json`, `tasks.json`, outcome file or `spec/spec.json` does not stop the read of its story, and the story is blocked (AC-318.39). The tick logs each error as a warning. These files are not the saved state of AC-809.1, so `run-once` does not end with code 1 for them. WHEN the tick cannot read another of these files it logs "The story could not be read" with the file name and skips that story. The `lead status` snapshot, the breaker file and the story list of the web page skip a bad file or entry on purpose, because they only show it. A bad `knowledge-answers.json` only means that the approval question is asked again.

### 4.3 File layout

| File | Content |
|---|---|
| `src/workflow/decide.ts`, `start-step.ts`, `status-sync.ts` | `decide`, `decideStart`, open status writes |
| `src/workflow/story-steps.ts`, `control-steps.ts`, `resume.ts` | Dispatch per state, `cancel`, `resume`, needs refinement |
| `src/workflow/analyze-steps.ts`, `knowledge-step.ts`, `refine-steps.ts`, `spec-steps.ts`, `subtask-plan.ts`, `review-steps.ts`, `pr-fix-steps.ts` | Rules of story states |
| `src/workflow/part-steps.ts`, `plan-steps.ts`, `code-steps.ts`, `delivery-steps.ts`, `pr-steps.ts`, `rebase-steps.ts`, `base-check.ts` | Rules of part states |
| `src/workflow/derive.ts` | `deriveStoryState` |
| `src/workflow/dependencies.ts` | Graph, cycle check, touches overlap |
| `src/workflow/plan-check.ts` | FR-309 code check |
| `src/workflow/working-days.ts` | Reminder time |
| `src/actions/executor.ts`, `action-meta.ts` | Run actions, save state, write the run log, the tables of the action kinds |
| `src/actions/instant-failures.ts`, `holds.ts`, `heavy-actions.ts` | Waits, breakers and slots of the actions of the tick |
| `src/actions/git.ts`, `part-branch.ts` | Commit, push, rebase, fetch with `gitAuthEnv` |
| `src/actions/review-mapping.ts` | Finding to line mapping from the patch |

### 4.4 Test seams

| Unit | Signature | Test doubles |
|---|---|---|
| Decision | `decide(record, obs, cfg, now): Action[]` | none |
| Derived state | `deriveStoryState(ownState: StoryState, parts: PartRecord[]): StoryState` | none |
| Dependencies | `buildDependencies(spec: SpecPart[], plans: PlanTasks[], parts: PartRecord[], generatedPaths?: string[]): { edges: Edge[]; cycle?: number[] }` | none |
| Plan check | `checkPlan(part: SpecPart, tasks: PlanTask[]): Finding[]` | none |
| Line mapping | `mapFindings(findings: Finding[], options: { minSeverity, maxComments, patchLines, posted }): MappedReview` | none |
| Executor | `new ActionExecutor(ports, services, stateStore, runLog, clock, options)`, where `services` holds the interfaces of `src/engine/services.ts`: `UnitService.run(unit)`, `GateService.run(input)` (also `runPullRequest` and `install`), `KnowledgeStep.prepare(repository, story, options)` (also `answer` and `ensureSource`), `FailureSink.report(failure: StepFailure)`, which keeps the failure for the next Team Lead tick, and `ProfileService` | core-testkit fakes for all ports, and simple fakes of the service interfaces |

### 4.5 Waiting limits and failed actions (D-39)

These rules were decided during implementation (NFR-05).

- A required CI check that is not completed blocks the part with a notification after 4 times `ci.waitMinutes` since the push. A bot review that does not arrive blocks the part after 2 times `ci.waitMinutes` since the request. After `resume` both waits count from the time of the resume.
- Moved default branch before the PR exists: after the pre-PR gates and the local commit, a part without a PR runs the step `rebase check`. It runs `git fetch` and lists the commits `HEAD..origin/<default>`. When the branch moved, the part goes from `AI_REVIEW` to `REBASING` and runs the normal rebase steps. When the gates pass after the rebase, the part returns to `AI_REVIEW` without a PR comment. When Gate 6 had not passed yet, it runs now. When it had passed, it does not run again: the part checks the default branch once more, and it pushes when the branch did not move or no check is left. The part stops checking after 3 times `limits.maxFixRounds` rebase steps (AC-316.5). After that the review goes on and the PR rules take over.
- A failed action that runs in the tick (push, PR, comment, rebase, review read, tracker and docs writes) is handled like a failed unit: a wait, the retry limit `teamLead.maxTransientRetries` and the breaker of its system. `resume` resets the counters.
- `commit-push`, `rebase`, `review-read` and `review-gates` take one slot of `limits.maxParallelRuns` while they run, and they wait while the kill switch is on.
- A failed action that the Team Lead does not decide on (a `BLOCKED`, `CANCELLED` or `DONE` story, the kill switch, a Team Lead action) waits in memory before it runs again.
- A review request is decided by the story, not by the model result: a story file with `type: review` or a PR URL that a configured code host accepts (`railhand review <url>`) goes from `ANALYZING` to `REVIEWING` at once (D-30). The kind that the model returns never changes this.
- WHEN no linked issue can be read, the tracker message and the posted review say so (AC-320.2).
- The notices `pr-ready` (AC-314.1) and `story-ready` (AC-315.3, and AC-320.7 of a finished review) go to the owner only. Questions, the spec review, reminders and blocks of the workflow still go to the reporter and the assignee.

## 5. Test cases

Tests of `decide` use a record and an observation from the helpers in `test/builders.ts`. Other rows use the executor, the CLI or a temp git repository.

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-301 | AC-301.1 | the same record and observation | `decide` twice | deep-equal action lists |
| TC-302 | AC-301.2, AC-301.3 | a story with a due spec publish | executor with `--dry-run` | JSON lines printed, fake ports record zero writes |
| TC-303 | AC-302.1, AC-302.2 | a start request, then the same request again | two ticks | one record with `ANALYZING`, second tick logs `duplicate-start` |
| TC-304 | AC-302.3 | an issue in status `Closed` (final) | start | no record, one message with the reason |
| TC-305 | AC-302.4 | local mode, two start requests with owners `jdoe` and `other` | tick | both are tracked, because the orchestrator does not filter by the owner |
| TC-306 | AC-303.2 | result `kind: review` with a URL that is not in the story text | decide | a question round, no review flow |
| TC-307 | AC-303.1, AC-303.3 | `analyze-requirements` result with no questions, Gate 0 passed | decide | `set-state SPEC_DRAFTING` |
| TC-308 | AC-304.1 | result with 3 questions | decide | one `post-questions` with 3 items, `notify` to reporter and assignee, `NEEDS_REFINEMENT` |
| TC-309 | AC-304.2 | answered round 2 asked from `SPEC_DRAFTING`, `decisions.md` has `DEC-001` to `DEC-003` | decide | `decisions.md` gets `DEC-004` with the exact answer text, state `SPEC_DRAFTING` |
| TC-310 | AC-304.3 | 5 rounds done, new questions | decide | `BLOCKED` |
| TC-311 | AC-304.4 | round posted Friday 10:00Z, now Tuesday 10:01Z, 2 working days | decide | one `notify` of kind `reminder`. At Tuesday 09:59Z: none |
| TC-312 | AC-305.1 to AC-305.3 | Gate 1 fails 3 times | decide after each round | `fix-spec` rounds 1 to 3, then `BLOCKED`. With a pass: `publish-spec`, `SPEC_REVIEW` |
| TC-313 | AC-306.1 to AC-306.4 | `SPEC_REVIEW` with new comments only, then `changes-requested`, then `approved` | decide | nothing, then `fix-spec` and `start-new-review`, then `upsert-subtasks` and parts `PLANNING` |
| TC-314 | AC-307.1, AC-307.2 | sub-task upsert after a crash with the sub-task already created | executor | fake tracker has one sub-task titled `[AI] 01 Add endpoint` |
| TC-315 | AC-307.3, AC-317.2 | approved changed spec: part 1 unchanged, part 2 changed, part 3 removed, part 4 `DONE` | decide | part 2 `PLANNING`, part 3 sub-task closed, parts 1 and 4 unchanged |
| TC-316 | AC-308.1 | plans of parts 1 and 2 both touch `pom.xml` | `buildDependencies` | edge 1 to 2 |
| TC-317 | AC-308.2, AC-308.4 | replan of part 1 touches a file of part 2 in `CODING`. A dependency cycle after the plan review, also at the fix round limit | `buildDependencies`, `decide` | edge 2 to 1. A `fix-plan` round, and at the limit the part is `BLOCKED` and not the story |
| TC-318 | AC-308.3 | an edge created by a person | rebuild | the edge stays |
| TC-319 | AC-309.2, AC-309.5 | tasks with a cycle, and a part with `REQ-003` not in any task. A plan that fails the check, also at the fix round limit | `checkPlan`, `decide` | two findings `HIGH`. A `fix-plan` round, and at the limit `BLOCKED` |
| TC-320 | AC-309.1, AC-309.3, AC-309.4 | plan passes the code check, `review-plan` has one `HIGH` finding, then none | decide | `fix-plan`, then `attach` of three files with `-v2` and `PLANNED` |
| TC-321 | AC-310.1 | parts 1 and 2 `PLANNED`, part 2 blocked by 1, `maxParallelParts: 1` | decide | only part 1 gets `create-checkout` |
| TC-384 | AC-310.1, AC-310.4 | `maxParallelParts: 1`, part 1 `BLOCKED` in `CODING` or `PR_REVIEW`, part 2 blocked by 1, parts 3 and 4 `PLANNED`. A unit of the blocked part that still runs, then ended | `decide`, `decideLead` | only part 3 starts. The unit of another part waits while the unit of the blocked part runs, then it starts |
| TC-385 | AC-310.5 | `maxParallelParts: 1`, a `resume` of a blocked part while a slot is free and a part is `PLANNED`, and while another part is in `CODING` | `decide`, `decideLead` | the resumed part returns to its state before and no new part starts. A part blocked in `PLANNING` takes no slot. The Team Lead runs the units of one part at a time, also with free run slots, and the lower part number goes first |
| TC-322 | AC-310.2, AC-310.3 | `implement-part` returns `planProblem` | decide | `report-failure` kind `agent`, part stays `CODING` |
| TC-323 | AC-311.1, AC-311.2 | Gate 3 fails in 3 rounds | decide | `fix-gate` 3 times, then `BLOCKED` |
| TC-324 | AC-312.1, AC-312.2 | gates passed, an open PR exists for the branch | executor | `commit-push`, `updatePullRequest` called, `openDraftPullRequest` not called |
| TC-325 | AC-312.3 | gate report and links | `open-or-update-pr` | body has links to sub-task, story, spec part and blocking PRs when they are browser URLs, safe key labels when they are not, a real `https://github.yourcompany.example/yourcompany/sample/issues/1` URL unchanged, and no tool name |
| TC-326 | AC-312.4, AC-312.5 | one required check failed, one not started after 31 minutes | decide | `FIXING` with a 200-line excerpt, and a report line for the missing check |
| TC-327 | AC-312.6 | profile `autonomy: unverified` | `open-or-update-pr` | label `not-verified` |
| TC-328 | AC-313.1 to AC-313.3 | a bot thread and a human thread, `handle-pr-comment` returns `fix` | decide and execute | fix round, reply with commit link, only the bot thread resolved, thread ID saved |
| TC-329 | AC-313.4, AC-313.5 | bot loop at the limit with 2 open threads, and a second repo with `botReviewer: none` | decide | `HUMAN_REVIEW` with the 2 threads in the body. Second repo: no bot actions and the report says "bot review skipped" |
| TC-884 | AC-313.6 | a thread with an address of a person, of a bot and of an earlier reply, a token and a secret in the comment of the person, an address in another thread, and a reply with all of them and a link | `reply-thread` | only the address of the person stays, all other values are masked, the link and the hidden key stay |
| TC-330 | AC-314.1, AC-314.2 | checks pass, bot done, then PR merged, then another PR closed | decide | draft kept (no `mark-ready`), reviewers, notify, `remove-checkout`, then `DONE`, then `BLOCKED` |
| TC-331 | AC-315.1, AC-315.2 | set 1: `PLANNED`, `PLAN_REVIEW`. Set 2: `CODING`, `PLANNED`. Set 3: `HUMAN_REVIEW`, `DONE`. Set 4: `DONE`, `DONE`. Set 5: `BLOCKED` with `stateBefore: PLANNED`, `PLANNED`. Set 6: set 2 with story own state `NEEDS_REFINEMENT`. Set 7: set 2 with own state `SPEC_REVIEW`. Set 8: no part, own state `PLANNING` | `deriveStoryState` | `PLANNING`, `IMPLEMENTING`, `HUMAN_REVIEW`, `DONE` (story end), `PLANNING`, `NEEDS_REFINEMENT`, `SPEC_REVIEW`, `PLANNING` |
| TC-332 | AC-315.3 | last part becomes `HUMAN_REVIEW`, later all `DONE`. A story with one PR and one with two PRs | decide | one message with all PR links, later story `DONE`. The notice has the PR link as its place for one PR, and for two PRs it lists both links and keeps the story as its place |
| TC-333 | AC-316.1 to AC-316.4 | PR in conflict, `resolve-conflicts` succeeds, gates pass. A continue with conflict markers, and a resolve run with a `planProblem` | decide and execute with a temp git repo | `--force-with-lease` push, PR comment with file list, state before restored. At the round limit: `BLOCKED` with files. After the return the rebase counter is 0. A file with markers stays a conflict and nothing is committed, and a `planProblem` blocks the part |
| TC-334 | AC-317.1 | `needs-refinement` signal while a part is `CODING` | decide | after the unit ends, `NEEDS_REFINEMENT`, after answers `ANALYZING` |
| TC-335 | AC-318.1, AC-318.2 | cancel with two running parts and one open PR, and resume of a blocked part | decide and execute | part runs stopped first, no branch deleted and no PR closed on the fake code host, one PR comment, `CANCELLED`. Resume: counter reset, `stateBefore` |
| TC-336 | AC-319.1 | story `type: bug` | Gate 1 config | sections `Symptom`, `Root Cause`, `Fix`, `Verification`, developer skills include `bug-fix-test-first` |
| TC-337 | AC-320.1, AC-320.2 | merged PR, and an open PR with no issue key | start review | stop with message. Open PR: review uses PR text and says "no linked issue" |
| TC-338 | AC-320.3, AC-320.4 | review request | decide | units in order: knowledge, `analyze-requirements`, Gate 5 diff checks, two reviews. No build command runs |
| TC-339 | AC-320.5, AC-320.6 | 25 findings: 3 `LOW`, 1 already posted, 2 on lines outside the patch, 19 on patch lines, `review.maxComments: 10` | `mapFindings` and `create-review` | one review with event `COMMENT`: 10 inline comments and 11 findings in the body (9 over the limit and the 2 outside the patch). Fingerprints are 16 hex characters |
| TC-340 | AC-320.7 | review done, then `resume` with one new finding. A review with no posted review, and a stopped review | decide | message with counts and link, `REVIEWED`. The notice goes to the owner only and has the review link as its place, or the link of the pull request. After resume: one new comment only |
| TC-341 | AC-302.5 | mode `service`, label added by `asmith` | start | owner `asmith` |
| TC-342 | AC-303.4 | Gate 0 fails with one failed check note "no target repository" and no questions, then a case without notes | decide | one round with that question, then `BLOCKED` |
| TC-343 | AC-312.7 | profile `autonomy: build-only` | gates and PR | `commands.build` ran, report line "not run (build-only)", label `not-verified` |
| TC-344 | AC-320.8 | tracker `atlassian` | `railhand review https://github.com/o/r/pull/1` | exit 2 with the text of AC-320.8 |
| TC-345 | AC-303.5 | knowledge service returns `needs-approval`, then the answer "approve" | decide | approval round posted, `NEEDS_REFINEMENT`, then the knowledge step again. `decisions.md` unchanged, refinement counter unchanged |
| TC-346 | AC-321.1, AC-321.2 | a `pr-fix` story with a valid pull request URL and ready knowledge, one with no URL, one with the URL of an unknown host, and pull requests that are closed, from a fork, from the base branch or against another base branch | decide, then `adopt-pr` on a fake code host with an open pull request | `adopt-pr` and `IMPLEMENTING`, no `analyze-requirements`. The part is `PR_REVIEW` with the branch and the pull request, one sub-task exists. All the others are `BLOCKED` with a message |
| TC-347 | AC-321.3, AC-321.6 | part `PR_REVIEW` of a `pr-fix` story with a bot thread, a human thread, a thread whose newest comment has the marker, a resolved thread, `botReviewer: copilot` and more open threads than `limits.maxFixRounds` | decide | `handle-pr-comment` for the first open thread only, no `request-bot-review`. When all are handled: `HUMAN_REVIEW`, notify, `remove-checkout`, no `open-or-update-pr` and no `request-reviewers`. A required check that does not start in time gives no `open-or-update-pr` |
| TC-348 | AC-321.4, AC-321.5 | the answer `fix` for a human thread, then for a bot thread, and a pull request with a conflict | decide and execute with a temp git repository | gates 2 to 5 only, commit type `fix`, push to the branch of the pull request, a reply with the commit link on both, only the bot thread resolved, title and body of the pull request unchanged. The push after the rebase uses `--force-with-lease` |
| TC-349 | AC-321.5 | a `pr-fix` part with a human thread and a bot thread, and a fix that changes a file | the code gates | every code gate request has the `touches` `**`, and the story reaches `HUMAN_REVIEW` |
| TC-350 | AC-317.3 | `set-state` to `SPEC_DRAFTING`, to `NEEDS_REFINEMENT`, to a state with the reason `resume`, and to `CANCELLED`, on a tracker with `clearRequest` | the executor | `clearRequest` is called once for each of the last three, and not for the first |
| TC-351 | AC-304.5 | a question with options USD, EUR and "No currency handling", and the answers `C`, `b: because of the contract`, `D: Swiss francs`, `Use EUR` and `E` | `chosenOption`, `optionLines`, and the answered round in `decide` | the text of option C, EUR with the note, `other: Swiss francs`, no chosen option for the last two. The entry has the context and the option lines |
| TC-352 | AC-304.5 | one entry with context, options, answer `B` and chosen option | the executor `record-decisions` | `decisions.md` has the lines `Question`, `Context`, `Options`, `Answer` and `Chosen option` |
| TC-353 | AC-302.5, AC-213.1, AC-213.2 | local mode, `user.email` is a git address that no tracker user has, the tracker gives the account `acc-77` with `currentUser` | a story added with the login `local` | the story is owned by `acc-77`, `findUserByEmail` is never called with the git address, and a tracker without `currentUser` gives no tracker account |
| TC-354 | AC-313.2 | `PrCommentSchema` with `needsHuman` true, false, omitted and non-boolean, `handle-pr-comment` returning `reply` with `needsHuman: true`, `PR_REVIEW` with `delivery.needsHumanThreads` and no open threads, `resume` of the blocked part, and `update-delivery` append and clear | schema parse, `decide`, `resumePart`, executor | schema accepts optional boolean and rejects bad type, `afterBotComment` posts reply, saves `needsHumanThreads` and returns to `PR_REVIEW`, `threadStep` blocks the part instead of `HUMAN_REVIEW`, `resume` clears `needsHumanThreads` |
| TC-378 | AC-313.4, AC-313.7 | `PR_REVIEW` with `delivery.needsHumanThreads`, an open bot thread and `botRounds` at `limits.maxFixRounds`, then `resume` of the blocked part | `decide` | `BLOCKED` with both threads in the reason, no agent run and no change of the pull request. `resume` clears `needsHumanThreads` and sets `botRounds` to 0 |
| TC-355 | AC-318.3 | `CANCELLED` and `DONE` stories, a `DONE` sub-task of an active story, and a queued `resume` request for a `CANCELLED` story | `resume` and `cancel` commands and tick | refused with exit code 2 and a message naming the state, and the queued request goes to `requests/failed/` |
| TC-356 | AC-308.5 | two independent plans both listing files under `generatedPaths` (for example `build/lcov.info` with `generatedPaths: ['build/']`), tracked build files (`pom.xml`), and `observeStory` reading `generatedPaths` | `buildDependencies`, `decide`, `observeStory` | no overlap edge for generated paths, tracked overlap still adds an edge, and `observeStory` passes `generatedPaths` from ports |
| TC-359 | AC-316.5 | Gate 6 passes for a part without a pull request. The default branch moved, then did not move | decide and execute with a temp git repository | the next action is a rebase check. A moved default branch gives `REBASING`, a rebase, conflicts if any, and Gates 2 to 5 again. An unchanged default branch gives the push and `write-pr-description`, with no pull request before the check. The return to `AI_REVIEW` sets the rebase counter to 0 |
| TC-361 | AC-310.2 | part 1 is merged on the default branch before part 2 starts coding | `start-coding` and `create-checkout` with a real remote | the checkout of part 2 is a new full clone and its branch starts at the merged head of the default branch |
| TC-362 | AC-312.3, AC-312.8 | local tracker and spec links, paths in model text, a gate finding, a gate report line, a warning and an open comment, allowed URL and relative path examples, web routes that start with `/users/`, `/home/` or `/root/`, and the home folder alone | `open-or-update-pr` with a fake code host and the real `markdown` module | safe key labels in `## Links`, no code host write call on a path, a permanent error with the section, line and type and no path value, updated bodies checked again, and a safe retry opens or updates the pull request |
| TC-363 | AC-316.3, AC-316.5, AC-316.6 | a rebase after a passed Gate 6, with and without a pull request. A part that was implemented again after its review. The check limit | decide and execute with a temp git repository | Gates 2 to 5 run and Gate 6 does not. A part without a pull request checks the default branch again, then pushes and asks for the description. At the check limit it pushes after the gates. The part that was implemented again runs Gate 6 |
| TC-364 | AC-316.3, AC-316.7 | a part with a pushed branch and a checkout. A person pushes a commit to the branch: before a rebase, before agent work, while the checkout has its own commit, and after the rebase started. A rebase of the orchestrator that is not pushed yet | the executor with a temp git repository | the commit of the person stays on the remote. A branch that is only behind is fast forwarded. Own and foreign commits, and a refused push, block the part with a message. The own rebase does not block |
| TC-365 | AC-316.7 | a person merges the default branch into the part branch, with an own change in the merge commit and without one | `rebase` step `start` | the merge with an own change blocks the part and stays on the remote. The clean merge does not stop the rebase |
| TC-885 | AC-316.36 | a part in `HUMAN_REVIEW` with a conflict, and the process stops after `remove-checkout` at the end of the rebase | ticks with a temp git repository | the checkout is made again, the part is `HUMAN_REVIEW`, there is one PR comment, the pushed branch is unchanged and nothing is blocked |
| TC-886 | AC-316.36 | a part in `REBASING` that gives way to an earlier part (Gate 5), and the process stops after `remove-checkout` | ticks with a temp git repository | the part is `PLANNED` and nothing is blocked |
| TC-367 | D-20 | a broken `spec.json`, `links.json` and `gate-reports.json`, the same files missing, and a story with a broken `links.json` in the web page | the readers and `listStories` | a broken file is a `permanent` error with the file name, a missing one is empty, and the story list still shows the story without the spec link |
| TC-368 | AC-302.6 | a start request that fails once, one whose issue cannot be read, and one with a permanent error | ticks | the next poll tries again and no story is made for an issue that was not read, and a permanent error ends the request |
| TC-369 | AC-317.4 | a status write that fails for a story, a sub-task and a cancelled story, a used `resume` request and a later block or review, and a removed sub-task | ticks | the status is written later, the old request resumes nothing, and a removed sub-task keeps no open write |
| TC-370 | D-20, AC-318.1, AC-318.2 | a story in `SPEC_REVIEW` with a broken `spec.json`, then `resume` and `cancel`. A second story in `IMPLEMENTING` with a broken `spec.json` and a `cancel` that is not used yet | ticks | `BLOCKED` with one notification without a path, no second one in the next tick, `BLOCKED` again after `resume`, then `CANCELLED`. The second story becomes `CANCELLED` with no block notification |
| TC-386 | D-20, D-159, AC-318.39 | a story in `IMPLEMENTING` with a blocked part with an open PR and a broken `delivery.json`, and a part with a broken `tasks.json`, then `resume` and `cancel` | ticks | `BLOCKED` with one notification that names both files and no path of the computer, `BLOCKED` again after `resume` with the part still blocked and no failed action, then `CANCELLED` with one PR comment |
| TC-387 | D-20, D-159, AC-318.39 | a story in `SPEC_DRAFTING` with a pending outcome and a broken outcome file, then the file removed and `resume`, then a broken file again and `cancel` | ticks | `BLOCKED` with one notification that names the file, the pending outcome is not used, then `SPEC_DRAFTING` again and `CANCELLED` |
| TC-388 | AC-318.2, AC-318.39 | a story that a broken `delivery.json` of a blocked part blocked, then the file repaired | `resume` and tick | the story is `IMPLEMENTING` and the part is not `BLOCKED` |
| TC-2017 | AC-318.39, AC-809.1 | a story with a broken outcome file and a story with a due unit | `run-once` | the first story is `BLOCKED`, the other one runs, no error output, exit 0 |
| TC-371 | AC-302.5, AC-302.7 | an issue that a colleague reported, with and without a tracker account of the configured person, and a lookup that fails. Modes `local` and `service` | `start <key>` from the command line, from a request file and from the web page | in `local` mode the owner is the tracker account, else `user.name`, and the request is explicit. A short lookup error fails the start. In `service` mode the owner is the reporter |
| TC-372 | AC-302.8 | a tracked story that `listActive` leaves out, of the configured person and of another person | `start <key>` and the web page | for the own story `acceptStart` is called again and the record stays. For the other story there is no call, and the web page says that it is already tracked |
| TC-2010 | AC-302.49, AC-1102.49 | a story that the tracker took and that has no record, and a `start <key>`, both with an issue that has a repository and a pull request link. A `markdown` story with both | a tick, `start <key>`, `readIssue` | the record has the repository and the pull request URL, and `readIssue` of `markdown` gives both |
| TC-2012 | AC-314.49 | a part that is ready for review, a part that the workflow blocks, and a block of the Team Lead for a part and for the story | decide, lead actions | the notifications of a part have its number in `part`, and the notification of the story has none |
| TC-379 | AC-318.4 | an active story with a blocked part, with a sub-task key of `markdown` and of Jira | `cancel <sub-task>` with and without `--issue`, and a queued `cancel` request | exit code 2 and a message that only a whole story can be cancelled, the request goes to `requests/failed/`, and nothing changes |
| TC-380 | AC-318.4, AC-813.1 | an active story with a blocked part | `ControlApi.act(<sub-task>, 'cancel', user)` | refused with the same reason, no request file, and an audit event with `failed` |
| TC-466 | AC-307.42, D-162 | a story in `SPEC_REVIEW` with an approved spec whose two parts have the number 1, without and with existing sub-tasks | decide | no `upsert-subtasks` and no `close-subtask`, a notification, and `BLOCKED` with a reason that names the number and `spec/spec.json` |
| TC-467 | AC-309.42, D-162 | a plan with two tasks `T1`, where only the first one is in a cycle with `T2` | the code check of the plan | one `HIGH` finding that names `T1` |
| TC-2316 | AC-814.2, AC-303.3 | a story without a repository and an `analyze-requirements` result with `targetRepository: railhand/railhand` and catalog `{railhand: "public:railhand/railhand"}`, and a story whose record already has the canonical repository | decide | `set-state SPEC_DRAFTING` with `patch.repository` `public:railhand/railhand`, no `post-questions`, `write-requirements` gets the canonical value, and a record that already has the value gets no second patch |
| TC-2317 | AC-814.2, AC-814.4 | an answered `Q-REPOSITORY` round with the answers `A: https://github.com/railhand/railhand`, `Q1: other, https://github.com/railhand/railhand`, `railhand`, `public:railhand/railhand` and `railhand/railhand` | decide | one `set-state` to `ANALYZING` with `patch.repository` `public:railhand/railhand`, and `record-decisions` keeps the exact answer text |
| TC-2318 | AC-814.3, AC-814.4 | answers to `Q-REPOSITORY` that are a random word, a URL of another host, an SSH URL, an unknown host ID, an ambiguous short form or empty, then new questions at the round limit, a story without a repository, and stories in `ANALYZING` and `SPEC_DRAFTING` with a saved value that no configured code host reads | decide | no `patch.repository`, the decision keeps the answer, the limit gives `BLOCKED`, and the question names a URL, `host:owner/name` and `repositories.catalog`. A saved bad value gives no knowledge step and a new `Q-REPOSITORY` |
| TC-2319 | AC-814.2, AC-814.4, AC-303.3 | a story without a repository on a fake code host with catalog `{railhand: "github:railhand/railhand"}`, an analysis result with `railhand/railhand`, and another story whose analysis names no repository and whose `Q-REPOSITORY` answer is a URL | decide and execute | the first story reaches `SPEC_DRAFTING` with no question round. The second gets one `Q-REPOSITORY`, saves `github:railhand/railhand`, asks no second time and reaches `SPEC_DRAFTING` |

## 6. Traceability

| FR | TC | Task |
|---|---|---|
| FR-301 | TC-301, TC-302 | T-06 |
| FR-302 to FR-306 | TC-303 to TC-313, TC-341, TC-342, TC-345, TC-351, TC-352, TC-353, TC-368, TC-371, TC-372, TC-2010 | T-06 |
| FR-303, FR-814 | TC-2316 to TC-2319 | T-79 |
| FR-307 to FR-315 | TC-314 to TC-332, TC-343, TC-354 (T-69), TC-356 (T-73), TC-361 (T-78), TC-362 (T-81), TC-367 (T-07), TC-884 (T-07), TC-2012 (T-07), TC-466, TC-467 | T-07, T-69, T-73, T-78, T-81 |
| FR-310 | TC-384, TC-385 (D-157) | T-07 |
| FR-313 | TC-378 (D-154) | T-07 |
| FR-316 to FR-319 | TC-315, TC-333 to TC-336, TC-350, TC-355 (T-71), TC-359 (T-78), TC-363 (T-82), TC-364, TC-365, TC-369, TC-370 (T-07), TC-885, TC-886 (T-07) | T-07, T-71, T-78, T-82 |
| FR-318 | TC-379, TC-380 (D-155) | T-07 |
| FR-318 | TC-386 to TC-388, TC-2017 (D-159) | T-07 |
| FR-320 | TC-337 to TC-340, TC-344 | T-23 |
| FR-321 | TC-346 to TC-349 | T-23 |
