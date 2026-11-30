# Validation report: slice 02, workflow and Team Lead

Spec: `docs/spec/packages/core-engine/workflow.md` (FR-301 to FR-320, TC-301 to TC-345) and `docs/spec/packages/core-engine/team-lead.md` (FR-701 to FR-707, TC-701 to TC-730).
Code: `packages/core-engine/src/{workflow,actions,engine,lead}`, `src/commands/lead-status.ts`, with their tests.
All paths below are relative to `packages/core-engine/` unless they say otherwise.

## 1. Summary verdict

**PARTIAL, with 7 HIGH defects. Not ready to accept as is.**

What works:
- The structure is sound. `decide` and `decideLead` are pure: no `Date.now`, no I/O, no `process.env` in `src/workflow/` or in the pure `src/lead/` files.
- Every action union is handled in a `switch` that ends with `assertNever` (`actions/executor.ts:131-257`, `actions/lead-actions.ts:36`, `workflow/story-steps.ts:39`).
- Dry run writes nothing.
- Every TC ID of the slice has at least one test.
- The checks pass:
  - `npm run typecheck -w @railhand/core-engine` gives exit 0.
  - `npx eslint` on the 8 folders of the slice gives exit 0.
  - `npm test -w @railhand/core-engine` runs 776 tests: 775 pass, 0 fail, 1 skipped (the Windows-only TC-815, outside this slice). Coverage is 98.72 % of lines and 89.99 % of branches.
- Principle 6 (an LLM review can only reject) holds: plans and code pass only on deterministic checks plus "no CRITICAL or HIGH finding", and review requests only post `COMMENT` reviews.
- Principle 14 (writer and reviewer differ) holds through the prompt pack roles: `write-*` and `implement-part` are architect or developer, every `review-*` is quality-engineer.

The problems are at the seams between `decide`, the executor, the tick and the Team Lead, not in the pure rules:
- Many rules can never fire with real inputs, because real failures do not have the shape the rules expect. The unit tests build those inputs by hand.
- Two guarantees of the spec are broken at runtime:
  - Failed external writes are retried on every tick with no backoff and no limit (NFR-05, AC-702.1).
  - `resume` of a blocked story never resets its counters (AC-318.2).

Counts (ACs and TCs of the slice, see section 2):

| | OK | PARTIAL | MISSING | WRONG |
|---|---|---|---|---|
| ACs (74 workflow, 30 Team Lead) | 80 | 20 | 0 | 4 |
| TCs (45 workflow, 30 Team Lead) | 68 | 7 | 0 | 0 |
| Transitions of the state diagrams (section 2.3) | 37 | 1 | 2 | 0 |

## 2. Traceability

### 2.1 Workflow (FR-301 to FR-320)

