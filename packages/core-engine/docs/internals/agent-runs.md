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
  subgraph S1["1. Prepare, Sandbox and Execute"]
    direction LR
    PREP["prepareRun<br/>runDir, prompt.md, skills"]:::core --> SANDBOX["Sandbox setup<br/>allowlist env, git/gh wrappers,<br/>checkout + .git snapshot"]:::core
    SANDBOX --> AGENT["AgentRunner.run<br/>with timeout + stall watchdog"]:::agent
  end

  subgraph S2["2. Guard, Validate and Repair"]
    direction LR
    GUARD["Restore .git state +<br/>run read-only guard"]:::core --> CHECK{"result.json<br/>valid?"}:::core
    CHECK -->|yes| OK(["Typed result"]):::done
    CHECK -->|invalid| REPAIR["One repair-result run"]:::agent
    REPAIR -->|valid| OK
    REPAIR -->|still invalid| FAIL["Failure (kind: agent)"]:::blocked
    CHECK -->|missing or failed| FAIL
  end

  S1 -->|process exits| S2

  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the core, pink is an agent run, teal is a good result and red is a failure.

Each run has a folder `<base dir>/logs/agents/<unit id>/`. The base dir is the story folder, or the sub-task folder for a part. The unit ID is `<story key>[-<NN>]:<prompt id>:<round>`. The folder has `prompt.md`, `context/`, `output-schema.json`, the skills, `agent.log` and `result.json`. It is outside the checkout.

A run is good only when `result.json` is a regular file inside the run directory, is at most 5 MB, and passes the `zod` schema of the prompt. Only an invalid file starts the `repair-result` run, once. The caller can add a check for a valid result (`checkResult`). Its problems start the same repair run. The repair run gets the whole earlier result in its prompt, so it can also make a long file shorter. A missing file is a failure at once, and so is a file with no text to repair (empty, or over 5 MB). A run that did not complete gets no repair.

## Prompts, roles and skills

The prompts, roles and skills are files of the prompt pack. No prompt text is in TypeScript.

- `FilePromptStore.load` (`prompts/store.ts`) reads all items once, so `get`, `role` and `skill` are synchronous. A bad file goes to `store.problems`.
- The file of an item comes from `registry.lookup`: the override folder first, then a replacing plugin, then the pack.
- `renderPromptDocument` (`prompts/render.ts`) writes `prompt.md`. The parts are the role charter, the prompt body, a notice that input is untrusted, extra context, a hint from the Team Lead, the list of files and the skills.
- `resolveRole` (`prompts/roles.ts`) picks the model and the effort. The first non-empty value of `roles.<id>`, the role file and `agent.*` wins. The word `default` ends the search and passes nothing.
- `syncSkills` (`prompts/skills.ts`) copies the skills to `<workDir>/skills/` and checks them. Each skill needs a `name` and a `description`, at most 500 lines, and a clean `gitleaks dir` scan. A command that only reads, such as `lead status` or `run-once --dry-run`, skips this step.
- `checkPrompts` (`prompts/checks.ts`) is the start check. It finds duplicates, unknown roles, skills and output schemas, wrong variables, and a review prompt that has the same role as the prompt it reviews. It also finds a plugin review check whose manifest and prompt name different roles.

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
4. **Read-only guard.** `snapshotRun` and `checkReadOnly` (`runs/guard.ts`) compare the checkout and the run directory before and after the run. A change is reverted with `git reset --hard` and `git clean -ffd`, and the run fails. The guard never follows a link in the run directory, and a folder that it cannot read fails the run. A read-only run starts only on a clean checkout.
5. **Git state.** `GitGuard` (`runs/git-guard.ts`) and `runs/git-state.ts` save `.git/config`, `.git/config.worktree`, `.git/commondir`, `.git/hooks`, `.git/info`, `.git/modules`, `.git/worktrees` and the state of a rebase. A change is put back, and the run fails. `.git` must be a real folder. When the guard cannot read or restore the state, the failure has the kind `permanent`. It also restores the remote refs, but not in the shared knowledge source clone. It removes new refs that would take the name `origin/<branch>` and new `skip-worktree` or `assume-unchanged` marks. All of these could hide work from the gates. The next sections say why, and when this check also runs.
6. **Masking.** The log `agent.log` is masked with the shared `Masker` after the run. `log/mask-file.ts` reads the file in parts, so a log of any size is masked. A secret at the border of two parts is masked too.

