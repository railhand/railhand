---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# core-engine: Team Lead

| Field | Value |
|---|---|
| Package | `@railhand/core-engine`, folder `src/lead/` |
| Milestone | M1 (task T-10) |
| Index | [README](../../README.md) |

## 1. Purpose

The supervisor of one orchestrator process. It watches all stories and parts, starts ready work units in priority order, and handles failures, stalls, crash loops, budgets and outages. It writes no code. Most decisions are fixed rules. It asks an AI advisor only for a failure that the rules cannot classify, and code checks the advice.

```mermaid
flowchart LR
  W[Poll, unit ended, failure, request] --> T[Tick: observe, check health]
  T --> F{New failure?}
  F -- rule decides --> A[retry, wait or block]
  F -- unclear --> L[LeadAdvisor: lead-triage] --> C[Code checks action and limits] --> A
  F -- no --> S[Start ready units by priority]
  A --> S --> R[Report and notify]
```

A due time is checked at the next tick. It does not start a tick.

## 2. Requirements

#### FR-701 Tick
- AC-701.1 THE function `decideLead(snapshot: LeadSnapshot, cfg: LeadConfig, now: Date): LeadAction[]` SHALL be pure, and each tick SHALL decide from the current snapshot only (level-triggered), so a lost wake-up, a duplicate tick or a restart changes nothing.
- AC-701.2 THE orchestrator SHALL run one tick after each poll in `serve`, one with a poll in `run-once`, one at once when a work unit ends, a failure is reported or a request file arrives, and follow-up ticks (at most 30 in a row) while the last tick ran actions and no unit runs.
- AC-701.3 EACH decision, also each start of a unit, SHALL be logged in `run-log.jsonl` with the rule ID (for example `LEAD-TRANSIENT`) or `ai`, the reason and the inputs. A start has the rule `LEAD-START`, or `LEAD-STARVATION` after `teamLead.maxReadyHours`. A decision that the advisor made keeps the rule that asked it (`LEAD-ASK` or `LEAD-STALL`) in the inputs as `askRule`.
- AC-701.4 A tick reads all its stories first and starts units later. A unit that ends in between has an outcome that the tick did not read, so THE tick SHALL NOT start a unit that ended after the tick began. The next tick starts from the outcome. Without this rule one unit can run twice (for example `resolve-conflicts` or a review, twice the cost) when many stories are active.