| AC | Code | Test (file, TC) | Verdict |
|---|---|---|---|
| AC-301.1 | `workflow/decide.ts:12`, pure helpers in `workflow/*` | `test/workflow/decide-analyze.test.ts` TC-301, `test/actions/start-dry-run.test.ts` TC-301 | OK |
| AC-301.2 | `workflow/actions.ts:233`, `actions/executor.ts:131-257` | type check, all executor tests | OK |
| AC-301.3 | `actions/executor.ts:102-106`, `engine/orchestrator.ts:254-275` | `start-dry-run.test.ts` TC-302 | OK |
| AC-302.1 | `workflow/start-step.ts:39`, `actions/record-actions.ts:60-76` | `start-dry-run.test.ts` TC-303 | OK |
| AC-302.2 | `start-step.ts:30-32`, `record-actions.ts:62-66` | TC-303 | OK |
| AC-302.3 | `start-step.ts:33-38` | TC-304 | OK |
| AC-302.4 | `start-step.ts:14-18` | TC-305 | OK |
| AC-302.5 | `start-step.ts:39` (owner from the request) | TC-341 | OK |
| AC-303.1 | `actions/unit-inputs.ts:82-110`, `workflow/analyze-steps.ts:81-89`, `knowledge-step.ts:44-54` | TC-307 | PARTIAL: the knowledge step runs before the analysis only when the record already has a repository. Otherwise it runs in `SPEC_DRAFTING`. Related repositories are not located: `unit-inputs.ts:70-75` locates only the target. |
| AC-303.2 | `analyze-steps.ts:39-44` | `decide-analyze.test.ts`, `review-steps.test.ts` TC-306 | OK (see W-M5 about `record.kind`) |
| AC-303.3 | `analyze-steps.ts:52-63` | TC-307 | OK |
| AC-303.4 | `analyze-steps.ts:32-36,75-77` | TC-342 | OK |
| AC-303.5 | `knowledge-step.ts:31-32`, `refine-steps.ts:48-50`, `record-actions.ts:37-44`, `actions/knowledge-answers.ts` | TC-345 | OK |
| AC-304.1 | `step-helpers.ts:77-94` | TC-308 | OK |
| AC-304.2 | `refine-steps.ts:8-23,36-47`, `record-actions.ts:137-148` | TC-309 | OK |
| AC-304.3 | `step-helpers.ts:79-81` | TC-310 | OK |
| AC-304.4 | `refine-steps.ts:26-33`, `working-days.ts` | TC-311 | OK |
| AC-305.1 | `spec-steps.ts:37-47,87-94` | TC-312 | OK |
| AC-305.2 | `spec-steps.ts:63-74` | TC-312 | OK |
| AC-305.3 | `spec-steps.ts:50-60` | TC-312 | OK |
| AC-306.1 | `spec-steps.ts:56` | TC-313 | OK |
| AC-306.2 | `spec-steps.ts:112-127` | TC-313 | OK |
| AC-306.3 | `spec-steps.ts:120-121,58-59` | TC-313 | OK |
| AC-306.4 | `spec-steps.ts:97-109`, `tracker-actions.ts:140-159` | TC-313 | OK |
| AC-307.1 | `subtask-plan.ts:13-24`, `actions/subtask-input.ts:5-8` | TC-314 | OK |
| AC-307.2 | `tracker-actions.ts:143-152` (the tracker upserts by story key and part number) | `part-subtasks.test.ts` TC-314 | OK |
| AC-307.3 | `subtask-plan.ts:39`, `part-handlers.ts:117-124` | TC-315 | OK |
| AC-308.1 | `dependencies.ts:79-101`, `tracker-actions.ts:124-133`, `part-handlers.ts:98-114` | TC-316 | OK |
| AC-308.2 | `dependencies.ts:92-95` | TC-317 | OK |
| AC-308.3 | `dependencies.ts:84`, `part-handlers.ts:99-104` | TC-318 | OK |
| AC-308.4 | `plan-steps.ts:65-69,38-39` | TC-319 | PARTIAL: at the limit the part becomes `BLOCKED`, not the story as the AC says. |
| AC-309.1 | `plan-steps.ts:46-57,94-107`, `part-handlers.ts:71-75` | TC-320 | OK |
| AC-309.2 | `plan-check.ts:49-69` | `plan-check.test.ts` TC-319 | OK |
| AC-309.3 | `plan-steps.ts:18-20,80-87` | TC-320 | OK |
| AC-309.4 | `plan-steps.ts:22-26,60-78`, `part-handlers.ts:78-92` | TC-320 | OK |
| AC-310.1 | `part-steps.ts:16-36` | TC-321 | OK |
| AC-310.2 | `code-steps.ts:32-39`, `part-handlers.ts:127-144` | TC-322 | OK |
| AC-310.3 | `code-steps.ts:51-58`, `lead/apply-failure.ts:14-36` | TC-322 | OK |
| AC-311.1 | `code-steps.ts:101-112,128-135,158-162` | TC-323 | OK |
| AC-311.2 | `code-steps.ts:103-105` | TC-323 | OK |
| AC-312.1 | `code-steps.ts:120-135`, `delivery-actions.ts:15-48`, `git.ts:39-46` | TC-324 | OK |
| AC-312.2 | `pr-actions.ts:60-65` | TC-324 | OK |
| AC-312.3 | `pr-body.ts:84-98`, `pr-actions.ts:22-34` | TC-325 | OK |
| AC-312.4 | `pr-steps.ts:57-72` | TC-326 | OK (W-L5) |
| AC-312.5 | `pr-steps.ts:39-55` | TC-326 | OK |
| AC-312.6 | `pr-body.ts:96-98`, `pr-actions.ts:36-41` | TC-327 | OK |
| AC-312.7 | `workflow/autonomy.ts:14-24`, `pr-body.ts:55-59` | TC-343 | OK |
| AC-313.1 | `pr-steps.ts:136-137`, `engine/observe-parts.ts:46` | TC-328 | OK (W-M1 about the missing time limit) |
| AC-313.2 | `code-steps.ts:64-74`, `delivery-steps.ts:34-35`, `delivery-actions.ts:81-104` | TC-328 | OK |
| AC-313.3 | `pr-steps.ts:95-97`, `delivery-actions.ts:85-96` | TC-328 | OK |
| AC-313.4 | `pr-steps.ts:141-142,112-126` | TC-329 | OK |
| AC-313.5 | `pr-steps.ts:134` | TC-329 | OK |
| AC-314.1 | `pr-steps.ts` `humanReview`, `part-handlers.ts` | TC-330 | PARTIAL: draft is kept (no `mark-ready`). The notification goes to the reporter and the assignee (`step-helpers.ts`), not only to the owner. |
| AC-314.2 | `pr-steps.ts:75-78` | TC-330 | OK |
| AC-315.1 | `derive.ts:23-31` | TC-331 | OK |
| AC-315.2 | `derive.ts:4,24-26` | TC-331 | OK |
| AC-315.3 | `part-steps.ts:65-76` | TC-332 | PARTIAL: same recipients as AC-314.1. |
| AC-316.1 | `pr-steps.ts:81-93` | TC-333 | OK |
| AC-316.2 | `rebase-steps.ts:31-38`, `delivery-actions.ts:122-140`, `git.ts:84-107` | TC-333 | OK |
| AC-316.3 | `delivery-steps.ts:25-30`, `code-steps.ts:134` | TC-333 | PARTIAL: after a block and a resume the part returns to `PR_REVIEW`, not to the state before it (W-M3). The PR comment can be posted twice after a kill (W-M2). |
| AC-316.4 | `rebase-steps.ts:20-22` | TC-333 | OK |
| AC-317.1 | `control-steps.ts:62-64,80` | TC-334 | PARTIAL: the state changes at once, not "after the current step". A unit that ends later leaves an outcome that can block a changed part (W-L3). The test does not check "after the unit ends". |
| AC-317.2 | `subtask-plan.ts:31-41`, `tracker-actions.ts:106-121` | TC-315 | OK |
| AC-318.1 | `control-steps.ts:28-45`, `part-handlers.ts:147-170` | TC-335 | OK |
| AC-318.2 | `control-steps.ts:48-59`, `resume.ts`, `record-actions.ts:47-54` | TC-335 | **WRONG** for a story: the counter reset is dropped by the executor (W-H2). Correct for a part. |
| AC-319.1 | `spec-steps.ts:31-34`, `analyze-steps.ts:47-50`, `actions/part-inputs.ts:19-22,55` | TC-336 | OK |
| AC-320.1 | `actions/review-read.ts:51-61`, `review-steps.ts:92-98` | TC-337 | OK |
| AC-320.2 | `review-read.ts:10-33` | TC-337 | PARTIAL: "say so" reaches only the review agents. `ReviewReadDone.noIssue` (`types.ts:94`) is never read, so the review and the tracker message do not say it. |
| AC-320.3 | `review-steps.ts:75-98`, `engine/review-gates.ts:30-54`, `actions/review-checkout.ts` | TC-338 | PARTIAL: `analyze-requirements` runs before the PR read and, without a repository, before the knowledge step. Its result is discarded for the review: no `requirements.md`, and `review-units.ts:21-41` does not read it. See W-M5. |
| AC-320.4 | `review-gates.ts:31` (empty command list) | TC-338 | OK |
| AC-320.5 | `review-mapping.ts:109-133`, `actions/review-actions.ts:47-67`, core-api `ReviewInput` (event always `COMMENT`) | TC-339 | OK (W-L6) |
| AC-320.6 | `lead/snapshot.ts:10-13` | TC-339 | OK |
| AC-320.7 | `review-steps.ts:34-51,101-103` | TC-340 | OK |
| AC-320.8 | `engine/requests.ts`, `cli/runtime.ts:29` | `review-command.test.ts` TC-344 | OK |

