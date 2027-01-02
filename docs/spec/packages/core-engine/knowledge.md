---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# core-engine: Repository knowledge

| Field | Value |
|---|---|
| Package | `@railhand/core-engine`, folder `src/knowledge/` |
| Milestone | M1 (task T-09) |
| Index | [README](../../README.md) |

## 1. Purpose

The orchestrator does not know the technologies of a target repository in advance. Before it writes a story spec, it learns the repository and saves Markdown files in `<workDir>/repos/<repository>/knowledge/`. All stories of the repository reuse them. Nothing is written into the target repository.

| File | Content | Used in |
|---|---|---|
| `profile.md` | Languages and versions, build tool, modules, frameworks and libraries with versions, test frameworks, code generation, commands, tools, commit format, protected and generated paths, autonomy | All steps. Gates read its front matter, from the newest approved profile (AC-508.3) |
| `standards.md` | Rules of formatters, linters, coverage and architecture checks, and conventions seen in the code, each rule in full | Spec, plan, coding, Gate 6 |
| `limitations.md` | What the agent must not do: newer features and libraries, version pins, protected and generated files, tests that need an external environment, the "must" and "must not" rules of the AI instruction files | All steps, Gates 5 and 6 |
| `glossary.md` | Domain terms with definitions and the names used in code | Requirements, spec, plan, coding |
| `best-practices/<technology>.md` | Merged best practices for one technology and version line | Spec, plan, coding, Gate 6 |
| `overrides.md` | Facts and rules from people. The orchestrator never writes it | All steps |
| `inventory.json` | File list, found input files, hash of each input file | Cache check |
| `approvals.json` | Approved hash, user, time and question round of the profile | Profile gate, gates |
| `profile-check.json` | Number of `fix-profile` rounds | Profile gate |
| `history/` | Old versions | People |

Rule priority when rules disagree: `overrides.md`, then `limitations.md`, then `standards.md`, then `best-practices/`. The prompts state this order (FR-2002).

## 2. Requirements

#### FR-501 Knowledge at story start
- AC-501.1 WHEN a story reaches the knowledge step THE orchestrator SHALL take the repository lock (FR-802), then create each of `profile.md`, `standards.md`, `limitations.md` and `glossary.md` that is missing, refresh each expired file, merge best practices and check the profile (FR-504).
- AC-501.2 THE story record SHALL save the `updated` time of each knowledge file it uses (`knowledgeVersions`), and later steps of the story SHALL use these versions for the knowledge text that agents and AI reviews read. The values that the engine takes from `profile.md` follow AC-508.3.
- AC-501.3 THE knowledge step SHALL work in `<clone root>/.knowledge/<cloneKey>/`, where `<cloneKey>` names the host, the owner and the repository (AC-808.3, D-115). It is a full clone (not shallow) of the default branch, made at the first use (from the clone URL of the code host, AC-803.2) and updated with `git fetch` and `git reset --hard origin/<default>` before each knowledge step. Each update also removes untracked files that are not ignored. WHEN a left `git` lock file blocks an update, THE orchestrator SHALL make the clone again. AFTER the profile commands, and before each agent run of the knowledge step, THE orchestrator SHALL reset the clone and remove its untracked files that are not ignored. `<clone root>` is the managed root of AC-803.7. The `tools[]` checks and the first `fullCheck` run there. The orchestrator never changes the user's own checkout. A clone there whose `origin` is not the URL of the repository SHALL be deleted and cloned again.

#### FR-502 Inventory
- AC-502.1 THE inventory SHALL list the regular files of `origin/<default branch>` (`git ls-tree -r -z`, without symbolic links and submodules) and SHALL match them against the patterns of `known-files.yaml` (build, dependency, lock, wrapper, tool config, CI, Markdown and AI instruction files) shipped in core-engine. The patterns use the glob rules of [quality-gates](../../packages/core-engine/quality-gates.md) (`**/x` needs a folder border, `{a,b}` is a brace group, a pattern that ends with `/` matches every file below). A pattern without `/` matches the file name in any folder. A pattern with `/` matches the whole path.
- AC-502.2 THE inventory SHALL write `inventory.json` with `schemaVersion`, `sourceCommit`, the file count per extension, and the SHA-256 of each matched input file.
- AC-502.3 WHERE `knowledge.knownFiles` names an extra YAML file THE inventory SHALL add its patterns, so a new tool needs no code change.

