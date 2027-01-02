# Prompt catalog

Use this page to find the prompt for a task. For each of the 21 prompts, you see its role, what it does, its output schema, its tool profile and the workflow step that runs it.

## How the prompts fit the workflow

A story goes through knowledge, requirements, spec, plan, code and pull request. Each stage has prompts that write and prompts that review. The Team Lead prompt and the repair prompt help when something goes wrong.

Figure: the prompts in the order of a story, grouped by role.

```mermaid
flowchart LR
  PACK[prompt pack]:::pack --> K[analyze-repository, refresh-knowledge, fix-profile, update-best-practices]:::data
  K --> RQ[analyze-requirements, write-spec, fix-spec]:::data
  RQ --> RS[review-spec]:::module
  RS --> PL[write-plan, fix-plan]:::data
  PL --> RP[review-plan]:::module
  RP --> CD[implement-part, fix-gate, fix-findings, resolve-conflicts]:::agent
  CD --> RC[review-code-spec, review-code-standards]:::module
  RC --> PR[write-pr-description, handle-pr-comment]:::agent
  PACK --> TL[lead-triage]:::core
  PACK --> RR[repair-result]:::external
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: orange is the pack. Yellow is the role architect, pink is the developer, green is the quality engineer and blue is the team lead. Gray is the prompt that uses the role of the failed run.

## All prompts

The column "Tool profile" is the value of `toolProfileOf` in the engine. It comes from the prompt ID and never from the role file. The profile `read-only` cannot change files. The profile `edit-build` can edit and build in the checkout of a part. The profile `web-research` is for the one prompt that reads public web pages.

| ID | Role | What it does | Output schema | Tool profile | Step that runs it |
|---|---|---|---|---|---|
| `analyze-repository` | architect | Learns a repository and writes its profile, standards, limitations and glossary. | `repo-knowledge` | read-only | Knowledge step, when the knowledge files of the repository are missing |
| `refresh-knowledge` | architect | Updates one knowledge file after the input files of the repository changed. | `knowledge-refresh` | read-only | Knowledge step, when a file is too old or an input changed |
| `fix-profile` | architect | Fixes the commands of the repository profile after a check command failed. | `knowledge-refresh` | read-only | Profile gate of the knowledge step, at most two fix rounds |
| `update-best-practices` | architect | Updates the best practices files of one technology from public sources. | `best-practices-update` | web-research | The command `railhand best-practices update` |
| `analyze-requirements` | architect | Checks a story against the Definition of Ready and asks the open questions. | `requirements-review` | read-only | Story state `ANALYZING` |
| `write-spec` | architect | Writes the story spec that a coding agent can implement without guessing. | `spec` | read-only | Story state `SPEC_DRAFTING` |
| `review-spec` | quality-engineer | Reads the spec cold and lists every place where a coding agent would have to guess. | `findings` | read-only | Gate 1, after the spec is written |
| `fix-spec` | architect | Fixes the spec after a review or after comments of a person. | `spec` | read-only | Story state `SPEC_DRAFTING`, after a failed Gate 1 or a request for changes |
| `write-plan` | architect | Writes the implementation plan and the task list for one part. | `plan` | read-only | Part state `PLANNING` |
| `review-plan` | quality-engineer | Reviews the plan of one part against its spec part and the repository. | `findings` | read-only | Part state `PLAN_REVIEW` |
| `fix-plan` | architect | Fixes the plan and the task list after a review or a check. | `plan` | read-only | Part state `PLANNING`, after findings |
| `implement-part` | developer | Implements the plan of one part in the checkout, with tests first. | `agent-result` | edit-build | Part state `CODING` |
| `fix-gate` | developer | Fixes the code after a quality gate command failed. | `agent-result` | edit-build | Part state `FIXING`, after a failed gate 2 to 5 |
| `fix-findings` | developer | Fixes the code after a review, a CI check or a bot comment gave findings. | `agent-result` | edit-build | Part state `FIXING`, after Gate 6 findings or a failed CI check |
| `resolve-conflicts` | developer | Resolves the conflicts of a rebase and keeps the intent of both sides. | `agent-result` | edit-build | Part state `REBASING` |
| `review-code-spec` | quality-engineer | Reviews the diff against the spec part and checks that the tests prove the requirements. | `findings` | read-only | Gate 6 (state `AI_REVIEW`) and review requests |
| `review-code-standards` | quality-engineer | Reviews the diff against the standards, limitations and best practices of the repository. | `findings` | read-only | Gate 6 (state `AI_REVIEW`) and review requests |
| `write-pr-description` | developer | Writes the title and the description of the pull request of one part. | `pr-description` | read-only | Delivery, before the draft pull request opens |
| `handle-pr-comment` | developer | Decides if a pull request comment needs a code fix or a reply, and fixes the code when needed. | `pr-comment` | edit-build | Part state `PR_REVIEW`, for each open review thread |
| `lead-triage` | team-lead | Chooses the next action for a failed work unit from a fixed list. | `lead-decision` | read-only | Team Lead advisor, after an unclear failure |
| `repair-result` | inherit, the role of the failed run | Repairs a `result.json` that is not valid against the output schema, or that failed a check of its content. | the schema of the failed run | read-only | Agent run, once after an invalid `result.json` |

Some facts are not clear from the table:

- The prompt `repair-result` has `role: inherit` and `outputSchema: agent-result` in its file. The engine replaces both with the role and the schema of the failed run. The table `toolProfileOf` of the engine has no entry for it and would give `read-only`. The repair run does not use that table. It copies the profile of the failed run, so a repair after `implement-part` keeps `edit-build`.
- The prompt `write-pr-description` has the profile `read-only`, but it runs with the checkout of the part because it reads the diff.
- The prompts `review-code-spec` and `review-code-standards` are also the two AI reviews of a review request. A review request is a story of the kind `review`.
- The prompt `lead-triage` uses the limits `teamLead.maxTurns` and `teamLead.maxCostUsd`. The other prompts use the limits `agent.*`.
- No prompt continues the session of an earlier run. Each run starts a new session.
- After a person resumed a part, `implement-part`, `fix-gate`, `fix-findings` and the reviews of Gate 6 get the context file `story-after-resume.md`. It has the text and the comments of the story as they are then. So a requirement that the person added after a block reaches the agent.
- `implement-part`, `fix-gate` and `fix-findings` can get a section "Earlier run of this unit" in `prompt.md`. It means that the run before was cut off. The prompts tell the agent to read `git status` and `git diff` first and to keep the correct work.

## Variables of each prompt

A variable is a value that the engine puts into the prompt, for example the spec or the diff. The front matter lists the variables of a prompt. The text uses each of them as `{{name}}`.

| Prompt | Variables |
|---|---|
| `analyze-repository` | `repoKnowledge`, `maxFileKb` |
| `refresh-knowledge` | `currentFile`, `gitLog`, `diff`, `maxFileKb` |
| `fix-profile` | `currentFile`, `failedCommand`, `logExcerpt` |
| `update-best-practices` | `technology`, `versionLine`, `currentFile` |
| `analyze-requirements` | `issueKey`, `issueText`, `comments`, `repoKnowledge`, `glossary` |
| `write-spec` | `issueKey`, `issueText`, `repoKnowledge`, `glossary` |
| `review-spec` | `spec`, `repoKnowledge` |
| `fix-spec` | `spec`, `findings` |
| `write-plan` | `specPart`, `repoKnowledge` |
| `review-plan` | `specPart`, `plan`, `tasks` |
| `fix-plan` | `plan`, `tasks`, `findings` |
| `implement-part` | `specPart`, `plan`, `tasks`, `repoKnowledge`, `leadHint` |
| `fix-gate` | `failedCommand`, `logExcerpt`, `tasks`, `leadHint` |
| `fix-findings` | `findings`, `specPart`, `leadHint` |
| `resolve-conflicts` | `conflictedFiles`, `specPart`, `plan`, `newCommits` |
| `review-code-spec` | `specPart`, `diff`, `gateResults`, `reviewTarget` |
| `review-code-standards` | `diff`, `repoKnowledge`, `gateResults`, `reviewTarget` |
| `write-pr-description` | `specPart`, `diff`, `gateResults` |
| `handle-pr-comment` | `pullRequest`, `diff`, `specPart` |
| `lead-triage` | `incident` |
| `repair-result` | `result`, `validationErrors` |

The variable `leadHint` is a hint of the Team Lead. It may be empty. The engine also adds the hint as its own section, so a prompt that does not list `leadHint` still gets it.

## Next steps

- [Roles and skills](roles-and-skills.md)
- [Override prompts](override-prompts.md)
- [Agent runs in the engine](../../../core-engine/docs/internals/agent-runs.md)
