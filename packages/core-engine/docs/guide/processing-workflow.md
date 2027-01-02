# Processing workflow

Use this page to follow a story from the first request to the merged pull request. You learn the states, the quality gates, the work of the Team Lead and the places where you must act.

## The big flow

Code decides each step. An AI agent does one bounded task and returns one result file, and the orchestrator checks it. The orchestrator saves the state after each step, so a restart continues where it stopped.

Figure: one story from the request to the merged pull request. Purple steps need a person.

```mermaid
flowchart LR
  A[start the story]:::person --> B[analyze story and repository]:::agent
  B -->|questions| Q[answer the questions]:::person
  Q --> B
  B --> C[write the spec, Gate 1]:::agent
  C --> D[approve the spec]:::person
  D --> E[plan each part]:::agent
  E --> F[code each part]:::agent
  F --> G[gates 2 to 6]:::core
  G -->|a gate fails| F
  G --> H[draft pull request]:::external
  H --> I[review and merge]:::person
  I --> J[DONE]:::done
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: purple is a person, pink is an agent run, blue is the orchestrator, gray is the code host and teal is the end.

## Story states

A story has one state. The tracker module maps each state to its own status, for example a Jira status or the `status` line of a story file.

Figure: the states of a feature or bug story. A person acts in the purple states.

```mermaid
stateDiagram-v2
  [*] --> ANALYZING : start
  ANALYZING --> NEEDS_REFINEMENT : questions
  SPEC_DRAFTING --> NEEDS_REFINEMENT : questions
  NEEDS_REFINEMENT --> ANALYZING : answers
  NEEDS_REFINEMENT --> SPEC_DRAFTING : answers
  ANALYZING --> SPEC_DRAFTING : Gate 0 passed
  SPEC_DRAFTING --> SPEC_REVIEW : Gate 1 passed
  SPEC_REVIEW --> SPEC_DRAFTING : changes requested
  SPEC_REVIEW --> PLANNING : approved
  PLANNING --> IMPLEMENTING : a part starts coding
  IMPLEMENTING --> HUMAN_REVIEW : every part has a pull request
  HUMAN_REVIEW --> IMPLEMENTING : a part needs work
  HUMAN_REVIEW --> DONE : all parts DONE
  class NEEDS_REFINEMENT,SPEC_REVIEW,HUMAN_REVIEW person
  class DONE done
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: purple is a state that waits for a person and teal is the end.

| State | What happens |
|---|---|
| `ANALYZING` | The orchestrator reads the story, the comments and the repository knowledge. Gate 0 checks that the story is ready. |
| `NEEDS_REFINEMENT` | One round with all open questions waits for your answers. |
| `SPEC_DRAFTING` | An agent writes the spec. Gate 1 checks it. A failed check starts a fix, at most `limits.maxFixRounds` times. |
| `SPEC_REVIEW` | You read the spec. New comments alone change nothing. You decide `approved` or `changes-requested`. |
| `PLANNING` | The orchestrator makes one sub-task for each part. |
| `IMPLEMENTING` | The parts are planned, coded and checked. At most `limits.maxParallelParts` parts work at the same time. |
| `HUMAN_REVIEW` | Every part has a pull request. People review and merge. |
| `DONE` | All parts are done. |

Any state can go to `BLOCKED` when a limit is reached or an error stays. A person can move a story to `CANCELLED`. The next sections explain both.

## Part states

A part is one slice of the story. It has its own state, its own branch and its own pull request.

Figure: the states of a part, from the plan to the merged pull request.