#### FR-503 Analysis
- AC-503.1 WHEN one of the four files is missing THE orchestrator SHALL run `analyze-repository` (read-only) with the inventory, the input files except lock files (at most 300), a sample of at most 30 source files (spread over folders) and `overrides.md`, and SHALL write only the missing files of the result. A file goes to the run directory only WHEN it is a regular file inside the clone of at most 200 KB. A link, a special file and a file outside the clone are never read (D-37).
- AC-503.2 WHEN the result lists differences between build files and Markdown files THE orchestrator SHALL write them to the section `## Differences` of `profile.md`.
- AC-503.3 THE `analyze-repository` unit SHALL get the checks of AC-505.2 for each kind that is missing, without the secret scan and on the same text that a save writes, as the extra check of its result (AC-601.3). A problem SHALL give one `repair-result` run with the lines `<kind>: <problem>` as errors, before AC-505.3 applies. The secret scan stays at the save. WHEN the repair run ends with the status `completed` and the result still has a problem, THE orchestrator SHALL apply AC-505.3 to each missing kind of the newest result that passed the schema, so only a kind with a problem is not saved. WHEN no result of the two runs passed the schema, OR the repair run did not end with the status `completed`, THE orchestrator SHALL save no file.
- AC-503.4 THE checks of AC-503.3 SHALL also list each entry of `technologies[]` in the new `profile` whose `version` is not a version. A version is an empty text (the version is unknown), or a number with dots, with an optional `v` before it, a part that is `x` or `*`, and an optional suffix after `-` or `+` (`21`, `v22`, `3.12`, `4.1.3`, `2.0.0-rc1`, `3.5.x`). A problem SHALL say that `version` must hold only the version number, or an empty text when the version is unknown, and that the source of the version belongs in the body of the file. It gives the same one `repair-result` run as AC-503.3. A save does not refuse the profile for this reason, because AC-509.6 and AC-509.7 handle a version that is still not a version.
- AC-503.5 THE `analyze-repository` unit SHALL receive the configured `knowledge.maxFileKb` less 1 KB (at least 1) as the prompt variable `maxFileKb`, which leaves room for the text that the orchestrator adds before the check of AC-505.2. THE prompt SHALL require each generated file to stay within that value.

#### FR-504 Profile check
- AC-504.1 AFTER the analysis and the approval of FR-512 THE orchestrator SHALL run each `tools[]` check of the profile at each knowledge step. A check fails WHEN the command cannot run or exits with a non-zero code, or its output does not match `expect`. `expect` is a regular expression. A pattern that is not valid, is over 200 characters, or repeats a group that has its own quantifier is compared as plain text. IF a check fails THEN the story SHALL become `BLOCKED` with the tool name.
- AC-504.2 AFTER the approval of FR-512 THE orchestrator SHALL run `commands.fullCheck` once with the `env` of the profile (for example `JAVA_HOME`) and SHALL set `verified: true` WHEN it exits 0. The profile check SHALL give `commands.fullCheck` and `commands.install` the time limits of `timeouts` in the profile (quality-gates section 3.1: 30 minutes by default, 60 for `fullCheck`), and the reason of a timeout SHALL name the `timeouts` key. WHEN the profile has no `fullCheck` command, it stays `verified: false`, the story goes on and the step gives a warning. Each new content of `profile.md` has `verified: false`. A program with a relative path (for example `./mvnw`) is looked for in the source clone, and a program that cannot start counts as a failed command.
- AC-504.3 WHEN the check fails, or a command does not follow AC-512.1, THE orchestrator SHALL run `fix-profile` with the log excerpt, at most 2 rounds. THE story SHALL become `BLOCKED` at once WHEN `fix-profile` fails, returns `changed: false`, returns no content, or its content does not pass AC-505.2. WHEN `fix-profile` fails with a `transient` error, THE knowledge service SHALL throw that error instead, so the Team Lead retries the step (`LEAD-TRANSIENT`), and the round SHALL NOT count. IF the check still fails after 2 rounds THEN the story SHALL become `BLOCKED` with the reason of AC-504.7.
- AC-504.4 WHEN `fullCheck` times out or is stopped (it is not a fault of the profile) THE story SHALL become `BLOCKED` at once with a message that says so, and `fix-profile` SHALL NOT run.
- AC-504.5 WHEN the profile is not verified, `commands.fullCheck` is set and `commands.install` is not empty, THE orchestrator SHALL run `commands.install` once with the `env` of the profile and the approved commands, AFTER the approval of FR-512 and the tool checks and BEFORE the first `fullCheck`. A zero exit code continues to `fullCheck`. A missing or empty `commands.install` runs nothing. An already verified profile runs no install command in the knowledge step. Part checkouts run it too (AC-401.6).
- AC-504.6 WHEN `commands.install` exits with a non-zero code THE orchestrator SHALL run `fix-profile` with that command and its log excerpt, as in AC-504.3. A new profile whose approval hash changed needs approval before the check runs again. WHEN `commands.install` times out or is stopped THE story SHALL become `BLOCKED` with the message of AC-504.4 and `fix-profile` SHALL NOT run.
- AC-504.7 WHEN the profile gate blocks THE reason SHALL contain the cause, the instruction to fix the cause and resume the story in the web page or with `railhand resume <story-key>`, the absolute path of `overrides.md`, and a clear explanation that the file is optional, is never created or edited by railhand, holds plain Markdown facts or rules for agents, and cannot repair a failed profile command by itself. WHEN `fix-profile` returns `changed: false` and a non-empty `changeLogLine`, the reason SHALL include that text as the cause. These rules apply to every block of the profile gate, except the block of a stopped step. WHEN the step runs for `knowledge refresh` there is no story, so the reason SHALL instead say to fix the cause and run `railhand knowledge refresh <repository>` again. WHEN the check still fails after the fix rounds, the cause SHALL name the last failed command and the end of its masked log.

