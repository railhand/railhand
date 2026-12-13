---
type: spec
status: Approved
updated: 2026-11-29
approved: 2026-10-25
tags: [railhand, spec, package]
---
# core-engine: Config and plugins

| Field | Value |
|---|---|
| Package | `@railhand/core-engine`, folders `src/config/`, `src/plugins/` |
| Milestone | M1 (task T-03), module settings M5.1 (tasks T-47, T-51) |
| Index | [README](../../README.md) |

## 1. Purpose

Load and check the config, load plugins, build one registry of adapters, prompts, roles, skills, review checks and commands, and stop the start with a clear message for every wrong setup (fail closed).

## 2. Requirements

#### FR-201 Config sources and order
The values come from command-line arguments, environment variables, one YAML file with its presets, and built-in defaults. The first match wins in this order.
- AC-201.1 THE loader SHALL read the file from `--config`, else from `RAILHAND_CONFIG`, else from `~/.railhand/config.yaml`, and SHALL work without a file. A default file that exists but cannot be read is a config error with exit code 2.
- AC-201.2 WHEN the same key is set in the file and in an environment variable THE loader SHALL use the environment value.
- AC-201.3 THE loader SHALL convert `~` and `/` in path values to the paths of the current system (FR-806).

#### FR-202 Strict schema, two steps
- AC-202.1 WHEN the file has an unknown key or a wrong type THE start SHALL stop with exit code 2 and a message that names the key path and the file.
- AC-202.2 THE loader SHALL first check the core keys (`mode`, `plugins`, `modules` and the other core blocks of section 3.1), then load the selected modules and packs, then check the full config with the core schema merged with the `configSchema` of each loaded module.
- AC-202.3 THE TypeScript type of the core config SHALL come from the same `zod` schema (`z.infer`).
- AC-202.4 THE start SHALL run in this order: 1. read the arguments and `RAILHAND_CONFIG`, 2. read the file and merge `extends` presets given as paths, 3. apply environment variables of core keys, 4. check the core keys, 5. load the distribution packages and the plugins of `plugins.dir`, 6. merge `extends` presets given as IDs from loaded content packs (a preset ID cannot change `plugins.dir` or `modules`), 7. build the registry, which gives the role IDs, 8. apply the environment variables of module blocks and `roles`, 9. check the full config. An error stops the start at its step.

#### FR-203 No secrets in config
- AC-203.1 THE config schema SHALL have no key for a secret value. A secret is named only by a key that ends with `Env` (the name of an environment variable) or `Keychain` (a keychain entry), and the value SHALL match `^[A-Z][A-Z0-9_]*$` for `Env` keys. Each item of `agent.buildCredentials` SHALL be an environment variable name of the same form, or a Gradle project property name. That is `ORG_GRADLE_PROJECT_` followed by letters of any case, digits and `_` (`^ORG_GRADLE_PROJECT_[A-Za-z0-9_]+$`), because Gradle reads a project property from such a variable. No `Env` key takes the Gradle form, so a pasted token with mixed case is still refused there. The sandbox keeps a build credential with its exact name (AC-606.1). `codeHosts[].apiUrl` SHALL have no user name and no password in the URL, and `auth.installationId` SHALL be a positive integer. The message of such an error names the key and never prints the value.

#### FR-204 Config in environment variables
- AC-204.1 THE loader SHALL map `RAILHAND__<PATH>` to a key, with `__` between levels and `_` between words, comparing without case, `_` and `-` (for example `RAILHAND__LIMITS__MAX_FIX_ROUNDS` to `limits.maxFixRounds`, `RAILHAND__ROLES__QUALITY_ENGINEER__MODEL` to `roles.quality-engineer.model`). The loader SHALL walk plain objects only. A key below a free map, below a list of objects or below a choice between forms has no variable of its own (see AC-204.5).
- AC-204.2 THE loader SHALL parse the value as YAML, so `5` is a number, `true` a boolean, `[a, b]` a list and `{A: B}` a map, and then check it with the same schema. WHERE the key is a string and YAML reads the text as a number or a boolean (for example the page ID `1234567890`), THE loader SHALL use the text itself, without spaces at the ends, so a value from a secret does not need quotes.
- AC-204.3 IF a variable with the prefix matches no key or more than one key THEN THE start SHALL stop and name the variable.
- AC-204.4 WHEN a variable is empty THE loader SHALL treat it as not set.
- AC-204.5 WHEN a variable names a free map or a list of objects (for example `repositories.catalog`, `codeHosts`) THE loader SHALL set the whole value: a map is merged key by key with the file, a list replaces the list of the file. A key below such a value has no variable of its own: for example `atlassian.auth.method` (the key `auth` is a choice between forms), `jira.projects.<KEY>`, `slackWebhook.webhooks.<name>` and `codeHosts[0].apiUrl` (a list item) give the error of AC-204.3. Only the whole value has a variable, for example `RAILHAND__ATLASSIAN__AUTH`, `RAILHAND__JIRA__PROJECTS`, `RAILHAND__SLACK_WEBHOOK__WEBHOOKS` and `RAILHAND__CODE_HOSTS`, with a YAML value. A key of a plain object block, such as `atlassian.siteUrl` or `jira.workflow.answered`, has its own variable.
- AC-204.6 WHILE the system is Windows THE loader SHALL compare the prefix `RAILHAND__` without case.

