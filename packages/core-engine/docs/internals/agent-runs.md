# Agent runs

This page explains how the engine runs an AI agent for one work unit. After it, you know the steps of a run, how prompts, roles and skills reach the agent, and which protections surround it.

The folders are `src/runs/` and `src/prompts/`. The engine does not know an AI product. It calls the `AgentRunner` port, which an agent module implements. For the user view, see [Customize the workflow](../guide/customize-workflow.md).

## One entry point

`UnitRunner.run(input)` in `runs/unit-runner.ts` is the one way to run an agent. The workflow, the gates, the knowledge step and the Team Lead advisor all use it. The input has the story key, the prompt ID, the round, the variables, the context files and, for code work, the checkout.

The result is one of two shapes:

- A success has the typed result, the cost, the session ID and the run directory.
- A failure has an `OrchError` of kind `agent` and an `outcome`: `stalled`, `timeout`, `crashed`, `failed`, `waiting-for-input`, `missing-result`, `invalid-result` or `read-only-violation`.

The method rejects only for a mistake of the caller, such as an unknown prompt or a variable without a value.

## The steps of a run

Figure: the steps of one run, with the repair run.

```mermaid
flowchart TB
  U[unit input: prompt ID, variables, context files]:::core --> P[prepareRun: run directory, prompt.md, skills]:::core
  P --> S[sandbox env and the git wrapper on PATH]:::core
  S --> SN[snapshot of the checkout and the git settings]:::core
  SN --> A[agent module run with the watchdog]:::agent
  A --> G[restore the git settings, run the read-only guard]:::core
  G --> R{result.json valid}:::core
  R -->|yes| OK[typed result]:::done
  R -->|invalid| RP[one repair-result run]:::agent
  RP --> R2{valid now}:::core
  R2 -->|yes| OK
  R2 -->|no| F[failure of kind agent]:::blocked
  R -->|missing or the run failed| F
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the core, pink is an agent run, teal is a good result and red is a failure.

Each run has a folder `<base dir>/logs/agents/<unit id>/`. The base dir is the story folder, or the sub-task folder for a part. The unit ID is `<story key>[-<NN>]:<prompt id>:<round>`. The folder has `prompt.md`, `context/`, `output-schema.json`, the skills, `agent.log` and `result.json`. It is outside the checkout.

A run is good only when `result.json` is a regular file inside the run directory, is at most 5 MB, and passes the `zod` schema of the prompt. Only an invalid file starts the `repair-result` run, once. The caller can add a check for a valid result (`checkResult`). Its problems start the same repair run. A missing file is a failure at once. A run that did not complete gets no repair.

## Prompts, roles and skills

The prompts, roles and skills are files of the prompt pack. No prompt text is in TypeScript.

- `FilePromptStore.load` (`prompts/store.ts`) reads all items once, so `get`, `role` and `skill` are synchronous. A bad file goes to `store.problems`.
- The file of an item comes from `registry.lookup`: the override folder first, then a replacing plugin, then the pack.
- `renderPromptDocument` (`prompts/render.ts`) writes `prompt.md`. The parts are the role charter, the prompt body, a notice that input is untrusted, extra context, a hint from the Team Lead, the list of files and the skills.
- `resolveRole` (`prompts/roles.ts`) picks the model and the effort. The first non-empty value of `roles.<id>`, the role file and `agent.*` wins. The word `default` ends the search and passes nothing.
- `syncSkills` (`prompts/skills.ts`) copies the skills to `<workDir>/skills/` and checks them. Each skill needs a `name` and a `description`, at most 500 lines, and a clean `gitleaks dir` scan.
- `checkPrompts` (`prompts/checks.ts`) is the start check. It finds duplicates, unknown roles, skills and output schemas, wrong variables, and a review prompt that has the same role as the prompt it reviews.

## The protections

An agent can read and write the files of its checkout, so the engine treats a run as untrusted.

Figure: the protections around one agent run.

```mermaid
flowchart LR
  ENV[allowlist env, no secrets, no RAILHAND_ names]:::core --> RUN[agent process]:::agent
  WRAP[git and gh wrappers first on PATH]:::core --> RUN
  PROF[tool profile of the prompt kind]:::core --> RUN
  DIR[run directory outside the checkout]:::data --> RUN
  RUN --> GUARD[read-only guard: revert and fail]:::core
  RUN --> GITSTATE[git state check: restore config and hooks]:::core
  RUN --> LOGM[agent.log masked]:::core
  GUARD --> RES[result.json read only as a regular file]:::done
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is a protection of the core, pink is the agent, yellow is a folder and teal is the checked result.