#### FR-505 File format and checks before save
- AC-505.1 EACH knowledge file SHALL start with YAML front matter: `type: repo-knowledge`, `kind`, `repository`, `created`, `updated`, `validated`, `sourceCommit`, `inputsHash`, and for best practices `technology`, `technologyVersion`, `provider`, `libraryFiles[]`. A number with a dot in the front matter is read as text, so the version `3.10` stays `3.10`. The values of `timeouts` stay numbers.
- AC-505.2 BEFORE a save THE orchestrator SHALL check: the required front matter keys, the section `## Change log` (all kinds), the section `## Rules` (standards, limitations and best practices), at least one rule ID such as `STD-012`, `LIM-003` or `BP-KOTLIN-007` as a `###` heading or a list item (standards, limitations, best practices and library files), the size (at most `knowledge.maxFileKb` KB, 40 by default, two times for best practices), no `http://` or `https://` link, a clean `gitleaks dir --ignore-gitleaks-allow` scan of a temporary file, and for `profile.md` that the engine can read its front matter, so a broken profile never replaces a good one.
- AC-505.3 IF a check fails THEN THE orchestrator SHALL NOT save the file and SHALL treat it as a failed refresh (FR-511).
- AC-505.4 THE orchestrator SHALL write knowledge files atomically (FR-806) and SHALL NOT write `overrides.md`.

Additional rules (D-42):
- The orchestrator always sets the front matter keys `type`, `kind`, `repository`, `created`, `updated`, `validated`, `sourceCommit` and `inputsHash`, whatever the agent wrote. The agent writes only `type`, `kind` and the profile keys.
- `refresh-knowledge` and `fix-profile` keep the front matter keys of the old file that the agent leaves out (for example `modules`, `coverageFormat` or a key that a person added). Only the keys that the agent owns (`commands`, `env`, `tools`, `technologies`, `verified`, `languages`, `buildTool`) can be removed by the agent.
- `profile.md` may have an optional front matter list `modules` (folders, `.` is the root). Gate 3 uses it to test only the changed modules. WHEN `fastTest` has `{module}` and no changed module is known, a fix round runs `fullCheck`.
- `overrides.md` has no fixed format. For the override rule of Gate 5 the engine reads the front matter key `paths` (a list) and the bullets under a heading `Paths` or `Protected paths`. An entry is a path, a folder (ends with `/`) or a glob. Other text of the file is not a path.

#### FR-506 Freshness
- AC-506.1 A file SHALL be fresh WHILE `validated` plus `knowledge.ttl` (default `7d`) is in the future, computed at read time.
- AC-506.2 WHEN the SHA-256 over the current input files of a knowledge file differs from its `inputsHash` THE file SHALL be expired. The input files per kind are: profile (build, dependency, wrapper, tool, CI), standards (tool, CI, Markdown, AI), limitations (build, dependency, lock, wrapper, AI, Markdown) and glossary (Markdown, AI). A file without complete front matter is expired.

#### FR-507 Incremental refresh
- AC-507.1 WHEN a file is expired THE orchestrator SHALL run `refresh-knowledge` with the current file, `git log` and `git diff` of its input files between `sourceCommit` and the current commit, and the added and deleted input files. The diff is cut at 200,000 characters.
- AC-507.2 WHEN the result is `changed: false` THE orchestrator SHALL set only `validated`, `sourceCommit` and `inputsHash`.
- AC-507.3 WHEN the result is `changed: true` THE orchestrator SHALL copy the old file to `history/<name>-<updated>.md` with `:` replaced by `-` (for example `profile-2026-10-18T09-12-00Z.md`), write the new content over the old file, set `updated`, add the `changeLogLine`, and for `profile.md` set `verified: false`. WHEN the orchestrator adds a change log line to a knowledge file THE file SHALL keep only the last 20 entries of `## Change log`.
- AC-507.4 THE `refresh-knowledge` unit SHALL receive the prompt variable `maxFileKb` as in AC-503.5. THE prompt SHALL require updated content to stay within that value. THE unit SHALL get the checks of AC-505.2 for its changed content, without the secret scan and on the same text that a save writes, as the extra check of its result (AC-601.3), so a problem gives one `repair-result` run. The version check of AC-503.4 is not part of it.

#### FR-508 Knowledge version per mode
- AC-508.1 WHILE the mode is `local` or `service` A refresh SHALL NOT change the knowledge text that agents and AI reviews of a running story read (the story keeps its `knowledgeVersions`). The values that the engine takes from `profile.md` follow AC-508.3.
- AC-508.2 WHILE the mode is `github-actions` THE story SHALL use the current files, and WHEN a file `updated` differs from the story record THE orchestrator SHALL log `knowledge-changed`, save the new time and list the file in the PR report.
- AC-508.3 THE orchestrator SHALL take the commands, the `env`, the values for the gates and the repository settings of `profile.md` from the newest approved profile, also for a running story and in every mode, and not from the version in `knowledgeVersions` (D-164). This is the current `profile.md` WHILE its hash of AC-512.3 is approved (or nothing was approved yet and it runs nothing), ELSE the newest copy in `history/` with the approved hash. So a change of `commands`, `env`, `tools`, `autonomy` or `humanReviewAreas` reaches a running story after a person approves it. A change of other keys only, for example `protectedPaths`, `generatedPaths`, `skipTests`, `timeouts`, `coverageReport` or `commitFormat`, needs no approval and reaches it at once. WHEN there is no such copy, or the front matter of the current `profile.md` is not valid, THE orchestrator SHALL give no command and no `env`, SHALL use `autonomy: unverified`, and the code gates that run commands SHALL fail with a `permanent` error. A front matter that is not valid is never replaced by a copy from `history/`.

