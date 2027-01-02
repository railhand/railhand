# atlassian: configuration

Use this page to write the three config blocks of the module `atlassian`. You find each key with its default, and you learn to set the secrets without a file.

## Minimal example

Only the block `atlassian` is required. The blocks `jira` and `confluence` have defaults. The key `confluence.basePageId` is not required to start, but the module cannot publish a spec without it.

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
jira:
  projects:
    PAY: {}
confluence:
  basePageId: "123456789"
```

The config holds only the names of the variables. Set the values in the shell that starts `railhand`.

1. Create an API token at <https://id.atlassian.com/manage-profile/security/api-tokens> and copy it.
2. Set the two variables. On macOS and Linux:

   ```bash
   export RAILHAND_ATLASSIAN_EMAIL=jdoe@yourcompany.example
   export RAILHAND_ATLASSIAN_TOKEN=<your API token>
   ```

   On Windows in PowerShell:

   ```powershell
   $env:RAILHAND_ATLASSIAN_EMAIL = "jdoe@yourcompany.example"
   $env:RAILHAND_ATLASSIAN_TOKEN = "<your API token>"
   ```

3. Check the project and the setup. Both commands only read from Jira and Confluence:

   ```bash
   railhand atlassian check-workflow PAY
   railhand doctor
   ```

## All keys

The module has three blocks. A block is strict, so an unknown key stops the start. The column "required" says what the schema needs. The column "default" shows the value that the module uses when you leave the key out. A key that ends with `Env` holds the name of an environment variable, never its value. A name must have capital letters, digits and `_`, and it must start with a letter.

### The block atlassian

The block names the site and the login. The key `atlassian.auth` is a choice of three methods. The key `atlassian.auth.method` selects one, and each method accepts only its own keys.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `atlassian` | map | none | The site and the login | yes |
| `atlassian.siteUrl` | URL | none | The address of your site, for example `https://yourcompany.atlassian.net` | yes |
| `atlassian.userEmail` | text | the user of the credentials | The e-mail of your Jira account. In `local` mode the module takes only the stories that are assigned to this account, or that you added by name ([details](how-it-works.md#which-stories-are-yours)). It is not `user.email`, which is the git author. | no |
| `atlassian.auth` | map | none | The login method and its keys | yes |
| `atlassian.auth.method` | `api-token`, `oauth2-3lo` or `oauth2-client-credentials` | none | The login method | yes |
| `atlassian.auth.emailEnv` | variable name | none | The variable with your Atlassian e-mail. Only for `api-token`. | yes, for `api-token` |
| `atlassian.auth.tokenEnv` | variable name | none | The variable with the API token. Only for `api-token`. | yes, for `api-token` |
| `atlassian.auth.cloudId` | text | none | The cloud ID of the site. A scoped API token needs it. Optional for `oauth2-client-credentials`, which finds it by `atlassian.siteUrl`. Not allowed for `oauth2-3lo`. | no |
| `atlassian.auth.clientIdEnv` | variable name | none | The variable with the client ID of the OAuth app or of the service account credential | yes, for both OAuth methods |
| `atlassian.auth.clientSecretEnv` | variable name | none | The variable with the client secret | yes, for both OAuth methods |
| `atlassian.auth.scopes` | list of text | the nine scopes below | The OAuth scopes. Only for `oauth2-3lo`. | no |
| `atlassian.auth.callbackPort` | integer from 0 to 65535 | `8977` | The port of the redirect URL `http://127.0.0.1:<port>/callback`. The OAuth app must list this URL. Only for `oauth2-3lo`. The value 0 picks a free port and is for tests only. | no |

The default scopes are `read:jira-work`, `write:jira-work`, `read:jira-user`, `read:confluence-content.all`, `write:confluence-content`, `read:confluence-space.summary`, `read:confluence-props`, `write:confluence-props` and `offline_access`. The scope `offline_access` gives the refresh token.

### The block jira

All keys of this block are optional. A key in `jira.workflow` applies to every project. A key under `jira.projects` applies to one project only.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `jira` | map | all defaults | The Jira settings | no |
| `jira.label` | text without spaces | `railhand` | The label that starts a story. The module also puts it on sub-tasks. A finished story gets `<label>-done` instead. | no |
| `jira.pollIntervalMinutes` | integer, at least 1 | `10` | The minutes between two polls of Jira. The engine reads this key (`serve/health.ts`), not the module, and it waits this time between two ticks. | no |
| `jira.subTask` | map | the two values below | The sub-task settings | no |
| `jira.subTask.issueType` | text | `Sub-task` | The issue type of the sub-tasks that the module makes | no |
| `jira.subTask.linkType` | text | `Blocks` | The link type that says "is blocked by" between sub-tasks | no |
| `jira.bugIssueTypes` | list of text | `[Bug]` | The issue types that give the story kind `bug`. Any other type gives `feature`. The names ignore case. | no |
| `jira.workflow` | map | empty | The status map for all projects. See [The default status map](#the-default-status-map). | no |
| `jira.workflow.story` | map of state to status | `{}` | The Jira status for a story state. A value is a status name (case does not matter) or a status ID. The value `""` means no change. | no |
| `jira.workflow.subTask` | map of state to status | `{}` | The same for the states of a part, which is a sub-task | no |
| `jira.workflow.answered` | text | `Refined` in the code | The status that tells the module that you answered the questions. The default is in the code and not in the schema, so `railhand config show` does not print it | no |
| `jira.workflow.final` | list of text | `[Closed, Done]` in the code | The statuses that tell the module that a person closed the issue. The default is in the code and not in the schema, so `railhand config show` does not print it. A status that the project does not have gives a warning, also a status of the default list | no |
| `jira.workflow.transitionFields` | map of status to a map of field to value | `{}` | The fields that the module sends when it moves an issue into that status. The value for `resolution` and `priority` is sent as `{ name }`. A status that the project does not have gives a warning. | no |
| `jira.projects` | map of project key to a block | `{}` | One entry for each project, for example `PAY: {}`. The start checks the workflow of each key in this map. | no |
| `jira.projects.workflow` | map | empty | The status map of one project. It has the same keys as `jira.workflow`, and it wins over `jira.workflow`. | no |
| `jira.projects.workflow.story` | map of state to status | `{}` | As `jira.workflow.story`, for this project only | no |
| `jira.projects.workflow.subTask` | map of state to status | `{}` | As `jira.workflow.subTask`, for this project only | no |
| `jira.projects.workflow.answered` | text | the value of `jira.workflow.answered` | As `jira.workflow.answered`, for this project only | no |
| `jira.projects.workflow.final` | list of text | the value of `jira.workflow.final` | As `jira.workflow.final`, for this project only | no |
| `jira.projects.workflow.transitionFields` | map | `{}` | As `jira.workflow.transitionFields`, for this project only | no |

In YAML the project block has the project key between the two words. The path `jira.projects.PAY.workflow.story` is the key `jira.projects.workflow.story` of the table for the project `PAY`.

### The default status map

The module moves the Jira status when the state of a story or of a part changes. The table shows the default status for each state. A state with no status does not change the status of the issue.

| Jira status | Story states | Part states |
|---|---|---|
| `In Progress` | `ANALYZING`, `SPEC_DRAFTING`, `PLANNING`, `IMPLEMENTING`, `REVIEWING` | `PLANNING`, `PLAN_REVIEW`, `CODING`, `GATES`, `AI_REVIEW`, `FIXING`, `PR_REVIEW` |
| `Needs Refinement` | `NEEDS_REFINEMENT` | none |
| `Ready for Development` | none | `PLANNED` |
| `Ready for Review` | `HUMAN_REVIEW`, `REVIEWED` | `HUMAN_REVIEW` |
| `Ready for Testing` | none | `DONE` |
| `BLOCKED` | `BLOCKED` | `BLOCKED` |
| `Closed` | none | `CANCELLED` |
| no change | `SPEC_REVIEW`, `CANCELLED`, `DONE` | `REBASING` |

### The block confluence

All keys of this block are optional.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `confluence` | map | all defaults | The Confluence settings | no |
| `confluence.basePageId` | text | none | The ID of the page under which the spec pages are made. It is the number after `/pages/` in the address of the page. Write it in quotes in YAML. Spec calls fail without it. | no |
| `confluence.status` | map | the three names below | The names of the three page statuses. They must exist in the space. | no |
| `confluence.status.review` | text | `Ready for review` | The status that the module sets on the root page when a spec waits for you | no |
| `confluence.status.approved` | text | `Approved` | The status that means that you approve the spec | no |
| `confluence.status.changes` | text | `Changes requested` | The status that means that you want changes | no |
| `confluence.mermaidMacro` | text | empty | The macro name of a Confluence app that draws Mermaid. With an empty value, a Mermaid block becomes a code macro with the language `mermaid`. | no |

## Environment variables and secrets

A variable `RAILHAND__<PATH>` sets one config key. Use two underscores between levels and one underscore between words. For example, `jira.pollIntervalMinutes` is `RAILHAND__JIRA__POLL_INTERVAL_MINUTES`. The [configuration guide](../../../core-engine/docs/guide/configuration.md) has the full rules. A value is read as YAML.

A variable cannot reach into a map that has free keys, and it cannot reach into `atlassian.auth`. A variable such as `RAILHAND__JIRA__WORKFLOW__STORY__HUMAN_REVIEW` stops the start. Set the whole map with one variable, for example `RAILHAND__JIRA__WORKFLOW__STORY='{HUMAN_REVIEW: Code Review}'`.

| Variable | Config key |
|---|---|
| `RAILHAND__ATLASSIAN__SITE_URL` | `atlassian.siteUrl` |
| `RAILHAND__ATLASSIAN__USER_EMAIL` | `atlassian.userEmail` |
| `RAILHAND__ATLASSIAN__AUTH` | `atlassian.auth` with all its keys, as a YAML map |
| `RAILHAND__JIRA__LABEL` | `jira.label` |
| `RAILHAND__JIRA__POLL_INTERVAL_MINUTES` | `jira.pollIntervalMinutes` |
| `RAILHAND__JIRA__SUB_TASK__ISSUE_TYPE` | `jira.subTask.issueType` |
| `RAILHAND__JIRA__SUB_TASK__LINK_TYPE` | `jira.subTask.linkType` |
| `RAILHAND__JIRA__BUG_ISSUE_TYPES` | `jira.bugIssueTypes` |
| `RAILHAND__JIRA__WORKFLOW__STORY` | `jira.workflow.story` as a YAML map |
| `RAILHAND__JIRA__WORKFLOW__SUB_TASK` | `jira.workflow.subTask` as a YAML map |
| `RAILHAND__JIRA__WORKFLOW__ANSWERED` | `jira.workflow.answered` |
| `RAILHAND__JIRA__WORKFLOW__FINAL` | `jira.workflow.final` |
| `RAILHAND__JIRA__WORKFLOW__TRANSITION_FIELDS` | `jira.workflow.transitionFields` as a YAML map |
| `RAILHAND__JIRA__PROJECTS` | `jira.projects` with all its keys, as a YAML map |
| `RAILHAND__CONFLUENCE__BASE_PAGE_ID` | `confluence.basePageId` |
| `RAILHAND__CONFLUENCE__STATUS__REVIEW` | `confluence.status.review` |
| `RAILHAND__CONFLUENCE__STATUS__APPROVED` | `confluence.status.approved` |
| `RAILHAND__CONFLUENCE__STATUS__CHANGES` | `confluence.status.changes` |
| `RAILHAND__CONFLUENCE__MERMAID_MACRO` | `confluence.mermaidMacro` |

The keys of `atlassian.auth` and the keys below `jira.projects` have no variable of their own. They follow the two rows `RAILHAND__ATLASSIAN__AUTH` and `RAILHAND__JIRA__PROJECTS`. The same holds for the keys below `jira.projects.<KEY>.workflow`. Only the whole block or the whole map has a variable, and its value is YAML text.

The module needs these secrets. The config names the variables and the module reads them at each call. The value goes only in the `Authorization` header, and it is never logged.

| Login method | Variables that the config names | What they hold |
|---|---|---|
| `api-token` | `RAILHAND_ATLASSIAN_EMAIL`, `RAILHAND_ATLASSIAN_TOKEN` | Your Atlassian e-mail and the API token |
| `oauth2-3lo` | `RAILHAND_OAUTH_CLIENT_ID`, `RAILHAND_OAUTH_CLIENT_SECRET` | The client ID and the client secret of your OAuth app |
| `oauth2-client-credentials` | `RAILHAND_ATLASSIAN_CLIENT_ID`, `RAILHAND_ATLASSIAN_CLIENT_SECRET` | The client ID and the client secret of the service account |

The names in the second column are the ones of the examples. You can choose other names. The login `oauth2-3lo` also keeps the access token and the refresh token in the file `oauth.json` in the folder `modules/atlassian` of `workDir`. On Windows the file is `.railhand/atlassian-oauth.json` in your user folder. The file has the mode 600 on macOS and Linux. Never copy it into a repository.

In GitHub Actions use repository secrets with the same names. On a server use the secret store of your platform.

## Full example

This config sets every block. It uses the defaults of most keys, and it changes the status map to show how the keys fit together. The project `PAY` has its own status for the spec review. The project `OPS` uses the map for all projects.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules:
  tracker: atlassian
  notifiers: [jira-mention]
atlassian:
  siteUrl: https://yourcompany.atlassian.net
  userEmail: jdoe@yourcompany.example
  auth:
    method: api-token
    emailEnv: RAILHAND_ATLASSIAN_EMAIL
    tokenEnv: RAILHAND_ATLASSIAN_TOKEN
jira:
  label: railhand
  pollIntervalMinutes: 5
  subTask:
    issueType: Sub-task
    linkType: Blocks
  bugIssueTypes: [Bug, Defect]
  workflow:
    story: { HUMAN_REVIEW: Code Review }
    subTask: { PLANNED: To Do, DONE: Done }
    answered: Refined
    final: [Closed, Done]
    transitionFields: { Done: { resolution: Done } }
  projects:
    PAY:
      workflow:
        story: { SPEC_REVIEW: Spec Review }
    OPS: {}
confluence:
  basePageId: "123456789"
  status:
    review: Ready for review
    approved: Approved
    changes: Changes requested
  mermaidMacro: ""
```

The other two login methods change only the block `atlassian.auth`. For `oauth2-3lo`, run `railhand atlassian login` once after you set the variables. This step opens your browser and asks you to allow the access in your Atlassian account.

```yaml
# example-config
modules:
  tracker: atlassian
atlassian:
  siteUrl: https://yourcompany.atlassian.net
  auth:
    method: oauth2-3lo
    clientIdEnv: RAILHAND_OAUTH_CLIENT_ID
    clientSecretEnv: RAILHAND_OAUTH_CLIENT_SECRET
    callbackPort: 8977
```

A service account needs no login command and no token file. This is the choice for GitHub Actions and for the `service` mode.

```yaml
# example-config
modules:
  tracker: atlassian
atlassian:
  siteUrl: https://yourcompany.atlassian.net
  auth:
    method: oauth2-client-credentials
    clientIdEnv: RAILHAND_ATLASSIAN_CLIENT_ID
    clientSecretEnv: RAILHAND_ATLASSIAN_CLIENT_SECRET
    cloudId: "your-cloud-id"
```

## Next steps

- [How the module works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [The configuration guide of the engine](../../../core-engine/docs/guide/configuration.md)