1. **Environment.** `buildAgentEnv` (`runs/sandbox.ts`) builds the `env` from a short allowlist. It keeps the fixed names, the profile `env`, the build credentials and the model credential. It drops a name with a part such as `TOKEN` or `SECRET`, and any name that starts with `RAILHAND_`. Nothing in `src/runs/` reads `process.env`.
2. **Wrappers.** `writeWrappers` (`runs/wrappers.ts`) makes `git` and `gh` scripts in `<workDir>/sandbox-bin/`. They are first on the `PATH`. They block `git commit`, `git push`, unknown global options, and every `gh` call. Only the orchestrator commits and pushes.
3. **Tool profile.** `toolProfileOf` (`runs/profiles.ts`) gives `read-only`, `edit-build` or `web-research` from the prompt ID, never from the role file. A prompt that the core does not know is `read-only`.
4. **Read-only guard.** `snapshotRun` and `checkReadOnly` (`runs/guard.ts`) compare the checkout and the run directory before and after the run. A change is reverted with `git reset --hard` and `git clean -fd`, and the run fails. A read-only run starts only on a clean checkout.
5. **Git state.** `snapshotGitState` and `checkGitState` (`runs/git-state.ts`) save `.git/config`, `.git/hooks`, `.git/info`, `.git/modules` and `.git/worktrees`. A change is put back, and the run fails. See the next section for why.
6. **Masking.** The log `agent.log` is masked with the shared `Masker` after the run.

## Git in a checkout that an agent wrote

An agent with a shell can write `.git/hooks` and `.git/config`. A plain `git` call of the orchestrator would then run code of the agent, with the push token in its environment. So every `git` call that touches such a checkout uses `safeGit` (`platform/safe-git.ts`).

`safeGit` turns off hooks, `core.fsmonitor`, `core.sshCommand`, credential helpers, filters, diff drivers and merge drivers. It also fixes the upload and receive pack programs. The caller cannot weaken these settings. A file of a repository is opened only after an `lstat` check (`platform/regular-file.ts`), because a link can leave the clone and a FIFO can hang a read.

Some risk stays. An agent keeps the real `HOME`, and it can call the real `git` by its absolute path. It has no push credentials, so a push fails.

## Limits and sessions

- `limitsFor` gives each run `agent.maxTurns`, `agent.maxCostUsd`, `agent.timeoutMinutes` and `agent.stallMinutes`. The prompt `lead-triage` uses the `teamLead` values.
- The watchdog (`runs/watchdog.ts`) uses the injected clock. Each output line restarts the stall time. On a limit it aborts the signal, and the agent module stops the process tree. The status is `stalled` or `timeout`, whatever the module says.
- No run continues a session. Each run starts a new session. The session ID is only written to the run log.
- A unit of `implement-part`, `fix-gate` or `fix-findings` can run again after a `stalled`, `timeout` or `crashed` run. Then it gets the variable `previousRun` (`actions/previous-run.ts`). It has the status and the state of the checkout (`git status --short --untracked-files=all` and `git diff --stat HEAD`). `prompt.md` shows it as the section "Earlier run of this unit".
- Each run writes an `agent-run` event with the prompt hash, the role, the skills, the tool profile and the model, and an `agent-run-end` event with the status, the cost and the duration. The `agent-run-end` event also has the token numbers when the agent module reports them (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`).

## Runs with a local model

While the config has the block `localModel`, every run goes to the local server. This holds for the workflow units, the gates, the knowledge step, the Team Lead advisor, the review checks and the repair run. The engine gives each `AgentRunner.run` the target (`AgentRunInput.localModel`) and the model of its role. Only the context of the module named in `modules.agent` has `localModel`.

- The sandbox drops the cloud credentials: the variable named in `authEnv` of the agent module, `ANTHROPIC_API_KEY` and `CLAUDE_CODE_OAUTH_TOKEN`. It passes the variable of `localModel.apiKeyEnv` as the model credential. A module refuses a run without a target.
- When the run env has a proxy variable, `withLocalNoProxy` adds the host of the server to `NO_PROXY` and `no_proxy`. Proxy variables are not in the fixed list of the sandbox, so they reach a run only through `agent.buildCredentials` or the profile env.
- The cost check before a unit gives `ok`, and no cost is added to the story. The agent module reports 0.
- The engine treats `webSearch` as false, so `best-practices update` exits with code 2.
- The `agent-run` event has `model`, and `localModel` with the provider and the address, but no key.
- The read-only guard accepts new files below `<run directory>/pi-agent/`, because the module `pi` writes `models.json` there.

The probe itself is in `src/local-model/`. See [Config and plugins](config-and-plugins.md#the-local-model-probe) for its start order. For the user view, see [Run railhand with a local model](../guide/local-model.md).

## Where to change

- To add a prompt, add the file to the prompt pack and, for a core prompt, add its ID to `CORE_PROMPT_IDS` and its tool profile to `PROFILES`.
- To pass a new variable to a prompt, change the code that builds the `UnitInput` and the variable list of the prompt. The start check fails when they differ.
- A change of `sandbox.ts`, `wrappers.ts` or `guard.ts` is high risk. A person must review it.
- Never read `process.env` in `src/runs/`. The caller passes a copy.

## Next steps

- [Team Lead](team-lead.md)
- [Quality gates](quality-gates.md)
- [Write a custom module](../guide/write-a-custom-module.md)