## Git in a checkout that an agent wrote

An agent with a shell can write `.git/hooks` and `.git/config`. A plain `git` call of the orchestrator would then run code of the agent, with the push token in its environment. So every `git` call that touches such a checkout uses `safeGit` (`platform/safe-git.ts`).

`safeGit` turns off hooks (the hooks folder and the hooks that a config sets), `core.fsmonitor`, `core.sshCommand`, credential helpers, filters, diff drivers, merge drivers and the auto maintenance of git. It also fixes the upload and receive pack programs, keeps the TLS check on and does not use a proxy or a CA file of the repository config. The caller cannot weaken these settings. A file of a repository is opened only after an `lstat` check (`platform/regular-file.ts`), because a link can leave the clone and a FIFO can hang a read.

## The git state around commands and after a crash

Tests and build tools of the repository are code that an agent wrote. So the guard is also around each command of a profile in a part checkout, around `commands.install` and around the profile check. A change there is put back and logged, and the command result stays. Tools such as a hook installer write git settings during an install, so a failure would stop many repositories.

While code runs, the saved state is a file in `<workDir>/git-state/` (`runs/git-state-file.ts`). A killed engine leaves the file. The first tick of the next process applies it, and so does the next run in that checkout. A changed setting is therefore never the new base. When a change cannot be undone, the file stays and the error names it.

## Push and the token

The push does not run in the checkout. `platform/push-repository.ts` makes a new bare repository in `<workDir>/push/`. It reads the objects of the checkout through `objects/info/alternates`, pushes one commit ID to the URL of the code host and is removed. No config, hook or ref of the checkout reaches it. `git fetch` still runs in the checkout with `safeGit`.

At its start the engine copies the proxy and CA settings of the global git config (`platform/git-config.ts`). `engine/token-hosts.ts` adds the copy to the variables of `CodeHost.gitAuthEnv`. A call with these variables does not read the live global config. A local call has no token and reads it as before.

The copy has the keys `http.*`, `url.*`, `protocol.*`, `filter.*`, `safe.directory` and `remote.<n>.proxy`, and the two TLS keys of the system config. It has no settings of an `includeIf`.

## Risk that stays

`railhand` does not isolate processes. An agent and the commands of a repository run as your user and with your `HOME`.

- A process that they start can go on after the run.
- They can write the global git config. The running engine does not use the change for calls with the token, but the next start copies it. Each `run-once` is a new start.
- They can change the saved git state.
- They can call the real `git` by its absolute path. They have no push credentials, so a push fails.

Strict process isolation needs a container.

## Limits and sessions

- `limitsFor` gives each run `agent.maxTurns`, `agent.maxCostUsd`, `agent.timeoutMinutes` and `agent.stallMinutes`. The prompt `lead-triage` uses the `teamLead` values.
- The watchdog (`runs/watchdog.ts`) uses the injected clock. Each output line restarts the stall time, and the time does not count while the module tells with `onToolState` that a tool runs. On a limit it aborts the signal, and the agent module stops the process tree. The status is `stalled` or `timeout`, whatever the module says.
- No run continues a session. Each run starts a new session. The session ID is only written to the run log.
- A unit of `implement-part`, `fix-gate` or `fix-findings` can run again after a `stalled`, `timeout` or `crashed` run. Then it gets the variable `previousRun` (`actions/previous-run.ts`). It has the status and the state of the checkout (`git status --short --untracked-files=all` and `git diff --stat HEAD`). `prompt.md` shows it as the section "Earlier run of this unit".
- Each run writes an `agent-run` event with the prompt hash, the role, the skills, the tool profile and the model, and an `agent-run-end` event with the status, the cost and the duration. The `agent-run-end` event also has the token numbers when the agent module reports them (`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`).

## Runs with a local model

When `localModel` is set without `localModel.roles`, every run goes to the local server. When `localModel.roles` is set (mixed mode), only runs whose role is in that list go to the local server, and other roles use the cloud provider. For local runs, the engine gives `AgentRunner.run` the target (`AgentRunInput.localModel`) and the role model. Only the context of `modules.agent` receives `localModel`.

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