### 2.2 Workflow test cases

All TCs from TC-301 to TC-345 have tests, and their tests would fail if the rule broke, with these exceptions:

| TC | Verdict | Why |
|---|---|---|
| TC-334 | PARTIAL | The test does not cover "after the unit ends". |
| TC-335 | PARTIAL | The story part of the test checks only the `patch` of the action (`test/workflow/part-control.test.ts:116-121`), never the saved record. That is why W-H2 is not found. |
| TC-338 | PARTIAL | The pure test checks the order "knowledge, diff checks, reviews" with the analysis left out. The executor test (`test/actions/review-flow.test.ts:62`) has the spec order only because its start request already has a repository. |

Every other TC is OK: TC-301 to TC-333, TC-336, TC-337, and TC-339 to TC-345.

### 2.3 State machines and story flow

The spec index (`requirements.md:116`) says "steps 1 to 17", but `workflow.md` has no numbered list of steps (see section 4). I checked every transition of the three diagrams of `workflow.md` section 2 instead.

Story machine: all transitions are present.
- The one difference: "SPEC_REVIEW to SPEC_DRAFTING on changes requested" is done inside `SPEC_REVIEW` (`spec-steps.ts:120-121`). This follows AC-306.3 ("stay in the review loop") but not the diagram.
- Extra, not in the diagram: `NEEDS_REFINEMENT` can return to `SPEC_REVIEW` (`refine-steps.ts:8-11`) after a `fix-spec` question.

