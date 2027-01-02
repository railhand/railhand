---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# core-engine: Config and plugins

| Field | Value |
|---|---|
| Package | `@railhand/core-engine`, folders `src/config/`, `src/plugins/` |
| Milestone | M1 (task T-03), module settings M5.1 (tasks T-47, T-51), local models M7 (task T-54) |
| Index | [README](../../README.md) |

## 1. Purpose

Load and check the config, load plugins, build one registry of adapters, prompts, roles, skills, review checks and commands, and stop the start with a clear message for every wrong setup (fail closed).

## 2. Requirements

#### FR-201 Config sources and order
The values come from command-line arguments, environment variables, one YAML file with its presets, and built-in defaults. The first match wins in this order.
- AC-201.1 THE loader SHALL read the file from `--config`, else from `RAILHAND_CONFIG`, else from `~/.railhand/config.yaml`, and SHALL work without a file. A default file that exists but cannot be read is a config error with exit code 2. A file that `--config` or `RAILHAND_CONFIG` names and that does not exist is a config error with exit code 2. A leading `~` of `--config` and of `RAILHAND_CONFIG` SHALL be the home folder (AC-806.5).
- AC-201.2 WHEN the same key is set in the file and in an environment variable THE loader SHALL use the environment value.
- AC-201.3 THE loader SHALL convert `~` and `/` in path values to the paths of the current system (FR-806). The core path keys are `workDir`, `plugins.dir`, `prompts.overrideDir`, `skills.overrideDir`, `repositories.roots` and `knowledge.knownFiles`. In a module block a key is a path WHEN its name is `dir` or ends with `Dir`, `Path`, `File`, `Files` or `Roots`. A `command` key of a module block is a path or the name of a program, so THE loader SHALL change only a leading `~` of it, for example `~/bin/claude`.

#### FR-202 Strict schema, two steps
- AC-202.1 WHEN the file has an unknown key or a wrong type THE start SHALL stop with exit code 2 and a message that names the key path and the file.
- AC-202.2 THE loader SHALL first check the core keys (`mode`, `plugins`, `modules` and the other core blocks of section 3.1), then load the selected modules and packs, then check the full config with the core schema merged with the `configSchema` of each loaded module.
- AC-202.3 THE TypeScript type of the core config SHALL come from the same `zod` schema (`z.infer`).
- AC-202.4 THE start SHALL run in this order: 1. read the arguments and `RAILHAND_CONFIG`, 2. read the file and merge `extends` presets given as paths, 3. apply environment variables of core keys, 4. check the core keys, 5. load the distribution packages and the plugins of `plugins.dir`, 6. merge `extends` presets given as IDs from loaded content packs and check the core keys again (a preset ID cannot change `plugins.dir` or `modules`, and an error of this check is reported as step 4), 7. build the registry, which gives the role IDs, 8. apply the environment variables of module blocks and `roles`, 9. check the full config. An unknown role ID below `roles` is an error of step 9. An error stops the start at its step.

#### FR-203 No secrets in config
- AC-203.1 THE config schema SHALL have no key for a secret value. A secret is named only by a key that ends with `Env` (the name of an environment variable) or `Keychain` (a keychain entry), and the value SHALL match `^[A-Z][A-Z0-9_]*$` for `Env` keys. Each item of `agent.buildCredentials` SHALL be an environment variable name of the same form, or a Gradle project property name. That is `ORG_GRADLE_PROJECT_` followed by letters of any case, digits and `_` (`^ORG_GRADLE_PROJECT_[A-Za-z0-9_]+$`), because Gradle reads a project property from such a variable. No `Env` key takes the Gradle form, so a pasted token with mixed case is still refused there. The sandbox keeps a build credential with its exact name (AC-606.1). `codeHosts[].apiUrl` SHALL have no user name and no password in the URL, and `auth.installationId` SHALL be a positive integer. The message of such an error names the key and never prints the value.

#### FR-204 Config in environment variables
- AC-204.1 THE loader SHALL map `RAILHAND__<PATH>` to a key, with `__` between levels and `_` between words, comparing without case, `_` and `-` (for example `RAILHAND__LIMITS__MAX_FIX_ROUNDS` to `limits.maxFixRounds`, `RAILHAND__ROLES__QUALITY_ENGINEER__MODEL` to `roles.quality-engineer.model`). The loader SHALL walk plain objects, and the map `roles`, whose keys are the role IDs of the registry. A key below another free map, below a list of objects or below a choice between forms has no variable of its own (see AC-204.5).
- AC-204.2 THE loader SHALL parse the value as YAML, so `5` is a number, `true` a boolean, `[a, b]` a list and `{A: B}` a map, and then check it with the same schema. WHERE the key is a string and YAML reads the text as a number or a boolean (for example the page ID `1234567890`), THE loader SHALL use the text itself, without spaces at the ends, so a value from a secret does not need quotes.
- AC-204.3 IF a variable with the prefix matches no key or more than one key, or two variables set the same key, THEN THE start SHALL stop and name the variable.
- AC-204.4 WHEN a variable is empty THE loader SHALL treat it as not set.
- AC-204.5 WHEN a variable names a free map or a list of objects (for example `repositories.catalog`, `codeHosts`) THE loader SHALL set the whole value: a map is merged key by key with the file, a list replaces the list of the file. A key below such a value has no variable of its own: for example `atlassian.auth.method` (the key `auth` is a choice between forms), `jira.projects.<KEY>`, `slackWebhook.webhooks.<name>` and `codeHosts[0].apiUrl` (a list item) give the error of AC-204.3. Only the whole value has a variable, for example `RAILHAND__ATLASSIAN__AUTH`, `RAILHAND__JIRA__PROJECTS`, `RAILHAND__SLACK_WEBHOOK__WEBHOOKS` and `RAILHAND__CODE_HOSTS`, with a YAML value. A key of a plain object block, such as `atlassian.siteUrl` or `jira.workflow.answered`, has its own variable.
- AC-204.6 WHILE the system is Windows THE loader SHALL compare the prefix `RAILHAND__` without case.