#### FR-509 Best-practices merge
- AC-509.1 FOR each of the first `bestPractices.maxTechnologies` (default 6) entries of `technologies[]` in the profile THE orchestrator SHALL read `index.md`, `common.md` and the file of the version line through the `BestPracticesProvider` and write `best-practices/<technology>.md` with one `## Rules` section (common rules, then version rules) and `libraryFiles` (`<technology>/<file>@<updated>`). No agent run. A technology whose name is not a plain name (a letter or a digit, then letters, digits, `.`, `_` and `-`) is skipped with a warning. A technology without `index.md` in the library is skipped.
- AC-509.2 THE version line SHALL come from `index.md` (`versionModel: minor` gives `4.1` for `4.1.3`, `versionModel: major` gives `21` for `21.0.4`). With `versionModel: minor`, a version with only the major number (`4`, `4.x`) takes the newest line of that major.
- AC-509.3 WHEN the library has no file of the version line THE orchestrator SHALL use `common.md` plus the newest older line that has a file, or only `common.md` when there is none. It SHALL add a warning with the command `railhand best-practices update <technology> --version <line>` at each knowledge step, so each pull request report has it (AC-412.1). WHEN it writes the merged file it SHALL also send an `ACTION NEEDED` notification of kind `best-practices-missing` with that command.
- AC-509.4 WHEN a library file in `libraryFiles` has a newer `updated` date, or the merged rules changed (for example by an override), THE orchestrator SHALL merge again. WHEN a library file is older than `bestPractices.maxAge` (default `90d`) THE PR report and the log SHALL have a warning.
- AC-509.5 WHEN a technology leaves the profile THE orchestrator SHALL move its file to `history/`.
- AC-509.6 WHEN the `version` of a technology is not a version (AC-503.4) BUT has a group of numbers with dots THE orchestrator SHALL use the first group (`24.12` for `Node.js 24.12 or newer`) as the version for AC-509.2, AC-509.3 and `technologyVersion`. A version stays as it is.
- AC-509.7 WHEN the `version` of a technology is empty OR has no number THE orchestrator SHALL treat the version as unknown. It SHALL use `common.md` and the newest line of `index.md` that has a file (the highest number of `lines`, or only `common.md` when no line has a file), set `technologyVersion` to that line (or `unknown`), and send NO `best-practices-missing` notification. WHEN the `version` is a non-empty text without a number IT SHALL also add one warning to the log and to the warnings of the knowledge step that says that the version of the technology is unknown and which line was used. WHEN the `version` is empty IT SHALL add no warning. A notification SHALL name only a real version line, and its command SHALL never hold a phrase.

#### FR-510 Commands
- AC-510.1 `railhand knowledge refresh <repository>`, `knowledge show [<repository>]` and `knowledge clear <repository>` SHALL refresh, print the files with freshness, and move all files to `history/` (except `overrides.md`). `knowledge clear` also moves `approvals.json` and `profile-check.json` to `history/`, so the profile commands need a new approval after a clear. `knowledge refresh` makes missing files and refreshes all others. WHEN the profile needs approval, it prints the question and exits with code 0, and the next story posts it. `knowledge clear` waits for a running knowledge step of the repository. A queued refresh does not start while the kill switch is on, and the kill switch stops it (AC-703.7).
- AC-510.2 `railhand best-practices status` SHALL print the version lines, the age of each file, and the missing and old files for the known repositories.
- AC-510.3 `railhand best-practices update <technology> [--version <line>] | --all` SHALL run `update-best-practices` with the tool profile `web-research`, only in local mode, only with an agent module that has `webSearch`, not while `localModel` makes the run local (AC-608.5, AC-608.11) and only with a writable provider, and ELSE it SHALL exit with code 2 and a message. Without `--version` it uses the newest line of `index.md` (the highest number). A technology without a line needs `--version`. `--all` takes no `--version`.
- AC-510.4 THE update command SHALL check each file as a library file (AC-505.2, at most 20 KB, AC-2102.1) and refuse a file outside `<technology>/`. It SHALL write nothing WHEN one file fails or `index.md` and the line files would no longer agree. It sets `updated` of each file to today and adds the change log line. It SHALL stop before the agent run WHEN the provider is not writable, write the files through the provider and print `git diff` of the provider folder. It SHALL NOT take the lock of the work folder, and SHALL keep the skill copies, the `git` and `gh` wrappers, the run folders and the run logs of its agent runs in a temporary folder that it removes at the end, so it changes nothing that a running `serve` uses. The process log and the module data folders stay in the work folder.
- AC-510.5 THE commands `knowledge refresh` and `best-practices update` run their units under the keys `knowledge-<repository>` and `best-practices-<technology>`. These keys name a run and not a story, so no tracker has a record for them and a tracker such as `markdown` refuses them. THE unit service SHALL NOT load a story record for such a key (the Team Lead hint of AC-704.3 needs none). It SHALL still load the record of every other key, and an error of the state store SHALL NOT be hidden.

