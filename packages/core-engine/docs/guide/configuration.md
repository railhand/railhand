# Configuration

Use this page to write, check and change the config of `railhand`. You learn where a value comes from, how to keep secrets out of the file and what every core key means.

## Where values come from

`railhand` has four sources of values. When two sources set the same key, the first source in this list wins:

1. Command-line arguments. Only `--config` and `--mode` set config values.
2. Environment variables that start with `RAILHAND__`.
3. One YAML file, with the presets that it extends.
4. The defaults of the schema.

Figure: the loader merges four sources into one checked config. A lower number wins.

```mermaid
flowchart LR
  A[1 arguments]:::data -->|wins| L[config loader]:::core
  E[2 environment variables]:::data --> L
  F[3 YAML file and presets]:::data --> L
  D[4 defaults]:::data -->|used last| L
  L --> C[checked config]:::done
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: yellow is a source, blue is the loader and teal is the result.

The file is the one that `--config` names. Without it, `railhand` reads the file that the variable `RAILHAND_CONFIG` names. Without that, it reads `~/.railhand/config.yaml`. A config file is optional, because every key has a default. A file that you name but that does not exist is an error. The start also stops for an unknown key or a wrong type. The message names the key path and the file, and the exit code is 2.

The loader works in two steps. It first checks the core keys. Then it loads the modules and checks the whole config, including the block of each module.

Figure: the start reads the config in nine steps, with the plugin loading in the middle.

```mermaid
flowchart TB
  subgraph S1["Stage 1: Core Config (steps 1 to 4)"]
    direction LR
    C1["1. CLI args + RAILHAND_CONFIG"]:::core --> C2["2. YAML + path presets"]:::core --> C3["3. Core env vars"]:::core --> C4["4. Validate core"]:::core
  end
  subgraph S2["Stage 2: Plugins and Full Config (steps 5 to 9)"]
    direction LR
    P5["5. Load plugins"]:::module --> P6["6. Presets by ID"]:::core --> P7["7. Registry"]:::module --> P8["8. Module env vars"]:::core --> P9(["9. Full config"]):::done
  end
  S1 --> S2
  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is a config step, green is a plugin step and teal is the checked config. An error stops the start at its step.

## Create a configuration YAML

The folder `packages/cli/examples/config/` has one example for each way to run `railhand`:

| File | Mode | Tracker |
|---|---|---|
| [`local-markdown.yaml`](../../../cli/examples/config/local-markdown.yaml) | `local` | Markdown files |
| [`local-atlassian.yaml`](../../../cli/examples/config/local-atlassian.yaml) | `local` | Jira and Confluence |
| [`github-actions.yaml`](../../../cli/examples/config/github-actions.yaml) | `github-actions` | Jira and Confluence |
| [`service.yaml`](../../../cli/examples/config/service.yaml) | `service` | Jira and Confluence |

Follow these steps for the first example:

1. Create the folder and copy the example. These commands are for macOS and Linux:

   ```bash
   mkdir -p ~/.railhand
   cp packages/cli/examples/config/local-markdown.yaml ~/.railhand/config.yaml
   ```

   This command is for Windows (PowerShell):

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\.railhand"
   Copy-Item packages\cli\examples\config\local-markdown.yaml "$HOME\.railhand\config.yaml"
   ```

2. Open the file and change the required values. Change `user.name` to your name. Change `codeHosts[0].orgs` to your GitHub organizations. Change `repositories.roots` to the folders with your local clones. Change `markdown.dir` to the folder where you want the story files. See [Where files and repositories live](concepts.md#where-files-and-repositories-live) for details.
3. Optional: name the file with the variable `RAILHAND_CONFIG`, so `railhand` finds it from any folder. Do this when the file is not at the default path.

   macOS and Linux:

   ```bash
   export RAILHAND_CONFIG=~/.railhand/config.yaml
   ```

   Windows (PowerShell):

   ```powershell
   $env:RAILHAND_CONFIG = "$HOME\.railhand\config.yaml"
   ```

4. Check the result with `railhand config show`. See [Check your config](#check-your-config).

A small config for local mode looks like this. The full examples have more comments:

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: claude-code }
repositories: { roots: [~/projects] }
codeHosts:
  - id: public
    type: github
    apiUrl: https://api.github.com
    orgs: [yourcompany-oss]
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }
markdown: { dir: ~/railhand }
```

