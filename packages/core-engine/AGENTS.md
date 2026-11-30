# AGENTS.md for @railhand/core-engine

## Purpose

The orchestrator core: config, plugin loader, state machines, quality gates, agent runs, Team Lead and CLI commands.

Milestone: M1. Spec: `../../docs/spec/packages/core-engine/config-and-plugins.md`, `../../docs/spec/packages/core-engine/workflow.md`, `../../docs/spec/packages/core-engine/quality-gates.md`, `../../docs/spec/packages/core-engine/knowledge.md`, `../../docs/spec/packages/core-engine/agent-runs.md`, `../../docs/spec/packages/core-engine/team-lead.md`, `../../docs/spec/packages/core-engine/cli-and-platform.md`. Read the spec note before you change anything here.

## Boundaries

- Depends on `core-api`, `zod` and `yaml` only.
- Never imports a module package. Modules are loaded as plugins.
- No prompt text in TypeScript. Prompts, roles and skills are files in the prompt pack.
- Only the Team Lead starts, stops and retries work.
- Import other packages only by package name, never by a relative path outside this folder.
- Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`.
- Change files outside this package only where the plan allows it (shared files: add lines only).

## Layout

- `src/config/`, `src/plugins/`, `src/commands/{config,doctor,plugin-list}.ts`. `prepareStart` runs the start order of AC-202.4. A module `configSchema` is a strict object keyed by its `configKeys`.
- `src/platform/`, `src/log/`, `src/work/`
- `src/runs/`, `src/prompts/`. `UnitRunner` is the one way to run an agent. The sandbox code (`sandbox.ts`, `wrappers.ts`, `guard.ts`) is high risk, a person reviews every change. Nothing in `src/runs/` reads `process.env`.
- `src/workflow/`, `src/actions/`, `src/engine/`
  - `src/workflow/` is pure: `decide`, `decideStart`, `deriveStoryState`, no I/O, no clock, no `process.env`. Each state group has its own file (`analyze-steps.ts`, `refine-steps.ts`, `spec-steps.ts`, `part-steps.ts`, `review-steps.ts`). A new action kind goes into `actions.ts`.
  - `src/actions/` is the only place that runs actions. `executor.ts` has one entry for each action kind in the table `HANDLERS`, and `action-meta.ts` has one entry in `META` (the code host, tracker or docs system of the action and whether it is heavy). `tsc` fails when a kind is missing in one of them. Save the record before and after an external write, write the run log, give each write an idempotency key (workflow section 4.2). A unit result is saved as an outcome file (`outcomes.ts`), never kept in memory.
  - Parts: `plan-steps.ts` (plan and review), `code-steps.ts` (code units and gates), `delivery-steps.ts`, `pr-steps.ts` (PR, checks, bot, human review), `rebase-steps.ts`, `control-steps.ts` (cancel, resume, needs-refinement), `dependencies.ts`, `plan-check.ts`, `subtask-plan.ts`. The part actions are in `part-actions.ts`. The executor has them in two groups (`runPartWork`, `runDelivery`). Git calls are in `src/actions/git.ts`, only with `runGit`. A rule finds the step of a part from the newest pending outcome of the part, never from memory. The commit uses the trailer `Railhand-Unit`, the push uses `--force-with-lease` only after a rebase.
  - Repository of a story and checkouts: `src/engine/repo-resolve.ts` (`repositoryResolver`: URL, `host:owner/name` or catalog key to `host:owner/name`, used by `accept-start` only), `src/actions/checkout-folder.ts` (`checkoutsOf`, `releaseCheckoutOf`), `src/work/layout.ts` (`checkoutsOption` and the folder name `railhand-checkouts`). `PartPolicy` (`part-helpers.ts`, chosen by `partContext` from the story kind) says what a part may do: own the pull request, run Gate 6, answer every thread, and the commit type. A checkout is always a new clone from the clone URL of the code host, never from a local copy. The executor clones from `RepoInfo.cloneUrl`, and `RepoSources` gives the knowledge step its repository.
  - `pr-fix` stories (FR-321): `src/workflow/pr-fix-steps.ts` (the start), `src/actions/pr-fix-actions.ts` (`adopt-pr`) and the `PartPolicy` checks in `pr-steps.ts`, `code-steps.ts` and `delivery-steps.ts` (`isPrFix` is for the story-level rules only). A `pr-fix` part never changes the title or the body of the pull request, never runs Gate 6, and pushes only to a branch of the repository itself.
  - `src/engine/services.ts` has the four service interfaces that the executor needs. Keep them small. The classes of the runs, gates, knowledge and the Team Lead implement them through adapters in `src/engine/`.
- `src/gates/`. `diff-paths.ts` is the only reader of quoted diff paths, a header that cannot be read must throw. `modules.ts` maps changed files to the `modules` of the profile and never guesses the root module. Gates run only the commands of the profile and `gitleaks` through the injected `exec`, never add a flag and never write into the checkout. The diff is read with `runGit`. `test-patterns.yaml` is copied to `dist/` by the `postbuild` script.
- `src/knowledge/`, `src/commands/{knowledge,best-practices}.ts`. The knowledge step works only in `<workDir>/repos/<repository>/source/` and writes only `knowledge/`. It never writes `overrides.md`. The agent runs go through the small `KnowledgeUnits` interface. A profile command runs only after the owner approved its hash (FR-512), and only through `readApprovedProfile` (`approved-profile.ts`) and the `parseCommand` parser. A later step reads knowledge through `readPinnedKnowledge` at the versions of the story record. `known-files.yaml` is copied to `dist/` by the `postbuild` script.
- `src/lead/`, `src/actions/lead-actions.ts`, `src/commands/lead-status.ts`. `decideLead`, `decide-failures.ts`, `start-units.ts`, `failures.ts`, `health.ts`, `breaker.ts`, `priority.ts` and `advisor.ts` (`checkAdvice`) are pure: no I/O, no clock, the time is a parameter. The `apply-*.ts` files run the actions and are the only code of the Team Lead that writes. A decision is saved in the record before its action runs. The executor needs `ExecutorOptions.lead`.
- `src/engine/{orchestrator,build,options,observe,observe-parts,tick,tick-run,requests,status,...}.ts` and `src/repos/`. `createOrchestrator` is the one composition root: constructor injection, no global state. `observe` is the only code that reads ports for a tick. A story rule never starts a unit by itself: a unit start is a `ReadyUnit` for the Team Lead (`tick.ts`). Do not import a module here, give adapters through `OrchestratorOptions.adapters`. `src/repos/` never changes the checkout of the user, except `git pull --ff-only` on a clean default branch.
- `src/engine/control*.ts`, `src/serve/web.ts`. `createControlApi` is the only code that answers the web page. A change (`act`, `addIssue`, kill switch) goes through the request files or the orchestrator methods and writes an `audit` event with the user. Every answer is masked and every error has a plain masked message. It never imports a module, the page comes in as a `WebUi` adapter. Keep the control API free of any check of who may do what, the `AuthProvider` decides that.
- `src/workflow/review-steps.ts`, `review-actions.ts`, `src/actions/review-*.ts`, `src/runs/review-checks.ts`, `src/engine/review-gates.ts`. A review request never builds or runs the code of the pull request. It reads the diff, runs only the diff checks of Gate 5 with an empty command list, and posts one review with the event `COMMENT`. Every inline comment is on a line of the patch. `mapFindings` is pure. Plugin review checks only add findings.
- `src/settings/` is the settings host of the page "Settings" (FR-214, FR-215): no state between calls, a time limit with the `Clock`, every view checked with `parseSettingsView`, every text masked, an audit event for `run` and `generate`, and no file write (Save is T-51). It never imports a module. `PreparedStart.recheck` is the only way to check a new config text.
- `src/cli/`, `src/serve/`, `src/work/retention.ts`. `main(argv, options)` returns the exit code and never calls `process.exit`. `runMain` is the one place that sets `process.exitCode`. Each command is a `Handler` in a small file and has one line in `COMMANDS` (`commands.ts`). `serve` and `run-once` take the lock, the request commands use `dispatchCommand`, the read only commands never take it. Logic gets the `Clock` (`realClock` is made only in `main.ts`), signals come from `CliContext.proc`. Tests use the seams of `CliOptions` and the fakes of the engine tests, never a real module. `web` start and stop in `serve` is `src/serve/web.ts`. `src/serve/list-due.ts` is the read-only `run-once --list-due`: it must never write, never take the lock and never run an action. `--fresh-work-dir` only ever deletes the folder that `mkdtemp` made.
- Failures of actions that run in the tick (`src/actions/instant-failures.ts`): give each failed try its own unit ID and never run the action again before the saved wait. A counter (`increments`, `partCounter`) goes up only when the unit ended well. A key for a write must not use `record.revision`. `railhand lead status` reads `<workDir>/lead-status.json` that `serve` writes after each tick, only while the lock is held.
- Git work in the tick (`review-read`, `review-gates`, `rebase`, `commit-push`, `src/actions/heavy-actions.ts`) must hold on the kill switch and take a slot of `limits.maxParallelRuns`. A new action of this kind has `heavy: true` in its entry of `META` (`action-meta.ts`). An agent run that no workflow unit owns (knowledge, gate reviews, advisor) must use the tracked unit service (`CostLedger`), so its cost reaches `StoryRecord.costUsd`. A block report always has the five parts (`buildBlockReport`), also when the advisor writes text. The breakers are saved in `<workDir>/breakers.json` (`schemaVersion: 1`) after each change. A write with an `idempotencyKey` saves the key after the write and checks it before.
- `src/notify/`
- Review, notices and reports. A notice "to the owner" uses `notify(..., { ownerOnly: true })`. The PR report is made only by `renderGateReport`. A new fact for the report goes into `GateReport` and `toReport`. Related repositories (`src/actions/related-repositories.ts`) are copied into the run context as short, size limited files marked as untrusted. The prompts of the pack must say only what this code gives, and the phrases are in `packages/packs/prompts/test/required-phrases.yaml`.
- Plugins in `plugins.dir` get links to the host `zod` and `core-api` (`src/plugins/peers.ts`). A module never imports `core-api` at run time. Every `git`, `npm` and `tar` call has a time limit. Clones are keyed by host, owner and name.

## Check commands

```bash
npm run typecheck -w @railhand/core-engine
npm test -w @railhand/core-engine   # coverage at least 90 % lines and 80 % branches (G-03)
npx eslint packages/core-engine
node --test --conditions=source packages/core-engine/test/<file>.test.ts   # one test file
```

Before a pull request also run `npm run check:repo` and `npm run build -w @railhand/core-engine`.

## Rules

- Write the test first. A test name starts with its test case ID, for example `test('TC-301 decide is pure', ...)`.
- Tests use `node:test` and `node:assert/strict`. Use doubles only at port seams. File system and `git` are real, in temp folders.
- Never weaken, skip or delete a failing test. Never lower a coverage threshold. Never turn off a lint rule.
- A test that builds an orchestrator (`makeEngine` of `test/engine/helpers.ts`) must stop it before its temp folder is removed, because a failed action wakes a background tick. `t.after` hooks run in the order they were registered, so register the stop hook BEFORE the call of `tempDir(t)`. `makeEngine` does this for the orchestrators it makes (also after `restart()`).
- `test/actions/pack-variables.ts` checks every unit that `FakeUnits` runs against the real prompt pack (variables of the front matter and of the body). A test that runs a prompt of the pack must give all its variables. `test/engine/real-prompt-pack.test.ts` boots the real pack, so a broken prompt, role or skill reference fails here.
- Use `spawn` with an argument list. Never `child_process.exec` and never a shell.
- Allowed runtime libraries: `zod`, `yaml`, `marked`, `ldapts`. Do not add a dependency. Ask first.
- No prompt text in TypeScript. No string literal over 400 characters in non-test code.
- Limits are lint errors: 400 lines per file (tests excluded), 80 lines per function, complexity 15.
- Lint style is `stylisticTypeChecked`: use `interface` for object types, `import type` for types, and `.ts` extensions in relative imports.
- Docs and comments use plain English at B1 level. No long dash, no semicolons in prose.
- Update `README.md` (config block, credentials, doctor, limits, troubleshooting, example, chosen details) and this file when you change the package.
- This package is a library, so its `package.json` has no `railhand` manifest field. Do not add one, or the plugin loader would treat the package as a plugin.
- Platform code (`src/platform/`, `src/work/`): start every program with `exec` from `src/platform/exec.ts` and stop trees with `killTree`. Write files with `atomicWrite`. Never build a path with a story key or name that did not pass `safeSegment`. Windows branches take the `platform` as an option, so a test on macOS or Linux can check them. A test that needs real Windows behavior skips on other systems with a clear reason and names the test case (only TC-815 does).
- Never call `runGit` for a checkout or clone that an agent could write: use `safeGit` (`src/platform/safe-git.ts`). It turns off hooks, `core.fsmonitor`, `core.sshCommand`, credential helpers, filters and diff drivers. Never open a file of a repository with `readFile` or `cp` without `lstat`: use `isRegularFileInside` (`src/platform/regular-file.ts`), because a symlink can leave the clone and a FIFO hangs a read.
- The `git` wrapper (`src/runs/wrappers.ts`) blocks `-c`, `--config-env`, `--exec-path`, unknown global options and aliases. Keep the option lists in sync with the `git` version when you change it.
- A run with a checkout is wrapped by `snapshotGitState` and `checkGitState` (`src/runs/git-state.ts`). Do not write `.git/config`, `.git/hooks`, `.git/info`, `.git/modules` or `.git/worktrees` from code that runs while an agent works. Gate rules that read paths must look at the old and the new path of a rename.
- Every log line, run log event and failure text goes through the shared `Masker` (`src/log/mask.ts`). Code that reads a secret gets it from `ctx.secrets.get`, so the value is registered for masking.
- Names that come from an agent result (part slug, file names, repository names) must pass a check before they become a file name, a folder name or a branch name: `checkedSlug`, `safeSegment`, `KnowledgeStore.path`. The engine calls `IssueTracker.listChanged` in each poll tick (`ChangePoll`), so keep it there. The kill switch is saved in `<workDir>/kill-switch.json`: use `Orchestrator.saveKillSwitch`, not only `setKillSwitch`.
