# atlassian: overview

Use this page to learn what the module `atlassian` does, which parts it gives to `railhand` and what you need before you use it. After it, you can decide if Jira and Confluence fit your team.

## What it does

The module `atlassian` connects `railhand` to Jira Cloud and Confluence Cloud. A story is a Jira issue with a label, and the module keeps the state of the story in a property of that issue, so you need no database. Questions for you are Jira comments, and the specification is a tree of Confluence pages. You answer in Jira and you approve the spec with the status of a Confluence page. The module also adds a notifier that mentions you in a Jira comment when you must act.

## Ports and modes

The manifest in `package.json` names the adapters that the module provides. One config value, `modules.tracker: atlassian`, selects all of them.

| Adapter ID | Port | What it does |
|---|---|---|
| `jira` | `IssueTracker` | Finds stories by label, reads issues, moves the Jira status, posts questions, reads answers, makes sub-tasks, links and attachments |
| `jira` | `StateStore` | Keeps the record of a story in the Jira issue property `railhand` |
| `confluence` | `DocsStore` | Publishes the spec as Confluence pages, sets the page status and reads the review |
| `jira-mention` | `Notifier` | Posts one Jira comment that mentions the people who must act |

The module also adds two commands and one settings section:

| Name | What it is |
|---|---|
| `railhand atlassian check-workflow <project>` | Checks that a Jira project fits the status map and the rights. It changes nothing. |
| `railhand atlassian login` | Logs in with OAuth 2.0 (3LO) in your browser. It is only for `atlassian.auth.method` with the value `oauth2-3lo`. |
| `atlassian.jira-workflow` | A section of the page "Settings" of the `web-ui` module. It helps you write `jira.workflow`. It only reads Jira. |

The module works in all three run modes. Each mode needs a login method that fits it.

| Mode | Supported | Login methods that fit |
|---|---|---|
| `local` | yes | `api-token`, or `oauth2-3lo` when you cannot create a token |
| `github-actions` | yes | `api-token` or `oauth2-client-credentials` |
| `service` | yes | `api-token` or `oauth2-client-credentials` |

In `local` mode the module tracks only the stories that your Jira account started. The other two modes track every labeled story. A browser login needs a person, so use `oauth2-3lo` only on your own computer. The notifier `jira-mention` is on whenever the tracker is `atlassian`. You do not need to list it in `modules.notifiers`.

## Where it fits

The engine calls the ports and never talks to Jira or Confluence. The module turns each call into a REST request. The code host module and the agent module work next to it and know nothing about Jira.

Figure: the module `atlassian` between the engine, the two Atlassian products and the people.

```mermaid
flowchart LR
  P[person]:::person -->|label, answers, status| J[Jira Cloud]:::external
  P -->|review and page status| C[Confluence Cloud]:::external
  E[core-engine]:::core -->|ports| M[atlassian module]:::module
  M -->|REST API v3| J
  M -->|REST API v1| C
  E --> G[github module]:::module
  G --> H[code host]:::external
  E --> A[agent module]:::module
  A --> X[AI agent]:::agent
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: blue is the engine, green is a module, purple is a person, pink is an AI agent and gray is an outside system.

Because the engine only sees the ports, you can replace the module with `markdown` and change nothing else. See [Replace modules](../../../core-engine/docs/guide/replace-modules.md) for the before and after config.

## What you need

Collect these things before you start. The [README of the module](../README.md) has a long setup guide for each login method.

| Need | Details |
|---|---|
| A site | A Jira Cloud site and a Confluence Cloud space, for example `https://yourcompany.atlassian.net`. The module calls the Jira REST API v3 and the Confluence REST API v1. |
| A login | An API token (also a token with scopes), or an OAuth 2.0 app, or a service account with an OAuth 2.0 credential. Ask your administrator when you cannot create a token. |
| Project rights | In each Jira project: Browse projects, Create issues, Edit issues, Transition issues, Add comments, Create attachments and Link issues. |
| Jira setup | The statuses of the status map in the project workflow, the issue types `Story` and `Sub-task`, and the link type `Blocks`. You can map other names in `jira.workflow`. |
| Confluence setup | A base page for the spec pages, and the three page statuses `Ready for review`, `Approved` and `Changes requested` in the space. You can map other names in `confluence.status`. |
| Confluence rights | The right to add pages under the base page, to add page properties and to change the page status. |
| Versions | Node.js 24.12 or newer, and the `railhand` distribution. The module is part of it, so you install nothing extra. |

Warning: when `railhand serve` runs, the module writes to your real Jira and Confluence. It adds comments, moves statuses, makes sub-tasks and writes pages. Try it first in a test project and a test space. The commands `railhand doctor` and `railhand atlassian check-workflow` only read.

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