#### FR-205 Presets
- AC-205.1 WHEN the file has `extends: <path or preset ID>` THE loader SHALL merge the parent first, in a chain: maps key by key with the child winning, a list in the child replacing the parent list.
- AC-205.2 IF the chain has a cycle THEN THE start SHALL stop and list the files of the cycle.
- AC-205.3 THE preset IDs SHALL resolve to files `presets/<id>.yaml` of installed packages with the manifest kind `content-pack`, so the company layer ships presets without code.

#### FR-206 Config commands
- AC-206.1 `railhand config schema` SHALL print the JSON Schema of the merged config of the installed modules.
- AC-206.2 `railhand config show` SHALL print the merged config with each value's source (`argument`, `env:<NAME>`, `file:<path>`, `default`) and every secret name masked to its name only. A list is one value, so the items of a list of objects show the source of the list.

#### FR-207 Plugin loading
- AC-207.1 THE loader SHALL find plugins in the `dependencies` of the `package.json` in `distributionDir` (given to `main`, AC-1001.1) that have the `railhand` field, and in each sub-folder of `plugins.dir` (default `~/.railhand/plugins`, `/app/plugins` in the Docker image), and import the main entry with `import(pathToFileURL(entry))`. A sub-folder that is a link to a folder SHALL be found too. A `package.json` with a field of the wrong type is an error that names the package, and a failure while one plugin loads names that plugin and does not hide the other plugins.
- AC-207.2 THE loader SHALL check each manifest with `ManifestSchema` and each default export with `ModuleProviderSchema` before use.
- AC-207.3 WHEN two plugins have the same module ID or own the same config key THE start SHALL stop and name both packages. A module may list a core key in its `configKeys` only when the key is in the list `SHARED_CORE_KEYS` (today only `codeHosts`, listed by the `github` module). This is not a clash, and the core schema stays the only owner of the key (D-35).

#### FR-208 zod version check
- AC-208.1 IF the `zod` that a plugin resolves has another major version than the `zod` of `core-api` THEN THE start SHALL stop and name the plugin and both versions.

#### FR-209 Start checks (fail closed)
- AC-209.1 THE start SHALL stop with a message for each of: an unknown module ID in `modules`, a missing config block of a selected module whose schema has required keys, a plugin with another `coreApi` major version (a module is checked before its code is imported), a module that does not list the current `mode`, a module that is not in `modules.allowed` (when set), a `web` block without the `web-ui` module, a `web.auth` value without its plugin (the message names the package), more than one agent module or tracker setup.
- AC-209.2 THE start of `serve` and the command `doctor` SHALL run `check()` of every selected module, and IF one fails THEN THE start SHALL stop. `run-once` SHALL NOT run `check()`.

#### FR-210 Registry
- AC-210.1 THE registry SHALL be built once at start, in a fixed order (distribution packages by name, then plugin folders by name), and SHALL NOT change while the process runs.
- AC-210.2 THE lookup of a prompt, role or skill SHALL return the first match of: the override folder (`prompts.overrideDir`, `skills.overrideDir`), then a plugin that lists the item in `replaces`, then the pack.
- AC-210.3 THE start SHALL stop when: two items have the same ID and none of them is in `replaces`, two plugins replace the same item, an item in `replaces` does not exist in the pack, a replacing prompt (of a plugin, or a file in `prompts.overrideDir`) has another `outputSchema` than the original, or a manifest names a prompt, role or skill that the plugin does not contain. A replacing prompt whose header is not valid YAML gives an error that names the YAML problem and the file.

#### FR-211 `plugin add`
- AC-211.1 `railhand plugin add <tarball | name@version>` SHALL unpack the package into `<plugins.dir>/<name>/` and run `npm ci --omit=dev --ignore-scripts` there.
- AC-211.2 IF the package has runtime dependencies and no `npm-shrinkwrap.json` THEN THE command SHALL stop with exit code 2 and write nothing.
- AC-211.3 IF the unpacked package has a symbolic link, a hard link or a special file (for example a pipe) THEN THE command SHALL stop with exit code 2 and write nothing. The command checks the unpacked folder with `lstat`, not the program `tar`.
- AC-211.4 WHEN a step after the copy fails (`npm ci`, the peer links or another error) THE command SHALL remove the half made folder in `plugins.dir`.

Additional rules (D-36, NFR-05):
- After the unpack (and after `npm ci`) `plugin add` links the host copies of `zod` and `@railhand/core-api` into `<plugin>/node_modules` (a symlink of type `dir`, a junction on Windows). The plugin loader does the same at load for each module in `plugins.dir` that has no copy. An existing folder or link is never replaced (a broken link is replaced). A plugin that brings its own `zod` through its shrinkwrap keeps it, and FR-208 applies.
- Time limits: `npm pack` 5 minutes, `tar` 2 minutes, `npm ci` 10 minutes. The `git` calls of the orchestrator have a default limit of 10 minutes for `clone`, `fetch`, `pull`, `push`, `ls-remote`, `remote` and `submodule`, and 1 minute for other commands. A limit given by the caller wins.

