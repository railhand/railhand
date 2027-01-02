# Replace modules

Use this page to replace a part of `railhand` with another one by config, such as the tracker, the agent or the notifiers. For each slot you see the key, the allowed values, the modes that work and a YAML before and after.

## How a module is chosen

The block `modules` of the config names the module for each slot. The plugin loader finds all installed modules, and the registry maps each name to an adapter. A module that the config does not select is not started.

Figure: the config chooses a module, the registry finds it and the engine calls its port.

```mermaid
flowchart LR
  C[config: modules block]:::data --> R[registry]:::core
  PK[installed packages and plugins.dir]:::data --> R
  R --> A[adapter of the chosen module]:::module
  A --> PORT[port that the engine calls]:::core
  R -->|name is unknown| ERR[start stops with a message]:::blocked
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: yellow is a config or a package, blue is the core, green is a module and red is a stop.

These rules apply to every slot:

- One run has exactly one tracker setup and one agent module.
- A module works only in the modes that its manifest lists. The start stops with a message when the config selects it in another mode.
- `modules.allowed` is an optional list. When it is set, only the listed modules may run. A team preset can use it to allow fewer modules.
- A custom module takes the place of a bundled module when it has the same port and you select its ID. See [Write a custom module](write-a-custom-module.md).

After each change, run `railhand config show` and `railhand doctor`.

## What you can replace

Figure: the slots and what fills each one.

```mermaid
flowchart LR
  ENG[engine]:::core --> S1[tracker setup]:::core
  ENG --> S2[agent]:::core
  ENG --> S3[code host]:::core
  ENG --> S4[notifiers]:::core
  ENG --> S5[coverage and best practices]:::core
  ENG --> S6[web login]:::core
  ENG --> S7[prompts, roles and skills]:::core
  S1 --> M1[markdown or atlassian]:::module
  S2 --> M2[claude-code, cursor-cli, copilot-cli or pi]:::module
  S3 --> M3[github]:::module
  S4 --> M4[desktop, slack-webhook and more]:::module
  S5 --> M5[coverage-jacoco and library]:::module
  S6 --> M6[none, oidc or ldap]:::module
  S7 --> M7[pack, override folders, replaces]:::pack
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
```

Legend: blue is a slot of the engine, green is a module and orange is a pack.

| Slot | Key | Allowed values | Modes that work |
|---|---|---|---|
| Tracker setup | `modules.tracker` | `markdown`, `atlassian` | `markdown`: `local`. `atlassian`: all |
| Agent | `modules.agent` | `claude-code`, `cursor-cli`, `copilot-cli`, `pi` | `claude-code` and `pi`: all. `cursor-cli` and `copilot-cli`: `local` |
| Code host | `codeHosts[].type` | `github` | all |
| Notifiers | `modules.notifiers` | `desktop`, `slack-webhook`, `web-ui`, custom IDs | `desktop`: `local`. `slack-webhook`: all. `web-ui`: `local` and `service` |
| Coverage | `modules.coverage` | `coverage-jacoco` | all |
| Best practices | `modules.bestPractices` | `library`, `none` | all |
| Web login | `web.auth` | `none`, `oidc`, `ldap` | `none`: `local` only (`web-ui` refuses `none` in `service` mode). `oidc`: `local` and `service`. `ldap`: `service` |
| Prompts, roles, skills | `prompts.pack`, `prompts.overrideDir`, `skills.overrideDir` | a pack name, a folder | all |

## Replace the tracker setup

The tracker setup gives `IssueTracker`, `StateStore` and `DocsStore` together, so one value replaces all three. The module [`markdown`](../../../modules/markdown/docs/overview.md) keeps stories in local files and works in `local` mode. The module [`atlassian`](../../../modules/atlassian/docs/overview.md) keeps them in Jira and Confluence and works in every mode. Only `atlassian` works in `github-actions` and `service` mode.

Before:

```yaml
# example-config
modules:
  tracker: markdown
markdown:
  dir: ~/railhand
```

After:

```yaml
# example-config
modules:
  tracker: atlassian
atlassian:
  siteUrl: https://yourcompany.atlassian.net
  auth:
    method: api-token
    emailEnv: RAILHAND_ATLASSIAN_EMAIL
    tokenEnv: RAILHAND_ATLASSIAN_TOKEN
  userEmail: jane.doe@yourcompany.example
jira:
  label: railhand
  projects:
    PAY: {}
confluence:
  basePageId: "123456789"
```

Set the two variables with your Atlassian e-mail and API token. Run `railhand atlassian check-workflow PAY` to check the Jira project. `railhand` does not move stories from one tracker to another. Finish the open stories first, or start them again in the new tracker.

## Replace the agent

The agent module runs the coding agent. The other parts do not change. [`claude-code`](../../../modules/claude-code/docs/overview.md) works in all modes. [`cursor-cli`](../../../modules/cursor-cli/docs/overview.md) and [`copilot-cli`](../../../modules/copilot-cli/docs/overview.md) work in `local` mode only. [`pi`](../../../modules/pi/docs/overview.md) works in all modes. Only `pi` and `claude-code` can run on a local model. See [Run railhand with a local model](local-model.md).

Before:

```yaml
# example-config
modules:
  agent: claude-code