Write a path with `~` and `/`. `railhand` turns them into the paths of your system, so the same file works on Windows. PowerShell and `cmd` do not replace `~`. So `railhand` also reads it in `--config`, `RAILHAND_CONFIG`, `start <file>`, `plugin add` and the web page.

## Environment variables

A variable `RAILHAND__<PATH>` sets one config key. Use two underscores between levels and one underscore between words. `railhand` compares the names without case, `_` and `-`.

| Variable | Config key |
|---|---|
| `RAILHAND__MODE` | `mode` |
| `RAILHAND__WORK_DIR` | `workDir` |
| `RAILHAND__LIMITS__MAX_FIX_ROUNDS` | `limits.maxFixRounds` |
| `RAILHAND__ROLES__QUALITY_ENGINEER__MODEL` | `roles.quality-engineer.model` |
| `RAILHAND__ATLASSIAN__SITE_URL` | `atlassian.siteUrl` |

These rules apply to the values:

- The value is read as YAML. `5` is a number, `true` is a boolean, `[a, b]` is a list and `{A: B}` is a map.
- A key of type string keeps the text as it is. A page ID such as `1234567890` stays a string, so you need no quotes.
- An empty variable counts as not set.
- A variable that names a map, for example `repositories.catalog`, is merged key by key with the file. A variable that names a list replaces the list of the file.
- A variable with the prefix that matches no key, or more than one key, stops the start and names the variable.
- On Windows the prefix `RAILHAND__` is compared without case.

Not every key has its own variable. The path walks plain blocks only. It does not go below a list of objects (`codeHosts`), a map with free keys (`jira.projects`, `repositories.catalog`, `slackWebhook.webhooks`) or a key that is a choice between forms (`atlassian.auth`). For these, set the whole value as YAML: `RAILHAND__CODE_HOSTS`, `RAILHAND__SLACK_WEBHOOK__WEBHOOKS` or `RAILHAND__ATLASSIAN__AUTH`. A name such as `RAILHAND__CODE_HOSTS__0__API_URL` or `RAILHAND__ATLASSIAN__AUTH__METHOD` stops the start with `No config key matches this variable`. A key in a plain block works at any depth, for example `RAILHAND__ATLASSIAN__USER_EMAIL` or `RAILHAND__JIRA__WORKFLOW__ANSWERED`. Run `railhand config show` to check the result.

A variable with one underscore, such as `RAILHAND_GITHUB_TOKEN`, sets no key. It holds a secret that a key like `tokenEnv` names.

## Provide GitHub and Claude Code tokens

`railhand` needs a GitHub credential to read pull requests and to push branches. The agent needs its own credential to call the model. The config holds only the names of the variables.

1. Create a GitHub token. A fine-grained token needs these repository permissions: Contents (read and write), Pull requests (read and write), Issues (write), Commit statuses (read), Actions (read) and Metadata (read). A classic token needs the scope `repo`. See the [README of the `github` module](../../../modules/github/README.md) for details.
2. Name the variable in the config, as in the small example above: `auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }` under `codeHosts[0]`.
3. Set the variable in the terminal where you run `railhand`. Replace the placeholder with your token:

   macOS and Linux:

   ```bash
   export RAILHAND_GITHUB_TOKEN=<your GitHub token>
   ```

   Windows (PowerShell):

   ```powershell
   $env:RAILHAND_GITHUB_TOKEN = "<your GitHub token>"
   ```

4. Decide how the agent logs in. In `local` mode, `claude-code` uses the login of the Claude Code program on your computer, so you can leave out the whole `claudeCode` block. In `github-actions` and `service` mode, `claudeCode.authEnv` is required. It names the variable that holds a credential, which is `ANTHROPIC_API_KEY` or `CLAUDE_CODE_OAUTH_TOKEN`:

   ```yaml
   # example-config
   claudeCode: { authEnv: CLAUDE_CODE_OAUTH_TOKEN }
   ```

5. Set that variable in the same way as the GitHub token. The command `claude setup-token` makes a long-lived OAuth token for `CLAUDE_CODE_OAUTH_TOKEN`. In `github-actions` mode, use such a token and not the short-lived token of your own login.