#### FR-205 Presets
- AC-205.1 WHEN the file has `extends: <path or preset ID>` THE loader SHALL merge the parent first, in a chain: maps key by key with the child winning, a list in the child replacing the parent list. An empty map `{}` in the child replaces the map of the parent.
- AC-205.2 IF the chain has a cycle THEN THE start SHALL stop and list the files of the cycle.
- AC-205.3 THE preset IDs SHALL resolve to files `presets/<id>.yaml` of installed packages with the manifest kind `content-pack`, so the company layer ships presets without code. WHEN two content packs have the same preset ID, the first pack in the order of AC-210.1 wins.
- AC-205.4 A value of `extends` is a path WHEN it has `/` or `\`, starts with `~` or `.`, or ends with `.yaml` or `.yml`. Else it is a preset ID. A relative path starts at the folder of the file that names it.

#### FR-206 Config commands
- AC-206.1 `railhand config schema` SHALL print the JSON Schema of the merged config of the installed modules.
- AC-206.2 `railhand config show` SHALL print the merged config with each value's source (`argument`, `env:<NAME>`, `file:<path>`, `default`). It SHALL include the defaults of the blocks of the selected modules. The config holds only the names of secrets (FR-203). The lines pass the masking helper (AC-804.3), so an email address is shown masked. A list is one value, so the items of a list of objects show the source of the list.

#### FR-207 Plugin loading
- AC-207.1 THE loader SHALL find plugins in the `dependencies` of the `package.json` in `distributionDir` (given to `main`, AC-1001.1) that have the `railhand` field, and in each sub-folder of `plugins.dir` (default `~/.railhand/plugins`, `/app/plugins` in the Docker image), and import the main entry with `import(pathToFileURL(entry))`. A sub-folder that is a link to a folder SHALL be found too. A `package.json` with a field of the wrong type is an error that names the package, and a failure while one plugin loads names that plugin and does not hide the other plugins.
- AC-207.2 THE loader SHALL check each manifest with `ManifestSchema` and each default export with `ModuleProviderSchema` before use.
- AC-207.3 WHEN two plugins have the same module ID or own the same config key THE start SHALL stop and name both packages. A module may list a core key in its `configKeys` only when the key is in the list `SHARED_CORE_KEYS` (today only `codeHosts`, listed by the `github` module). This is not a clash, and the core schema stays the only owner of the key (D-35). Two plugins that declare the same adapter (port and ID) also stop the start.
- AC-207.4 THE start SHALL stop and name the package WHEN a dependency of the distribution is not installed, a sub-folder of `plugins.dir` has no `package.json` or no `railhand` field, one package name is installed twice (so a plugin folder cannot replace a bundled package), or the `id` of the default export differs from the manifest `id`. Sub-folders that start with `.` are skipped.

#### FR-208 zod version check
- AC-208.1 IF the `zod` that a plugin resolves has another major version than the `zod` of `core-api` THEN THE start SHALL stop and name the plugin and both versions.

#### FR-209 Start checks (fail closed)
- AC-209.1 THE start SHALL stop with a message for each of: an unknown module ID in `modules`, a missing config block of a selected module whose schema has required keys, a plugin with another `coreApi` major version (a module is checked before its code is imported), a module that does not list the current `mode`, a module that is not in `modules.allowed` (when set), a `web` block without the `web-ui` module, a `web.auth` value without its plugin (the message names the package), more than one agent module or tracker setup, a `codeHosts[].type` that no module has, a module in `modules.tracker` without an `IssueTracker` adapter, a module in `modules.agent` without an `AgentRunner` adapter, a missing `user.name` in the mode `local`.
- AC-209.2 THE start of `serve` SHALL run `check()` of every selected module, and IF one fails THEN THE start SHALL stop, except in setup mode (AC-815.1). THE command `doctor` SHALL run the same checks, print each result and exit with code 1 WHEN one fails. `run-once` and the other commands SHALL NOT run `check()`.

#### FR-210 Registry
- AC-210.1 THE registry SHALL be built once at start, in a fixed order (distribution packages by package name, then the packages of `plugins.dir` by package name), and SHALL NOT change while the process runs.
- AC-210.2 THE lookup of a prompt, role or skill SHALL return the first match of: the override folder (`prompts.overrideDir`, `skills.overrideDir`), then a plugin that lists the item in `replaces`, then the pack. In the prompt override folder, `.md` files are read in folders of any depth. In override folders, links are followed and folders that start with `.` are skipped.
- AC-210.3 THE start SHALL stop when: two items have the same ID and none of them is in `replaces`, two plugins replace the same item, an item in `replaces` does not exist in the pack, a replacing prompt (of a plugin, or a file in `prompts.overrideDir`) has another `outputSchema` than the original, or a manifest names a prompt, role or skill that the plugin does not contain. A replacing prompt whose header is not valid YAML gives an error that names the YAML problem and the file.
- AC-210.54 IF `prompts.overrideDir`, `skills.overrideDir` or a key `overrideDir` of a module block names a path that is not an existing folder THEN THE start SHALL stop with exit code 2 and a config error that names the key, the folder and the source of the value (D-174). A link to a folder counts as a folder. The two core keys are checked as part of step 7 of AC-202.4, before the registry reads the folders, and the keys of module blocks after step 9. (Test: TC-297.)

#### FR-211 `plugin add`
- AC-211.1 `railhand plugin add <tarball | name@version>` SHALL unpack the package into `<plugins.dir>/<name>/`. WHERE the package has `npm-shrinkwrap.json` and does not bring its runtime dependencies (AC-211.7) THE command SHALL copy that file to `package-lock.json` and run `npm ci --omit=dev --ignore-scripts` there. The copy is needed because npm 12 does not read `npm-shrinkwrap.json`. The folder of `@scope/name` is `scope-name`. WHEN the folder exists, or the package has no valid `name` or no `railhand` manifest, THE command SHALL stop with exit code 2 and write nothing. A failed `npm pack` or `npm ci` gives exit code 1.
- AC-211.2 IF a runtime dependency of the package, direct or indirect, is not in the package and the package has no `npm-shrinkwrap.json` THEN THE command SHALL stop with exit code 2 and write nothing. THE message SHALL name the dependency.
- AC-211.3 IF the unpacked package has a symbolic link, a hard link or a special file (for example a pipe) THEN THE command SHALL stop with exit code 2 and write nothing. The command checks the unpacked folder with `lstat`, not the program `tar`. (Test: `core-engine/test/plugins/add-safety.test.ts`.)
- AC-211.4 WHEN a step after the copy fails (`npm ci`, the peer links or another error) THE command SHALL remove the half made folder in `plugins.dir`. (Test: `core-engine/test/plugins/add-safety.test.ts`.)
- AC-211.5 THE argument of `plugin add` MAY start with `~` (AC-806.5). THE command SHALL run `tar` in the folder of the archive and give it the archive as `./<name>`, because a GNU `tar`, for example the one of Git for Windows, reads the `C:` of a path as a host name. Windows has its own `tar` only from Windows 10 version 1803 and Windows Server 2019, so the command SHALL NOT need that one.
- AC-211.6 IF `tar` is missing or fails THEN THE command SHALL print a warning that the package cannot be unpacked and that the plugin is not installed, write nothing in `plugins.dir` and exit with code 1. THE process SHALL NOT end with an unhandled error. No other command of the product needs `tar`: the cleanup writes its archives itself (FR-816).
- AC-211.7 WHERE the package brings every runtime dependency in its `node_modules` folders (`bundleDependencies`) THE command SHALL install it without `npm ci`, so it needs no registry and no lock file.
- AC-211.8 WHERE the source is not a tarball file THE command SHALL run `npm pack` in its temporary folder, which it makes a project of its own, so the `.npmrc` of the current project is not read (D-174). The `.npmrc` of the user and the `NPM_CONFIG_*` variables apply. A relative path in the source, for example `./x`, `file:x`, `a/b/c` or one of them after `name@`, SHALL be read from the current folder.
- AC-211.9 WHEN `npm pack` or `npm ci` fails THE message SHALL give the reason that `npm` gives, and the exit code WHEN `npm` gives no text.
- AC-211.10 THE command SHALL make the plugin, with `npm ci` and the peer links, in a new folder of `plugins.dir` whose name starts with `.add-`, and SHALL rename that folder to the target name only WHEN all steps passed (D-174). WHEN a step fails THE command SHALL remove that folder. A process that is stopped can leave it, and the start skips it (AC-207.4). This folder is the folder of `npm ci` of AC-211.1.
- AC-211.11 WHILE the system is Windows and another program holds a file THE rename of AC-211.10 SHALL be tried again as in AC-806.1. WHEN the rename still fails THE command SHALL say so, remove the new folder and exit with code 1, and WHEN the target folder exists then, with exit code 2.

Additional rules (D-36, NFR-05):
- After the unpack (and after `npm ci`) `plugin add` links the host copies of `zod` and `@railhand/core-api` into `<plugin>/node_modules` (a symlink of type `dir`, a junction on Windows). On Windows the link SHALL be a junction, not a symbolic link, because a symbolic link needs Developer Mode or an elevated terminal. The plugin loader does the same at load for each module in `plugins.dir` that has no copy. An existing folder or link is never replaced (a broken link is replaced). A plugin that brings its own `zod` through its shrinkwrap keeps it, and FR-208 applies.
- Time limits: `npm pack` 5 minutes, `tar` 2 minutes, `npm ci` 10 minutes. The limits of the `git` calls are in AC-805.7.

#### FR-212 `doctor` and `plugin list`
- AC-212.1 `railhand plugin list` SHALL print each plugin with version, SHA-256 of its package folder without `node_modules` and `.git` (computed only when it is printed), contributions, replacements, and each file of the override folders.
- AC-212.2 `railhand doctor` SHALL print the same, the `zod` version of each plugin, the result of each `check()`, and the versions of `git` and `gitleaks`, and SHALL exit with code 1 WHEN `git` or `gitleaks` is missing or fails, `gitleaks` is older than 8.19, a module check or a start check fails, or the local model probe fails (AC-219.3). The web page problem of AC-212.3 gives exit code 1 too. `doctor` does not run the start checks of prompts, skills and effort (FR-603 to FR-605), so it can pass while `serve` stops. It SHALL also print the line `Notifiers: <IDs>` with the notifiers that are on, `console` first and then the ones of `modules.notifiers` and the ones that the tracker adds (`markdown-attention`, `jira-mention`). WHEN no notifier except `console` is on, it SHALL print a `warning:` line that says nobody is told about a question, a spec to review or a blocked story, and the exit code SHALL stay as it is. Each tool call SHALL have a time limit of 10 seconds. WHEN a tool fails for another reason than a missing program, the line SHALL give the reason. A `SIGINT` or `SIGTERM` SHALL stop the tool calls and the `exec` and `http` calls of the module checks (AC-801.2).
- AC-212.3 WHEN `web.auth` names a login method, its module started and made no `AuthProvider` with that ID, THE command `doctor` SHALL print the line `Web page problem: web.auth is "<auth>", but the config has no block "<key>", so serve starts without the web page. Add the block or change web.auth` and SHALL exit with code 1. WHEN the module has all its blocks THE line SHALL say that the module of the login method does not offer it. A plugin that is not installed stays a start problem (AC-209.1) and a module that did not start stays a failed check, so no second line comes for them. This is not a start check: `serve` still starts without the web page and `run-once` needs no web page (D-130).
- AC-212.4 WHEN the agent module of `modules.agent` started, THE command `doctor` SHALL print the line `Roles (model, effort):` and one line `  <role id>: model <model>, effort <effort>` for each role, with the values that a run passes to the agent module (AC-604.4, AC-604.5). `default` SHALL stand for no value. A local role (AC-219.5) SHALL show the served model of AC-219.2, or `unknown` when the server did not answer or serves none of its models. The lines SHALL NOT change the exit code.

#### FR-213 Identities: git author and tracker account
- AC-213.1 THE keys `user.name` and `user.email` SHALL be the author and the committer of every commit that the orchestrator makes (`git -c user.name=... -c user.email=...`). THE orchestrator SHALL NOT use `user.email` to find an account in a tracker. WHEN one of the two keys is missing THE orchestrator SHALL leave the identity to git (the global git config of the machine).
- AC-213.2 THE tracker account of the configured person SHALL come from the tracker module with `IssueTracker.currentUser` (core-api), and for `atlassian` from `atlassian.userEmail`, else from the user of the credentials (AC-1810.3). A tracker without `currentUser` has no such account.
- AC-213.3 EVERY key of AC-213.1 and AC-213.2 SHALL be settable with an environment variable of AC-204.1, for example `RAILHAND__USER__EMAIL` and `RAILHAND__ATLASSIAN__USER_EMAIL`, so a value can come from a secret and stay out of the config file. The two values SHALL be independent: one of them SHALL NOT be copied into the other.
- AC-213.4 THE command `doctor` SHALL print the line `Git author: user.name and user.email of the config` when both keys are set, else the line `Git author: the git config of this machine` when `git config user.name` and `git config user.email` both give a value. WHEN neither the config nor git has a full identity THE command SHALL print a `warning:` line that names the keys and says that the first commit fails with `Author identity unknown`, and the exit code SHALL stay as it is. The line SHALL NOT print the name or the e-mail.

#### FR-214 Module settings host (M5.1)
The core side of the page "Settings" (D-64 to D-80). The contract is in [core-api](../core-api.md) section 3.11. The host has no state between calls (D-77).
- AC-214.1 WHEN `serve` builds the web page (AC-813.2) THE core SHALL collect the `settings` of every live module. It SHALL stop the start with exit code 2 and an error that names the module WHEN a section ID does not match `^<module id>\.[a-z0-9][a-z0-9-]{0,62}$`, two sections have the same ID, two actions of one section have the same ID, or a pattern of `configPaths` does not start with a key of `configKeys` of the module, or starts with a key of `SHARED_CORE_KEYS`. It stops the start in the same way WHEN a section has no `configPaths`, or a pattern has an empty segment. A module without `settings` adds no section. Without a web page no section is collected, so the orchestrator works the same without `web-ui` and without settings.
- AC-214.2 `list` SHALL return the ID, the module ID, the title, the description, the actions and `changesEffect` of each section, sorted by ID, and SHALL NOT call a provider. WHEN no module has settings THE list SHALL be empty.
- AC-214.3 `open`, `run` and `generate` SHALL call the provider with a time limit of 25 s (with the `Clock`, D-21) and an `AbortSignal` that is aborted at the limit and when the process stops. The limit is shorter than the 30 s request limit of the web server (AC-1701.2). The limit SHALL give `provider-timeout`. A thrown error SHALL give `provider-failed` with the message of the error, masked and cut to 300 characters. Only this call fails, and the other sections work.
- AC-214.4 THE core SHALL check each view with `parseSettingsView` and the action IDs that the section declares, SHALL check that `sectionId` is the ID of the called section, and SHALL check that the JSON of the view has at most 256 KB. A failed check SHALL give `invalid-view` with the first 5 issues in the message.
- AC-214.5 THE core SHALL answer an unknown section with `unknown-section` and an action ID that the section does not declare with `unknown-action`, and SHALL NOT call the provider then. A draft that does not pass `SettingsDraftSchema` or whose JSON is over 64 KB SHALL give `invalid-draft`.
- AC-214.6 THE `SettingsInput` SHALL hold a copy of the blocks of `configKeys` of the module only (D-34) and `sourceOf`. `sourceOf` SHALL look at the path and then at each parent path (`lookupSource` of `src/config/merge.ts`) and SHALL give `env` with the variable name for the source `env:<NAME>`, `file` with the path for the target file of AC-215.5, `preset` with the path for another file of the `extends` chain, `argument`, and `default` when the path has no source. WHEN the path and its parents have no source, `sourceOf` SHALL use the first source of a key below the path, because a map has no source of its own.
- AC-214.7 EVERY text of a view, a message and a result SHALL be masked with the masker of FR-804 before it leaves the core. A provider never gets a secret, because the config holds only the names of variables (FR-203).
- AC-214.8 THE core SHALL write one audit event to the process log (`logs/process.jsonl`, `tool: settings`) for each `run`, `generate` and `save`, with the user, the section, the action, the result, the target file and the changed paths. The event SHALL NOT hold a value of the draft or of a change.
- AC-214.9 `open`, `run`, `generate` and `save` SHALL read the target file again at the start of each call and SHALL load the config again with `recheck` and the text of the file (D-84), so the provider and the check see the file as it is now, also after a `save` or after a person edited the file. WHEN the file does not exist THE call SHALL use the config of the start. WHEN the file is not valid now THE call SHALL give `config-invalid` with the first error line, masked, and SHALL NOT call the provider. The config of the running process SHALL NOT change (AC-215.8).

#### FR-215 Generate (M5.1)
- AC-215.1 `generate` SHALL call `changes` of the provider with the draft. WHEN a path of a change matches no pattern of `configPaths` (the same number of segments, `*` matches one segment, the other segments are equal) THE result SHALL be `ok: false` with the error `foreign-key` that names the path, and SHALL have no block, also not for the other changes (D-79).
- AC-215.2 WHEN a message of `changes` has the level `error` THE result SHALL be `ok: false` with all messages and no block.
- AC-215.3 THE core SHALL apply the changes to the text of the target file in memory (`yaml` `parseDocument`, then `setIn` for a change with a value and `deleteIn` for one without, on an empty text when the file does not exist). Then it SHALL load the config again with `loadConfig` and this text in place of the file, with the same arguments, environment, presets and module schemas as the start (D-78). Each config error SHALL give a message with the level `error` in the form of `formatConfigError`, and the result SHALL be `ok: false` with the error `config-invalid` and no block. WHEN the file text is not valid YAML, or a path goes through a list or a YAML alias, THE result SHALL be `config-invalid` with that reason and no block.
- AC-215.4 FOR each change with a value THE result SHALL have a block with `action: replace` and the YAML that goes at the placement, written with `yaml` `stringify` (2 spaces for each level, no line width limit). It starts with a key and has the indent that this key has, or gets, in the target file: for `replace` the key of the replaced lines, for `add-under` the first missing key below the parent, for `add-top-level` and `new-file` the top-level key (D-174). A change without a value SHALL give a block with `action: remove` and an empty `yaml` WHEN the target file or a preset file has the path, and no block otherwise.
- AC-215.5 THE target file SHALL be the first file of `configFiles`, which is the file that `--config`, `RAILHAND_CONFIG` or `~/.railhand/config.yaml` names (AC-201.1). WHEN that file does not exist THE target SHALL be that path with `exists: false`, and the first block SHALL have the placement `new-file`. A later block has its placement in the file that the blocks before it make. `otherFiles` SHALL list the other files of the `extends` chain.
- AC-215.6 THE placement SHALL come from the target file: `replace` with the first and the last line of the block when the path exists, else `add-under` with the deepest parent path that exists and its line, else `add-top-level`. Line numbers start at 1. THE `instruction` SHALL say what to do in plain words, with the texts of section 3.5. For `add-under` it SHALL say "Do not add a second top-level `<top key>:` key". `add-under` is used only WHEN the parent is a map with its keys on lines of their own, or a key with nothing after it. Else, for example for a map in braces or `null`, THE placement SHALL be `replace` of that parent with its whole new value, also for a removal (`action: replace`), and the instruction SHALL name the parent. Each block SHALL count on the blocks before it, and the instruction of each block after the first SHALL start with "First follow the blocks above."
- AC-215.7 THE warnings of a block SHALL name each environment variable that is the source of the path or of a key below it, with the text "The variable <NAME> sets a value here. A change in the file does not change this value while the variable is set", and each file of `otherFiles` whose YAML has the path or a key below it, with the text "The preset <file> also sets this block. The main file wins key by key, so a key that you remove here still comes from the preset". A warning names a variable and never prints its value.
- AC-215.8 `generate` SHALL NOT write a file, SHALL NOT change the config of the running process, and the core SHALL make no external call. Only the provider may read an external system, as its `changesEffect` says. `note` SHALL be "Restart railhand to use the change."
- AC-215.9 `open`, `run` and `generate` SHALL give the `target` of AC-215.5 with the `save` field of AC-216.1.
- AC-215.54 BEFORE `generate` gives the blocks THE core SHALL follow each of them on the text of the target file and check that the result is valid YAML with the same values as the edited document of AC-215.3, where an empty map and no value count as the same (D-174). WHEN this check fails, or a replaced parent of AC-215.6 holds a text that the masking would change, THE result SHALL be `config-invalid` with a message that says to change the config file by hand, and no block.

#### FR-216 Save (M5.1, task T-51)
- AC-216.1 `save` SHALL be available only WHILE the mode is `local`, the target file exists, it is a regular file and not a link (`lstat`), the process may write it (`fs.access` with `W_OK`), and no changed path or key below it has the source `env` (D-70). Otherwise `target.save` SHALL be `available: false` with the reason of section 3.5, and a call of `save` SHALL give `save-unavailable` and write nothing. The `target` of `open` and `run` checks the first four conditions, because the changed paths are not known yet. The `target` of `generate` and the call of `save` also check the changed paths.
- AC-216.2 `open` SHALL give `target.fileHash`, the SHA-256 of the bytes of the target file. `save` SHALL read the file again right before the write, and WHEN its hash differs from the given `fileHash` it SHALL give `conflict` and write nothing.
- AC-216.3 `save` SHALL run the steps of FR-215 with the draft and SHALL write only WHEN they pass. The new text SHALL be `toString()` of the edited document of AC-215.3, so comments and keys outside the changed blocks stay. A comment inside a replaced block may be lost, and the page says so.
- AC-216.4 THE write SHALL use `writeFileAtomic` (FR-806) with the file mode of the old file. WHEN the write fails THE result SHALL be `write-failed`, and the old file SHALL stay unchanged.
- AC-216.5 A good result SHALL have `note` "Saved to <file>. Restart railhand to use it.". No text of the result SHALL say that the change is applied or active.

#### FR-217 Config block `localModel` (M7, task T-54)
- AC-217.1 THE core schema SHALL have the optional strict block `localModel` of section 3.1. WHEN the block is missing, THE orchestrator SHALL make no probe, print no new `doctor` line, and run as before.
- AC-217.2 THE schema SHALL refuse each of these:
  - a `provider` other than the three
  - a `baseUrl` that is not `http` or `https`, or that has a user name, a password, a query or a fragment
  - a missing `baseUrl` WHEN `provider` is not `splash`
  - an `apiKeyEnv` that does not match `^[A-Z][A-Z0-9_]*$`
  - a `contextWindow` or `maxOutputTokens` that is not a positive integer
  - an `inputModalities` list that is empty, has no `text`, or has a value other than `text` and `image`

  The error SHALL name the key and its source (`file` with the path of the config file, `env:<NAME>`, or `default`), and SHALL NOT print the value (FR-203).
- AC-217.3 WHILE the mode is `github-actions`, THE start SHALL stop at step 4 (AC-202.4) with exit code 2 and the text "localModel is not allowed in mode github-actions. A GitHub runner has no local model server. Remove the block or use mode local or service".
- AC-217.4 EVERY key SHALL be settable with `RAILHAND__LOCAL_MODEL__<KEY>` (FR-204), for example `RAILHAND__LOCAL_MODEL__BASE_URL`.
- AC-217.5 THE loader SHALL remove a trailing `/` from `baseUrl`. `baseUrl` MAY have a path prefix, for example `http://127.0.0.1:8000/proxy`. A `baseUrl` whose path ends with `/v1` SHALL give the error "Write localModel.baseUrl without /v1". THE probe SHALL add `/health`, `/v1/models` and `/status` directly to this normalized `baseUrl`, for example `http://127.0.0.1:8000/proxy/v1/models`. The agent modules add `/v1` in the same way (AC-1309.1, AC-1312.1).
- AC-217.6 `localModel.roles` SHALL be an optional non-empty list of role IDs (D-101). An empty list `[]` or an empty string entry SHALL be refused by the schema. WHEN `localModel.roles` is omitted, every role uses the local model (D-93).