Part machine:

| Transition | Verdict |
|---|---|
| PLANNING, PLAN_REVIEW, PLANNED, CODING, GATES, FIXING, PR_REVIEW, HUMAN_REVIEW, DONE, BLOCKED, CANCELLED, resume, spec change | OK |
| FIXING to GATES | PARTIAL: after a fix the part stays `FIXING` while the gates run (`code-steps.ts:59`). Only `CODING` goes to `GATES`. |
| AI_REVIEW to REBASING ("default branch moved, before the PR") | MISSING: nothing checks the default branch before the first PR. `startRebase` is called only from `PR_REVIEW` and `HUMAN_REVIEW` (`pr-steps.ts:157,173`). |
| REBASING to AI_REVIEW | MISSING (follows from the line above) |
| HUMAN_REVIEW to FIXING | OK, but on any CI failure, not only "after a rebase" |

Review machine: OK.

### 2.4 Team Lead (FR-701 to FR-707)

| AC / TC | Code | Test | Verdict |
|---|---|---|---|
| AC-701.1 | `lead/decide.ts:63` | TC-701 | PARTIAL: the function is pure, but breakers (`breaker.ts:70`), `readySince` (`engine/tick-run.ts:61`) and sink failures live only in memory, so a restart does change decisions. |
| AC-701.2 | `orchestrator.ts:318`, `:165` | TC-702 | OK |
| AC-701.3 | `apply-decision.ts:60`, `apply-misc.ts`, `apply-failure.ts:73` | TC-703 | PARTIAL: a `start`, also one with `LEAD-STARVATION`, is never logged (`to-actions.ts:19`). |
| AC-702.1 | `lead/failures.ts:67-106,121-143` | TC-704, TC-705, TC-729, TC-730 | WRONG with real inputs (H1, H1b, H3). The pure backoff and limit logic is right. |
| AC-702.2 | `failures.ts:131` | TC-706 | OK |
| AC-702.3 | `failures.ts:136`, `apply-block.ts:39-55` | TC-707 | OK |
| AC-702.4 | `actions/unit-actions.ts:58-59` | TC-708 (only `checkAdvice`) | PARTIAL: a retry of a step that has no counter (`implement-part`, `analyze-requirements`) counts no round. |
| AC-702.5 | `apply-failure.ts:40-45` | TC-704 | PARTIAL: honored for unit starts, ignored for instant actions (H1). |
| AC-702.6 | `apply-block.ts:123-124`, `start-units.ts:22-26` | TC-709 | OK |
| AC-702.7 | `decide-failures.ts:47-56`, `tick.ts:85-88` | TC-710 | WRONG in production (H3). Only units that are ready in the same tick wait. |
| AC-703.1 | `start-units.ts:87-95`, `orchestrator.ts:223-226`, `crash.ts:11-29` | TC-711 | OK. Orphans are found only through a stale lock. |
| AC-703.2 | `failures.ts:124` | TC-712 | OK |
| AC-703.3 | `health.ts:8-20`, `snapshot.ts:31-47` | TC-713 | PARTIAL (M3) |
| AC-703.4 | `health.ts:49-52`, `apply-misc.ts:9-14` | TC-711 | PARTIAL: the count resets only because the key is the unit ID. The reset rule has no test. |
| AC-703.5 | `health.ts:26-38`, `start-units.ts:80-98` | TC-714 | PARTIAL (M1) |
| AC-703.6 | `breaker.ts`, `decide.ts:41-55`, `start-units.ts:34-42` | TC-715 | WRONG in production (H1, H3, M2) |
| AC-703.7 | `decide.ts:10-12,64` | TC-716 | OK. An advisor run cannot be stopped (`apply-failure.ts:85`). |
| AC-704.1 | `build.ts:87-90`, `runs/profiles.ts:19,74-82` | TC-717 | OK |
| AC-704.2 | `advisor.ts:70-93` | TC-718 | PARTIAL (H2). `state` is the story state, not the part state. |
| AC-704.3 | `advisor.ts:8-47` | TC-708, TC-719 | OK |
| AC-704.4 | `apply-failure.ts:84-89`, `advisor.ts:164-166` | TC-717 | OK |
| AC-704.5 | `failures.ts:35-38,128` | TC-720 | PARTIAL (M4) |
| AC-704.6 | `failures.ts:110`, `apply-failure.ts:78` | TC-721 | OK |
| AC-704.7 | `apply-failure.ts:62-65`, `decide-failures.ts:31-45` | TC-722 | OK |
| AC-705.1 | `report.ts:37-62`, `apply-block.ts:90-97` | TC-723 | PARTIAL (M5) |
| AC-706.1 | `records.ts:41-61` | TC-724 | PARTIAL: the log excerpt is empty for agent failures (H2). |
| AC-706.2 | `records.ts:63-66,104-122` | TC-724 | OK |
| AC-706.3 | `crash.ts:43-103` | TC-725 | OK |
| AC-707.1 | `priority.ts:26-60`, `start-units.ts:108-121` | TC-726 | OK |
| AC-707.2 | `priority.ts:43-60` | TC-727 | PARTIAL: `readySince` is in memory, so with `run-once` starvation never fires. |
| AC-707.3 | `commands/lead-status.ts`, `engine/status.ts` | TC-728 | PARTIAL (H4) |