#### FR-213 Identities: git author and tracker account
- AC-213.1 THE keys `user.name` and `user.email` SHALL be the author and the committer of every commit that the orchestrator makes (`git -c user.name=... -c user.email=...`). THE orchestrator SHALL NOT use `user.email` to find an account in a tracker. WHEN one of the two keys is missing THE orchestrator SHALL leave the identity to git (the global git config of the machine).
- AC-213.2 THE tracker account of the configured person SHALL come from the tracker module with `IssueTracker.currentUser` (core-api), and for `atlassian` from `atlassian.userEmail`, else from the user of the credentials (AC-1810.3). A tracker without `currentUser` has no such account.
- AC-213.3 EVERY key of AC-213.1 and AC-213.2 SHALL be settable with an environment variable of AC-204.1, for example `RAILHAND__USER__EMAIL` and `RAILHAND__ATLASSIAN__USER_EMAIL`, so a value can come from a secret and stay out of the config file. The two values SHALL be independent: one of them SHALL NOT be copied into the other.
- AC-213.4 THE command `doctor` SHALL print the line `Git author: user.name and user.email of the config` when both keys are set, else the line `Git author: the git config of this machine` when `git config user.name` and `git config user.email` both give a value. WHEN neither the config nor git has a full identity THE command SHALL print a `warning:` line that names the keys and says that the first commit fails with `Author identity unknown`, and the exit code SHALL stay as it is. The line SHALL NOT print the name or the e-mail.

#### FR-212 `doctor` and `plugin list`
- AC-212.1 `railhand plugin list` SHALL print each plugin with version, SHA-256 of its package folder (computed only when it is printed), contributions, replacements, and each file of the override folders.
- AC-212.2 `railhand doctor` SHALL print the same, the `zod` version of each plugin, the result of each `check()`, and the versions of `git` and `gitleaks`, and SHALL exit with code 1 when `gitleaks` is missing or older than 8.19. It SHALL also print the line `Notifiers: <IDs>` with the notifiers that are on, `console` first and then the ones of `modules.notifiers` and the ones that the tracker adds (`markdown-attention`, `jira-mention`). WHEN no notifier except `console` is on, it SHALL print a `warning:` line that says nobody is told about a question, a spec to review or a blocked story, and the exit code SHALL stay as it is. Each tool call SHALL have a time limit of 10 seconds. WHEN a tool fails for another reason than a missing program, the line SHALL give the reason. A `SIGINT` or `SIGTERM` SHALL stop the tool calls and the `exec` and `http` calls of the module checks (AC-801.2).

#### FR-214 Module settings host (M5.1)
The core side of the page "Settings" (D-64 to D-80). The contract is in [core-api](../core-api.md) section 3.11. The host has no state between calls (D-77).
- AC-214.1 WHEN `serve` builds the web page (AC-813.2) THE core SHALL collect the `settings` of every live module. It SHALL stop the start with exit code 2 and an error that names the module WHEN a section ID does not match `^<module id>\.[a-z0-9][a-z0-9-]{0,62}$`, two sections have the same ID, two actions of one section have the same ID, or a pattern of `configPaths` does not start with a key of `configKeys` of the module, or starts with a key of `SHARED_CORE_KEYS`. A module without `settings` adds no section. Without a web page no section is collected, so the orchestrator works the same without `web-ui` and without settings.
- AC-214.2 `list` SHALL return the ID, the module ID, the title, the description, the actions and `changesEffect` of each section, sorted by ID, and SHALL NOT call a provider. WHEN no module has settings THE list SHALL be empty.
- AC-214.3 `open`, `run` and `generate` SHALL call the provider with a time limit of 25 s (with the `Clock`, D-21) and an `AbortSignal` that is aborted at the limit and when the process stops. The limit is shorter than the 30 s request limit of the web server (AC-1701.2). The limit SHALL give `provider-timeout`. A thrown error SHALL give `provider-failed` with the message of the error, masked and cut to 300 characters. Only this call fails, and the other sections work.
- AC-214.4 THE core SHALL check each view with `parseSettingsView` and the action IDs that the section declares, SHALL check that `sectionId` is the ID of the called section, and SHALL check that the JSON of the view has at most 256 KB. A failed check SHALL give `invalid-view` with the first 5 issues in the message.
- AC-214.5 THE core SHALL answer an unknown section with `unknown-section` and an action ID that the section does not declare with `unknown-action`, and SHALL NOT call the provider then. A draft that does not pass `SettingsDraftSchema` or whose JSON is over 64 KB SHALL give `invalid-draft`.
- AC-214.6 THE `SettingsInput` SHALL hold a copy of the blocks of `configKeys` of the module only (D-34) and `sourceOf`. `sourceOf` SHALL look at the path and then at each parent path (`lookupSource` of `src/config/merge.ts`) and SHALL give `env` with the variable name for the source `env:<NAME>`, `file` with the path for the target file of AC-215.5, `preset` with the path for another file of the `extends` chain, `argument`, and `default` when the path has no source.
- AC-214.7 EVERY text of a view, a message and a result SHALL be masked with the masker of FR-804 before it leaves the core. A provider never gets a secret, because the config holds only the names of variables (FR-203).
- AC-214.8 THE core SHALL write one audit event to the process log (`logs/process.jsonl`, `tool: settings`) for each `run`, `generate` and `save`, with the user, the section, the action, the result, the target file and the changed paths. The event SHALL NOT hold a value of the draft or of a change.
- AC-214.9 `open`, `run`, `generate` and `save` SHALL read the target file again at the start of each call and SHALL load the config again with `recheck` and the text of the file (D-84), so the provider and the check see the file as it is now, also after a `save` or after a person edited the file. WHEN the file does not exist THE call SHALL use the config of the start. WHEN the file is not valid now THE call SHALL give `config-invalid` with the first error line, masked, and SHALL NOT call the provider. The config of the running process SHALL NOT change (AC-215.8).