#### FR-702 Failure handling
- AC-702.1 THE default action per error kind SHALL be: `transient` gives `wait` and then retry, not counted as a fix round: the wait is `retryAfterMs` as given (at most `teamLead.maxWaitMinutes`), else 10 s doubled each time up to 5 minutes. After `teamLead.maxTransientRetries` (default 10) retries of one unit family (the unit ID without the round) the action is `block`. The number of retries is a counter in the story record (`counters.transientRetries`, key: the unit family). The Team Lead adds 1 when it saves a `LEAD-TRANSIENT` decision. It removes the key when the block `LEAD-TRANSIENT-LIMIT` is saved, so a `resume` starts with a new count, and when a unit of the family ended well. The limit SHALL NOT depend on the list `decisions`, which keeps only the last 20 entries. `permanent` gives `block` at once. `agent` and `unknown` give `ask`. A failed review run of Gate 1 or Gate 6 keeps the kind, the system, the HTTP status, `retryAfterMs` and the outcome of the agent run, so the rules of FR-702 and FR-703 treat it like a failed unit. For an action of the tick the unit family is `<story>[-<part>]:<action kind>`, and the count also ends when the action ends well. An error with HTTP status 429 is always `transient`. A failed `git` call is `transient` for a timeout, a network failure, HTTP 5xx or a rate limit, else `permanent`.
- AC-702.2 WHERE `teamLead.onError` maps a kind to `retry`, `ask` or `block` THE mapping SHALL replace the default.
- AC-702.3 WHEN a round limit is reached THE action SHALL be `block` (except the bot comment loop, AC-313.4), and the advisor SHALL only write the report.
- AC-702.4 A failed run of an agent unit SHALL count as a round of its loop (`limits.maxFixRounds`) WHEN its failure kind is not `transient` (an HTTP 429 stays `transient`, AC-702.7), also when the Team Lead started it. It adds 1 to the counter that a successful run of the unit would add to. A unit that has no counter of its own counts in the loop of its part (`gateRounds`) or, for a story unit, of its story (`specFixRounds`). A successful run counts only for a unit with a counter. A failed gate run and a failed knowledge step add no round. So three failed runs in a row reach the limit and the Team Lead blocks the unit with the rule `LEAD-LIMIT` (except the bot comment loop).
- AC-702.5 A `wait` SHALL save a due time in the story record, not a timer, so a restart keeps it.
- AC-702.6 A failure SHALL stop only its own work unit. Other parts and stories SHALL continue.
- AC-702.7 WHEN a system (agent module, tracker or code host) answers HTTP 429 THE orchestrator SHALL make all ready units that need it wait until the same time, also a unit that becomes ready during the wait.
- AC-702.8 WHEN a unit saved a good outcome and a later step of its action fails THE result SHALL stay and the unit has no failure. A failed run of a plugin review check SHALL NOT be a failure for the Team Lead (AC-607.2).
- AC-702.9 THE function `decide` SHALL give each action of a part the number of that part (`partKey`). WHEN an action of a part fails or is deferred (a wait after a failure, an open breaker, the kill switch, no free slot) THE orchestrator SHALL stop only the later actions and the units of that part in this tick. A failure of such an action SHALL be a failure of that part, also when the action writes no part record (for example a notification or a dependency link).
- AC-702.10 WHEN an action of a part changes what other parts wait for (a new dependency link of FR-308, or the move of a later part back to `PLANNED` after a Gate 5 conflict) AND it fails or is deferred THE orchestrator SHALL stop these other parts too.
- AC-702.11 WHEN an action of the story, one without `partKey` (for example of the analysis, the spec or the status of the story), fails or is deferred THE orchestrator SHALL stop the later actions and all units of the story. An action of the story that ends the work of all parts (the state `CANCELLED` of `cancel`) SHALL also not run WHILE one of the parts is stopped.
- AC-702.12 WHEN the workflow blocks a part or a story because a loop used all its rounds (the plan, gate, CI check and rebase loops of a part, the Gate 1 loop and the question rounds of a story) THE tracker of the story SHALL get the report of AC-705.1 as one message. The report comes from the template. The advisor does not run for these blocks, which is an exception from AC-702.3.
- AC-702.13 SUCH a block SHALL also write one failure record (AC-706.1) with `what` `limit`, status `blocked`, decision `block`, the used rounds as the attempt and the limit of the loop. The record is open until a `resume` (AC-813.3). A repeat of the block after a stop of the process SHALL add no second message and no second record. A block with another reason is not a round limit and writes no `limit` record.

#### FR-703 Health checks
- AC-703.1 WHEN the start finds that a unit was running when the last process stopped (AC-706.3), and the unit is still ready with no due time, THE Team Lead SHALL start it again and count a restart.
- AC-703.2 WHEN an agent outcome is `waiting-for-input` THE unit SHALL be blocked at once.
- AC-703.3 WHEN two fix rounds in a row (three gate runs) do not lower the count of failed gates plus `CRITICAL` and `HIGH` findings, or a finding of the last run was in an earlier run of the loop, THE loop SHALL end and the unit SHALL be blocked. A loop is one gate stage of one part or story. A run with no problem ends the loop, and a `resume` starts a new one.
- AC-703.4 WHEN the same unit was cut off by a restart `limits.maxRestarts` (default 3) times without a new saved state THE unit SHALL be blocked with reason `restart-limit`. The count is kept for each unit ID (with the round), so a unit with a new saved outcome starts a new count. A block for `restart-limit` also resets it.
- AC-703.5 THE Team Lead SHALL NOT start an agent unit WHEN the story cost plus `agent.maxCostUsd` is over `limits.maxStoryCostUsd` (default 50), and SHALL block the story instead. WHEN the unit fits alone but not together with the agent units of the story that run now, it SHALL wait with no block. A check of the story cost plus one run also runs before the advisor. A unit with several runs (Gate 6, knowledge, repair) can end over the limit. A run on a local model costs nothing (AC-608.4). Without `costReport` the check SHALL be `NOT_VERIFIED` (D-12).
- AC-703.6 WHEN `teamLead.breaker.failures` (default 5) `transient` failures in a row come from one system (tracker, docs, code host or agent module) THE breaker SHALL open: for `teamLead.breaker.cooldownMinutes` (default 10) no new unit that needs this system starts and no action of the tick writes to it. Then it is half open: one test unit may start, and the actions of the tick write again. A success closes the breaker, a `transient` failure opens it again. An error of a code host module or of `git` in a unit, for example in the knowledge step, counts for the system `code-host`. Running units SHALL continue. The state SHALL be kept in `<workDir>/breakers.json`. One notification SHALL go out when it opens and one when it closes.
- AC-703.7 WHILE `killSwitch` is true THE Team Lead SHALL start no unit and SHALL stop the running agent runs. A running call of the advisor counts as a running unit (`<story key>:advisor`), so the kill switch, `cancel` and the stop of the process also stop it. Long git work of the tick SHALL wait too. A kill switch that is set at run time SHALL be saved and kept after a restart, and a file that cannot be read SHALL turn it on (D-40, D-53).