Team Lead test cases: TC-704, TC-710, TC-715 and TC-728 are PARTIAL, because each builds by hand a failure or unit shape that production code never makes. The other 26 TCs are OK as unit tests.

## 3. Defects

IDs: `W-*` are from the workflow review, `H*`, `M*` and `L*` are from the Team Lead review.

### HIGH

**H1 / W-H1: a failed instant action is retried on every tick, with no backoff, no limit and no breaker.**
- Where: `actions/executor.ts:59-63,107-121`, `engine/orchestrator.ts:267`, `lead/decide-failures.ts:83-85`, `lead/apply-failure.ts:40-45`.
- Spec: AC-702.1, AC-702.5, AC-703.6, NFR-05.
- What is wrong:
  - External writes such as `commit-push`, `open-or-update-pr`, `post-message`, `post-pr-comment`, `rebase`, `review-read` and `create-review` are not units. They run inside the tick.
  - A failure gets the constant unit ID `<key>:<action.kind>`.
  - `decide` emits the action again on every tick, and nothing checks the saved due time first.
  - The Team Lead finds the old decision by the same unit ID, so it never decides the failure again. It only writes `release` once the first wait is over.
- Proof: `scratchpad/v02probe/instant.ts` prints `first: resolve LEAD-TRANSIENT`, `second within wait: []`, `third after wait: ["release"]`. The failure is never counted and never reaches `LEAD-TRANSIENT-LIMIT`.
- Effect: during a GitHub outage, `serve` retries every write on every poll without end.
- Fix: give each failed attempt its own ID (for example add a counter), and run the instant actions of a story only when it has no due wait. Also stop the instant writes of a system whose breaker is open.

**W-H2: `resume` of a blocked story never resets its counters.**
- Where: `workflow/control-steps.ts:52-56` sends `patch: { counters: {...} }`. `actions/record-actions.ts:47-54` (`applyPatch`) has no branch for `counters`.
- Spec: AC-318.2.
- Proof: `scratchpad/v02probe/resume.ts` calls `applyPatch` with `{ counters: { refinementRounds: 0, specFixRounds: 0 } }` and the record keeps `5` and `3`.
- Effect: a story that was blocked at `maxRefinementRounds` or `maxFixRounds` is blocked again on its first new round after `resume`. TC-335 checks only the action, so the test passes.
- Fix: apply `patch.counters` in `applyPatch`, and add an executor test that resumes a blocked story and reads the saved record.

**H1b: transient failures use up fix rounds.**
- Where: `actions/unit-actions.ts:56-60`, `lead/apply-decision.ts:72-75,93`.
- Spec: AC-702.1 ("not counted as a fix round").
- What is wrong: `partCounter` and `increments` go up even when the unit failed. The "uncount" only covers `fix-spec` in `SPEC_DRAFTING`. It misses `fix-spec` in `SPEC_REVIEW` and all part loops (`gateRounds`, `ciRounds`, `rebaseRounds`, `botRounds`).
- Fix: increase the counter only when `result.ok` is true.

**H2: agent failures carry no log excerpt.**
- Where: `actions/unit-actions.ts:13-30`.
- Spec: AC-704.2, AC-705.1, AC-706.1.
- What is wrong: a failed agent unit has no `logExcerpt`, only `runDir`. So the advisor incident, the block report and the failure record all have an empty log, for exactly the failures that go to the advisor.
- Fix: read the masked tail (at most `maxLogLines`) of the run log into `logExcerpt`, and use the part state as `state`.

