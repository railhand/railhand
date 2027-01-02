# Team Lead

This page explains the Team Lead, the one supervisor of the engine. After it, you know how it picks the next work unit, how it handles a failure and which rules it follows.

The folder is `src/lead/`. The code that runs its actions is `src/actions/lead-actions.ts`, and the command is `src/commands/lead-status.ts`. For the user view, see [Processing workflow](../guide/processing-workflow.md).

## What it does

Only the Team Lead starts, stops and retries work. A state rule never starts a unit itself. It gives the unit as a ready unit, and the Team Lead decides when it runs. The Team Lead writes no code. Most of its decisions are fixed rules. It asks an AI advisor only for a failure that the rules cannot classify, and code checks the advice.

The main function is `decideLead(snapshot, cfg, now)` in `lead/decide.ts`. It is pure. It decides from the current snapshot only, so a lost wake-up, a duplicate tick or a restart changes nothing. This is called level-triggered.

Figure: how the Team Lead handles one tick.

```mermaid
flowchart LR
  W[poll, unit ended, failure, request]:::core --> T[tick: snapshot of all stories]:::core
  T --> F{new failure}:::core
  F -->|a rule decides| A[retry, wait or block]:::core
  F -->|the rules cannot classify| L[LeadAdvisor: lead-triage]:::agent
  L --> C[code checks the action and the limits]:::core
  C --> A
  F -->|no failure| S[start ready units by priority]:::core
  A --> S
  S --> R[save the decision, report and notify]:::done
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is the core, pink is the AI advisor and teal is the saved result. A due time is checked at the next tick. It does not start a tick.

## The snapshot and the actions

`LeadSnapshot` (`lead/types.ts`) has the stories, the ready units, the running units, the state of the breakers and the systems that had a success since the last tick. The tick builds it in `TickRunner.snapshot`.

The result is a list of `LeadAction` values. The order is: failures, closed failure records, loops without progress, breaker changes, then the units to start. The function `leadToActions` turns them into actions for the executor, and `src/actions/lead-actions.ts` runs them. Each decision is saved in the story record before its action runs, so a crash repeats the action and never loses the decision. Each decision is also a `lead-decision` event of the run log, also each start of a unit (`LEAD-START` or `LEAD-STARVATION`).

With `killSwitch` set, `decideLead` only returns `stop-run` actions and starts nothing.

## Failures

A failed unit gives a `Failure` with a kind. The default action for each kind is:

| Kind | Default action | Rule |
|---|---|---|
| `transient` | Wait, then retry. The wait is `retryAfterMs`, else 10 s doubled each time up to 5 minutes | `LEAD-TRANSIENT` |
| `transient`, too many retries | Block after `teamLead.maxTransientRetries` | `LEAD-TRANSIENT-LIMIT` |
| `permanent` | Block at once | `LEAD-PERMANENT` |
| `agent`, `unknown` | Ask the advisor | `LEAD-ASK` or `LEAD-STALL` |

These facts matter when you read `failures.ts` and `decide-failures.ts`:

- `teamLead.onError` can map a kind to `retry`, `ask` or `block`. The mapping replaces the default.
- A round limit gives `block`. The advisor then only writes the report.
- A loop of the workflow that used all its rounds blocks without the Team Lead. The report goes to the notification and to the tracker, and a failure record with `limit` is written. The advisor does not run.
- A failed run of an agent unit counts as a round of its loop, unless its kind is `transient`. So three failed runs in a row reach `limits.maxFixRounds`.
- A wait saves a due time in the story record, not a timer, so a restart keeps it.
- HTTP 429 from a system (agent module, tracker or code host) makes every unit that needs it wait, also a unit that becomes ready during the wait.
- A plan problem of a fix or code unit is read again from its saved outcome until a decision uses it. So a restart or the kill switch does not lose it. A failed plugin review check gives no action, it only adds a finding to the review.
- A failed action of a story that the Team Lead does not decide on (`BLOCKED`, `CANCELLED`, `DONE`), or with the kill switch on, waits in memory before it runs again. A failed Team Lead action waits there too.
- The same failure again (same step, kind and message hash) blocks without a new advice call. Transient failures are the exception.
- A failure stops only its own unit. Other parts and stories go on.

## The advisor

The `agent` advisor (`lead/advisor.ts`) runs the prompt `lead-triage` with the `read-only` tool profile, no web search and no session. It gets an incident file with the story, the step, the masked log excerpt, the counters and the allowed actions.

The allowed actions are `retry`, `retry-with-hint`, `replan`, `wait` and `block`. The function `checkAdvice` turns an action that is not allowed, or that the counters do not allow, into `block`. A failed advisor, a time out or an invalid result also gives `block`. A run that the kill switch, `cancel` or the end of the process stopped gives no decision, and the next tick asks again. The advisor is called at most `teamLead.maxAdviceCalls` times for each story. The advisor `none` turns every `ask` into `block`.

## Health

`lead/health.ts` and `lead/breaker.ts` hold the checks that guard the whole process.

- **Orphan unit.** A unit that was running when the last process stopped, and is still ready with no due time, is started again, and a restart is counted. After `limits.maxRestarts` cuts without a new saved state it is blocked with `LEAD-RESTART-LIMIT`, and the block starts the count again for a `resume`. The run log events `unit-start` and `unit-end` show the gate runs and knowledge steps that a kill cut.
- **Waiting for input.** An agent outcome `waiting-for-input` blocks the unit at once, with `LEAD-INPUT`.
- **No progress.** Two fix rounds in a row that do not lower the count of failed gates and serious findings, or a finding that comes back, end the loop with `LEAD-NO-PROGRESS`. Findings of plugin review checks do not count, because they never fail a gate.
- **Budget.** The Team Lead does not start an agent unit when the story cost plus `agent.maxCostUsd` is over `limits.maxStoryCostUsd`. It blocks the story with `LEAD-BUDGET`. The limits of the agent units of the story that run now count too. A unit that fits alone but not next to them waits, with no block. Without a cost report the check is `NOT_VERIFIED`. Local runs report 0 cost and skip `LEAD-BUDGET`. In mixed mode (`localModel.roles`), cloud runs still add cost and enforce the story budget.
- **Circuit breaker.** `stepBreaker` is a pure function. After `teamLead.breaker.failures` transient failures in a row from one system, the breaker opens. It lets no new unit of that system start for `teamLead.breaker.cooldownMinutes`. Then it lets one test unit through. A success closes it. The state is kept in `<workDir>/breakers.json`. An error of a code host module or of `git` in a unit counts for the system `code-host`.

## Priority

`orderReady` in `lead/priority.ts` fills the free slots of `limits.maxParallelRuns`. Only one unit of a part runs at a time, because a part has one checkout. The order is:

1. A unit that has been ready for longer than `teamLead.maxReadyHours` runs first (`LEAD-STARVATION`).
2. The tier: 1 fixes of open pull requests, 2 review requests, 3 coding, gates and fixes, 4 plans, 5 story spec, 6 analysis and knowledge.
3. The story priority from the tracker, where 1 is the highest.
4. The part number, then the ready time, oldest first.

The command `railhand lead status` prints the running units, the queue with the reason for each position, the open breakers, the blocked units and the failures of the last 24 hours. It also prints the token sum (AC-707.4) and the agent run counts (AC-707.5) of each active story that has them. It reads and decides, and changes nothing.

## Records and reports

Each error and crash is a failure record, appended as an event to the run log of its story, or to `logs/process.jsonl` when it has no story. The status of a record is its last event. `readFailureRecords` folds the events.

A record that is `retrying` or `waiting` is closed in these cases:

- A unit of the same family ended well after the record. The status is `resolved`.
- The record belongs to an action without a unit (`lead`, `report-failure`, `accept-start`) and any unit of the story ended well after it. The status is `resolved`.
- The story becomes `DONE`. The status is `resolved`.
- The story is cancelled. The status is `cancelled`.

A `blocked` record keeps its status. The control API decides if it is still open: the story is not finished and the block is newer than the last `resume`.

When the Team Lead blocks a unit, `report.ts` writes a report with five parts:

1. The goal and the step.
2. What is already done outside the engine, such as a branch or a pull request.
3. Why the unit stopped, with a short log excerpt.
4. The proposed next step, marked as a proposal.
5. What the person can do, with the commands `railhand resume <key>` and `railhand cancel <key>` and the place to run them for the mode.

The advisor writes the text when `reportBy` is `advisor`. Else a template writes it.

## Where to change

- To add a rule, give it an ID in `lead/types.ts`, put the logic in a pure function and write a test. Do not read a clock or a file in it.
- To add a failure kind, add it in `core-api` and give its default action in `failures.ts`.
- To change an order, change `priority.ts`. A new story or part state must get a tier in `STATE_TIER`. `tsc` shows where.
- Keep I/O in the `apply-*.ts` files. They are the only Team Lead code that writes.

## Next steps

- [Workflow](workflow.md)
- [Agent runs](agent-runs.md)
- [Troubleshooting](../guide/troubleshooting.md)
