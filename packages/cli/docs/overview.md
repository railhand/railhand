# Overview of the cli package

Use this page to learn what the package `@railhand/cli` is and what it contains. After it, you know which packages come with the command `railhand` and which you add yourself.

## What the package is

The tool `railhand` is made of many packages: a core, modules for each external system and content packs. You should not have to find and install each one. The package `@railhand/cli` is the one thing to install. It is the distribution of `railhand`.

The package has no logic of its own. It lists all open source packages as dependencies, so the command works at once. It only decides which packages ship together.

The package gives you these things:

- The command `railhand`. Run `railhand --help` to see all commands.
- All bundled modules and both content packs. They load with no setup.
- Four example config files and one GitHub Actions workflow. See [Examples](examples.md) and [GitHub Actions](github-actions.md).
- A `Dockerfile` for service mode. It is in the repository and not in the npm package. See [Docker](docker.md).

## The command

The package has the bin `railhand`. The file is `dist/bin.js` in the installed package and `src/bin.ts` in the source. It only calls `runMain` of `core-engine` and gives it the folder of the package.

The plugin loader reads the `dependencies` of this folder. That is why each bundled package loads without a setup step. The package has no `railhand` field in its `package.json`, so the loader never treats the package itself as a plugin.

Figure: what happens when you run the command.

```mermaid
flowchart TB
  U["Person runs railhand"]:::person --> B["@railhand/cli<br/>dist/bin.js -> runMain()"]:::core

  subgraph DIST["Bundled inside @railhand/cli"]
    direction LR
    E["core-engine<br/>plugin loader + runtime"]:::core --> M["Bundled modules (12)<br/>trackers, agents, host, UI"]:::module
    E --> P["Bundled packs (2)<br/>prompts + best practices"]:::pack
  end

  subgraph EXT_PLUGINS["Optional plugins (plugins.dir)"]
    direction LR
    L["plugins.dir"]:::data --> A["auth-oidc, auth-ldap<br/>or custom plugins"]:::module
  end

  B --> DIST
  DIST -.->|loads external| EXT_PLUGINS
  DIST --> X["Jira, GitHub, Slack, agent CLIs"]:::external

  style DIST fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style EXT_PLUGINS fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: purple is you, blue is the core, yellow is a list or a folder, green is a module, orange is a pack and gray is an outside system.

## What is bundled

| Kind | Packages |
|---|---|
| Core | `core-api`, `core-engine` |
| Trackers and docs | `markdown`, `atlassian` (Jira and Confluence) |
| Code host | `github` |
| Agents | `claude-code`, `cursor-cli`, `copilot-cli`, `pi` |
| Knowledge and checks | `best-practices-library`, `coverage-jacoco` |
| Notifiers and web | `desktop`, `slack-webhook`, `web-ui` |
| Packs | `@railhand/prompts`, `@railhand/best-practices` |

The command `railhand doctor` lists each of them with its version and hash. The `console` notifier is part of the core. It is always on.

## What is not bundled

The login plugins `auth-oidc` and `auth-ldap` are not bundled. They give the web page a login. Service mode needs one of them when you turn the web page on. You add them with `railhand plugin add`. See [Install railhand](install.md#add-the-login-modules).

The package does not ship an agent CLI such as `claude`, a language toolchain or a secret. You install and log in to the agent CLI yourself. The same is true for `git` and `gitleaks`.

## The run modes

The package fits the three run modes of `railhand`. The example files and the Docker image match them.

| Mode | Where | What the package gives you |
|---|---|---|
| `local` | Your computer | The command and two example configs. |
| `github-actions` | A GitHub Actions job | An example config and an example workflow. |
| `service` | A Linux container | An example config and a `Dockerfile`. |

See [Run modes](../../core-engine/docs/guide/run-modes.md) for the full rules of each mode.

## Next steps

- [Install railhand](install.md)
- [Examples](examples.md)
- [Run modes](../../core-engine/docs/guide/run-modes.md)