**H3: the Team Lead cannot recognize agent outages and HTTP 429.**
- Where: `runs/launch.ts:113-114`, `runs/evaluate.ts:30`, `engine/tick.ts:85-86`.
- Spec: AC-702.1, AC-702.7, AC-703.6.
- What is wrong: the transient error of the agent module (HTTP 429 or 5xx) becomes `status: 'crashed'`. That gives kind `agent` with system `agent-run` and no `httpStatus` or `retryAfterMs`. `ReadyUnit.needs` uses the module ID, so the system names never match.
- Effect: an outage goes to the advisor instead of wait and retry, there is no module-wide wait on 429, and the agent breaker never opens. TC-710 and TC-715 build their failures by hand.
- Fix: keep `kind`, `httpStatus`, `retryAfterMs` and `system` of the module error, use one system name on both sides, and add a test from the runner through the tick.

**H4: `railhand lead status` cannot show the running units or the breakers.**
- Where: `cli/read-commands.ts:101-104`, `engine/status.ts:9-11,25-30`, `lead/breaker.ts:70`.
- Spec: AC-707.3.
- What is wrong: the command builds a new runtime, so running units and breakers are always empty while `serve` runs. Every blocked part gets the reason of the last history entry of the story.
- Fix: save the breaker states and the running units in `workDir` (or the lock heartbeat), and take the reason from the part history.

### MEDIUM

**W-M1: two waits have no limit.**
- Where: `workflow/pr-steps.ts:137` (a bot review that never comes) and `pr-steps.ts:162` (a required check that stays `in_progress`).
- Spec: NFR-05, AC-N05.1.
- What is wrong: `ci.waitMinutes` covers only checks that have not started. A part can wait in `PR_REVIEW` without end. The requirements facts note that a Copilot request can be dropped silently.
- Fix: add a wait limit (for example `ci.maxRunMinutes`, and a bot wait limit that continues to `HUMAN_REVIEW` with a warning, like AC-313.4).

**W-M2: some writes have keys that change on every save, or keys that no code checks.**
- Where:
  - The rebase PR comment key uses `record.revision` (`delivery-steps.ts:27`). The revision grows on every save (`modules/markdown/src/state-store.ts:74`).
  - The comment is saved as handled after the post (`delivery-actions.ts:112-115`). A kill before `set-part-state` gives a new key on restart, so a second comment is posted. PR comments carry no hidden marker that could be found on the code host.
  - `blockPart` builds its notify key the same way (`part-helpers.ts:78`).
  - The `idempotencyKey` of `attach-plan`, `publish-spec`, `start-new-review` and `set-dependencies` is only written to the log, never checked. So `attach-plan` adds duplicate attachments after a kill between `attach` and `PLANNED`.
- Spec: principle 4, AC-N04.1, section 4.2.
- Fix: build keys from stable data (the round number or the head SHA), put the hidden marker into PR comment bodies, and check for the attachment before `attach`.

**W-M3: a nested `stateBefore` is lost when a part is blocked.**
- Where:
  - `blockPart` (`part-helpers.ts:80`) overwrites the `stateBefore` of `FIXING` or `REBASING` with `FIXING` or `REBASING`.
  - `resumePart` (`resume.ts:26`) sends no `stateBefore`, and `setPartState` then deletes it (`part-handlers.ts:52`).
  - After the push, `deliver` falls back to `PR_REVIEW` (`delivery-steps.ts:26`).
- Spec: workflow section 2 ("REBASING always returns to the state before it"), AC-316.3, AC-318.2.
- Effect: a part that was rebasing from `HUMAN_REVIEW` goes to `PR_REVIEW` and runs the bot step again.
- Fix: keep a stack, or a second field such as `returnTo`, for `FIXING` and `REBASING`, and restore it on resume.

**W-M4: long git and scan work runs inside the tick, outside the Team Lead.**
- Where: `engine/tick.ts:10-15` counts only `run-unit`, `prepare-knowledge`, `run-gates` and `run-code-gates` as units.
- Spec: principle 13, AC-707.1 (tier 2 review requests), AC-703.6, AC-703.7.
- What is wrong: `review-read` (clone and fetch), `review-gates` (gitleaks and the diff checks), `rebase` (fetch and rebase), `commit-push` and `create-review` run synchronously in the tick. They skip `maxParallelRuns`, the priority order, the breakers and the kill switch, and they hold up every other story of the tick.
- Fix: make `review-read`, `review-gates` and `rebase` unit starts (`ReadyUnit` with `needs: ['code-host']`), and gate the code host writes with the breaker.