claudeCode:
  command: claude
```

After:

```yaml
# example-config
modules:
  agent: cursor-cli
cursorCli:
  command: agent
```

The program must be installed and logged in on your computer. A model or an effort in the config (`agent.model`, `roles.<role id>.model`) must be a value that the new agent understands.

## Replace the code host

The only code host module today is [`github`](../../../modules/github/docs/overview.md). The list `codeHosts` names each host with its API URL and its login. You can have several entries, for example GitHub and a GitHub Enterprise Server, or one entry for each organization on github.com (see [Owners and URLs](../../../modules/github/docs/configuration.md#owners-and-urls)). You can change the login from a token to a GitHub App without a change of other parts.

Before:

```yaml
# example-config
codeHosts:
  - id: corp
    type: github
    apiUrl: https://api.github.com
    orgs: [yourcompany]
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }
```

After:

```yaml
# example-config
codeHosts:
  - id: corp
    type: github
    apiUrl: https://api.github.com
    orgs: [yourcompany]
    botReviewer: copilot
    auth:
      appIdEnv: RAILHAND_GITHUB_APP_ID
      privateKeyEnv: RAILHAND_GITHUB_APP_KEY
      installationId: 123456
```

A custom module for another host, such as GitLab, gives the port `CodeHost`. Set its module ID as `type`.

## Notifiers

A notifier tells a person to act. The notifier `console` is always on. The tracker adds its own: `markdown-attention` for `markdown` and `jira-mention` for `atlassian`. Name more notifiers in a list. A list in the config replaces the list of a preset.

Before:

```yaml
# example-config
modules:
  notifiers: [desktop]
```

After:

```yaml
# example-config
modules:
  notifiers: [slack-webhook]
slackWebhook:
  webhooks:
    default: SLACK_WEBHOOK_URL
```

[`desktop`](../../../modules/desktop/docs/overview.md) works in `local` mode only. [`slack-webhook`](../../../modules/slack-webhook/docs/overview.md) works in all modes. The value of `default` is the name of an environment variable that holds an https URL. Never write the URL in the file.

## Coverage and best practices

`modules.coverage` is a list of coverage readers. The only one today is [`coverage-jacoco`](../../../modules/coverage-jacoco/docs/overview.md). A custom module with the port `CoverageReader` adds another format.

`modules.bestPractices` is `library` (the module [`best-practices-library`](../../../modules/best-practices-library/docs/overview.md)) or `none`. With `none`, no best practices are used.

Before:

```yaml
# example-config
modules:
  bestPractices: library
```

After:

```yaml
# example-config
modules:
  bestPractices: none
```

## Web login

The web page is optional and comes from the module [`web-ui`](../../../modules/web-ui/docs/overview.md). In `local` mode it needs no login and listens on `127.0.0.1` only. In `service` mode it needs a login plugin. The key `web.auth` chooses it: `oidc` or `ldap`. Install the plugin first:

```bash
railhand plugin add @railhand/auth-oidc
```

Before:

```yaml
# example-config
web:
  host: 127.0.0.1
  port: 8787
```

After:

```yaml
# example-config
web:
  host: 0.0.0.0
  port: 8787
  auth: oidc
  sessionSecretEnv: RAILHAND_WEB_SECRET
  publicUrl: https://orch.yourcompany.example
```

The plugin has its own block, `oidc` or `ldap`. See the overview of [auth-oidc](../../../modules/auth-oidc/docs/overview.md) and [auth-ldap](../../../modules/auth-ldap/docs/overview.md). The start stops when `web.auth` names a plugin that is not installed, and the message names the package.

## Replace prompts, roles and skills

Content is replaced in three ways. All of them keep the code and the workflow:

| Way | Key | Use it to |
|---|---|---|
| Another pack | `prompts.pack` | Replace the whole pack `@railhand/prompts` with a package of the kind `prompt-pack`. |
| Override folders | `prompts.overrideDir`, `skills.overrideDir` | Replace single prompts or skills with files. A file in the folder wins over the pack. |
| `replaces` | The manifest of a plugin | Replace one item, such as `prompt:write-spec`, `role:developer` or `skill:code-smells`. |

The lookup order is: the override folder, then a plugin that lists the item in `replaces`, then the pack. A replacing prompt must keep the `outputSchema` of the original. The start stops when two plugins replace the same item, or when an item in `replaces` does not exist. See [Customize the workflow](customize-workflow.md) for the steps.

## Check the result

1. Print the merged config and look for the new values and their sources:

   ```bash
   railhand config show
   ```

2. Run the doctor. It lists each plugin, runs the check of each selected module and lists the notifiers:

   ```bash
   railhand doctor
   ```

3. Read the start problems. A line `Start problem: ...` names the module or the key. [Troubleshooting](troubleshooting.md) lists the common messages.

## Next steps

- [Write a custom module](write-a-custom-module.md)
- [Customize the workflow](customize-workflow.md)
- [Architecture](architecture.md)
