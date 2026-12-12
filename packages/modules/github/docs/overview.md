# github: overview

The module `github` connects `railhand` to GitHub. After this page you know what the module does, which ports and modes it supports and what you need before you use it.

## What it does

The module `github` is the code host of `railhand`. It lets the engine open draft pull requests, read checks and answer review comments through the GitHub API. It works with github.com and with GitHub Enterprise Server at the same time. It logs in with a token or with a GitHub App. It never runs `git` itself, never merges and never needs a config block of its own.

## Ports and modes

The module has no config block. It reads the shared core key `codeHosts` and makes one adapter for each entry with `type: github`. The adapter ID is the `id` of the entry.

| Item | Value |
|---|---|
| Package | `@railhand/github` |
| Module ID | `github` |
| Port | `CodeHost` |
| Adapter ID | `github`, one adapter for each `codeHosts` entry of this type, named by the `id` of the entry |
| Config key | `codeHosts` |
| Core API | 1 |

| Run mode | Works | Note |
|---|---|---|
| `local` | yes | Use a token from your shell or a GitHub App. |
| `github-actions` | yes | Give the token variable to the workflow. |
| `service` | yes | Give the variables to the service. |

The module needs no other module. You can list several GitHub sites at the same time, for example github.com and a GitHub Enterprise Server.

## Where it fits

The engine calls the `CodeHost` port and does not know GitHub. The module turns each call into a REST or GraphQL request. The engine runs `git` clone and `git` push itself, with the login data that the module gives.

Figure: the module `github` between the engine, the other modules and GitHub.

```mermaid
flowchart LR
  CFG[config key codeHosts]:::data --> GH
  TRK[tracker module]:::module -->|stories and status| ENG[core-engine]:::core
  ENG -->|CodeHost calls| GH[github]:::module
  ENG -->|runs a unit| AG[agent module]:::module
  AG -->|edits files| CO[checkout folder]:::data
  ENG -->|clones into| CO
  GH -->|REST and GraphQL| GHS[GitHub]:::external
  ENG -->|git clone and push| GHS
  GH -->|login data for git| ENG
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
```

Legend: blue is the engine, green is a module, yellow is config or files and gray is GitHub.

## What you need

Before you start, you need these things:

- A GitHub account with access to the repositories that `railhand` works on. Use a test repository first, because the engine opens real draft pull requests.
- A login for the module. This is a fine-grained token, a classic token or a GitHub App. The config names the environment variables and never holds the secret itself.
- Node.js 24.12 or newer for the `railhand` command.
- For GitHub Enterprise Server, the API URL of your server. It looks like `https://github.yourcompany.example/api/v3`.
- For the Copilot review, Copilot code review turned on for the repository.

The rights of the login depend on its kind:

| Login | Rights |
|---|---|
| Fine-grained token | Repository permissions Contents (read and write), Pull requests (read and write), Issues (write), Commit statuses (read), Actions (read) and Metadata (read). Add Administration (read) to read the required checks of a protected branch. |
| Classic token | The scope `repo`. For an organization with single sign-on, authorize the token for the organization. |
| GitHub App | The rights Contents, Pull requests (read and write), Checks (read), Actions (read) and Commit statuses (read). Install the App on the organization or the user. |

A fine-grained token has no `Checks` permission, so it cannot read check runs of a private repository. Use a GitHub App or a classic token for private repositories. The page [Configuration](configuration.md) shows how to name the variables.

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