#### FR-511 Failure
- AC-511.1 WHEN a refresh fails THE orchestrator SHALL use the old file, log a warning and try again at the next story. Only a missing or failed `profile.md`, or a source clone that cannot be made or updated, SHALL block a story.
- AC-511.2 WHEN `profile.md` is missing and `analyze-repository` fails with a `transient` error (for example HTTP 503 or a stopped local server) THE knowledge service SHALL throw that `transient` `OrchError` instead of returning `blocked`, so the Team Lead retries the knowledge step with `LEAD-TRANSIENT` without consuming a fix round. WHEN `profile.md` already exists THE knowledge service SHALL NOT throw on a `transient` failure of `analyze-repository` (AC-511.1). WHEN the clone update fails with a `transient` error, THE knowledge service SHALL also throw it.

#### FR-512 Command grammar and approval (D-27)
- AC-512.1 A profile command SHALL be a YAML list of strings, or a string that is split at spaces with double quotes grouping words. `{module}` is the only placeholder. IF a command has `&&`, `||`, `|`, `;`, `>`, `<`, a backtick, `$(` or a leading `NAME=value` THEN THE profile check SHALL fail, and `fix-profile` SHALL get the reason.
- AC-512.2 WHEN a profile is new, or its `commands`, `env`, `tools`, `autonomy` or `humanReviewAreas` changed (also by `fix-profile`), THE orchestrator SHALL post one question round to the owner that lists each command, tool check, env name, an `autonomy` that is not `full` and the review areas, asks "approve" or "change", and SHALL NOT run any profile command before the answer is "approve".
- AC-512.3 THE approval SHALL be saved in `knowledge/approvals.json` with the SHA-256 of `commands`, `env`, `tools`, `autonomy` (when it is not `full`) and `humanReviewAreas`, the story owner and the time. WHEN the hash is equal THE orchestrator SHALL NOT ask again. The gates need no approval for a profile without commands, tools and `env` while nothing was approved yet.
- AC-512.4 WHEN the answer is "change" with new command lines (`<name>: <command>`) THE orchestrator SHALL write these commands into `profile.md`, SHALL NOT write `overrides.md`, and SHALL ask again with the changed list. The command names are `install`, `format`, `lint`, `build`, `fastTest`, `fullCheck`, `architecture`, `complexity` and `licenses`.
- AC-512.5 THE orchestrator SHALL read the option letters of the question as an answer: `A` is "approve", `B` is "change" (with the command lines), and `C` (other) is no answer. The letter counts only when the end of the text, a line break or one of `:`, `.`, `,`, `)` or `-` follows it (the rule of AC-304.5), so a note after such a separator is fine and "A looks good" or "A new JDK is needed" is no approval. The letter MAY have Markdown marks (bold, italic, code) or a list mark. IF the note after `A` starts with "no", "not", "wait", "stop", "but", "do not" or "don't" THEN it is no answer, because the commands run on the host. Without a letter, only the word "approve" followed by the end, a line break or one of `.`, `,`, `!` or `:` is an approval. WHEN the answer is neither an approval nor "change" with command lines, THE story SHALL become `BLOCKED` with a text that says how to answer.

Additional rules (D-38):
- The approval binds to what the owner saw. The question ID is `profile-approval-<hash>`. The hash covers `commands`, `env`, `tools`, `autonomy` (when it is not `full`) and `humanReviewAreas`, and the question shows them. An answer "approve" counts only when its question ID names the hash of the current profile. Otherwise nothing is approved and the owner gets a new round.
- Gates and the knowledge step run profile commands only through one accessor that checks the approved hash. When `profile.md` changed after the approval, a running story uses the approved copy from `history/` until a person approves the new profile (AC-508.3).
- Build credentials that the profile commands need are named in the core config key `agent.buildCredentials` (a list of environment variable names, with Gradle property names allowed, see [config-and-plugins](../../packages/core-engine/config-and-plugins.md) section 3.1).

## 3. Design

### 3.1 Profile front matter (example)

```yaml
type: repo-knowledge
kind: profile
repository: demo-service
languages: [kotlin]
buildTool: maven
technologies:
  - { name: kotlin, version: "2.2.20" }
  - { name: spring-boot, version: "3.5.6" }
tools:
  - { name: java, command: [java, -version], expect: "version \"21" }
env: { JAVA_HOME: "" }          # empty means use the current value
commands:
  install: mvn -B dependency:go-offline
  format: mvn ktlint:check
  lint: ""
  fastTest: mvn -pl {module} -am test
  fullCheck: mvn clean verify
  architecture: ""
  complexity: ""
  licenses: ""
coverageReport: target/site/jacoco/jacoco.xml
coverageFormat: jacoco
testResults: [target/surefire-reports]
skipTests: []
protectedPaths: [deploy/]
generatedPaths: [target/generated-sources/]
commitFormat: "{type}: {title} ({key})"
modules: [.]                    # optional, for {module}
humanReviewAreas: []            # optional globs
timeouts: { fullCheck: 60 }     # optional, minutes
autonomy: full                  # full | build-only | unverified
verified: true
```

### 3.2 File layout