#### FR-215 Generate (M5.1)
- AC-215.1 `generate` SHALL call `changes` of the provider with the draft. WHEN a path of a change does not match exactly one pattern of `configPaths` (the same number of segments, `*` matches one segment, the other segments are equal) THE result SHALL be `ok: false` with the error `foreign-key` that names the path, and SHALL have no block, also not for the other changes (D-79).
- AC-215.2 WHEN a message of `changes` has the level `error` THE result SHALL be `ok: false` with all messages and no block.
- AC-215.3 THE core SHALL apply the changes to the text of the target file in memory (`yaml` `parseDocument`, then `setIn` for a change with a value and `deleteIn` for one without, on an empty text when the file does not exist). Then it SHALL load the config again with `loadConfig` and this text in place of the file, with the same arguments, environment, presets and module schemas as the start (D-78). Each config error SHALL give a message with the level `error` in the form of `formatConfigError`, and the result SHALL be `ok: false` with the error `config-invalid` and no block.
- AC-215.4 FOR each change with a value THE result SHALL have a block with `action: replace` and the YAML of the value with the full nesting from the top-level key, written with `yaml` `stringify` (indent 2, no line width limit). A change without a value SHALL give a block with `action: remove` and an empty `yaml` WHEN the target file or a preset file has the path, and no block otherwise.
- AC-215.5 THE target file SHALL be the first file of `configFiles`, which is the file that `--config`, `RAILHAND_CONFIG` or `~/.railhand/config.yaml` names (AC-201.1). WHEN that file does not exist THE target SHALL be that path with `exists: false`, and each block SHALL have the placement `new-file`. `otherFiles` SHALL list the other files of the `extends` chain.
- AC-215.6 THE placement SHALL come from the target file: `replace` with the first and the last line of the block when the path exists, else `add-under` with the deepest parent path that exists and its line, else `add-top-level`. Line numbers start at 1. THE `instruction` SHALL say what to do in plain words, with the texts of section 3.5. For `add-under` it SHALL say "Do not add a second top-level `<top key>:` key".
- AC-215.7 THE warnings of a block SHALL name each environment variable that is the source of the path or of a key below it, with the text "The variable <NAME> sets a value here. A change in the file does not change this value while the variable is set", and each file of `otherFiles` whose YAML has the path or a key below it, with the text "The preset <file> also sets this block. The main file wins key by key, so a key that you remove here still comes from the preset". A warning names a variable and never prints its value.
- AC-215.8 `generate` SHALL NOT write a file, SHALL NOT change the config of the running process, and the core SHALL make no external call. Only the provider may read an external system, as its `changesEffect` says. `note` SHALL be "Restart railhand to use the change."
- AC-215.9 `open`, `run` and `generate` SHALL give the `target` of AC-215.5. WHEN the control API has no `save` (before T-51) `target.save` SHALL be `available: false` with the reason "Save is not available in this version. Copy the YAML into the file".

#### FR-216 Save (M5.1, task T-51)
- AC-216.1 `save` SHALL be available only WHILE the mode is `local`, the target file exists, it is a regular file and not a link (`lstat`), the process may write it (`fs.access` with `W_OK`), and no changed path or key below it has the source `env` (D-70). Otherwise `target.save` SHALL be `available: false` with the reason of section 3.5, and a call of `save` SHALL give `save-unavailable` and write nothing. The `target` of `open` and `run` checks the first four conditions, because the changed paths are not known yet. The `target` of `generate` and the call of `save` also check the changed paths.
- AC-216.2 `open` SHALL give `target.fileHash`, the SHA-256 of the bytes of the target file. `save` SHALL read the file again right before the write, and WHEN its hash differs from the given `fileHash` it SHALL give `conflict` and write nothing.
- AC-216.3 `save` SHALL run the steps of FR-215 with the draft and SHALL write only WHEN they pass. The new text SHALL be `toString()` of the edited document of AC-215.3, so comments and keys outside the changed blocks stay. A comment inside a replaced block may be lost, and the page says so.
- AC-216.4 THE write SHALL use `writeFileAtomic` (FR-806) with the file mode of the old file. WHEN the write fails THE result SHALL be `write-failed`, and the old file SHALL stay unchanged.
- AC-216.5 A good result SHALL have `note` "Saved to <file>. Restart railhand to use it.". No text of the result SHALL say that the change is applied or active.

## 3. Design

### 3.1 Core config keys

