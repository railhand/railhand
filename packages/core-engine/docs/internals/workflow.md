# Workflow

This page explains how the state machines of a story, a part and a review request are coded, and how their actions run. After it, you can find the rule for a state and add a new action. The states themselves are in [Processing workflow](../guide/processing-workflow.md).

The folders are `src/workflow/` (pure rules) and `src/actions/` (the executor). The service interfaces are in `src/engine/services.ts`.

## Decide and execute

The workflow has two halves. The pure half decides what to do. The other half does it. They share only data: the story record, the observation and the actions.

Figure: how a decision becomes work and how the result comes back.

```mermaid
flowchart LR
  OBS[observe]:::core --> DEC[decide: pure]:::core
  DEC --> SPLIT{instant action or unit start}:::core
  SPLIT -->|instant| EXEC[ActionExecutor]:::core
  SPLIT -->|unit start| LEAD[Team Lead picks the unit]:::core
  LEAD --> EXEC
  EXEC --> PORTS[tracker, docs, code host, notifier]:::module
  EXEC --> SVC[services: units, gates, knowledge]:::core
  EXEC --> FILES[record, outcome files, run log]:::data
  FILES --> OBS
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the core, green is a module and yellow is a saved file.

The signature is `decide(record, obs, cfg, now): Action[]`. It does no I/O, reads no clock and never changes its arguments. The same input gives the same actions. A new start request has no record yet, so `decideStart` handles it.

## The rules by state

`decideStory` in `workflow/story-steps.ts` is a `switch` over the story state. It ends with `assertNever`, so `tsc` reports a state without a rule. Each group of states has its own file.

| State group | File | Main job |
|---|---|---|
| `cancel`, `resume`, needs refinement | `control-steps.ts` | Run first, in any state |
| `ANALYZING` | `analyze-steps.ts`, `knowledge-step.ts` | Knowledge step, `analyze-requirements`, Gate 0 |
| `NEEDS_REFINEMENT` | `refine-steps.ts` | Answers, `decisions.md`, reminders, round limit |
| `SPEC_DRAFTING`, `SPEC_REVIEW` | `spec-steps.ts` | `write-spec`, Gate 1, the review loop, the sub-tasks |
| `PLANNING`, `IMPLEMENTING`, `HUMAN_REVIEW` | `part-steps.ts` | One rule set for each part, then the derived story state |
| `REVIEWING`, `REVIEWED` | `review-steps.ts` | A review request |
| `BLOCKED`, `CANCELLED`, `DONE` | none | No action |

The part rules are split by step: `plan-steps.ts`, `code-steps.ts`, `delivery-steps.ts`, `pr-steps.ts` and `rebase-steps.ts`. The file `pr-fix-steps.ts` has the start of a `pr-fix` story. Other helpers are `dependencies.ts` (the blocking links between parts), `plan-check.ts` (the code check of a plan), `subtask-plan.ts` (the changed spec rules) and `derive.ts`.

A state file can be broken: `spec/spec.json`, an outcome file, `delivery.json` or `tasks.json`. `observe` then still reads the signals and lists the file in `brokenFiles` (see `readOrBroken` in `actions/json-file.ts`). After `cancel`, `resume` and needs refinement, `story-steps.ts` blocks the story. A `resume` leaves a part with a broken `delivery.json` blocked.

Each part of a spec has its own number. Gate 1 checks this, and `spec-steps.ts` checks it again before it makes the sub-tasks, because a person can edit `spec/spec.json`. A number that is used twice blocks the story, so one part cannot overwrite the sub-task of another part.

The function `deriveStoryState` runs at each tick once the sub-tasks exist. The story state is then a result of the part states, and the record keeps the last value only for display.

## Actions

An `Action` is a discriminated union in `workflow/actions.ts` and `workflow/part-actions.ts`. Each kind has two table entries:

- `HANDLERS` in `actions/executor.ts` has the function that runs the kind.
- `META` in `actions/action-meta.ts` says which system the action writes to (`tracker`, `docs` or `code-host`) and whether it is heavy.

Both tables are typed over all kinds, so a missing entry is a compile error. A heavy action does long git or scan work inside the tick. It waits for the kill switch and takes one slot of `limits.maxParallelRuns`.

The executor runs the actions of a story in order. An action of a part carries `partKey`, the number of the part. When such an action fails or waits, the executor skips the later actions of that part only, and the units of that part do not start. When an action of the story (without `partKey`) fails or waits, the whole story stops. Other stories always go on. A failure goes to the Team Lead.

Two more fields handle the links between parts. The field `alsoStops` names the parts that wait for the action too, for example for a dependency link. The field `afterParts` marks an action of the story that ends all parts (`cancel`). Such an action does not run while a part is stopped. With `--dry-run` the executor prints each action as one JSON line and touches nothing.

## Outcomes link two ticks

A unit, a gate run or a knowledge step can take minutes. So its result is not the result of an action. The executor saves it as a file `<story folder>/outcomes/<seq>-<id>.json`.

Figure: the life of one unit result.

```mermaid
flowchart TB
  A[decide returns run-unit]:::core --> B[the Team Lead starts the unit]:::core
  B --> C[the executor runs it in the background]:::agent
  C --> D[outcome file saved]:::data
  D --> E[wake: the next tick runs]:::core
  E --> F[observe reads the pending outcomes]:::core
  F --> G{did the unit end well}:::core
  G -->|yes| H[set-state adds the outcome ID to handled.commentIds]:::done
  G -->|no| I[FailureSink gives it to the Team Lead]:::blocked
  I --> J[the Team Lead marks it used, decide runs the next round]:::core
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the core, pink is a unit, yellow is a file, teal is a used result and red is a failure.