#### FR-704 Advisor
- AC-704.1 THE `agent` advisor SHALL make one run of the prompt `lead-triage` with tool profile `read-only`, no web search, no session reuse, `teamLead.maxTurns` (default 20), `teamLead.maxCostUsd` (default 1), and the model `roles.team-lead.model` when set. The `none` advisor SHALL turn every `ask` into `block`.
- AC-704.2 THE incident file SHALL have the story, part, step, state, error kind and message, the masked log excerpt (at most `teamLead.maxLogLines`, default 200), the round and restart counters, the limits left, the last decisions of the unit, and the allowed actions.
- AC-704.3 THE allowed actions SHALL be `retry`, `retry-with-hint` (the hint goes to the next run of the same unit as `{{leadHint}}`), `replan` (only after `planProblem`, and at most `limits.maxFixRounds` times for one part), `wait` (at most `teamLead.maxWaitMinutes`, default 60) and `block`. Code SHALL turn an action that is not allowed for this failure, or that the counters do not allow, into `block`. WHEN the advisor asks for a `replan` after the last allowed one, THE action SHALL be `block` with the rule `LEAD-LIMIT` and a reason that names the limit, and the people SHALL be notified (NFR-05). A `wait` with no time waits 10 minutes. A `retry-with-hint` with no hint is `block`.
- AC-704.4 WHEN the advisor fails, times out or returns an invalid result THE action SHALL be `block`. A run that the kill switch, `cancel` or the end of the process stopped gives no decision and does not count, and a later tick asks again.
- AC-704.5 WHEN a failure that is not `transient` has the same step, kind and message fingerprint (SHA-256 of the normalized message) as the last failure of an earlier unit of the same family, with no successful unit of the family in between, THE action SHALL be `block` without a new advisor call.
- AC-704.6 THE Team Lead SHALL call the advisor at most `teamLead.maxAdviceCalls` (default 5) times per story, then `block`. A call that only writes a report counts too.
- AC-704.7 THE decision SHALL be saved in the story record before the action runs.

#### FR-705 Report on block
- AC-705.1 WHEN the Team Lead sets `BLOCKED` THE notification and the tracker message SHALL have: the goal and the step, what is already done outside (branch, comments, sub-task keys and pull request links), why it stopped with a short log excerpt, the proposed next step marked as a proposal, and what the person must do with 2 or 3 options and how to resume. The options SHALL name the CLI command (`railhand resume <key>`, `railhand cancel <key>`) and the place where it runs, for the mode of the run: the computer of the orchestrator for `local`, the container or pod that runs `serve` for `service`, and a manual start of the workflow with the input `issue` and the input `action` for `github-actions`. WHERE the tracker is `markdown` the options SHALL also name `request: resume` and `request: cancel` of the story file. The options SHALL NOT name a label or a status of the tracker as a way to resume. WHEN the failure has no log excerpt THE message of the failure SHALL be the excerpt. THE report SHALL always be built from a template. The text of the advisor SHALL only be the proposed next step. THE notification and the tracker message of a Team Lead block SHALL go to the owner.