| File | Content |
|---|---|
| `src/knowledge/service.ts`, `analysis.ts`, `context-files.ts`, `units.ts`, `source-git.ts` | FR-501, FR-503 |
| `src/knowledge/inventory.ts`, `known-files.ts`, `known-files.yaml` | FR-502 |
| `src/knowledge/profile.ts`, `profile-check.ts`, `profile-run.ts`, `approval.ts`, `approved-profile.ts` | FR-504, FR-512 |
| `src/knowledge/checks.ts`, `files.ts`, `frontmatter.ts`, `save.ts` | FR-505 |
| `src/knowledge/freshness.ts`, `kinds.ts`, `refresh.ts` | FR-506, FR-507 |
| `src/knowledge/pinned.ts` | FR-508 |
| `src/knowledge/best-practices.ts`, `bp-sync.ts`, `version.ts` | FR-509, AC-503.4 |
| `src/commands/knowledge.ts`, `src/commands/best-practices.ts` | FR-510 |

### 3.3 Test seams

| Unit | Signature | Test doubles |
|---|---|---|
| Freshness | `isFresh(meta: KnowledgeMeta, ttl: string, currentInputsHash: string, now: Date): boolean` | none |
| Inventory | `buildInventory(files: string[], readFile: (p: string) => Promise<Buffer>, patterns: KnownFiles): Promise<Inventory>` | in-memory files |
| File checks | `checkKnowledgeFile(content: string, kind: CheckKind, maxKb: number): KnowledgeFinding[]` | fake secret scanner |
| Version line | `versionLine(index: BpIndex, version: string): { line: string; fallback?: string }` | none |
| Merge | `mergeBestPractices(index, common, version, meta): string` | none |
| Service | `new KnowledgeService(git, units, provider, scan, clock, options)` with `prepare(repo, story, flags): Promise<{ status: 'ready'; versions; warnings } \| { status: 'needs-approval'; round: QuestionRound } \| { status: 'blocked'; reason: string }>`. The workflow posts the round | fake git, fake unit runner, in-memory provider |

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-501 | AC-501.1, AC-503.1 | no knowledge, fake `analyze-repository` result | service run | four files written, then best practices merged |
| TC-502 | AC-501.2, AC-508.1 | story started with `profile.md` updated T1, refresh during the story sets T2 | a unit run and Gate 1 of the story | both read T1 (from `history/`) |
| TC-503 | AC-502.1, AC-502.2 | file list with `pom.xml`, `README.md`, `src/A.kt`, `.editorconfig` | inventory | three inputs with hashes, `kt: 1` count |
| TC-504 | AC-502.3 | extra file with pattern `*.bazel` | inventory | `BUILD.bazel` is an input |
| TC-505 | AC-503.2 | result with one difference "README says Java 17, pom says 21" | save | `## Differences` has the line |
| TC-506 | AC-504.1 | tool `java` check output without "version \"21" | profile check | `BLOCKED` with `java` |
| TC-507 | AC-504.2 to AC-504.4 | `fullCheck` fails twice, `fix-profile` gives two new profiles, both fail. Also a `fullCheck` that times out | profile check | 2 fix rounds, then `BLOCKED` with the `overrides.md` path. The timeout gives `BLOCKED` at once and no fix round, and names `timeouts.fullCheck`. With `timeouts` in the profile, `install` and `fullCheck` get these limits, without it 30 and 60 minutes |
| TC-508 | AC-505.1, AC-505.2 | a file without `## Change log`, one of 21 KB with a limit of 20 KB, one with `https://x.example`, one with a fake leak | checks | four findings, nothing saved |
| TC-509 | AC-505.3, AC-511.1 | refresh of `standards.md` fails checks | service run | old file kept, warning logged, story continues |
| TC-510 | AC-505.4 | knowledge clear | command | `overrides.md` still exists, unchanged |
| TC-511 | AC-506.1 | `validated` 2026-10-18T00:00Z, ttl `7d` | `isFresh` at 2026-10-24T23:59Z and 2026-10-25T00:01Z | true, false |
| TC-512 | AC-506.2 | changed `pom.xml` hash | `isFresh` | false |
| TC-513 | AC-507.1, AC-507.2 | refresh result `changed: false` | service | only `validated`, `sourceCommit` and `inputsHash` change, `updated` stays |
| TC-514 | AC-507.3 | refresh result `changed: true` | service | old file in `history/`, `updated` set, change log line added. A change log with more than 20 entries keeps the last 20 |
| TC-515 | AC-508.2 | GitHub Actions mode, `profile.md` updated differs from the record | unit run | `knowledge-changed` event in the run log, the new time saved in the record and the PR report line |
| TC-516 | AC-509.1, AC-509.2 | index `versionModel: minor`, version `4.1.3`, files `common.md`, `4.1.md` | merge | one file, common rules first, `libraryFiles` with two entries |
| TC-517 | AC-509.3 | version `4.3.0`, lines `4.1`, `4.2` | merge | uses `4.2.md`, notification kind `best-practices-missing` with the exact command |
| TC-518 | AC-509.4 | library `common.md` updated after the merge, and a file older than 90 days | service | merge again, warning line |
| TC-519 | AC-509.5 | `technologies` without `spring-boot` | service | `best-practices/spring-boot.md` moved to `history/` |
| TC-520 | AC-510.1, AC-510.2 | two repositories with knowledge | `knowledge show`, `best-practices status` | freshness per file, missing and old files listed |
| TC-521 | AC-510.3, AC-510.4 | mode `service`, an agent without `webSearch`, and a provider that is read only | `best-practices update` | exit 2 with a message in each case, and no agent run |
| TC-522 | AC-510.4 | update result with two files, provider writable | command | files written, `git diff` printed, no `workDir/.lock` touched |
| TC-523 | AC-512.1 | commands `mvn verify && rm -rf x`, `FOO=1 mvn test`, and `[mvn, -pl, "{module}", test]` | profile check | two failures, the list form passes |
| TC-524 | AC-512.2, AC-512.3 | a new profile, then the same commands at the next story, then a changed `fullCheck` | knowledge step | one approval round before any command runs, no round the second time, a new round after the change |
| TC-525 | AC-512.4, AC-512.5 | the answer "change" with the line `fullCheck: mvn -B verify`, and the answers `A: fine`, `**A**`, `A new JDK is needed` and `A - no, wait` | answers | `profile.md` has `fullCheck: mvn -B verify`, `overrides.md` is unchanged, and the new round lists `mvn -B verify`. The first two answers approve, the last two do not |
| TC-526 | AC-501.3 | the source of the step is a repository on a feature branch with changes | knowledge step | `<clone root>/.knowledge/<cloneKey>/` is a full clone on the default branch with `origin` = the real remote, the user's checkout unchanged |
| TC-527 | AC-503.3 | an analysis result whose profile has no `## Change log`, one with two such files and a link, and a valid one | the extra check of `analyze-repository` | no problem for the valid one, and the lines `profile: The file has no section "## Change log"`, then `standards: ...` and `glossary: The file has an http or https link` for the others. The knowledge units hand the check of the call to the runner |
| TC-528 | AC-510.5 | a state store that refuses a key that is not a story key (like the `markdown` tracker), the unit keys `knowledge-node-mini-smoke` and `best-practices-javascript`, then the story key `TASK-0001` and the key `not-a-key` | unit service | the first two run and the store is never asked. `TASK-0001` loads its record. `not-a-key` gives the error of the store |
| TC-529 | AC-503.4 | a profile with the versions `Node.js 24.12 or newer (README.md; package.json declares no engines field)` and `unknown`, then the versions `21`, `v22`, `3.12`, `4.1.3`, `2.0.0-rc1`, `3.5.x`, an empty text and an empty YAML value, and a phrase of over 60 characters | the extra check of `analyze-repository` and `versionProblems` | one problem for each phrase with the line `profile: The version of the technology <name> is "<phrase>", which is not a version number. ...` that tells the agent to write only the number or an empty text and to put the source in the body, none for the others, a cut phrase in the text, and a YAML value without text is the empty text and not `null`. A profile that still has a phrase is saved |
| TC-530 | AC-509.6, AC-509.7 | the phrases `Node.js 24.12 or newer (...)`, `Java 21 (the README says 17)`, `latest stable`, an empty text, the real versions of TC-529, and an index with `lines` `["20", "24", "22"]`, then `["4.1", "4.10", "4.2"]`, then none | `cleanVersion`, `versionLine` and `newestLine` | `24.12`, `21`, no version, no version, the real versions unchanged, and the newest line `24`, `4.10`, none. `versionLine` gives the same lines as before for real versions |
| TC-531 | AC-509.6, AC-509.7 | a profile with the version `Spring Boot 4.1 or newer (...)`, then `Spring Boot 4.3 or newer (...)`, then `the version is in the README only`, then an empty text, and a library with the lines `4.1` and `4.2`, then a library with no line | service run | the first uses `4.1.md`, `technologyVersion: 4.1` and sends no notification. The second sends the command `railhand best-practices update spring-boot --version 4.3`. The third uses `common.md` and `4.2.md`, `technologyVersion: 4.2`, sends no notification and gives the warning in the log and in the warnings of the result, and a second run writes no new file. The fourth (empty text) uses `common.md` and `4.2.md`, `technologyVersion: 4.2`, sends no notification and gives no warning. With no line in the library, a non-empty text without a number uses only `common.md` and warns, and an empty text does so quietly |
| TC-532 | AC-511.2 | `analyze-repository` fails with a `transient` `OrchError` (HTTP 503 or socket drop) while `profile.md` is missing, then with an `agent` error, then with a `transient` error while `profile.md` exists, plus `knowledge refresh` and an orchestrator tick with Team Lead | `createKnowledgeUnits`, `KnowledgeService.prepare`, `knowledgeCommand` and `Orchestrator` | throws the `transient` `OrchError` when `profile.md` is missing, returns `blocked` for an `agent` error, returns `ready` when `profile.md` exists, `knowledge refresh` prints the error and exits with 1, and the Team Lead schedules `LEAD-TRANSIENT` and retries without consuming a fix round |
| TC-533 | AC-504.5, AC-512.1, AC-512.4 | profiles with `commands.install` `npm ci --ignore-scripts`, without it, and with the owner adding it in a `change` answer | the knowledge step | after approval the install command runs before `fullCheck` and only once for the verified profile, a profile without it keeps the old order, and `change` accepts the name `install` |
| TC-534 | AC-504.6 | a failing `commands.install`, then a `fix-profile` result with another install command, a failed install with no profile change, and an install that times out or is stopped | the knowledge step | the failure goes to `fix-profile` with the command and excerpt, `fullCheck` does not run, a changed command needs a new approval, a timeout or stop blocks without a fix round |
| TC-535 | AC-504.7 | a failed profile check and a `fix-profile` result with `changed: false` and a `changeLogLine`, a missing tool, a `fullCheck` and an `install` that time out, and a check that fails after 2 fix rounds | the knowledge step | each blocked reason explains how to resume, calls `overrides.md` optional and never written by railhand, explains what a person may write there and includes the change-log explanation. The reason after 2 fix rounds names the last failed command and the end of its masked log. The reason of `knowledge refresh` names that command and not `railhand resume` |
| TC-536 | AC-503.5 | `knowledge.maxFileKb` is set to 32 | analysis unit | `analyze-repository` receives `maxFileKb: "31"` so its size rule leaves room under the configured limit |
| TC-537 | AC-507.4 | `knowledge.maxFileKb` is set to 32 and a knowledge file is expired | refresh unit | `refresh-knowledge` receives `maxFileKb: "31"` so its size rule leaves room under the configured limit. The extra check of the call lists a problem that would refuse the save, and none for content at the limit of the prompt or for a version that is a phrase |
| TC-538 | AC-505.2 | the config does not set `knowledge.maxFileKb`, then it is set to 32, and a valid limitations file has 20,761 bytes | `CoreConfigSchema` and `checkKnowledgeFile` | the default limit is 40 KB and the file has no size finding, and the value 32 still wins |
| TC-539 | AC-503.5, AC-507.4 | the `analyze-repository` and `refresh-knowledge` prompts | read the prompt text | both ask for compact files, and `refresh-knowledge` says to keep `## Change log` as it is and not add a line |
| TC-541 | AC-501.3, AC-606.6 | a `fullCheck` that changes a file and leaves a new one in the source clone, one time with exit code 0 and one time with exit code 1 | the knowledge step | the clone is clean after the step, and `fix-profile` reads a clean clone |
| TC-542 | AC-504.3, AC-511.2 | `fix-profile` fails with a `transient` `OrchError` (HTTP 503) | the knowledge step, three times | each call throws that error, and `fix-profile` runs as round 1 each time |
| TC-543 | AC-512.4 | a `build-only` profile with `commands.build`, and the answer "change" with the line `build: mvn -B package` | answer | `profile.md` has the new command and the owner gets a new round |
| TC-544 | AC-509.3, AC-412.1 | a profile with the version `4.3.0` and a library without `4.3.md` | the knowledge step, twice | the second step has the warning with the command too, and only one notification was sent |
| TC-545 | AC-510.4 | an agent module with web search and the real prompt pack | `best-practices update java` | the agent runs, and the work folder has no skill copy, wrapper, story folder or lock |
| TC-546 | AC-510.3 | an index with the lines `2.2`, `2.10`, `2.9`, then `--all --version 2.2` | `best-practices update` | the first update takes the line `2.10`. The second exits with code 2 and the usage line, and runs no agent |
| TC-550 | AC-508.1, AC-508.3 | a story recorded `profile.md` at T1, a refresh writes T2 with another command | the code gates before and after the approval of T2 | before: the command of T1. After: the command of T2. The knowledge text of the story stays at T1 |
| TC-551 | AC-508.3 | an approved profile, then a change of `protectedPaths` and `commitFormat` only, then a changed command that is not approved, then the approval, then a front matter that is not valid | the profile service | the first change is used at once. The second is held back as a whole until the approval. The last gives no command |
| TC-866 | AC-501.3, AC-803.7 | two repositories with the same name, and a clone folder with the `origin` of another repository | knowledge step and a plan unit | each repository has its own folder named by host, owner and name. The wrong clone is cloned again and its files are not read |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-501 | TC-501, TC-502, TC-526, TC-541, TC-866 | T-09 |
| FR-502 | TC-503, TC-504 | T-09 |
| FR-503 | TC-539 (T-80), TC-501, TC-505, TC-527, TC-529, TC-536 (T-77) | T-09, T-59, T-61, T-77, T-80 |
| FR-504 | TC-506, TC-507, TC-533, TC-534, TC-535, TC-542 | T-09, T-75, T-76 |
| FR-505 | TC-538 (T-80), TC-508 to TC-510 | T-09, T-80 |
| FR-506 | TC-511, TC-512 | T-09 |
| FR-507 | TC-539 (T-80), TC-513, TC-514, TC-537 (T-77) | T-09, T-77, T-80 |
| FR-508 | TC-502, TC-515, TC-550, TC-551 | T-09 |
| FR-509 | TC-516 to TC-519, TC-530, TC-531, TC-544 | T-09, T-61, T-70 |
| FR-510 | TC-520 to TC-522, TC-528, TC-545, TC-546 | T-09, T-60 |
| FR-511 | TC-509, TC-532 (T-72) | T-09, T-72 |
| FR-512 | TC-523 to TC-525, TC-543 | T-09 |