#### FR-218 Probe and model discovery (M7, task T-54)
- AC-218.1 WHEN `localModel` is set, THE engine SHALL probe the server at most once per process:
  - `serve`, `run-once` and `doctor`: in step 4 of the start order below
  - `check`, `start <key>`, `resume`, `cancel` and `knowledge refresh`: before the command acts, when it runs in its own process (AC-218.9)
  - `best-practices update`: never. It is refused WHEN the role `architect` is local (AC-608.5), and else it runs only cloud agents
  - `serve --setup`, `config`, `plugin`, `cleanup`, module commands, `run-once --list-due` and `run-once --dry-run`: never, because they start no agent run (`--dry-run` only prints the planned actions, AC-301.3)

  THE start of `serve`, `run-once` and `doctor` SHALL follow this order:
  1. The core schema check (step 4 of AC-202.4, with AC-217.3).
  2. The module load and `create`.
  3. The module `check()` (`serve` and `doctor` only).
  4. The HTTP probe of the local server (this FR).
  5. The `localModelApis` check (AC-219.1) and the model of each role (AC-219.2).
  6. Build the orchestrator.
  7. The first tick.

  `doctor` stops after step 5. `run-once --list-due` and `run-once --dry-run` skip steps 4 and 5.
- AC-218.2 THE probe SHALL send only `GET` requests: `<baseUrl>/health`, then `<baseUrl>/v1/models`, then `<baseUrl>/status` for `splash` only.
  - Each request has a time limit of 5000 ms and no retry. At most 3 requests per probe.
  - WHEN `apiKeyEnv` is set, each request has the headers `Authorization: Bearer <key>` and `x-api-key: <key>`. Otherwise it has no auth header.
  - THE probe SHALL NOT send a model request.
  - THE probe SHALL NOT follow a redirect. A redirect answer counts as "other status" of section 3.6.