| Key | Type and default |
|---|---|
| `mode` | `local` \| `github-actions` \| `service`, default `local` |
| `killSwitch` | boolean, `false` |
| `plugins.dir` | path, `~/.railhand/plugins` |
| `modules.tracker` | `markdown` \| `atlassian`, `markdown` |
| `modules.agent` | module ID, `claude-code` |
| `modules.bestPractices` | `library` \| `none`, `library` |
| `modules.coverage` | list of module IDs, `[coverage-jacoco]` |
| `modules.notifiers` | list, `[]` (`console` is always on. The tracker adds its own: `markdown-attention` for `markdown`, `jira-mention` for `atlassian`) |
| `modules.extensions` | list of content packs and modules with roles, skills or review checks, `[]` |
| `modules.allowed` | optional list |
| `user.name`, `user.githubLogin`, `user.email` | strings, `user.name` required in local mode. `user.name` and `user.email` are the name and the e-mail of the git author (FR-213). `user.email` is never a tracker account |
| `codeHosts[]` | `id`, `type` (a code host module ID), `apiUrl`, `orgs[]`, `botReviewer` (`copilot` \| `none`), `reviewers[]` and `reviewerTeams[]` (empty: GitHub uses CODEOWNERS), `auth` (`tokenEnv`, or `appIdEnv` + `privateKeyEnv` + optional `installationId`) (D-25) |
| `repositories.roots`, `repositories.pullDefaultBranch`, `repositories.catalog`, `repositories.cacheMaxMb` | `[]` (the first entry holds the `railhand-checkouts/` folder of the checkouts, AC-803.7), `true`, `{}` (name to `host:owner/name`), 5000 |
| `agent.maxTurns`, `agent.maxCostUsd`, `agent.timeoutMinutes`, `agent.stallMinutes` | 80, 10, 90, 10 |
| `agent.model`, `agent.effort` | `""`, `""`. The model and the effort of every role that has none of its own (AC-604.4, AC-604.5). The word `default` or an empty text passes nothing |
| `agent.buildCredentials` | list of environment variable names (or Gradle property names `ORG_GRADLE_PROJECT_<name>` in any case, AC-203.1), `[]`. The agent runs, the gates and the profile commands of the knowledge step get these variables (D-38) |
| `prompts.pack`, `prompts.overrideDir`, `skills.overrideDir` | `@railhand/prompts`, optional, optional |
| `roles.<role id>.model`, `roles.<role id>.effort`, `roles.<role id>.skills` | `""`, `""`, `[]`. Role IDs come from the registry. An empty `model` or `effort` asks the next level, the word `default` passes nothing and stops the search (AC-604.4, AC-604.5) |
| `review.minSeverity`, `review.maxComments` | `MEDIUM`, 20 |
| `workDir` | `~/.railhand/work` |
| `knowledge.ttl`, `knowledge.maxFileKb`, `knowledge.knownFiles` | `7d`, 20, optional path to an extra YAML file |
| `bestPractices.maxAge`, `bestPractices.maxTechnologies` | `90d`, 6 |
| `notify.reminderWorkingDays`, `notify.console.terminalSignals` | 2, `true` |
| `gates.newCodeCoverage`, `gates.maxCrap`, `gates.maxDiffLines` | 90, 8, 1000 |
| `gates.spec.bugIssueTypes`, `gates.spec.sections`, `gates.spec.vagueWords` | `[Bug]`, the defaults of FR-402 |
| `ci.waitMinutes` | 30 |
| `limits.maxFixRounds`, `limits.maxRefinementRounds`, `limits.maxParallelParts`, `limits.maxParallelRuns`, `limits.maxRestarts`, `limits.maxStoryCostUsd` | 3, 5, 1, 1, 3, 50 |
| `teamLead.*` | see [team-lead](../../packages/core-engine/team-lead.md) |
| `logs.retentionDays` | 90 |
| `extraContext` | string, `""`, added to every prompt |

Durations are strings `<integer>m`, `<integer>h` or `<integer>d`.

The kill switch can also be set at run time through the control API. That value is saved in `<workDir>/kill-switch.json` and read at start and at the beginning of each tick. `killSwitch: true` in the config always wins, so the saved value cannot turn it off (D-40). A missing file leaves the value of the config. A file that cannot be read or understood (broken JSON, a `schemaVersion` other than 1, a wrong shape) turns the kill switch ON, because a safety stop must fail closed. Setting it off through the control API writes a good file again (D-53).

### 3.2 Example (local mode, placeholders)

```yaml
mode: local
modules: { tracker: markdown, agent: claude-code, notifiers: [desktop] }
user: { name: jdoe, githubLogin: jdoe }
markdown: { dir: ~/railhand }
codeHosts:
  - id: public
    type: github
    apiUrl: https://api.github.com
    orgs: [yourcompany-oss]
    botReviewer: copilot
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }
repositories: { roots: [~/projects/] }
```

### 3.3 File layout

| File | Content |
|---|---|
| `src/config/core-schema.ts` | Section 3.1 as `z.strictObject` |
| `src/config/load.ts` | File, presets, env, args, defaults, two steps |
| `src/config/env-map.ts` | FR-204 |
| `src/config/sources.ts` | Value sources for `config show` |
| `src/plugins/discover.ts`, `src/plugins/load.ts` | FR-207, FR-208 |
| `src/plugins/registry.ts` | FR-210 |
| `src/plugins/start-checks.ts` | FR-209 |
| `src/plugins/add.ts` | FR-211 |
| `src/commands/doctor.ts`, `src/commands/plugin-list.ts`, `src/commands/config.ts` | FR-206, FR-212 |

### 3.4 Test seams

| Unit | Signature | Test doubles |
|---|---|---|
| Config loader | `loadConfig(input: { args: string[]; env: Record<string, string>; platform: NodeJS.Platform; home: string; files: FileReader; modules: ModuleSchemas }): Result<LoadedConfig, ConfigError[]>` | In-memory file reader |
| Env mapper | `mapEnvEntries(env, schema, platform, options): { entries: { envName, path, value }[]; deferred: Record<string, string>; errors: ConfigError[] }` | none |
| Registry builder | `buildRegistry(plugins: LoadedPlugin[], config): Result<Registry, StartError[]>` | Fake plugin folders in `test/fixtures/plugins/` |
| Start checks | `startChecks(config, registry, mode): StartError[]` | none |

### 3.5 Module settings host (M5.1)

```mermaid
flowchart LR
  MOD[module: SettingsProvider] -->|ModuleInstance.settings| REG[settings/registry.ts]
  REG --> HOST[settings/host.ts: SettingsControl]
  HOST -->|ControlApi.settings| WEB[web-ui]
  HOST --> GEN[settings/generate.ts]
  GEN --> TGT[settings/target.ts: file, placement, warnings]
  GEN --> CHK[loadConfig with the file text in memory]
  HOST --> SAVE[settings/save.ts, T-51]
```