```mermaid
stateDiagram-v2
  [*] --> PLANNING
  PLANNING --> PLAN_REVIEW : plan written
  PLAN_REVIEW --> PLANNING : findings
  PLAN_REVIEW --> PLANNED : plan passed
  PLANNED --> CODING : blocking parts DONE
  CODING --> GATES
  GATES --> FIXING : a gate failed
  GATES --> AI_REVIEW : gates passed
  AI_REVIEW --> FIXING : findings
  FIXING --> GATES
  AI_REVIEW --> PR_REVIEW : pull request opened
  PR_REVIEW --> FIXING : CI failed or bot comment
  PR_REVIEW --> HUMAN_REVIEW : CI passed, bot review done
  HUMAN_REVIEW --> DONE : pull request merged
  class HUMAN_REVIEW person
  class DONE done
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: purple is the state that waits for a person and teal is the end.

The state `REBASING` is not in the figure. The part goes there when the default branch moved or the pull request is in conflict. It always returns to the state before. After a rebase, gates 2 to 5 run again. Gate 6 does not run again when the work already passed it.

You can add commits to the branch of the pull request. Railhand takes them before it works on the part again, and it never removes a commit that it did not create. When your commits and its own commits cannot be joined by a fast forward, the part becomes `BLOCKED` and the message says what to do.

- A part starts coding only when the first plan of every part has passed and every part that blocks it is `DONE`.
- At most `limits.maxParallelParts` parts of a story work at the same time. A `BLOCKED` part does not count, so a part that does not depend on it can go on while it waits for you. When you `resume` it and all places are in use, agents still work on at most that number of parts at a time, so one part waits. No new part starts until a place is free. A story can have more open branches and pull requests than the limit.
- A part opens a draft pull request. It never merges it.
- When the part has a bot reviewer (`codeHosts.botReviewer: copilot`), the orchestrator answers the bot comments. After `limits.maxFixRounds` rounds it goes on to `HUMAN_REVIEW` and lists the open comments in the pull request. When a comment needs a decision of a person, the part is `BLOCKED` instead. Decide, then `resume` the part.
- When you change a part of the spec and approve it again, that part goes back to `PLANNING`.

### What is hidden in a pull request

An agent writes the title, the description, the replies and the review findings, and it can copy a secret from a log. So the orchestrator masks each of these texts before it sends it to the code host.

- A secret and a token become `***`. The value after the word `Bearer` or `Basic` is hidden too, so "Basic authentication" becomes "Basic ***".
- An email address becomes `j***@yourcompany.example`.
- A reply to a review thread keeps an address that a person wrote in the same thread, for example `test@yourcompany.example`. A secret and a token stay hidden there too.

## Review requests

A review request is a story of the kind `review`. You start it with `railhand review <pr-url>`. It reviews a pull request of another developer. It never builds or runs the code of that pull request.

Figure: the three states of a review request.

```mermaid
stateDiagram-v2
  [*] --> ANALYZING : start
  ANALYZING --> REVIEWING : pull request, task and knowledge read
  REVIEWING --> REVIEWED : findings published, or none found
  REVIEWED --> ANALYZING : resume
  class REVIEWED done
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  class ANALYZING,REVIEWING core
```

Legend: blue is a working state and teal is the end.

The orchestrator reads the pull request and the issue that it links. It runs the checks that need only the diff and then two AI reviews, one for the spec and one for the standards. It posts one review with the event `COMMENT`. It never approves and never requests changes.

- It posts only findings with a severity of at least `review.minSeverity`.
- A finding on a line of the patch is an inline comment. At most `review.maxComments` findings become inline comments. The other findings go in the review body.
- A finding that an earlier review already posted is skipped. After `railhand resume <key>`, the review runs again and posts only new findings.
- When nothing is left to post, the pull request gets no comment.

A story of the kind `pr-fix` is similar. It names an existing pull request. The orchestrator answers the open review threads of any author and pushes fixes to the same branch. It never changes the title or the body of the pull request.

## Quality gates

A gate is a check that work must pass before the next step. The gates are numbered 0 to 6. The orchestrator runs them itself. It never trusts what an agent says about builds and tests.

Figure: the gates and the fix loop of a part.

```mermaid
flowchart LR
  G0[Gate 0 ready to start]:::core --> G1[Gate 1 spec]:::core
  G1 --> CODE[code]:::agent
  CODE --> G2[Gate 2 format and lint]:::core --> G3[Gate 3 build, tests, coverage]:::core
  G3 --> G4[Gate 4 architecture]:::core --> G5[Gate 5 safety]:::core --> G6[Gate 6 AI review]:::agent
  G6 -->|passed| PR[draft pull request]:::done
  G2 -->|failed| FIX[fix round]:::agent
  G3 -->|failed| FIX
  G4 -->|failed| FIX
  G5 -->|failed| FIX
  G6 -->|findings| FIX
  FIX --> CODE
  FIX -->|limit reached| BL[BLOCKED]:::blocked
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is a check of the orchestrator, pink is an agent run, teal is success and red is a stop.

| Gate | When | What it checks |
|---|---|---|
| 0 | After the analysis | The goal, the acceptance criteria and the target repository are clear, and no question is open. |
| 1 | After the spec | The spec has the required sections and no vague words. Then an agent reads it cold. |
| 2 | After each code change | The format and lint commands of the repository profile. |
| 3 | After each code change | Build and tests, the thresholds of the repository, the coverage of new code (`gates.newCodeCoverage`) and the CRAP score (`gates.maxCrap`). |
| 4 | After each code change | The architecture command of the repository, if it has one. |
| 5 | After gates 2 to 4 | Diff size (`gates.maxDiffLines`), blocked paths, deleted or weaker tests, a secret scan, new dependencies and licenses, and files that the plan does not list. It checks every file that goes into the commit, also a file that your build or tests write. |
| 6 | After gates 2 to 5 pass | Two read-only AI reviews and the review checks of plugins. An AI review can only reject. |

Each gate gives `PASSED`, `FAILED`, `NOT_VERIFIED` or `ERROR`. A gate is `NOT_VERIFIED` when the repository profile has no command for it. `ERROR` means that the tool itself failed. It goes to the Team Lead as a temporary error and never to a fix agent. The orchestrator never lowers a threshold, turns off a check or adds a tool to your repository.

## Team Lead

The Team Lead is the part of the core that starts, stops, retries and orders all work. Agents never start other agents. It works in ticks. A tick runs after each poll, after each unit ends and when a request file arrives. Each tick decides from the current saved state only, so a lost wake-up or a restart changes nothing.