- AC-218.3 EACH failure of `GET /health` or `GET /v1/models` in section 3.6 SHALL give an `OrchError` of kind `permanent` with system `local-model` and the text of that table. `serve` and `run-once` SHALL print it, exit with code 2 and run no tick. A failure of `GET /status` is never an error (AC-218.4).
- AC-218.4 FOR `splash`, the probe SHALL check that `data[0].owned_by` is `splash` and that `data[0].context_length` is an integer over 0. It SHALL set:
  - `servedModels` by AC-218.8, and `defaultModel` to `data[0].id`
  - `contextWindow` to the config value, else `data[0].context_length`
  - `inputModalities` to the config value, else `data[0].input_modalities` with only `text` and `image` kept (default `[text]`)
  - `laterSystem` to the config value, else the rule of Splash 1.8.0: true only WHEN every value of `/status` `chat_template.later_system` is `native` or `patched`. A map gives its values, so an empty map gives true. Any other value is one value, so `unsupported`, an empty text, a number, `null` and a missing value give false.

  `GET /status` SHALL be best effort. ANY failure of it (no answer in 5000 ms, a refused connection, a 4xx or 5xx status, an answer that is not JSON, or no `chat_template.later_system`) SHALL give `laterSystem: false` and no error, because `GET /health` and `GET /v1/models` have already checked that the server answers and accepts the key.
- AC-218.5 FOR `openai-compatible` and `anthropic-compatible`, a 404 on `/health` SHALL let the probe continue. THE probe SHALL set:
  - `servedModels` by AC-218.8
  - `defaultModel` to `localModel.model` WHEN it is set, else the only ID WHEN the server serves exactly one model. WHEN the server serves more than one model and `localModel.model` is not set, THE start SHALL stop with "Set localModel.model. The server at <baseUrl> serves <n> models: <IDs>". So the probe always gives a `defaultModel` for `contextWindow` and `doctor`.
  - `contextWindow` to the config value, else the `context_length` of the entry of `defaultModel` when it is an integer over 0. Otherwise THE start SHALL stop with "Set localModel.contextWindow. The server at <baseUrl> does not report the context size of <model>"
  - `inputModalities` to `[text]` and `laterSystem` to false, unless the config sets them
- AC-218.6 WHEN `apiKeyEnv` is set and the variable is missing or empty, THE probe SHALL stop with "The variable <NAME> of localModel.apiKeyEnv is empty" and send no request.
- AC-218.7 NO message, log line or `doctor` line SHALL hold the value of the key.
- AC-218.8 THE probe SHALL read the answer of `GET /v1/models` this way:
  - EVERY item of `data` SHALL be an object with a non-empty text `id`. Otherwise the probe SHALL stop with the text "cannot read" of section 3.6.
  - `servedModels` SHALL be the IDs in the order of `data`, each ID once. A repeated ID is dropped.
  - WHEN `localModel.model` is set and is not in `servedModels`, THE probe SHALL stop with the text of AC-219.2 for the key `localModel.model`, for every provider.
- AC-218.9 THE commands `check`, `start`, `resume`, `cancel` and `knowledge refresh` SHALL probe the server before they act, when they take the lock and run in their own process. Each of them runs a tick or the knowledge step, and a tick starts the units of all stories that are due, so the command can start an agent run. A failed probe SHALL give the exit code 2 and the text of AC-218.3, and the command SHALL run no tick. WHEN another process holds the lock, the command only saves a request file and sends no request to the server (AC-802.3). THE commands `review`, `knowledge clear`, `knowledge show`, `lead status`, `best-practices status`, `cleanup` and `health` SHALL NOT probe, because they start no agent run. THE command `start <file>` only copies the story file to the inbox and runs no tick, so it SHALL NOT probe. `start <key>` SHALL probe.

#### FR-219 Start checks and `doctor` with a local model (M7, task T-54)
- AC-219.1 THE start SHALL stop with exit code 2 WHEN no entry of `localModelApis` of the agent module is in `LOCAL_MODEL_APIS[provider]`. The text SHALL be "The agent module <id> cannot use a local model of provider <provider>. Use claude-code (splash, anthropic-compatible) or pi (splash, openai-compatible), or remove localModel".
- AC-219.2 FOR each role of the registry, THE model SHALL be the first value in this list that is not empty and is not the word `default`:
  1. `roles.<id>.model` of the config
  2. `model` of the role file `roles/<id>.md`
  3. `agent.model`
  4. `localModel.model`
  5. `defaultModel` of the probe

  Items 1 to 3 are the order of AC-604.4. Unlike AC-604.4, the word `default` does not stop the search, because a run with a local model always needs a model name. The list always gives a model, because the probe always gives a `defaultModel` (AC-218.4, AC-218.5). A model that is not in `servedModels` SHALL stop the start with exit code 2 and "The model <m> of <key> is not served at <baseUrl>. Served: <IDs>". `<key>` is the source of the value: `roles.<id>.model`, `roles/<id>.md`, `agent.model` or `localModel.model`.
- AC-219.3 `doctor` SHALL print one of these lines:
  - `Local model: <provider> at <baseUrl>, model <default model>, <contextWindow> context tokens, input <modalities>` WHEN the probe passes
  - `error: local model: <text>`, with exit code 1, WHEN the probe fails

  WHEN the scheme is `http` and the host is not `127.0.0.1`, `localhost` or `::1`, it SHALL also print `warning: localModel.baseUrl uses http to another computer. The key and the code go over the network without TLS` and keep the exit code. Without the block it SHALL print none of these lines.
- AC-219.4 THE texts of FR-218 and FR-219 SHALL use these formats:
  - `<IDs>`: the served model IDs in the order of `servedModels`, separated by `, `. WHEN there are more than 20 IDs, the list SHALL show the first 20 and end with ` (+<n> more)`, where `<n>` is the number of IDs that are not shown. For example, 25 IDs give 20 IDs and ` (+5 more)`.
  - `<modalities>`: the values separated by `, `, for example `text, image`.
- AC-219.5 WHEN `localModel.roles` is set (D-101), THE start check SHALL reject any role ID not in the registry (`Unknown role <id> in localModel.roles. Known roles: <list>`), SHALL check served models of AC-219.2 only for roles listed in `localModel.roles`, and SHALL skip `agent.model` when resolving local role models so `agent.model` serves as the cloud default. `doctor` SHALL append `, roles <list>` to the `Local model:` line.

## 3. Design

### 3.1 Core config keys