| File | New | Content |
|---|---|---|
| `src/settings/registry.ts` | new (T-47) | `collectSettings(live: readonly LiveModule[], registry: Registry): { sections: RegisteredSection[]; errors: StartError[] }`, AC-214.1. `RegisteredSection` is `{ moduleId: string; provider: SettingsProvider; configKeys: string[] }` |
| `src/settings/paths.ts` | new (T-47) | `matchConfigPath(pattern: string, path: readonly string[]): boolean`, AC-215.1 |
| `src/settings/host.ts` | new (T-47) | `createSettingsHost(deps: SettingsHostDeps): SettingsControl`, FR-214 |
| `src/settings/generate.ts` | new (T-47) | `applyChanges(text: string, changes: readonly ConfigChange[]): { text: string; document: Document }`, `blockYaml(path: readonly string[], value: unknown): string`, AC-215.3, AC-215.4 |
| `src/settings/target.ts` | new (T-47) | `placementOf(text: string, path: readonly string[]): SettingsPlacement`, `blockWarnings(...)`, AC-215.5 to AC-215.7 |
| `src/settings/save.ts` | new (T-51) | FR-216 |
| `src/plugins/start.ts` | added lines (T-47) | `PreparedStart.recheck(overlay: { path: string; text: string }): Result<LoadedConfig, ConfigError[]>`: `loadConfig` with the same input as the start and a `FileReader` that gives `text` for `path` |
| `src/config/types.ts` | added lines (T-47) | `LoadedConfig.configPath`: the path of AC-201.1, also when the file does not exist |
| `src/serve/web.ts`, `src/engine/control.ts` | added lines (T-47) | build the host, pass it as `ControlOptions.settings`, and expose it as `ControlApi.settings` |

`SettingsHostDeps`: `sections`, `loaded` (`LoadedConfig`), `recheck`, `mode`, `clock`, `masker`, `audit(event)` and `files` (`read`, `lstat`, `access`, `writeFileAtomic`, so a test can make the write fail, AC-216.4).

Instruction texts (AC-215.6):

| Placement | Instruction |
|---|---|
| `replace` | "In <file>, replace lines <first> to <last> (the block <path>) with the YAML below." |
| `replace`, action `remove` | "In <file>, remove lines <first> to <last> (the block <path>)." |
| `add-under` | "In <file>, add the lines below under <parent path> (line <line>). Do not add a second top-level `<top key>:` key." The YAML then starts at the level below the parent |
| `add-top-level` | "In <file>, add the YAML below at the top level." |
| `new-file` | "Create <file> with the YAML below." |