#### FR-706 Failure records
- AC-706.1 EVERY error and crash SHALL be a record with ID, time, story and part, step, `what` (`error`, `stall`, `agent crash`, `process crash`, `crash loop`, `breaker`, `limit`), kind, message (masked, at most 500 characters), attempt and limit, decision, status (`retrying`, `waiting`, `resolved`, `blocked`, `cancelled`), the log excerpt and the path of the full log.
- AC-706.2 Records SHALL be events appended to the story `run-log.jsonl`, or to `<workDir>/logs/process.jsonl` when they belong to no story. The status of a record SHALL be its last event.
- AC-706.3 WHEN the start finds a lock of a process that no longer runs THE Team Lead SHALL record a `process crash` with the last heartbeat time and the units that were running. It SHALL also send a notification of kind `process-crash`. An uncaught exception or rejection SHALL be written with the stack trace to `process.jsonl` before the process exits.
- AC-706.4 WHEN a story is cancelled THE orchestrator SHALL close each failure record of the story that is still `retrying` or `waiting` with the status `cancelled` and the reason "The story was cancelled.". Records with the status `resolved` or `blocked` SHALL stay as they are. A cancelled story is not read by the Team Lead again, so no other rule closes these records.
- AC-706.5 WHEN a story becomes `DONE` THE orchestrator SHALL close each failure record of the story that is still `retrying` or `waiting` with the status `resolved` and the reason "The story is done.". Records with the status `resolved` or `blocked` SHALL stay as they are.
- AC-706.6 WHEN a failure record of an action without a unit (`lead`, `report-failure`, `accept-start`) is `retrying` or `waiting`, AND a unit of the same story ended well after the time of the record, THE Team Lead SHALL close the record with the status `resolved`.
- AC-706.7 WHEN a unit or an action of the same family ended well after the time of a record that is `retrying` or `waiting` THE record SHALL be closed with the status `resolved`.

#### FR-707 Priority
- AC-707.1 THE Team Lead SHALL fill free slots (`limits.maxParallelRuns`, default 1, and `limits.maxParallelParts` per story) in this order: tier, then story priority from the tracker (1 is the highest, 5 the lowest), then part number, then ready time (oldest first). The tiers are: 1 `PR_REVIEW` and `REBASING`, and `GATES`, `FIXING` or `HUMAN_REVIEW` with an open PR. 2 all units of a review request. 3 coding, gates and fixes, also Gate 6 with an open PR. 4 plans. 5 all units in `SPEC_DRAFTING` and `SPEC_REVIEW`. 6 analysis. The knowledge step has the tier of the story state. Only one unit of a part SHALL run at a time. The advisor, a queued `knowledge refresh` and long git work of the tick take a slot too.
- AC-707.2 A unit that has been ready for longer than `teamLead.maxReadyHours` (default 8) SHALL run before all others. The time counts from the first tick of the running process that saw the unit ready.
- AC-707.3 `railhand lead status` SHALL print the running units, the queue with the reason of each position (for example "tier 1: fix of an open pull request"), the open breakers, the blocked units with the reason, the units that wait for a time, and the failures of the last 24 hours of the active stories and of the process. A running `serve` writes `lead-status.json` after each tick, and the command reads the running units, the queue and the breakers from it. Without it the output SHALL say what is missing.
- AC-707.4 `railhand lead status` SHALL also print the section `Agent tokens:` with one line for each active story that has a token sum (AC-608.9), in the form `<story key>  <tokens>`, for example `TASK-0001  12,345 input, 678 output`. The sum comes from the run log of the story. The section SHALL be left out WHEN no story has a sum. A story that runs with `localModel` is listed in the same way as any other story.
- AC-707.5 `railhand lead status` SHALL also print the section `Agent runs:` with one line for each active story that has run counts (AC-608.10), in the form `<story key>  <runs>`, for example `TASK-0001  12 runs, 2 repairs, 3 failed`. The counts come from the run log of the story. The section SHALL be left out WHEN no story has any agent run. A story that runs with `localModel` is listed in the same way as any other story.

## 3. Design

### 3.1 Config block `teamLead`

`advisor` (`agent` \| `none`, default `agent`), `maxTransientRetries` 10, `maxTurns` 20, `maxCostUsd` 1, `maxAdviceCalls` 5, `maxLogLines` 200, `maxWaitMinutes` 60, `maxReadyHours` 8, `onError` (map of kind to action, default `{}`), `breaker.failures` 5, `breaker.cooldownMinutes` 10.

### 3.2 Rule IDs

`LEAD-TRANSIENT`, `LEAD-TRANSIENT-LIMIT`, `LEAD-PERMANENT`, `LEAD-ASK`, `LEAD-LIMIT`, `LEAD-ORPHAN`, `LEAD-STALL`, `LEAD-INPUT`, `LEAD-NO-PROGRESS`, `LEAD-RESTART-LIMIT`, `LEAD-BUDGET`, `LEAD-BREAKER`, `LEAD-KILL-SWITCH`, `LEAD-SAME-FAILURE`, `LEAD-ADVICE-LIMIT`, `LEAD-ADVISOR-FAILED`, `LEAD-STARVATION`, `LEAD-START`, and `ai` for a decision of the advisor.