These rules hold for outcomes:

1. An outcome is used when its ID is in `record.handled.commentIds`. `pendingOutcomes` lists the others.
2. The action that uses an outcome (`set-state` or `update-record`) adds the ID in the same save as its change. So a crash never uses a result without the change, or the change without the result.
3. The ID of a unit outcome is the unit ID `<story key>[-<part>]:<prompt id>:<round>`. Gates use `<key>:gate-1:<round>` and the knowledge step uses `<key>:knowledge:<round>`.
4. While a failed outcome is pending, `decide` returns no action for that unit. Only the Team Lead starts it again. It marks the outcome as used, and `decide` runs the unit with the next round.
5. A gate with the status `ERROR` is a failure of kind `transient`, or of the kind of the agent error for a failed review run. A failed action gets the kind of its `OrchError`, else `unknown`.

## Safe to repeat

The engine can stop at any line, so each step must be safe to run again.

- The executor saves the record before and after each external write. For `set-state` it saves the new state, calls `setStatus`, then saves `expected`.
- The same save adds a `due` entry `<key>:status-sync`, which is removed after the status write. While it is there, `decide` gives the state action again with `sync`, which only writes the status. A used request is cleared after that write, and it does not resume a block that came after it.
- A write that is not safe to repeat has an `idempotencyKey`. A hidden marker such as `railhand:<key>:round-<n>` in a comment lets the engine find its own write.
- The executor writes one run log event for each external write, with the user, the tool, the target and the result.
- The step of a part is found from the newest pending outcome of the part, never from memory. A restart continues at the same step.
- Git work is also repeatable. The commit has the trailer `Railhand-Unit`, so a retry finds the commit among the commits of the part. A rebase does not go on while a conflicted file still has conflict markers. The push uses `--force-with-lease` only after a rebase, with the last head of the remote branch that the checkout has as the expected commit.

## Parts and delivery

A part has its own sub-task folder with `plan.md`, `tasks.json` and `delivery.json`. The part rules start coding only when the first plan of every part has passed, every blocking part is `DONE` and a slot of `limits.maxParallelParts` is free. A `BLOCKED` part holds no slot. A `resume` takes the slot back even when none is free, and then the Team Lead limits the parts whose units run.

The checkout of a part is always a new full clone from the clone URL of the code host. The branch is `ai/<sub-task key>-<slug>`. `PartPolicy` in `part-helpers.ts` says what a part may do for its kind of story, for example whether it owns the pull request and whether it runs Gate 6.

Counters decide when a loop stops. `gateRounds`, `ciRounds`, `botRounds` and `rebaseRounds` count the loops of a part, and `specFixRounds` counts the Gate 1 loop of a story. A counter goes up only when the unit has ended, so a repeated decision never counts twice.

## Review requests and pull request fixes

A review request is a story that reads a pull request and posts one review. Its rules are in `review-steps.ts` and its actions in `actions/review-*.ts`. It never builds or runs the code of the pull request. See [Quality gates](quality-gates.md) for the checks it runs.

A `pr-fix` story adopts an existing pull request as its only part. The action `adopt-pr` does this, and `PartPolicy` then changes the part rules. The part answers the open threads, never changes the title or the body, and never runs Gate 6.

## Where to change

- To add a state rule, change the file of its group and add a test with a test case ID. `decide` must stay pure.
- To add an action kind, add its type to `workflow/actions.ts` or `part-actions.ts`, one line to `HANDLERS` and one line to `META`. `tsc` shows where.
- To add a field that a rule needs, add it to `Observation` and read it in `observe`. The rule itself never reads a port.
- To add a unit that an agent runs, add the prompt to the prompt pack first. No prompt text goes into TypeScript.

## Next steps

- [Quality gates](quality-gates.md)
- [Team Lead](team-lead.md)
- [Processing workflow](../guide/processing-workflow.md)