**W-M5: a review request depends on the LLM classification, and the analysis is wasted.**
- Where: `analyze-steps.ts:66-78` and `review-units.ts:21-41`.
- Spec: D-30, AC-320.3, principle 2.
- What is wrong:
  - For a markdown `type: review` story, `record.kind` is already `review` and `pullRequestUrl` is set. But `afterAnalysis` looks only at `review.kind` of the result. If the model returns `feature` with questions, the story gets a question round (AC-320.3 says "without question rounds"). Without questions it goes into the feature flow (spec drafting), with `kind` still `review`.
  - The analysis of a review request runs before the PR read, and its result is never given to the review runs.
- Fix: when `record.kind === 'review'` and the URL is accepted, go to `REVIEWING` without asking. Run the analysis after `review-read` and the knowledge step, without question rounds, and write its result for the review units.

**M1: the story cost does not include all agent runs.**
- Where: `lead/apply-failure.ts:85`, `apply-block.ts:48`, `knowledge/units.ts:22-34`, `engine/tick.ts:80-82`.
- Spec: AC-703.5.
- What is wrong: the cost of advisor runs and knowledge agent runs is never added to `costUsd`, and `prepare-knowledge` skips the budget check.
- Fix: add both costs, and check the budget before knowledge and advisor runs.

**M2: breakers are kept only in memory.**
- Where: `lead/breaker.ts:70`, `tick.ts:85-88`.
- Spec: AC-703.6.
- What is wrong: with `run-once`, a breaker never counts 5 failures in a row. No unit needs `tracker`, so a tracker breaker stops nothing.
- Fix: save the breaker state in `workDir`, and gate the instant writes with it.

**M3: the no-progress check uses the whole history of a loop.**
- Where: `lead/snapshot.ts:31-47`, `lead/health.ts:15-18`.
- Spec: AC-703.3.
- What is wrong: the fix loop is never reset after a pass or a change of stage. A later loop can be blocked after one round, or by a fingerprint of an old loop.
- Fix: start a new loop after a pass (count 0) or when the stage changes.

**M4: the last failure is kept for the whole story.**
- Where: `lead/failures.ts:35-38`, `apply-decision.ts:51`.
- Spec: AC-704.5.
- What is wrong: `lastFailure` is one value per story, not per unit. One part can hide or trigger a `LEAD-SAME-FAILURE` of another part.
- Fix: key it by unit family.

**M5: the block report misses parts of AC-705.1.**
- Where: `lead/report.ts:22-30`, `apply-block.ts:96`.
- Spec: AC-705.1.
- What is wrong: the report has no comments and only keys instead of links. An advisor report replaces the template fully, with no check that the five parts are there.
- Fix: always build the five parts in code, and add the advisor text only as the proposal or the reason.

### LOW