Reasons when Save is not available (AC-216.1): "Save works only in local mode. Copy the YAML into the config of your deployment", "The config file <file> does not exist yet", "The config file <file> is a link", "The process may not write <file>", "The variable <NAME> sets a value in this block".

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-201 | AC-201.1 | no file, no `RAILHAND_CONFIG` | `loadConfig` | config with defaults, `mode: local` |
| TC-202 | AC-201.2 | file `limits.maxFixRounds: 4`, env `RAILHAND__LIMITS__MAX_FIX_ROUNDS=2` | load | value 2, source `env:RAILHAND__LIMITS__MAX_FIX_ROUNDS` |
| TC-203 | AC-201.3 | `workDir: ~/w/x` on `win32` with home `C:\Users\j` | load | `C:\Users\j\w\x` |
| TC-204 | AC-202.1, AC-202.3 | file with `limits.maxFixRound: 3` | load | error names `limits.maxFixRound` and the file path, exit code 2 |
| TC-205 | AC-202.2, AC-202.4 | file with a `markdown` block, module `markdown` not installed | load | step 1 passes, step 2 fails with "unknown key markdown" |
| TC-206 | AC-203.1 | `codeHosts[0].auth.tokenEnv: "ghp_abc"` or `"ghp_AbC123"`. `agent.buildCredentials: [ORG_GRADLE_PROJECT_nexus_user]`. `agent.buildCredentials: [ghp_AbC123]` and `[nexus_user]` | load | error: value must be a variable name for the `Env` key and for the two refused build credentials. The Gradle name is accepted |
| TC-207 | AC-204.1 | env `RAILHAND__ROLES__QUALITY_ENGINEER__MODEL=m2` | load | `roles.quality-engineer.model` is `m2` |
| TC-208 | AC-204.2 | env `RAILHAND__MODULES__NOTIFIERS="[desktop, slack-webhook]"` | load | list of two strings |
| TC-209 | AC-204.3 | env `RAILHAND__LIMITS__NOPE=1` | load | error names `RAILHAND__LIMITS__NOPE` |
| TC-210 | AC-204.4 | env `RAILHAND__KILL_SWITCH=""`, file `killSwitch: true` | load | `true` from the file |
| TC-211 | AC-204.5 | file catalog `{a: x}`, env catalog `{b: y}` | load | catalog `{a: x, b: y}` |
| TC-212 | AC-204.6 | env `railhand__kill_switch=true` on `win32` and on `linux` | load | `true` on Windows, ignored on Linux |
| TC-213 | AC-205.1 | parent lists `notifiers: [a, b]`, map `limits: {maxFixRounds: 2}`, child lists `[c]`, map `limits: {maxRestarts: 1}` | load | `notifiers: [c]`, both limits set |
| TC-214 | AC-205.2 | a extends b, b extends a | load | error lists both files |
| TC-215 | AC-205.3 | content pack with `presets/team.yaml`, file `extends: team` | load | values of the preset are applied |
| TC-216 | AC-206.1, AC-206.2 | config with a module block | `config schema`, `config show` | JSON Schema contains the module block. Each line of `show` has a source |
| TC-217 | AC-207.1, AC-207.2 | plugin folder with a valid plugin and one with a bad manifest | load plugins | first loaded, second stops the start with the path of the bad key |
| TC-218 | AC-207.3 | two plugins with `configKeys: [jira]` | build registry | error names both packages |
| TC-219 | AC-208.1 | plugin folder whose `node_modules/zod/package.json` has version 3.25.0 | load | error names the plugin, `3.25.0` and the core version |
| TC-220 | AC-209.1 | one config per start error of AC-209.1 | `startChecks` | one error per config with the expected message |
| TC-221 | AC-209.2 | module whose `check()` throws `permanent` | `serve` start and `run-once` | `serve` exits 2, `run-once` starts |
| TC-222 | AC-210.1, AC-210.2 | prompt `write-spec` in the pack, in a replacing plugin and in the override folder | lookup | the override file is used. Without it, the plugin file |
| TC-223 | AC-210.3 | the five error setups of AC-210.3 | build registry | one error each |
| TC-224 | AC-211.1, AC-211.2 | tarball with dependencies and no shrinkwrap, and one with a shrinkwrap | `plugin add` | first exits 2 and leaves no folder, second creates the folder and runs `npm ci` (fake `exec`) |
| TC-225 | AC-212.1, AC-212.2 | `gitleaks` reports version 8.18.0 | `doctor` | exit 1 and a line that names the minimum 8.19 |
| TC-228 | AC-213.1 | a config with `user.name` and `user.email`, a config with only one of them, and a given `gitUser` option | `gitUserOf` | the name and the e-mail of the config, `undefined` for one key, and the option wins |
| TC-230 | AC-213.4 | `user.name` and `user.email` set. Both unset and a git config with both values. Both unset and a git config with none, and only `user.name` set | `doctor` | `Git author: user.name and user.email of the config`. `Git author: the git config of this machine`. The warning line, no value of the identity in any line, and the same exit code in all four cases |
| TC-231 | AC-604.4, AC-604.5, AC-204.1 | `agent.effort: medium`, `agent.model: m1` and `roles.developer.effort: high` in the file, then `RAILHAND__AGENT__EFFORT=low` and `RAILHAND__ROLES__QUALITY_ENGINEER__EFFORT=default` | load | the values are in `agent` and in `roles`, and both defaults are empty when nothing is set |
| TC-229 | AC-213.3 | env `RAILHAND__USER__EMAIL=git@yourcompany.example` and `RAILHAND__ATLASSIAN__USER_EMAIL=jane@yourcompany.example` | load | `user.email` is the git address and `atlassian.userEmail` is the Jira address, neither copied to the other |
| TC-227 | AC-212.2 | `doctor` with the tracker `markdown`, with `modules.notifiers: [desktop]`, and with a tracker that adds no notifier and `notifiers: []` | `doctor` | `Notifiers: console, markdown-attention`, `Notifiers: console, desktop, markdown-attention`, and `Notifiers: console` with a `warning:` line. The exit code is the same in all three |
| TC-226 | AC-204.2 | env `RAILHAND__PAGE=" 1234567890 "` and a flag text `true` for string keys, a number key, a boolean key, a list `[1, b]`, and a quoted `"0012"` | `mapEnvEntries` | the string keys keep the text `1234567890` and `true`, the number and boolean keys are parsed, the list is parsed as YAML, the quoted value is `0012` |
| TC-232 | AC-214.1 | live test modules `example` (configKeys `[example]`) and `other`, with the sections `example.limits`, `examplex.a`, `example.Bad`, two sections `example.limits`, a section with two actions `load`, and sections with `configPaths` `[codeHosts]`, `[limits.maxFixRounds]` and `[other.x]`, and a module without `settings` | `collectSettings` | one error for each wrong section that names the module, no error for the module without `settings`, and no sections and no errors without modules |
| TC-233 | AC-214.2 | two sections `example.b` and `example.a` whose providers count their calls | `list` | `[example.a, example.b]` with titles and actions, 0 calls of the providers |
| TC-234 | AC-214.3 | a provider whose `open` never ends, one whose `run` throws `Error` with a 400 character text that holds a token of the masker, and a good section | `open`, `run` of the good section, `fixedClock.advance(25000)` | `provider-timeout` and the signal is aborted, `provider-failed` with the token masked and 300 characters, the good section answers `ok: true` |
| TC-235 | AC-214.4 | providers that give a view with `sectionId: other.x`, with `refresh: nope`, and a valid view of 300 KB | `open` | `invalid-view` each time, with at most 5 issues in the message |
| TC-236 | AC-214.5 | the section `example.limits` with the action `load` | `open` of `example.none`, `run` of `drop`, `run` of `load` with a draft of 65 KB and with a draft `{ a: { b: { c: 1 } } }` | `unknown-section`, `unknown-action`, `invalid-draft` twice, and 0 calls of the provider |
| TC-237 | AC-214.6 | a config from a main file that sets `example.max`, a preset that sets `example.min`, `RAILHAND__EXAMPLE__MAP={a: 1}`, the argument `--mode local`, and a key without a source | `sourceOf` in `open` | `file` with the main path, `preset` with the preset path, `env` with `RAILHAND__EXAMPLE__MAP` also for `[example, map, a]`, `argument`, `default`. `input.config` has only the key `example` |
| TC-238 | AC-214.7, AC-214.8 | a provider whose view label holds the value of a secret that the masker knows, and calls of `run` and `generate` with a draft value `secret-value-123` | the calls, then read `logs/process.jsonl` | the label is masked, 2 audit events with `tool: settings`, the section and the action, and no line holds `secret-value-123` |
| TC-239 | AC-215.1 | the section `example.limits` with `configPaths` `[example.limits, example.items.*.limit]`, and `changes` that give the paths `[example, limits]` with `[other, x]`, then `[example, items, a, limit]` with `[example, items, a, limit, b]`, then `[codeHosts]` | `generate` | `foreign-key` that names `other.x`, then `example.items.a.limit.b`, then `codeHosts`, and no block in all three results |
| TC-240 | AC-215.2, AC-215.3 | `changes` with an `error` message, `changes` that set `example.limits` to the text `five` where the schema wants a number, and a file that has `extends` with a preset | `generate` | the first is `ok: false` with the message, the second is `config-invalid` with a message `[step 9] example.limits...`, the preset is read by the check |
| TC-241 | AC-215.4 to AC-215.6 | the change `[jira, projects, PAY, workflow]` with `{ story: { HUMAN_REVIEW: Code Review } }`, and four target files in a temp folder: one with the block at lines 7 to 12, one with only `jira:` at line 3, one without `jira`, and no file | `generate` | the YAML is `jira:\n  projects:\n    PAY:\n      workflow:\n        story:\n          HUMAN_REVIEW: Code Review\n`, the placements are `replace` 7 to 12, `add-under` `jira` line 3 with the text "Do not add a second top-level `jira:` key", `add-top-level` and `new-file` with `exists: false` |
| TC-242 | AC-215.7 | the variable `RAILHAND__JIRA__WORKFLOW__STORY={HUMAN_REVIEW: Done}` and a preset file that has `jira.workflow.subTask` | `generate` of the block `jira.workflow` | two warnings that name the variable and the preset file, and the result does not hold `HUMAN_REVIEW: Done` of the variable |
| TC-243 | AC-215.8, AC-215.9 | a target file, its bytes and its `mtime`, a fake HTTP server that counts requests, and a control API without `save` | `generate` | the bytes and the `mtime` are the same, 0 requests, `note` is "Restart railhand to use the change.", `target.save.available` is false with the reason of AC-215.9 |
| TC-244 | AC-215.4 | a change without a value for `[jira, projects, PAY, workflow]`, once with a target file that has the block and once without it in any file | `generate` | a block with `action: remove`, an empty `yaml` and the instruction "remove lines", then no block |
| TC-245 | AC-216.1 | the mode `service`, a missing file, a link to a file, a file without write permission (read-only attribute on Windows), and a draft that changes a block that `RAILHAND__JIRA__WORKFLOW__STORY` sets | `open`, then `save` | `available: false` with the reason of section 3.5 for each case, `save` gives `save-unavailable`, the file is unchanged |
| TC-246 | AC-216.2 | `open` of a local file, then a change of one byte of the file | `save` with the old `fileHash` | `conflict`, and the file has the changed byte only |
| TC-247 | AC-216.3, AC-216.5, AC-214.8 | a file with a top comment, a comment next to `limits`, a block `jira.projects.PAY.workflow` and a block `codeHosts` | `save` of a new `jira.projects.PAY.workflow` | only the block changed, both comments and `codeHosts` are the same text, the new file passes `loadConfig`, `note` is "Saved to <file>. Restart railhand to use it.", and one audit event `save` names the file and the path without a value |
| TC-248 | AC-216.4 | a file with mode 600 (on POSIX), and a `files` dependency whose `writeFileAtomic` throws | `save`, then `save` with the throwing writer | the first keeps mode 600, the second gives `write-failed` and the file has the old bytes |
| TC-249 | AC-214.9 | a config file with `example.max: 5` at the start, a provider that keeps its inputs, and the file changed to `example.max: 7` after the start | `open`, `run`, `generate` and `save` after the change, and `open` after the file was removed | the provider sees 7 in all four calls and `sourceOf` names the main file, the loaded config of the start still has 5, a removed file gives the config of the start |
| TC-250 | AC-214.9 | the file changed after the start to `example: { nope: 1 }` | `open`, `run`, `generate` and `save` | each gives `config-invalid` with a message that names `example`, and the provider has 0 calls |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-201 | TC-201 to TC-203 | T-03 |
| FR-202 | TC-204, TC-205, G-01 for AC-202.3 | T-03 |
| FR-203 | TC-206 | T-03 |
| FR-204 | TC-207 to TC-212, TC-226, TC-231 | T-03 |
| FR-205 | TC-213 to TC-215 | T-03 |
| FR-206 | TC-216 | T-03 |
| FR-207 | TC-217, TC-218 | T-03 |
| FR-208 | TC-219 | T-03 |
| FR-209 | TC-220, TC-221 | T-03 |
| FR-210 | TC-222, TC-223 | T-03 |
| FR-211 | TC-224 | T-03 |
| FR-212 | TC-225, TC-227 | T-03 |
| FR-213 | TC-228, TC-229, TC-230, TC-353 | T-03 |
| FR-214 | TC-232 to TC-238, TC-249, TC-250 | T-47 |
| FR-215 | TC-239 to TC-244 | T-47 |
| FR-216 | TC-245 to TC-248 | T-51 |