| Key | Type and default |
|---|---|
| `mode` | `local` \| `github-actions` \| `service`, default `local` |
| `killSwitch` | boolean, `false` |
| `plugins.dir` | path, `~/.railhand/plugins` |
| `modules.tracker` | module ID of a tracker setup, `markdown` |
| `modules.agent` | module ID, `claude-code` |
| `modules.bestPractices` | ID of a best practices provider, or `none`, `library` |
| `modules.coverage` | list of module IDs, `[coverage-jacoco]` |
| `modules.notifiers` | list, `[]` (`console` is always on. The tracker adds its own: `markdown-attention` for `markdown`, `jira-mention` for `atlassian`) |
| `modules.extensions` | list of content packs and modules with roles, skills or review checks, `[]` |
| `modules.allowed` | optional list |
| `user.name`, `user.githubLogin`, `user.email` | strings, `user.name` required in local mode. `user.name` and `user.email` are the name and the e-mail of the git author (FR-213). `user.email` is never a tracker account |
| `codeHosts[]` | `id`, `type` (a code host module ID), `apiUrl`, `orgs[]` (default `[]`, with names the `github` host reads URLs of these owners only, D-168), `botReviewer` (`copilot` \| `none`, default `none`), `reviewers[]` and `reviewerTeams[]` (empty: GitHub uses CODEOWNERS), `auth` (`tokenEnv`, or `appIdEnv` + `privateKeyEnv` + optional `installationId`) (D-25) |
| `repositories.roots`, `repositories.pullDefaultBranch`, `repositories.catalog`, `repositories.cacheMaxMb` | `[]` (the first entry holds the `railhand-checkouts/` clone root, AC-803.7), `true`, `{}` (name to `host:owner/name`), 5000 |
| `agent.maxTurns`, `agent.maxCostUsd`, `agent.timeoutMinutes`, `agent.stallMinutes` | 80, 10, 90, 10 |
| `agent.model`, `agent.effort` | `""`, `""`. The model and the effort of every role that has none of its own (AC-604.4, AC-604.5). The word `default` or an empty text passes nothing |
| `agent.buildCredentials` | list of environment variable names (or Gradle property names `ORG_GRADLE_PROJECT_<name>` in any case, AC-203.1), `[]`. The agent runs, the gates and the profile commands of the knowledge step get these variables (D-38) |
| `agent.loadUserSettings` | `false`. Agent runs load the settings, plugins, skills and MCP servers of the user (AC-606.15, D-143). A review request stays isolated (AC-606.16) |
| `prompts.pack`, `prompts.overrideDir`, `skills.overrideDir` | `@railhand/prompts`, optional, optional |
| `roles.<role id>.model`, `roles.<role id>.effort`, `roles.<role id>.skills` | `""`, `""`, `[]`. Role IDs come from the registry. An empty `model` or `effort` asks the next level, the word `default` passes nothing and stops the search (AC-604.4, AC-604.5) |
| `review.minSeverity`, `review.maxComments` | `MEDIUM`, 20 |
| `workDir` | `~/.railhand/work` |
| `knowledge.ttl`, `knowledge.maxFileKb`, `knowledge.knownFiles` | `7d`, 40, optional path to an extra YAML file |
| `bestPractices.maxAge`, `bestPractices.maxTechnologies` | `90d`, 6 |
| `notify.reminderWorkingDays`, `notify.console.terminalSignals` | 2, `true` |
| `gates.newCodeCoverage`, `gates.maxCrap`, `gates.maxDiffLines` | 90, 8, 1000 |
| `gates.spec.bugIssueTypes`, `gates.spec.sections`, `gates.spec.vagueWords` | `[Bug]`, the defaults of FR-402 |
| `ci.waitMinutes` | 30 |
| `limits.maxFixRounds`, `limits.maxRefinementRounds`, `limits.maxParallelParts`, `limits.maxParallelRuns`, `limits.maxRestarts`, `limits.maxStoryCostUsd` | 3, 5, 1, 1, 3, 50 |
| `teamLead.*` | see [team-lead](../../packages/core-engine/team-lead.md) |
| `logs.retentionDays` | 90 |
| `cleanup.enabled`, `cleanup.afterDays` | `true`, 0. Automatic cleanup of finished stories, and the days after `DONE` or `CANCELLED` (FR-816) |
| `extraContext` | string, `""`, added to every prompt |
| `localModel` | optional block (M7, FR-217). Without it, no local model is used |
| `localModel.provider` | `splash` \| `openai-compatible` \| `anthropic-compatible`, required in the block |
| `localModel.baseUrl` | URL, with an optional path prefix, that does not end with `/v1` (AC-217.5). Default `http://127.0.0.1:8000` for `splash`, required for the others |
| `localModel.model` | optional text. The model of every role that has none of its own (AC-219.2). Required for `openai-compatible` and `anthropic-compatible` WHEN the server serves more than one model (AC-218.5) |
| `localModel.apiKeyEnv` | optional variable name. The variable holds the key of the server |
| `localModel.contextWindow` | optional positive integer. Without it, the probe reads the value from the server |
| `localModel.maxOutputTokens` | positive integer, 32768 |
| `localModel.inputModalities` | optional list of `text` and `image` |
| `localModel.laterSystem` | optional boolean. Without it, the probe reads the value from `/status` (`splash`) or uses false |
| `localModel.roles` | optional non-empty list of role IDs (D-101). When omitted, every role uses the local model |

Durations are strings `<integer>m`, `<integer>h` or `<integer>d`.

The kill switch can also be set at run time through the control API. That value is saved in `<workDir>/kill-switch.json` and read at start and at the beginning of each tick. `killSwitch: true` in the config always wins, so the saved value cannot turn it off (D-40). A missing file changes nothing. At the start the value of the config is used. A file that a person deletes while the process runs does not turn the switch off before a restart. A file that cannot be read or understood (broken JSON, a `schemaVersion` other than 1, a wrong shape) turns the kill switch ON, because a safety stop must fail closed. Setting it off through the control API writes a good file again (D-53).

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
| `src/plugins/registry.ts`, `src/plugins/override-dirs.ts` | FR-210 |
| `src/plugins/start-checks.ts` | FR-209 |
| `src/plugins/add.ts`, `src/plugins/bundled.ts`, `src/plugins/npm-spec.ts` | FR-211 |
| `src/commands/doctor.ts`, `src/commands/plugin-list.ts`, `src/commands/config.ts` | FR-206, FR-212 |
| `src/local-model/config.ts` | new (T-54). The zod block of FR-217 |
| `src/local-model/probe.ts` | new (T-54). FR-218 and section 3.6 |
| `src/local-model/resolve.ts` | new (T-54). AC-219.2 |
| `src/local-model/checks.ts` | new (T-54). AC-219.1 and the `doctor` lines of AC-219.3 |
| `src/local-model/start.ts` | new (T-54). Steps 4 and 5 of AC-218.1 |
| `src/config/core-schema.ts`, `src/commands/doctor.ts` | added lines (T-54). The block and the `doctor` lines |
| `src/cli/runtime.ts`, `src/cli/run-commands.ts`, `src/cli/read-commands.ts` | added lines (T-54). The probe at the start in the order of AC-218.1, no probe for `run-once --list-due` and `run-once --dry-run`, and the probe of `doctor` |
| `src/prompts/roles.ts` | added lines (T-54). `roleModelChain(role, override, defaults)` gives the values of items 1 to 3 of AC-219.2 with their source keys, in the order of `resolveRole`. `resolveRole` stays as it is and is not written again |
| `docs/guide/configuration.md` | added lines (T-54). The `localModel` keys (AC-2303.3) |

### 3.4 Test seams

| Unit | Signature | Test doubles |
|---|---|---|
| Config loader | `loadConfig(input: { args: string[]; env: Record<string, string>; platform: NodeJS.Platform; home: string; files: FileReader; modules: ModuleSchemas }): Result<LoadedConfig, ConfigError[]>` | In-memory file reader |
| Env mapper | `mapEnvEntries(env, schema, platform, options): { entries: { envName, path, value }[]; deferred: Record<string, string>; errors: ConfigError[] }` | none |
| Registry builder | `buildRegistry(plugins: LoadedPlugin[], config): Result<Registry, StartError[]>` | Plugin folders in temp folders (`test/plugins/helpers.ts`) |
| Start checks | `startChecks(config, registry, mode): StartError[]` | none |
| Local model probe | `probeLocalModel(config: LocalModelConfig, deps: { apiKey?: string; timeoutMs?: number; signal: AbortSignal }): Promise<LocalModelProbe>`. `LocalModelProbe` is `{ target: LocalModelTarget; servedModels: string[]; defaultModel?: string }` | Fake HTTP server of core-testkit on `127.0.0.1` |
| Role model | `resolveRoleModel(chain: readonly { value: string; key: string }[], config: LocalModelConfig, probe: LocalModelProbe): { model: string; key: string } \| { error: StartError }`. It extends the existing `resolveRole` of `src/prompts/roles.ts` and does not replace it: `chain` comes from `roleModelChain`, so the source key of the value is kept for the texts of AC-219.2 | none |
| Local model start errors | `localModelStartErrors(input: { config; probe; agentId: string; capabilities: AgentCapabilities; roles: RoleModelChain[] }): StartError[]` | none |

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
| `src/settings/registry.ts` | new (T-47) | `collectSettings(live: readonly LiveModule[]): { sections: RegisteredSection[]; errors: StartError[] }`, AC-214.1. `RegisteredSection` is `{ moduleId: string; provider: SettingsProvider; configKeys: string[] }` |
| `src/settings/paths.ts` | new (T-47) | `matchConfigPath(pattern: string, path: readonly string[]): boolean`, AC-215.1 |
| `src/settings/host.ts` | new (T-47) | `createSettingsHost(deps: SettingsHostDeps): SettingsControl`, FR-214 |
| `src/settings/generate.ts` | new (T-47) | `applyChanges(text: string, changes: readonly ConfigChange[]): { text: string; document: Document }`, `blockYaml(path: readonly string[], value: unknown): string`, AC-215.3, AC-215.4 |
| `src/settings/target.ts` | new (T-47) | `spotOf(text: string, path: readonly string[]): Spot`, `placementOf(...): SettingsPlacement`, `blockWarnings(...)`, AC-215.5 to AC-215.7 |
| `src/settings/blocks.ts` | new (D-174) | `blocksOf(context: BlockContext, changes: readonly ConfigChange[], text: string \| undefined): BlocksResult`, AC-215.4, AC-215.54 |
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
| action `remove` with a placement other than `replace` | "There is nothing to remove in <file>. The block <path> comes from a preset, see the warning." |
| `add-under` | "In <file>, add the lines below under <parent path> (line <line>). Do not add a second top-level `<top key>:` key." The YAML then starts at the level below the parent |
| each block after the first | "First follow the blocks above." and then the text of its row |
| `add-top-level` | "In <file>, add the YAML below at the top level." |
| `new-file` | "Create <file> with the YAML below." |