### 3.3 File layout

| File | Content |
|---|---|
| `src/lead/types.ts` | `LeadSnapshot`, `LeadAction`, `ReadyUnit`, `Failure` |
| `src/lead/decide.ts` | Pure tick decision |
| `src/lead/decide-failures.ts`, `start-units.ts`, `snapshot.ts` | Parts of the tick |
| `src/actions/lead-actions.ts` | Sends each `LeadAction` to its `src/lead/apply-*.ts` file. It is one entry of the executor tables `HANDLERS` and `META` |
| `src/lead/health.ts` | FR-703 |
| `src/lead/failures.ts` | FR-702, fingerprints |
| `src/lead/breaker.ts`, `breaker-file.ts` | AC-703.6 |
| `src/lead/apply-*.ts` | Run the Team Lead actions |
| `src/lead/crash.ts` | AC-706.3 |
| `src/lead/advisor-budget.ts`, `cost-ledger.ts` | AC-703.5 |
| `src/lead/runtime.ts`, `sink.ts`, `config.ts`, `to-actions.ts`, `report-options.ts` | Helpers |
| `src/lead/advisor.ts` | `agent` and `none` advisors, action check |
| `src/lead/priority.ts` | FR-707 |
| `src/lead/records.ts`, `src/lead/report.ts` | FR-705, FR-706 |
| `src/commands/lead-status.ts` | AC-707.3 |

### 3.4 Test seams