You can also set `claudeCode.authEnv` in `local` mode, when the agent must use a token and not your login.

The key `claudeCode.authEnv` also selects which variable the sandbox keeps for the agent. With `authEnv: CLAUDE_CODE_OAUTH_TOKEN`, the agent gets that variable only. A variable `ANTHROPIC_API_KEY` in your terminal does not reach the agent. The agent process never gets all your variables. See [Secrets](#secrets) for the list.

## Presets with extends

A config file can start from another file with the key `extends`. The parent is read first. The child wins:

- A map is merged key by key.
- A list in the child replaces the list of the parent.

```yaml
extends: ~/team/railhand-base.yaml
limits: { maxFixRounds: 2 }
```

A value of `extends` can be a path or a preset ID:

| Kind | Example | Notes |
|---|---|---|
| Path | `~/team/railhand-base.yaml` or `./base.yaml` | A relative path starts at the folder of the file that names it. A cycle stops the start and lists the files. |
| Preset ID | `team-defaults` | The file is `presets/team-defaults.yaml` in an installed content pack. A preset ID cannot set `modules` or `plugins.dir`. |

The packs that come with `railhand` have no preset file today. A company can ship its own presets in a content pack, so a team needs no code to share its settings. A preset can also limit the modules with `modules.allowed`.

## Secrets

The config never holds a secret. A key that ends with `Env` holds the name of an environment variable, for example `tokenEnv: RAILHAND_GITHUB_TOKEN`. The name must be upper case letters, digits and `_`. A key that ends with `Keychain` names an entry of the system keychain. The keychain is not supported on Windows.

If you paste a real token in an `Env` key, the start stops. The message names the key and never prints the value. `config show` prints only the names of variables, so its output is safe to share.

The sandbox builds the environment of an agent process from a list. The agent gets only these values:

- the basic names such as `PATH`, `HOME`, `TEMP` and `LANG`
- the variable that `claudeCode.authEnv`, `cursorCli.authEnv` or `pi.authEnv` names
- the variables that `agent.buildCredentials` names, for example a token of a package registry
- the `env` of the repository profile, without names that look like a secret

Every variable that starts with `RAILHAND_` stays out, so `RAILHAND_GITHUB_TOKEN` never reaches an agent. Every log line, notification and CLI output is masked before it is written. The mask also hides the values of the variables in `agent.buildCredentials`. The texts of pull requests are masked too, see [What is hidden in a pull request](processing-workflow.md#what-is-hidden-in-a-pull-request). Calls of `git` with the token use the proxy and certificate settings that your global git config had when `railhand` started. See [Git problems](troubleshooting.md#git-problems).

## Core keys

This section lists every core key with its default. Every key is optional. A module has its own block, which is described in [Module keys](#module-keys).

Some keys sit under a list or a map. The table writes the key without the list item or the map name:

- `codeHosts.apiUrl` means the key `apiUrl` of each item of the list `codeHosts`.
- `roles.model` means the key `model` of one role, for example `roles.quality-engineer.model`.

Durations are text such as `30m`, `12h` or `7d`.

### Run and plugins

| Key | Default | Meaning |
|---|---|---|
| `mode` | `local` | `local`, `github-actions` or `service`. |
| `killSwitch` | `false` | `true` starts no unit and stops running agent runs. |
| `plugins` | block | The place of the plugins. |
| `plugins.dir` | `~/.railhand/plugins` | The folder that `plugin add` writes to and that the loader reads. |
| `workDir` | `~/.railhand/work` | The private orchestrator state with the lock file `.lock`, stories, logs, run history, knowledge and module data. It is not the folder where people edit stories. |
| `extraContext` | empty | Text that is added to every prompt. |

### Modules

| Key | Default | Meaning |
|---|---|---|
| `modules` | block | The choice of the modules. |
| `modules.tracker` | `markdown` | The tracker setup, `markdown` or `atlassian`. |
| `modules.agent` | `claude-code` | The agent module. |
| `modules.bestPractices` | `library` | `library` or `none`. |
| `modules.coverage` | `[coverage-jacoco]` | The coverage modules. |
| `modules.notifiers` | `[]` | More notifiers. `console` is always on, and the tracker adds its own. |
| `modules.extensions` | `[]` | Content packs and modules that add roles, skills or review checks. |
| `modules.allowed` | not set | When set, only these modules may run. |

### People and code hosts

| Key | Default | Meaning |
|---|---|---|
| `user` | block | Who you are. |
| `user.name` | not set | Your name. It is required in `local` mode. It is the git author. |
| `user.githubLogin` | not set | Your GitHub login. |
| `user.email` | not set | The git author e-mail. It is never a tracker account. |
| `codeHosts` | `[]` | The list of code hosts. |
| `codeHosts.id` | required | A short name, used in repository references. |
| `codeHosts.type` | required | The module ID of the code host, for example `github`. |
| `codeHosts.apiUrl` | required | The API URL. It holds no user name and no password. |
| `codeHosts.orgs` | `[]` | Optional list with default `[]` of owners. With names, the code host reads URLs of these owners only, and code search is limited to these organizations. It does not change token permissions. With an App login, the first name finds the installation. |
| `codeHosts.botReviewer` | `none` | `copilot` asks the Copilot review bot, `none` does not. |
| `codeHosts.reviewers` | `[]` | Reviewers to request. When empty, GitHub uses CODEOWNERS. |
| `codeHosts.reviewerTeams` | `[]` | Teams to request. When empty, GitHub uses CODEOWNERS. |
| `codeHosts.auth` | required | How the code host logs in. |
| `codeHosts.auth.tokenEnv` | not set | The variable with a token. Use it, or an app, not both. |
| `codeHosts.auth.appIdEnv` | not set | The variable with the GitHub App ID. |
| `codeHosts.auth.privateKeyEnv` | not set | The variable with the private key of the GitHub App. |
| `codeHosts.auth.installationId` | not set | The installation ID of the app, a positive number. |

### Repositories

| Key | Default | Meaning |
|---|---|---|
| `repositories` | block | Where the repositories are. |
| `repositories.roots` | `[]` | Local clone folders. Related repositories are searched here, see [Related repositories](concepts.md#related-repositories). The first root holds short-lived checkouts at `<first-root>/railhand-checkouts/<sub-task-key>/`. With no roots, checkouts are under `<workDir>/checkouts/`. It is not the story folder or `workDir`. |
| `repositories.pullDefaultBranch` | `true` | Run `git pull --ff-only` on a clean default branch of a local clone. A clone on another branch is never changed. |
| `repositories.catalog` | `{}` | Optional map from a short name to `<code-host-id>:<owner>/<repo>`. It is not a required field or a folder list. |
| `repositories.cacheMaxMb` | `5000` | The most MB that the folder `<clone root>/.clones/` keeps. |

All clones of the orchestrator live in one root. It is `<first root>/railhand-checkouts/` when `repositories.roots` is not empty, else `<workDir>/checkouts/`. The root holds the part checkouts, the related clone cache in `.clones/`, the clones of the repository links of each story in `.related/<story key>/` and the knowledge source clone in `.knowledge/<host>--<owner>--<name>/`. Use one root for one orchestrator process only. Two processes with the same `repositories.roots` are not supported. Older versions used `<workDir>/clones/` and `<workDir>/repos/<repository>/source/`. It also used `.knowledge/<repository name>/`. The new version does not read those folders. After you stop the old process, remove them by hand. A story in work needs no action: the knowledge source clone is made again when a later step needs it.
### Agent, prompts and roles

| Key | Default | Meaning |
|---|---|---|
| `agent` | block | The limits and the defaults of agent runs. |
| `agent.maxTurns` | `80` | The most turns of one run. |
| `agent.maxCostUsd` | `10` | The most cost of one run in US dollars. |
| `agent.timeoutMinutes` | `90` | The time limit of one run. |
| `agent.stallMinutes` | `10` | A run that writes no output for this time is stopped. The time does not count while a tool of the agent runs, for example a long build. `agent.timeoutMinutes` still applies then. |
| `agent.model` | empty | The model of every role that has none. Empty means the default of the agent module. |
| `agent.effort` | empty | The effort of every role that has none. Empty or `default` passes nothing. |
| `agent.buildCredentials` | `[]` | Names of variables that agent runs and profile commands may see. |
| `agent.loadUserSettings` | `false` | Agent runs load your own settings, plugins, skills and MCP servers. Read [Your own agent settings](agent-settings.md) first. |
| `prompts` | block | The prompts. |
| `prompts.pack` | `@railhand/prompts` | The prompt pack. |
| `prompts.overrideDir` | not set | A folder with prompt files that replace the pack. A folder that does not exist stops the start. |
| `skills` | block | The skills. |
| `skills.overrideDir` | not set | A folder with skill files that replace the pack. A folder that does not exist stops the start. |
| `roles` | `{}` | Settings for each role ID. `railhand doctor` prints the model and effort that each role gets, `default` for none. |
| `roles.model` | empty | The model of one role. Empty asks the next level. `default` passes nothing. |
| `roles.effort` | empty | The effort of one role. |
| `roles.skills` | `[]` | More skills of one role. |

### Quality, review and CI

| Key | Default | Meaning |
|---|---|---|
| `gates` | block | The quality gates. |
| `gates.newCodeCoverage` | `90` | The least coverage of new code in percent. |
| `gates.maxCrap` | `8` | The most CRAP score of a method. |
| `gates.maxDiffLines` | `1000` | The most added and deleted lines of one diff. |
| `gates.spec` | block | The checks of the specification. |
| `gates.spec.bugIssueTypes` | `[Bug]` | The issue types that count as a bug. |
| `gates.spec.sections` | block | The required sections of a specification. |
| `gates.spec.sections.feature` | six sections | `API Endpoints`, `Data Models`, `Error Handling`, `Test Scenarios`, `Acceptance Criteria`, `Out of Scope`. |
| `gates.spec.sections.bug` | four sections | `Symptom`, `Root Cause`, `Fix`, `Verification`. |
| `gates.spec.vagueWords` | seven words | Words that fail the spec check when the same sentence has no number, such as `fast` and `robust`. |
| `review` | block | Review of pull requests of other people. |
| `review.minSeverity` | `MEDIUM` | Findings below this severity are not posted. |
| `review.maxComments` | `20` | The most inline comments in one review. |
| `ci` | block | CI checks. |
| `ci.waitMinutes` | `30` | How long to wait for a required check to start. |

### Limits and Team Lead

| Key | Default | Meaning |
|---|---|---|
| `limits` | block | The limits of a story. |
| `limits.maxFixRounds` | `3` | Fix rounds of a part before it is blocked. |
| `limits.maxRefinementRounds` | `5` | Rounds of questions about a story. |
| `limits.maxParallelParts` | `1` | Parts of one story that work at the same time. A `BLOCKED` part does not count. |
| `limits.maxParallelRuns` | `1` | Agent runs at the same time. |
| `limits.maxRestarts` | `3` | How often a unit may be cut off by a restart before it is blocked. |
| `limits.maxStoryCostUsd` | `50` | The most cost of a story. The story is blocked before it goes over. |
| `teamLead` | block | The Team Lead. |
| `teamLead.advisor` | `agent` | `agent` asks an agent for help with a failure, `none` blocks instead. |
| `teamLead.maxTransientRetries` | `10` | Retries after a temporary error. |
| `teamLead.maxTurns` | `20` | The most turns of one advisor run. |
| `teamLead.maxCostUsd` | `1` | The most cost of one advisor run. |
| `teamLead.maxAdviceCalls` | `5` | The most advisor calls for one story. |
| `teamLead.maxLogLines` | `200` | The most log lines in the incident file. |
| `teamLead.maxWaitMinutes` | `60` | The longest wait before a retry. |
| `teamLead.maxReadyHours` | `8` | A unit that is ready for longer runs before all others. |
| `teamLead.onError` | `{}` | Maps an error kind to `retry`, `ask` or `block`. |
| `teamLead.breaker` | block | The circuit breaker for one outside system. |
| `teamLead.breaker.failures` | `5` | Temporary failures in a row that open the breaker. |
| `teamLead.breaker.cooldownMinutes` | `10` | How long the breaker stays open. |

### Knowledge, notifications and logs

| Key | Default | Meaning |
|---|---|---|
| `knowledge` | block | The knowledge about a repository. |
| `knowledge.ttl` | `7d` | How long knowledge stays fresh. |
| `knowledge.maxFileKb` | `40` | Maximum size of each knowledge file in KB. The analysis and refresh prompts get 1 KB less, which leaves room for the text that the orchestrator adds. Best-practices pack files keep their 20 KB limit. |
| `knowledge.knownFiles` | not set | A path to an extra YAML file with patterns of known tools. |
| `bestPractices` | block | The best practices library. |
| `bestPractices.maxAge` | `90d` | The age after which a library file is old. |
| `bestPractices.maxTechnologies` | `6` | The most technologies of a repository profile that get a best practices file. |
| `notify` | block | Notifications. |
| `notify.reminderWorkingDays` | `2` | Working days without an answer before a reminder. |
| `notify.console` | block | The console notifier. |
| `notify.console.terminalSignals` | `true` | Send a bell and a terminal notice when a person must act. |
| `logs`, `logs.retentionDays` | block, `90` | Logs. The days to keep old stories and log lines. |
| `cleanup`, `cleanup.enabled`, `cleanup.afterDays` | block, `true`, `0` | For a `DONE` or `CANCELLED` story, delete the agent logs (no restore) and compress its files after this many days. |
| `localModel.provider` | not set | `splash`, `openai-compatible` or `anthropic-compatible`. Required in the block `localModel`, which is not allowed in the mode `github-actions`. |
| `localModel.baseUrl` | `http://127.0.0.1:8000` for `splash` | The address of the server, with an optional path prefix and without `/v1`. Required for the other providers. |
| `localModel.model`, `localModel.apiKeyEnv`, `localModel.roles` | not set | Default model for local roles, env variable with the server key (never write the key), and optional role ID list (for example `[developer]`) for mixed mode. |
| `localModel.contextWindow`, `localModel.maxOutputTokens`, `localModel.inputModalities`, `localModel.laterSystem` | read from the server, `32768` for `maxOutputTokens` | Context size in tokens, the longest answer, a list of `text` and `image`, and whether the server keeps a later system message. |

## Module keys

Each module has its own block in the config. The block has the name of the module in camel case. The block of `markdown` is `markdown`, the block of `claude-code` is `claudeCode` and the block of `slack-webhook` is `slackWebhook`. The module `atlassian` has three blocks: `atlassian`, `jira` and `confluence`. The module `web-ui` has the block `web`. The module `github` has no block. It reads the core key `codeHosts`.

The page `configuration.md` of a module lists its keys. See [`markdown`](../../../modules/markdown/docs/configuration.md), [`github`](../../../modules/github/docs/configuration.md), [`atlassian`](../../../modules/atlassian/docs/configuration.md), [`claude-code`](../../../modules/claude-code/docs/configuration.md), [`cursor-cli`](../../../modules/cursor-cli/docs/configuration.md), [`copilot-cli`](../../../modules/copilot-cli/docs/configuration.md), [`pi`](../../../modules/pi/docs/configuration.md), [`best-practices-library`](../../../modules/best-practices-library/docs/configuration.md), [`coverage-jacoco`](../../../modules/coverage-jacoco/docs/configuration.md), [`desktop`](../../../modules/desktop/docs/configuration.md), [`slack-webhook`](../../../modules/slack-webhook/docs/configuration.md), [`web-ui`](../../../modules/web-ui/docs/configuration.md), [`auth-oidc`](../../../modules/auth-oidc/docs/configuration.md) and [`auth-ldap`](../../../modules/auth-ldap/docs/configuration.md). A block is strict, so an unknown key stops the start. A module block is used only when the config selects the module. The start stops when a selected module has required keys and no block.

## Check your config

Use these commands before you run a story. Both are read only.

1. Print the merged config with the source of each value (`argument`, `env:<NAME>`, `file:<path>` or `default`):
   ```bash
   railhand config show
   ```
2. Print the JSON Schema (including installed module keys) for editor validation:
   ```bash
   railhand config schema > railhand.schema.json
   ```
3. Check the full setup, including modules, `git` and `gitleaks`:
   ```bash
   railhand doctor
   ```

If the start stops, read the message. It names the key path and the file. Fix that key and run the command again.

## Next steps

- [The CLI reference](cli-reference.md)
- [The README of core-engine](../../README.md)