Reasons when Save is not available (AC-216.1): "Save works only in local mode. Copy the YAML into the config of your deployment", "The config file <file> does not exist yet", "The config file <file> is a link", "The config file <file> is not a regular file", "The process may not write <file>", "The variable <NAME> sets a value in this block".

### 3.6 Local model probe (M7)

```mermaid
flowchart LR
  CFG[config: localModel] --> PROBE[local-model/probe.ts]
  PROBE -->|GET /health, /v1/models, /status| SRV[(local server, started by the person)]
  PROBE --> RES[local-model/resolve.ts: target, model per role]
  RES --> CHK[start checks and doctor]
  RES --> UR[UnitRunner: AgentRunInput.localModel and model]
```

The probe makes the requests in the order of AC-218.2 and stops at the first failure of `GET /health` or `GET /v1/models`. `GET /status` is best effort and never stops the probe (AC-218.4). The texts of the failures:

| Request | Answer | Result |
|---|---|---|
| `GET /health` or `GET /v1/models` | no answer in 5000 ms, refused connection | "No local model server answers at <baseUrl>. Start it first." For `splash` this text follows: " For example: splash serve --model <Hugging Face repo ID>" |
| `GET /health` or `GET /v1/models` | 401 or 403 | "The local model server at <baseUrl> refused the key (HTTP <status>). Check the variable of localModel.apiKeyEnv" |
| `GET /health` | 200 | continue |
| `GET /health` | 404 | continue for `openai-compatible` and `anthropic-compatible`. Error for `splash` (row "other status") |
| `GET /health` | 503 | "The local model server at <baseUrl> is not ready (HTTP 503). Wait until it has loaded the model, then start railhand again" |
| `GET /health` or `GET /v1/models` | other status | "The local model server at <baseUrl> answered HTTP <status> for GET <path>" |
| `GET /v1/models` | not JSON, no `data` list, or an item of `data` that is not an object with a non-empty text `id` (AC-218.8) | "The local model server at <baseUrl> gave an answer to GET /v1/models that railhand cannot read" |
| `GET /v1/models` | empty `data` | "The local model server at <baseUrl> serves no model" |
| `GET /v1/models` (`splash`) | `owned_by` is not `splash`, or `context_length` is not an integer over 0 | "The server at <baseUrl> is not a Splash server. Set localModel.provider to openai-compatible or anthropic-compatible" |
| `GET /status` (`splash`) | any failure: no answer in 5000 ms, refused connection, 4xx, 5xx, not JSON, or no `chat_template.later_system` | `laterSystem: false`, no error |

Example answers of `GET /v1/models` and `GET /status` for the tests (from Splash 1.8.0, A-06):

```json
{ "data": [ { "id": "local-model-1", "owned_by": "splash", "context_length": 40960, "input_modalities": ["text", "image", "pdf"] } ] }
{ "capabilities": { "max_context_tokens": 40960 }, "input_modalities": ["text"], "chat_template": { "later_system": "native" } }
```

Example config (local mode, placeholders):