| Unit | Signature | Test doubles |
|---|---|---|
| Tick | `decideLead(snapshot: LeadSnapshot, cfg: LeadConfig, now: Date): LeadAction[]` | none |
| Advice check | `checkAdvice(decision: LeadDecision, failure: Failure, counters: Counters, cfg): LeadDecision` | none |
| Priority | `orderReady(units: ReadyUnit[], now: Date, cfg): ReadyUnit[]` | none |
| Advisor | `new AgentAdvisor(units: UnitService, options: { maxLogLines, baseDirOf, mask? })` | fake unit service |

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-701 | AC-701.1 | the same snapshot | `decideLead` twice | equal actions |
| TC-702 | AC-701.2 | a unit ends during `serve` | executor | one extra tick at once |
| TC-703 | AC-701.3 | a `permanent` failure | tick | log event with rule `LEAD-PERMANENT` and the inputs |
| TC-704 | AC-702.1, AC-702.5 | 3 `transient` failures in a row, no `Retry-After` | tick after each (the record counter is 0, 1, 2) | due times +10 s, +20 s, +40 s saved in the record, fix counter unchanged |
| TC-705 | AC-702.1 | `transient` with `retryAfterMs` 120000 | tick | wait 120 s (not doubled) |
| TC-706 | AC-702.2 | `onError: {unknown: block}` | `unknown` failure | `block`, no advisor |
| TC-707 | AC-702.3 | fix counter at the limit, and three failed agent units in a row | failure | `block`, advisor called only for the report. The three failures end in `LEAD-LIMIT` |
| TC-708 | AC-702.4, AC-311.3 | `maxFixRounds: 3`, advisor returns `retry` after round 3. A failed agent unit, and a unit with a `transient` failure | check | `block`. The failed agent unit adds a round, the `transient` one does not |
| TC-709 | AC-702.6 | part 1 blocked | tick | part 2 and another story still get units |
| TC-710 | AC-702.7 | agent unit fails with HTTP 429 | tick | all units of the agent module wait |
| TC-711 | AC-703.1, AC-703.4 | `maxRestarts: 3`, an orphan unit cut off by a process restart 3 times with no new saved state | tick after each restart | started again after the first and the second cut, `block` with `restart-limit` after the third |
| TC-712 | AC-703.2 | outcome `waiting-for-input` | tick | `block`, no retry |
| TC-713 | AC-703.3 | failed counts 4, 4, 4 after three rounds, and a second case where a fingerprint of round 1 comes back in round 2 | ticks | both cases: loop ends, `block` with `LEAD-NO-PROGRESS` |
| TC-714 | AC-703.5 | story cost 41 USD, `agent.maxCostUsd: 10`, limit 50, and an agent without `costReport` | tick | first `block` (41 + 10 > 50). Second: check `NOT_VERIFIED`, logged once |
| TC-715 | AC-703.6 | 5 transient tracker failures, a made-up ready unit that needs the tracker, then 10 minutes, then success | ticks with a fixed clock | breaker opens, no tracker units, one test unit at +10 minutes, closes, two notifications |
| TC-716 | AC-703.7 | `killSwitch: true` with 2 running units | tick | stop actions for both, no start |
| TC-717 | AC-704.1, AC-704.4 | advisor `none`, and `agent` advisor that times out | `ask` | `block` in both cases |
| TC-718 | AC-704.2 | a failure with a 1000-line log containing a token | incident file | at most 200 lines, token masked |
| TC-719 | AC-704.3 | advisor returns `replan` for a failure without `planProblem`, and `wait` 90 minutes | check | `block`, and wait cut to 60 minutes |
| TC-720 | AC-704.5 | same fingerprint as the last failure | tick | `block` with `LEAD-SAME-FAILURE`, no advisor call |
| TC-721 | AC-704.6 | 5 advice calls done | new `ask` | `block` with `LEAD-ADVICE-LIMIT` |
| TC-722 | AC-704.7 | advisor returns `retry-with-hint`, process crashes before the run | restart | saved decision used, no second advisor call, hint in the prompt |
| TC-723 | AC-705.1 | block without advisor, and a block of a failure that has no log excerpt | report | the five parts of AC-705.1 are present, and the message of the failure is under "Why it stopped" when there is no log excerpt |
| TC-724 | AC-706.1, AC-706.2 | a failure retried then resolved | records | three events, last status `resolved` |
| TC-725 | AC-706.3 | a stale lock with a dead PID and a heartbeat | start | `process crash` record with the heartbeat time and running units, and a `process-crash` notification |
| TC-726 | AC-707.1 | ready units of tiers 3 and 1, priorities 2 and 4 | `orderReady` | tier 1 first, then by priority |
| TC-727 | AC-707.2 | a tier 6 unit ready for 9 hours | `orderReady` | first |
| TC-728 | AC-707.3 | queue of 3 units, one breaker open. Also no running `serve`, and a `serve` without a snapshot | `lead status` | each line has the tier reason, the breaker is listed. The note says that the breaker states come from `breakers.json` |
| TC-729 | AC-702.1 | 6 `transient` failures without `retryAfterMs` | ticks (the record counter is 0 to 5) | waits 10, 20, 40, 80, 160, 300 s |
| TC-730 | AC-702.1 | the 11th `transient` failure of one unit (`counters.transientRetries` of its family is 10) | tick | `block` with rule `LEAD-TRANSIENT-LIMIT` |
| TC-731 | AC-706.4 | a story with failure records `retrying`, `waiting`, `resolved` and `blocked`, then `cancel`, and a state change that is not a cancel | `set-state` action | the first two are `cancelled` with the reason, the others are unchanged, no record is open. After a change to `BLOCKED` the open record stays open |
| TC-732 | AC-701.4 | a unit runs, a second tick reads another story slowly, and the unit ends while the tick waits | two ticks | the unit starts once |
| TC-733 | AC-705.1 | a block report for each mode (`local`, `service`, `github-actions`) and for the trackers `markdown` and `atlassian`, built by the workflow and by the Team Lead | report | each report names `railhand resume` and `railhand cancel` with the key and the place for its mode, `request: resume` only for `markdown`, and never a label |
| TC-734 | AC-707.4 | two active stories with `agent-run-end` events that have tokens (one with cache fields), one active story whose events have no tokens, and a status without any sum | `lead status`, and the data of the orchestrator | one line for each story with a sum, the cache words only for a number above 0, no line for the story without tokens, no money sign, and no section when no story has a sum |
| TC-735 | AC-707.5 | two active stories with `agent-run-end` events (one with repair and failed runs, one with only valid runs), one active story with no agent runs, and a status without any runs | `lead status`, and the data of the orchestrator | section `Agent runs:` with one line for each story that ran an agent, repair and failed counts shown only when above 0, no line for the story without runs, and no section when no story has runs |
| TC-736 | AC-706.6 | open records of the actions `lead`, `report-failure` and `accept-start` and of a unit `fix-spec`, and a successful unit `write-spec` | tick, once with a unit that ended after the records and once before them | after: one `close-record` for each record of an action without a unit and none for `fix-spec`. Before: none |
| TC-737 | AC-706.5 | a story with failure records `retrying`, `waiting` and `blocked` | `set-state` to `DONE` | the first two are `resolved` with the reason "The story is done.", the `blocked` record is unchanged |
| TC-738 | AC-702.1 | `git` against a server on `127.0.0.1` that answers 503 or 401, refuses the connection or never answers, an aborted call, the environment of `git` and typical error texts. The test reads no system and no global git config | `runGit`, `gitEnv`, `classifyGitFailure` | 401 is `permanent`, the other failures are `transient`, an abort is reported, no prompt is possible, network commands get a long time limit, and no credential helper of the computer runs |
| TC-739 | AC-701.3 | a unit that waited more than 8 hours, a new ready unit, and a stalled failure that asks the advisor | ticks and the executor | each start is a `lead-decision` with `LEAD-STARVATION` or `LEAD-START`, its reason and inputs. The decision of the advisor has `askRule: LEAD-STALL` in its inputs |
| TC-740 | AC-702.1, AC-702.7 | a review run of Gate 1 or Gate 6 that fails with HTTP 429 | the gate and the executor | the gate is `ERROR` of kind `transient`, and the Team Lead gets the system, the status, `retryAfterMs`, the outcome and the run folder |
| TC-741 | AC-702.7, AC-703.6 | a knowledge step that fails with an error of the `github` module, of `git` and of the agent module | the executor | the first two failures have the system `code-host`, the third keeps the module ID |
| TC-742 | AC-702.8 | a unit that saved a good outcome before a later step failed, and a failed plugin review check | executor and tick | no failure for the Team Lead |
| TC-743 | AC-706.7 | an open record of a unit family that ended well after the record | tick | the record is closed as `resolved` |
| TC-374 | AC-702.9 | a story with parts that plan and are blocked, then `resume` and `cancel`, and Team Lead actions for a part | `decide` and `leadToActions` | each action of a part has its `partKey`, an action of the story has none |
| TC-375 | AC-702.9 | two parts, and a tracker that refuses the writes of part 1 | executor | the later actions of part 1 are skipped, those of part 2 and of the story run |
| TC-376 | AC-702.9 | a status write of part 1 waits, part 2 is in `PLANNING` | one tick | `write-plan` of part 2 starts |
| TC-377 | AC-702.9 | a message of part 1 that fails, then a saved wait, and the same kind of message of part 2 | executor | the failure has part 1, the message of part 2 is sent |
| TC-750 | AC-702.10 | a Gate 5 conflict of part 1 with part 2 and a failed link write, and a passed plan that adds a link to a planned part | `decide` and executor | part 2 is stopped too and does not move before the link is saved |
| TC-751 | AC-702.11 | a message of the story fails | executor | no action of any part runs, all parts are stopped |
| TC-752 | AC-702.11 | `cancel` of two parts, the status write of part 1 fails | two ticks | first part 2 is `CANCELLED` and the story is not, then the story is `CANCELLED` |
| TC-753 | AC-702.12, AC-702.13 | the plan, gate, CI and rebase loops of a part at their limit, and two blocks with another reason | `decide` | each limit block gives one `limit` record and one tracker message with the report. The other blocks give no `limit` record |
| TC-754 | AC-702.12, AC-702.13 | the Gate 1 loop and the question rounds of a story at their limit | `decide` | one `limit` record, one tracker message and `BLOCKED` |
| TC-755 | AC-702.13 | a part at the limit of its rebase loop | executor, the same actions again, then `resume` and a second block | one message and one open record for each block, also after the repeat. The record of the first block is not open after the `resume` |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-701 | TC-701, TC-703, TC-739 (T-10), TC-702, TC-732 (T-11) | T-10, T-11 |
| FR-702 | TC-704 to TC-710, TC-729, TC-730, TC-738, TC-740, TC-742, TC-374 to TC-377, TC-750 to TC-755 | T-10 |
| FR-703 | TC-711 to TC-716, TC-741 | T-10 |
| FR-704 | TC-717 to TC-721 (T-10), TC-722 (T-11) | T-10, T-11 |
| FR-705 | TC-723, TC-733 | T-10 |
| FR-706 | TC-724, TC-725, TC-731, TC-743 (T-10), TC-736, TC-737 (T-83) | T-10, T-83 |
| FR-707 | TC-726 to TC-728 (T-10), TC-734 (T-63), TC-735 (T-67) | T-10, T-63, T-67 |