- **W-L1** `plan-steps.ts:65-69`: a dependency cycle at the limit blocks the part, not the story (AC-308.4).
- **W-L2** `step-helpers.ts:29-33`: "notify the owner" (AC-314.1, AC-315.3) goes to the reporter and the assignee. The owner gets it only when the tracker names no one.
- **W-L3** `plan-steps.ts:103-106` and `control-steps.ts:62-64`: a unit of a changed part can still run when the spec is approved. Its outcome comes later, becomes the newest outcome of a part in `PLANNING`, and `decidePlanning` returns `[]` for ever: a silent stall (AC-317.1, NFR-05).
- **W-L4** `analyze-steps.ts:69`, `spec-steps.ts:39`, `plan-steps.ts:48,82`, `code-steps.ts:50,66,78`: an `invalid-result` is logged on every tick and the story never moves on or blocks. The runner checks the schema first, so this happens only with a broken plugin prompt.
- **W-L5** `engine/observe-parts.ts:45` reads the logs only for `conclusion === 'failure'`, but `pr-steps.ts:28` also treats `timed_out`, `cancelled` and `action_required` as failed. Those get an empty excerpt.
- **W-L6** `actions/review-actions.ts:54-62`: findings in the review body are known only from the local `posted` file. A kill between `createReview` and `addPosted`, or a fresh `workDir` in GitHub Actions mode, posts them again.
- **W-L7** `workflow/review-steps.ts:3` imports `actions/review-mapping.ts`: a pure layer depends on the executor layer. Move `renderCounts` to `workflow/`.
- **W-L8** `workflow/code-steps.ts:149`: a later part that is reset to `PLANNED` by the touches check keeps its running unit (no `stop-runs`).
- **W-L9** `rebase-steps.ts:19`: a clean rebase does not count in `rebaseRounds`. A default branch that keeps moving gives a rebase loop with no limit.
- **W-L10** `code-steps.ts:70` with `delivery-actions.ts:86`: a bot `fix` with no change in the code still replies "Fixed in <old head>".
- **W-L11** `pr-steps.ts`, `pr-actions.ts`: `request-reviewers` and `request-bot-review` have no `idempotencyKey`. Section 4.1 says every write action has one. They are safe to repeat, so the risk is low. The workflow no longer emits `mark-ready` (AC-314.1 keeps the draft).
- **W-L12**: the `GATES` and `AI_REVIEW` states after a fix and the `AI_REVIEW` to `REBASING` path differ from the diagram (section 2.3).
- **L1** `apply-decision.ts:10,50`: the decision list keeps 20 entries, so the transient count can drop and `maxTransientRetries` may never be reached.
- **L2** `to-actions.ts:19`: no run log event for a start or for `LEAD-STARVATION`.
- **L3** `apply-failure.ts:85`: the advisor run is not counted in `running`, ignores `maxParallelRuns` and the kill switch, and blocks the tick.
- **L4** `failures.ts:56-57`: the fix rounds of a part are the highest value of all its loops, not of the loop of the failed step.
- **L5** `tick.ts:91-108`: `ReadyUnit.reason` is never set, so `lead status` never shows "tier 1: CI failed on PR #42".

Observation for the quality-gates slice: `engine/gate-adapter.ts:128` always passes `changedModules: []`. Check that the Gate 3 fix mode runs `fastTest` per changed module (AC-404.2).

## 4. Spec ambiguities

1. `requirements.md:116` says the workflow note has "steps 1 to 17", but `workflow.md` has no numbered steps. Either add the list or remove the phrase. This report checks the state diagrams instead.
2. The diagram has `SPEC_REVIEW --> SPEC_DRAFTING: changes requested`, but AC-306.3 says "stay in the review loop". The code follows the AC.
3. The diagram has `FIXING --> GATES`, but the code keeps `FIXING` while the gates run. It is not clear whether `GATES` must be visible to the tracker after a fix.
4. AC-317.1 "finish the current step" does not say whether the story state may change while a unit still runs.
5. AC-308.4 says the story is blocked, but the rest of the part rules block only the part.
6. AC-320.2 "say so": say it to whom? The review agents, the PR review body, or the tracker message?
7. AC-320.3 order (fetch, knowledge, analysis) against TC-338 (knowledge, analysis, Gate 5): neither says when the PR is read relative to the analysis.
8. Approval rounds (AC-303.5) are not counted in any limit. NFR-05 needs some bound, for example `maxRefinementRounds` for approval rounds too, or one more limit.
9. The changes-requested loop in `SPEC_REVIEW` has no round limit. It is driven by a person, but NFR-05 says "every loop".
10. There is no limit for waiting on a running CI check or on the bot review (see W-M1).
11. Section 4.1 says "each write action has an idempotencyKey", but section 4.2 lists only 6 writes. It is not clear whether PR comments, attachments and labels need an external lookup.
12. Team Lead: it is not said whether breakers and ready times must survive a restart (`run-once`, `lead status`). "Retries of one unit" (AC-702.1) and "the last failure of the unit" (AC-704.5) do not say whether they are per unit family and whether a success resets them. "A new saved state" (AC-703.4) is not defined. AC-703.6 does not say whether a breaker stops tracker and code host writes that are not units.

## 5. Commands and probes

- `npm run typecheck -w @railhand/core-engine`: exit 0.
- `npx eslint` on `src/{workflow,actions,engine,lead}` and `test/{workflow,actions,engine,lead}`: exit 0.
- `npm test -w @railhand/core-engine`: 776 tests, 775 pass, 0 fail, 1 skipped (TC-815). Lines 98.72 %, branches 89.99 %.
- Probe scripts, which only read the project: `scratchpad/v02probe/instant.ts` (H1) and `scratchpad/v02probe/resume.ts` (W-H2). They were temporary files of the review and are not kept in the repository. To repeat a probe, run a small script from the repository root with `node --conditions=source <file>`.
- `npm run check:repo`: passed (package-docs, allowed-deps, long-strings and check-tc-ids ok. blocked-words skipped because `BLOCKED_WORDS` is not set).