```yaml
modules: { agent: pi }
localModel:
  provider: splash               # baseUrl defaults to http://127.0.0.1:8000
  model: local-model-1           # optional, without it the first served model
  apiKeyEnv: SPLASH_API_KEY      # optional, only when the server needs a key
```

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-201 | AC-201.1 | no file, no `RAILHAND_CONFIG` | `loadConfig` | config with defaults, `mode: local` |
| TC-202 | AC-201.2 | file `limits.maxFixRounds: 4`, env `RAILHAND__LIMITS__MAX_FIX_ROUNDS=2` | load | value 2, source `env:RAILHAND__LIMITS__MAX_FIX_ROUNDS` |
| TC-203 | AC-201.3 | `workDir: ~/w/x` on `win32` with home `C:\Users\j` | load | `C:\Users\j\w\x` |
| TC-204 | AC-202.1, AC-202.3 | file with `limits.maxFixRound: 3` | load | error names `limits.maxFixRound` and the file path, exit code 2 |
| TC-205 | AC-202.2, AC-202.4 | file with a `markdown` block, module `markdown` not installed | load | the core check (step 4) passes, the full check (step 9) fails with `unknown key markdown` |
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
| TC-217 | AC-207.1, AC-207.2, AC-207.4 | a plugin folder with a valid plugin and one with a bad manifest, folders without `package.json` or `railhand`, a folder that starts with `.`, a missing dependency of the distribution, a package installed twice and a wrong provider ID | load plugins | the valid plugin is loaded, each other case stops the start with the package or the path of the bad key, the `.` folder is skipped |
| TC-218 | AC-207.3 | two plugins with `configKeys: [jira]` | build registry | error names both packages |
| TC-219 | AC-208.1 | plugin folder whose `node_modules/zod/package.json` has version 3.25.0 | load | error names the plugin, `3.25.0` and the core version |
| TC-220 | AC-209.1 | one config per start error of AC-209.1 | `startChecks` | one error per config with the expected message |
| TC-221 | AC-209.2 | module whose `check()` throws `permanent` | `serve` start and `run-once` | `serve` exits 2, `run-once` starts |
| TC-222 | AC-210.1, AC-210.2 | prompt `write-spec` in the pack, in a replacing plugin and in the override folder | lookup | the override file is used. Without it, the plugin file |
| TC-223 | AC-210.3 | the five error setups of AC-210.3 | build registry | one error each |
| TC-224 | AC-211.1, AC-211.2 | tarball with dependencies and no shrinkwrap, and one with a shrinkwrap | `plugin add` | first exits 2 and leaves no folder, second creates the folder and runs `npm ci` (fake `exec`) |
| TC-225 | AC-212.1, AC-212.2 | `gitleaks` reports version 8.18.0 | `doctor` | exit 1 and a line that names the minimum 8.19 |
| TC-226 | AC-204.2 | env `RAILHAND__PAGE=" 1234567890 "` and a flag text `true` for string keys, a number key, a boolean key, a list `[1, b]`, and a quoted `"0012"` | `mapEnvEntries` | the string keys keep the text `1234567890` and `true`, the number and boolean keys are parsed, the list is parsed as YAML, the quoted value is `0012` |
| TC-227 | AC-212.2 | `doctor` with the tracker `markdown`, with `modules.notifiers: [desktop]`, and with a tracker that adds no notifier and `notifiers: []` | `doctor` | `Notifiers: console, markdown-attention`, `Notifiers: console, desktop, markdown-attention`, and `Notifiers: console` with a `warning:` line. The exit code is the same in all three |
| TC-228 | AC-213.1 | a config with `user.name` and `user.email`, a config with only one of them, and a given `gitUser` option | `gitUserOf` | the name and the e-mail of the config, `undefined` for one key, and the option wins |
| TC-229 | AC-213.3 | env `RAILHAND__USER__EMAIL=git@yourcompany.example` and `RAILHAND__ATLASSIAN__USER_EMAIL=jane@yourcompany.example` | load | `user.email` is the git address and `atlassian.userEmail` is the Jira address, neither copied to the other |
| TC-230 | AC-213.4 | `user.name` and `user.email` set. Both unset and a git config with both values. Both unset and a git config with none, and only `user.name` set | `doctor` | `Git author: user.name and user.email of the config`. `Git author: the git config of this machine`. The warning line, no value of the identity in any line, and the same exit code in all four cases |
| TC-231 | AC-604.4, AC-604.5, AC-204.1 | `agent.effort: medium`, `agent.model: m1` and `roles.developer.effort: high` in the file, then `RAILHAND__AGENT__EFFORT=low` and `RAILHAND__ROLES__QUALITY_ENGINEER__EFFORT=default` | load | the values are in `agent` and in `roles`, and both defaults are empty when nothing is set |
| TC-232 | AC-214.1 | live test modules `example` (configKeys `[example]`) and `other`, with the sections `example.limits`, `examplex.a`, `example.Bad`, two sections `example.limits`, a section with two actions `load`, and sections with `configPaths` `[codeHosts]`, `[limits.maxFixRounds]` and `[other.x]`, and a module without `settings` | `collectSettings` | one error for each wrong section that names the module, no error for the module without `settings`, and no sections and no errors without modules |
| TC-233 | AC-214.2 | two sections `example.b` and `example.a` whose providers count their calls | `list` | `[example.a, example.b]` with titles and actions, 0 calls of the providers |
| TC-234 | AC-214.3 | a provider whose `open` never ends, one whose `run` throws `Error` with a 400 character text that holds a token of the masker, and a good section | `open`, `run` of the good section, `fixedClock.advance(25000)` | `provider-timeout` and the signal is aborted, `provider-failed` with the token masked and 300 characters, the good section answers `ok: true` |
| TC-235 | AC-214.4 | providers that give a view with `sectionId: other.x`, with `refresh: nope`, and a valid view of 300 KB | `open` | `invalid-view` each time, with at most 5 issues in the message |
| TC-236 | AC-214.5 | the section `example.limits` with the action `load` | `open` of `example.none`, `run` of `drop`, `run` of `load` with a draft of 65 KB and with a draft `{ a: { b: { c: 1 } } }` | `unknown-section`, `unknown-action`, `invalid-draft` twice, and 0 calls of the provider |
| TC-237 | AC-214.6 | a config from a main file that sets `example.max`, a preset that sets `example.min`, `RAILHAND__EXAMPLE__MAP={a: 1}`, the argument `--mode local`, and a key without a source | `sourceOf` in `open` | `file` with the main path, `preset` with the preset path, `env` with `RAILHAND__EXAMPLE__MAP` also for `[example, map, a]`, `argument`, `default`. `input.config` has only the key `example` |
| TC-238 | AC-214.7, AC-214.8 | a provider whose view label holds the value of a secret that the masker knows, and calls of `run` and `generate` with a draft value `secret-value-123` | the calls, then read `logs/process.jsonl` | the label is masked, 2 audit events with `tool: settings`, the section and the action, and no line holds `secret-value-123` |
| TC-239 | AC-215.1 | the section `example.limits` with `configPaths` `[example.limits, example.items.*.limit]`, and `changes` that give the paths `[example, limits]` with `[other, x]`, then `[example, items, a, limit]` with `[example, items, a, limit, b]`, then `[codeHosts]` | `generate` | `foreign-key` that names `other.x`, then `example.items.a.limit.b`, then `codeHosts`, and no block in all three results |
| TC-240 | AC-215.2, AC-215.3 | `changes` with an `error` message, `changes` that set `example.limits` to the text `five` where the schema wants a number, and a file that has `extends` with a preset | `generate` | the first is `ok: false` with the message, the second is `config-invalid` with a message `[step 9] example.limits...`, the preset is read by the check |
| TC-241 | AC-215.4 to AC-215.6 | the change `[jira, projects, PAY, workflow]` with `{ story: { HUMAN_REVIEW: Code Review } }`, and four target files in a temp folder: one with the block at lines 7 to 12, one with only `jira:` or `jira: {}` at line 3, one without `jira`, and no file | `generate` | the full YAML is `jira:\n  projects:\n    PAY:\n      workflow:\n        story:\n          HUMAN_REVIEW: Code Review\n`. The placements are `replace` 7 to 12 (the YAML from `workflow:` on, with the indent of the file), `add-under` `jira` line 3 for `jira:` (the YAML below `jira:` only) with the text "Do not add a second top-level `jira:` key", `replace` 3 to 3 for `jira: {}` (the full YAML), `add-top-level` and `new-file` with `exists: false` (the full YAML) |
| TC-242 | AC-215.7 | the variable `RAILHAND__JIRA__WORKFLOW__STORY={HUMAN_REVIEW: Done}` and a preset file that has `jira.workflow.subTask` | `generate` of the block `jira.workflow` | two warnings that name the variable and the preset file, and the result does not hold `HUMAN_REVIEW: Done` of the variable |
| TC-243 | AC-215.8, AC-215.9 | a target file, its bytes and its `mtime`, a fake HTTP server that counts requests | `generate`, `open` and `run` | the bytes and the `mtime` are the same, 0 requests, `note` is "Restart railhand to use the change.", `target.save.available` is true in local mode, and `open` and `run` give the same target |
| TC-244 | AC-215.4 | a change without a value for `[jira, projects, PAY, workflow]`, once with a target file that has the block and once without it in any file | `generate` | a block with `action: remove`, an empty `yaml` and the instruction "remove lines", then no block |
| TC-245 | AC-216.1 | the mode `service`, a missing file, a link to a file, a file without write permission (read-only attribute on Windows), and a draft that changes a block that `RAILHAND__JIRA__WORKFLOW__STORY` sets | `open`, then `save` | `available: false` with the reason of section 3.5 for each case, `save` gives `save-unavailable`, the file is unchanged |
| TC-246 | AC-216.2 | `open` of a local file, then a change of one byte of the file | `save` with the old `fileHash` | `conflict`, and the file has the changed byte only |
| TC-247 | AC-216.3, AC-216.5, AC-214.8 | a file with a top comment, a comment next to `limits`, a block `jira.projects.PAY.workflow` and a block `codeHosts` | `save` of a new `jira.projects.PAY.workflow` | only the block changed, both comments and `codeHosts` are the same text, the new file passes `loadConfig`, `note` is "Saved to <file>. Restart railhand to use it.", and one audit event `save` names the file and the path without a value |
| TC-248 | AC-216.4 | a file with mode 600 (on POSIX), and a `files` dependency whose `writeFileAtomic` throws | `save`, then `save` with the throwing writer | the first keeps mode 600, the second gives `write-failed` and the file has the old bytes |
| TC-249 | AC-214.9 | a config file with `example.max: 5` at the start, a provider that keeps its inputs, and the file changed to `example.max: 7` after the start | `open`, `run`, `generate` and `save` after the change, and `open` after the file was removed | the provider sees 7 in all four calls and `sourceOf` names the main file, the loaded config of the start still has 5, a removed file gives the config of the start |
| TC-250 | AC-214.9 | the file changed after the start to `example: { nope: 1 }` | `open`, `run`, `generate` and `save` | each gives `config-invalid` with a message that names `example`, and the provider has 0 calls |
| TC-251 | AC-217.1 | `localModel: { provider: splash }`, and a config without the block | `loadConfig` | `baseUrl` is `http://127.0.0.1:8000` and `maxOutputTokens` is 32768. Without the block, `localModel` is `undefined` |
| TC-252 | AC-217.2, AC-217.5 | provider `ollama`, `ftp://x`, `http://u:p@127.0.0.1:8000`, `http://127.0.0.1:8000/v1`, `http://127.0.0.1:8000?x=1`, `openai-compatible` without `baseUrl`, `apiKeyEnv: sk-abc`, `contextWindow: 0`, `maxOutputTokens: 1.5`, `inputModalities` `[]`, `[image]` and `[text, audio]`, `RAILHAND__LOCAL_MODEL__API_KEY_ENV=sk-abc`, `http://127.0.0.1:8000/proxy/v1`, and the valid values `http://127.0.0.1:8000/` and `http://127.0.0.1:8000/proxy/` | `loadConfig` | an error for each invalid case, which names the key and its source (`file` with the path, or `env:RAILHAND__LOCAL_MODEL__API_KEY_ENV`) and holds no value. Both `/v1` cases give "Write localModel.baseUrl without /v1". The valid values give `http://127.0.0.1:8000` and `http://127.0.0.1:8000/proxy` |
| TC-253 | AC-217.3 | the block in the modes `github-actions`, `service` and `local` | start | exit code 2 with the text of AC-217.3, then pass, then pass |
| TC-254 | AC-217.4 | `RAILHAND__LOCAL_MODEL__PROVIDER=splash` and `RAILHAND__LOCAL_MODEL__BASE_URL=http://127.0.0.1:9000` | `loadConfig` | both values are set, and `config show` gives the source `env:` for both |
| TC-255 | AC-217.5, AC-218.2, AC-218.4, AC-218.7, AC-218.8 | a fake server with the answers of section 3.6 below the path `/proxy`, `baseUrl` `http://127.0.0.1:<port>/proxy`, a second item `local-model-1` in `data`, `apiKeyEnv: SPLASH_API_KEY` and `SPLASH_API_KEY=test-key-1` | `probeLocalModel` | `contextWindow` 40960, `inputModalities` `[text, image]`, `laterSystem` true, `defaultModel` `local-model-1`, `servedModels` `[local-model-1]`. The server got 3 `GET` requests in the order `/proxy/health`, `/proxy/v1/models`, `/proxy/status`, each with both auth headers. No log line holds `test-key-1` |
| TC-256 | AC-218.3, AC-218.8 | a closed port, `/health` 503, `/health` 401, `/v1/models` with `{"data":[]}`, a `data` item without `id`, a `data` item with `id: ""`, `owned_by: other`, and a server that answers after 300 ms with `timeoutMs: 200` | `probeLocalModel` | the text of section 3.6 for each case, in an `OrchError` of kind `permanent` with system `local-model` |
| TC-257 | AC-218.4 | `later_system` `"native"`, `{"a":"native","b":"patched"}`, `{"a":"native","b":"unsupported"}`, `""`, and `/status` with 500, 404, 401, an answer after 300 ms with `timeoutMs: 200`, and a body that is not JSON | `probeLocalModel` | `laterSystem` true, true, false and false, then false without an error for each `/status` failure, and the probe passes |
| TC-258 | AC-218.5, AC-218.8, AC-219.4 | `openai-compatible` with `/health` 404 and one model, two models `m1` and `m2` and no `localModel.model`, the same two models and `localModel.model: m3`, no `context_length` and no `contextWindow` in the config, and the config `contextWindow: 8192` | `probeLocalModel` and start | passes with that model, then "Set localModel.model. The server at <baseUrl> serves 2 models: m1, m2", then the text of AC-219.2 for the key `localModel.model`, then the `contextWindow` text of AC-218.5, then `contextWindow` 8192 |
| TC-259 | AC-218.6 | `apiKeyEnv: SPLASH_API_KEY` and the variable is empty | `probeLocalModel` | the text of AC-218.6, and the server got 0 requests |
| TC-260 | AC-219.1, AC-111.3 | `cursor-cli` with `splash`, `claude-code` with `openai-compatible`, `pi` with `anthropic-compatible`, `claude-code` with `splash`, `pi` with `splash` | `localModelStartErrors` | the text of AC-219.1 for the first three cases, and no error for the last two |
| TC-261 | AC-219.2, AC-219.4 | served models `[local-model-1, m2]` and `localModel.model: local-model-1`. The roles have `roles.developer.model: m2`, `roles.reviewer.model: default`, `roles.tester.model: default` with `model: m2` in `roles/tester.md`, no model, and `roles.architect.model: opus`. Then 25 served models `m01` to `m25`, no `localModel.model`, `defaultModel` `m01`, and `agent.model: opus` | `roleModelChain` and `resolveRoleModel` | `m2` with key `roles.developer.model`, `local-model-1`, `m2` with key `roles/tester.md`, `local-model-1`, and an error that names `roles.architect.model` and lists `local-model-1, m2`. Then an error that names `agent.model` and lists `m01` to `m20` followed by ` (+5 more)` |
| TC-262 | AC-219.3, AC-219.4, AC-218.1, AC-218.3 | `doctor` with a good server, with a closed port, with `http://10.0.0.5:8000`, and without the block. `serve` with a closed port. `serve --setup`, `config show`, `run-once --list-due` and `run-once --dry-run` with a fake server | run the commands | `Local model: splash at http://127.0.0.1:<port>, model local-model-1, 40960 context tokens, input text, image`, then `error: local model:` and exit code 1, then the warning line, then none of these lines. `serve` exits with code 2 and runs no tick. The fake server counts 0 requests for `serve --setup`, `config show`, `run-once --list-due` and `run-once --dry-run` |
| TC-263 | AC-218.9, AC-218.3 | the commands `check`, `start TASK-0001`, `resume TASK-0001` and `cancel TASK-0001` with a fake server, then with a closed port, then `check` without the block, then `start <file>`, `review` and `lead status` with a fake server | run the commands | the server gets `GET /health`, `GET /v1/models` and `GET /status` from each of the four commands. With a closed port each of the four exits with code 2, prints the text of AC-218.3 and the tracker gets no `findStarts` call. `check` without the block sends no request and runs its tick. `start <file>`, `review` and `lead status` send 0 requests |
| TC-275 | AC-218.4 | a Splash fake server whose `/status` has `chat_template.later_system` `"native"`, `"patched"`, `"unsupported"`, `""`, no value, `{}`, `{"a":"native","b":"patched"}`, `{"a":"native","b":"unsupported"}`, `{"a":"native","b":1}`, the number `1` and `null` | `probeLocalModel` | `laterSystem` true, true, false, false, false, true, true, false, false, false and false (the rule of `_renders_later_system` in `install/launcher.py` of Splash 1.8.0) |
| TC-276 | AC-217.6, AC-219.5 | `localModel.roles: [developer]` and `[]`, unknown role `ghost`, cloud `agent.model: claude-sonnet-5.5` with local `developer` and cloud `architect`, an unserved `roles.developer.model`, and `doctor` | `loadConfig`, `localModelStartErrors`, `localModelDoctorLines` | valid list accepted, `[]` rejected, unknown role rejected with known roles, cloud role skipped and `agent.model` ignored for local role, bad local role model rejected, and `doctor` prints `, roles developer` |
| TC-277 | AC-816.1 | a config without the block `cleanup`, then `RAILHAND__CLEANUP__AFTER_DAYS=7` | load | `enabled` true and `afterDays` 0, then `afterDays` 7 |
| TC-278 | AC-201.1, AC-806.5 | `RAILHAND_CONFIG=~/cfg/a.yaml` and `--config ~\cfg\a.yaml` on `win32` with home `C:\Users\j` | load | both read `C:\Users\j\cfg\a.yaml` |
| TC-279 | AC-201.3 | module blocks with `command: ~/bin/claude.cmd`, `agent`, `C:/tools/copilot.cmd`, `~` and `/review` | expand, load | only the two texts with a leading `~` change |
| TC-280 | AC-211.5, AC-806.5 | a tarball in the home folder | `plugin add ~/plug.tgz`, then `plugin add @yourcompany/plug@1.2.3` | the first installs, the second name reaches `npm pack` unchanged |
| TC-281 | AC-211.5 | a tarball, and on Windows only the `usr\bin` folder of Git on `Path` | `plugin add` | `tar` gets `./plug.tgz` in the folder of the archive and the plugin is installed |
| TC-282 | AC-211.6 | a tarball, then no `tar` on `PATH`, then a `tar` that exits with code 2 | `plugin add` | a warning with the reason, exit code 1, no folder in `plugins.dir` and no temp folder |
| TC-283 | AC-211.7 | a tarball that brings its dependency `left` and what `left` needs, next to it and in its own folder, once with `npm-shrinkwrap.json` | `plugin add` | exit 0, the dependencies are in the plugin folder, no `npm` call |
| TC-284 | AC-211.2 | a tarball that brings `left` but not its dependency `deep`, and one with a dependency name that leaves the package folder, both without `npm-shrinkwrap.json` | `plugin add` | exit 2, the message names the dependency, no folder, no `npm` call |
| TC-285 | AC-211.1 | a tarball with a dependency that it does not bring and with `npm-shrinkwrap.json` | `plugin add` | when `npm ci` runs, `package-lock.json` has the content of the shrinkwrap (fake `exec`) |
| TC-286 | AC-212.3 | `web.auth: oidc` with a login module that makes no adapter without its block: without the block, with the block, with a block that `create` refuses. And `web.auth: none`, `web: {}` and no `web` block | `doctor` | exit 1 and the `Web page problem:` line that names the block. No line and exit 0 with the block and without a login method. Only the failed module check for the refused block |
| TC-287 | AC-212.4 | a pack with three roles, `agent.model` and `agent.effort`, `roles.<id>` with a level and with `default`, an agent module with and without the `model` capability and effort levels, and `localModel.roles` with a server that answers and one that does not | `doctor` | the values in the order of D-63, `default` where nothing is passed, the served model or `unknown` for a local role |
| TC-288 | AC-205.1, AC-205.3, AC-205.4 | `extends` with `base.yml`, `./base.yml` and a path with `..`, a child with the empty map `catalog: {}`, and two content packs with the preset ID `team` | load | the path starts at the folder of the file, the empty map replaces the map of the parent, and the preset of the first pack by package name wins |
| TC-289 | AC-606.15, D-143 | no key, `agent.loadUserSettings: true` in the file, `RAILHAND__AGENT__LOAD_USER_SETTINGS=true` and a value that is no boolean | load | `false`, `true`, `true`, and an error that names `agent.loadUserSettings` |
| TC-290 | AC-606.18, D-143 | a config without `agent.loadUserSettings` and one with `true` | `doctor` | the line that says that the key is `false`, or the warning line with the risk |
| TC-292 | AC-1401.8 | `plugins.dir` with a best-practices pack, a content pack, a prompt pack and two modules | start the modules, ask `ctx.bestPracticesPackDir` | the folder of the best-practices pack, `undefined` for every other name |
| TC-293 | AC-1401.9 | a best-practices pack that is bundled and also in `plugins.dir`, and a pack with `coreApi: 2` | load, `startChecks` | `plugin-duplicate`, and a start error for the `core-api` major version |
| TC-295 | AC-211.8, AC-211.9 | the real `npm`, a registry on `127.0.0.1` that the `.npmrc` of the home folder names, and a project with an `.npmrc` that names another registry | `plugin add` in the project with `name@version`, with an unknown name, and with `./x`, `file:x` and `name@file:x` for a folder with a space in its name | the package is installed, the unknown name gives a message with `E404`, each relative folder is installed |
| TC-296 | AC-211.10, AC-211.11 | a plugin that needs `npm ci` (fake `exec`), and a rename that fails as on Windows | `plugin add` | while `npm ci` runs there is only a `.add-` folder that discovery skips. A failure leaves no folder. The rename is tried again. A folder that stays locked gives exit 1, a target made in the meantime exit 2 |
| TC-297 | AC-210.54 | a missing `prompts.overrideDir`, a `skills.overrideDir` that is a file, one from a variable and one from a preset, a missing `overrideDir` of a module block, and folders that exist | start | each missing folder stops the start with the key, the folder and the source. Folders that exist, also with `~` or through a link, are accepted |
| TC-298 | AC-215.4, AC-215.6, AC-215.54 | target files with an indent of 4, maps in braces, `null`, CRLF with a byte order mark, two changes, and files that cannot be changed safely | `generate`, then follow the blocks line by line | the file is valid YAML with the new values. Else `config-invalid` asks to change the file by hand and there is no block |
| TC-299 | AC-211.8 | package specs with paths of macOS, Linux and Windows, and specs with no path | make the paths absolute | each path is absolute, every other spec is the same |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-201 | TC-201 to TC-203 (T-03), TC-278, TC-279 (T-86) | T-03, T-86 |
| FR-202 | TC-204, TC-205 (T-03), TC-277 (T-84), G-01 for AC-202.3 | T-03, T-84 |
| FR-203 | TC-206 | T-03 |
| FR-204 | TC-207 to TC-212, TC-226, TC-231 | T-03 |
| FR-205 | TC-213 to TC-215, TC-288 | T-03 |
| FR-1401 | TC-292, TC-293 | T-15 |
| FR-206 | TC-216 | T-03 |
| FR-207 | TC-217, TC-218 | T-03 |
| FR-208 | TC-219 | T-03 |
| FR-209 | TC-220, TC-221 | T-03 |
| FR-210 | TC-222, TC-223, TC-297 | T-03 |
| FR-211 | TC-224 (T-03), TC-280 to TC-282 (T-86), TC-283 to TC-285 (T-87), TC-295, TC-296, TC-299 | T-03, T-86, T-87 |
| FR-212 | TC-225, TC-227, TC-287 (T-03), TC-286 (T-34, T-35) | T-03, T-34, T-35 |
| FR-213 | TC-228, TC-229, TC-230, TC-353 | T-03 |
| FR-214 | TC-232 to TC-238, TC-249, TC-250 | T-47 |
| FR-215 | TC-239 to TC-244, TC-298 | T-47 |
| FR-216 | TC-245 to TC-248 | T-51 |
| FR-217 | TC-251 to TC-254, TC-276 (T-74) | T-54, T-74 |
| FR-218 | TC-255 to TC-259, TC-262 (T-54), TC-275 (T-65), TC-2222 (T-55), TC-263 (T-62) | T-54, T-62, T-65 |
| FR-219 | TC-260 to TC-262, TC-276 (T-74) | T-54, T-74 |