The Team Lead does these jobs:

- It fills the free slots (`limits.maxParallelRuns`) in this order: fixes of open pull requests, review requests, coding and gates, plans, specs, analysis. Then it uses the priority of the tracker (1 is the highest). A unit that is ready for more than `teamLead.maxReadyHours` runs first.
- It handles failures. A temporary error waits and retries, up to `teamLead.maxTransientRetries` times. For an unclear failure, an advisor agent (`teamLead.advisor: agent`) suggests an action, and code checks it. `teamLead.onError` can change the default action of an error kind.
- It opens a breaker for an outside system after `teamLead.breaker.failures` temporary failures in a row. No new unit needs that system for `teamLead.breaker.cooldownMinutes`.
- It stops all runs when `killSwitch` is `true`.
- It does not start an agent unit when the cost of the story plus `agent.maxCostUsd` would go over `limits.maxStoryCostUsd`. It blocks the story instead. A unit that does not fit next to the running agent units of the story waits for them.

## Where people take part

| Step | What you do | Where |
|---|---|---|
| Start | Start a story or a review request. | `railhand start <file or key>` or `railhand review <pr-url>` |
| Questions | Answer the round. In a Markdown story, write the answers and set `status: answered`. | `stories/<KEY>/questions/round-NN.md` |
| Spec review | Read the spec and set the decision `approved` or `changes-requested`. Write comments under `## Comments`. | `stories/<KEY>/spec-review.md` |
| Pull request | Review the draft pull request, fix or comment, and merge it. | The code host |
| `BLOCKED` | Read the block report and choose: resume, cancel or fix the cause. | See [Limits and BLOCKED](#limits-and-blocked) |
| Cancel | Stop a story. One part cannot be cancelled. | `railhand cancel <story key>` |

`railhand` never merges a pull request.

## How to monitor a story

These steps are for the `markdown` tracker. The folder is `markdown.dir`, for example `~/railhand`. With `atlassian`, read the Jira status and the comments of the issue instead.

1. Open `BOARD.md` in the folder. It has one row for each story with the state, who acts next and the pull request links.
2. Open `ATTENTION.md`. It lists what waits for you: open questions, a spec to review, a blocked story or a pull request to review. A file that the orchestrator cannot read is listed here too.
3. Open `stories/<KEY>/status.md` for the state of one story, who acts next and the history of the state changes.
4. Open the question and the spec review files when `ATTENTION.md` names them.
5. Run the command that shows the Team Lead view:

   ```bash
   railhand lead status
   ```

   It prints the running units, the queue with the reason of each place, the open breakers, the blocked units and the failures of the last 24 hours.
6. To see that a part waits for a review, look for the state `HUMAN_REVIEW` of the part in `status.md` and the pull request link. A finished part is `DONE`.

`BOARD.md` and `ATTENTION.md` are written by the orchestrator. A change by hand is overwritten.

## Limits and BLOCKED

Every limit has a number in the config. When a limit is reached, the story or the part becomes `BLOCKED` and you get a notification. Nothing runs by itself after that.

| Limit | Key | Default |
|---|---|---|
| Fix rounds in one loop | `limits.maxFixRounds` | 3 |
| Rounds of questions | `limits.maxRefinementRounds` | 5 |
| Restarts of one unit | `limits.maxRestarts` | 3 |
| Cost of a story | `limits.maxStoryCostUsd` | 50 |
| Cost of one agent run | `agent.maxCostUsd` | 10 |
| Time of one agent run | `agent.timeoutMinutes` | 90 |

When a loop used all its fix rounds or question rounds, the problem list also has a record of the type `limit`. The list is on the web page and in `railhand lead status`.

The block report in the tracker and in the notification has five parts:

1. The goal and the step.
2. What is already done outside, such as the branch and the pull request.
3. Why it stopped, with a short log excerpt.
4. The proposed next step.
5. What you can do, with two or three options.

The options name the commands and the place where they run:

- Local mode: run the command on your computer.
- Service mode: run it in the container that runs `serve`.
- GitHub Actions mode: start the workflow by hand with the inputs `issue` and `action`.

To go on, fix the cause and run one of these commands:

```bash
railhand resume PAY-123
railhand cancel PAY-123
```

With the `markdown` tracker you can also write `request: resume` or `request: cancel` in the front matter of the story file. `resume` returns the story or the part to the state before `BLOCKED`.

After a `resume` of a part, the agent that writes the code reads the text and the comments of the story again. So you can add a requirement to the story before you resume.

### Files outside the plan

Gate 5 fails when your build or your tests write files that git does not ignore. The block report names the files. To fix it:

1. Add a requirement to the story, in its text or in a comment. For example: "Add the folder `out/` to `.gitignore`", or "The build removes `out/` at its end".
2. Run `railhand resume PAY-123`.

After that resume the part may also change `.gitignore` files and build or lock files such as `package.json`, even when its plan does not list them. A change in another file needs a change of the spec.

## Next steps

- [Configuration](configuration.md)
- [Run modes](run-modes.md)
- [The CLI reference](cli-reference.md)
