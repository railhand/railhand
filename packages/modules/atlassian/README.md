# @railhand/atlassian

Connects the `railhand` orchestrator to Jira (stories, state and notifications) and to Confluence (spec pages and reviews).

## Why this package exists

Many teams keep their stories in Jira and their specs in Confluence. The orchestrator needs to read stories, ask questions, save its state, publish specs and read the review. This module does that through the public Atlassian REST APIs. It is a separate module so that teams that use Markdown files or another tracker do not need it.

## What it does

- Uses Jira as the story tracker: finds stories by a label (a finished story gets the label `<label>-done` instead), reads them, changes their status and adds comments with mentions, sub-tasks, links and attachments.
- Keeps the orchestrator state in a Jira issue property, so no database is needed.
- Publishes the story spec to Confluence pages, reads the page status and the comments of the review.
- Sends notifications as Jira comments that mention a person (the notifier `jira-mention`). It is on whenever the tracker is `atlassian`, so a person learns from the issue that a spec waits for a review.
- Logs in with an API token, with OAuth 2.0 for a person, or with OAuth 2.0 for a service account.
- Adds two commands: `railhand atlassian check-workflow <project>` checks that a Jira project fits the status map, and `railhand atlassian login` logs in with OAuth 2.0 (3LO).
- Gives one section of the page "Settings" (`atlassian.jira-workflow`, "Jira workflow"). A person sets the status map, the answered and final statuses and the transition fields of `jira.workflow` and `jira.projects.<KEY>.workflow` in a form and gets the YAML block. The section only reads Jira.
- Works in all three modes: `local`, `github-actions` and `service`.

## Install

The module is bundled in the `railhand` distribution. You install nothing extra:

```bash
npm install --global @railhand/cli
railhand doctor
```

`railhand doctor` calls Jira with your credentials and shows the user that it found.

To work on the code of this repository, install the workspace from the repository root:

```bash
npm ci --ignore-scripts
```

## Configure

> **Security.** The API token, the OAuth client secret and the OAuth tokens give access to your Jira and Confluence. Put them only in environment variables, never in the config file. The config holds only the names of the variables. The OAuth login keeps tokens in a file with the file mode 600. Give the account only the rights that it needs (see [Credentials](#credentials)).

Set the tracker to `atlassian` and add an `atlassian` block in your config file (by default `~/.railhand/config.yaml`). The block `atlassian` is required. The blocks `jira` and `confluence` are optional:

```yaml
mode: local

user:
  name: jdoe
  email: jdoe@yourcompany.example

modules:
  tracker: atlassian
  agent: claude-code

atlassian:
  siteUrl: https://yourcompany.atlassian.net
  auth:
    method: api-token
    emailEnv: RAILHAND_ATLASSIAN_EMAIL      # the NAME of a variable, never the value
    tokenEnv: RAILHAND_ATLASSIAN_TOKEN

jira:
  projects: { PAY: {} }

confluence:
  basePageId: "123456789"                  # the root page for spec pages
```

Make an API token at <https://id.atlassian.com/manage-profile/security/api-tokens>. Then set the variables, check the project and start:

```bash
export RAILHAND_ATLASSIAN_EMAIL=jdoe@yourcompany.example
export RAILHAND_ATLASSIAN_TOKEN=<your API token>
railhand atlassian check-workflow PAY
railhand doctor
```

Then add the label `railhand` to a Jira issue in project `PAY`. The orchestrator takes the issue as a story. For OAuth 2.0, a scoped token, the status map and all other keys see [Configuration reference](#configuration-reference) and [Credentials](#credentials).

The short steps above work when you may create an API token. For the full guide, and for people who may not create a token, read the next section.

## Setup guide for users

This guide is for a person who runs `railhand` on their own computer (`local` mode) and wants Jira as the story tracker and Confluence for the specs. Do the steps in order. Most steps end with a check, so you know that the step worked. Setup of the AI agent and of GitHub is in the README of `@railhand/cli`.

### Step 1. Collect the values

You need five values. Write them down, you use them in the config.

| Value | Where to find it | Config key |
|---|---|---|
| Site URL | The address in your browser when Jira is open, for example `https://yourcompany.atlassian.net` | `atlassian.siteUrl` |
| Your Atlassian email | Your profile at <https://id.atlassian.com>. The email must be visible in your Jira profile, because the module finds your account by this email | `atlassian.userEmail`. It is not `user.email`: that key is the git author, see [Who you are](../../../docs/identities.md) |
| Jira project key | The letters in front of the number of an issue key (`PAY` in `PAY-12`) | `jira.projects` |
| Base page ID | Open the Confluence page that will hold the specs. The number after `/pages/` in the address is the ID | `confluence.basePageId` (write it in quotes) |
| Cloud ID (only for a scoped token or a service account) | Open `https://yourcompany.atlassian.net/_edge/tenant_info` and copy `cloudId` | `atlassian.auth.cloudId` |

### Step 2. Choose how the orchestrator logs in

The orchestrator needs a way to call Jira and Confluence as you. Choose the first row that fits your situation.

| Your situation | Method | Needs an administrator |
|---|---|---|
| You can create an API token | `api-token` (step 3A) | No |
| Your organization allows only API tokens with scopes | `api-token` with `cloudId` (step 3A) | No |
| You cannot create an API token, but you can create an OAuth 2.0 app | `oauth2-3lo` (step 3B) | Sometimes, to approve the app |
| Everything is blocked for you, or the orchestrator runs on a server or in GitHub Actions | A service account with `oauth2-client-credentials` (step 3C) | Yes |
| Your organization does not allow any program access | Do not use the `atlassian` module. Use the `markdown` tracker (see the README of `@railhand/markdown`) | No |

If you cannot create a token, read [People who cannot create a token](#people-who-cannot-create-a-token) before you start.

### Step 3A. API token

1. Open <https://id.atlassian.com/manage-profile/security/api-tokens> and log in with your account.
2. Choose **Create API token** (a normal token) or **Create API token with scopes** (a scoped token).
3. Give it a name that tells what it is for, for example `railhand-laptop`. Choose an expiry date. A short time is safer. The administrator of your organization may set a maximum.
4. For a scoped token, choose the app **Jira** and **Confluence** and add these scopes: `read:jira-work`, `write:jira-work`, `read:jira-user`, `read:confluence-content.all`, `write:confluence-content`, `read:confluence-space.summary`, `read:confluence-props` and `write:confluence-props`.
5. Choose **Create** and copy the token at once. Atlassian shows it only one time. If you lose it, make a new one.
6. Keep the token as described in [Step 4](#step-4-keep-the-secrets). Use these config lines:

```yaml
atlassian:
  siteUrl: https://yourcompany.atlassian.net
  auth:
    method: api-token
    emailEnv: RAILHAND_ATLASSIAN_EMAIL
    tokenEnv: RAILHAND_ATLASSIAN_TOKEN
    # cloudId: "<cloud ID>"      # remove the # for a scoped token
  userEmail: jdoe@yourcompany.example
```

When the token expires, the calls fail with HTTP 401. Make a new token and replace the value.

### Step 3B. OAuth 2.0 with your own login (no API token)

Use this when the button to create an API token is missing or refused. You create a small OAuth app that only you use. The orchestrator then logs in through your browser, like any other web login. The login is done once and the orchestrator renews the access by itself.

1. Open <https://developer.atlassian.com/console/myapps/>. Choose **Create** and **OAuth 2.0 integration**. Give it a name, for example `railhand-jdoe`.
2. Open **Authorization**, choose **Add** for OAuth 2.0 (3LO) and enter the callback URL `http://127.0.0.1:8977/callback`. The address must be exactly this. The orchestrator opens a small server on your computer for this address, only while you log in.
3. Open **Permissions**. Add **Jira API** and **Confluence API** and choose **Configure** for each. Add the classic scopes: `read:jira-work`, `write:jira-work`, `read:jira-user`, `read:confluence-content.all`, `write:confluence-content`, `read:confluence-space.summary`, `read:confluence-props` and `write:confluence-props`.
4. Open **Settings** and copy the **Client ID** and the **Secret**. Keep both as secrets (see [Step 4](#step-4-keep-the-secrets)) in the variables `RAILHAND_OAUTH_CLIENT_ID` and `RAILHAND_OAUTH_CLIENT_SECRET`.
5. Use these config lines:

```yaml
atlassian:
  siteUrl: https://yourcompany.atlassian.net
  auth:
    method: oauth2-3lo
    clientIdEnv: RAILHAND_OAUTH_CLIENT_ID
    clientSecretEnv: RAILHAND_OAUTH_CLIENT_SECRET
    callbackPort: 8977
  userEmail: jdoe@yourcompany.example
```

6. Export the two variables and run `railhand atlassian login`. The browser opens. If it does not open, copy the address that the terminal prints. On Linux the module starts `xdg-open` in its own process group and never stops it, so the browser stays open. Choose the site of your `siteUrl` (not another site) and accept. When the browser says that the login is done, the terminal shows the result.
7. Run `railhand doctor`. It must print your name and the Confluence space.

The tokens are saved in the file `oauth.json` in the folder `modules/atlassian` of the work folder (`workDir`). The file has the mode 600. The access token lives 60 minutes and the module renews it by itself. If you do not use the orchestrator for about 90 days, the renewal stops and you must run the login again.

Possible problems:

- The consent page says that you cannot use the app or that an administrator must approve it. Your organization restricts OAuth apps. Ask the administrator to approve your app, or use step 3C. A text you can send is in [Ask your administrator](#ask-your-administrator).
- The browser shows a redirect error. The callback URL in the app and `callbackPort` in the config must be the same. If port 8977 is busy, change both.
- Only one orchestrator process should use one `oauth.json`, because each renewal replaces the refresh token.

This method is covered by tests with a fake token server. It is not checked against a real Atlassian site yet. If it fails for you, keep the text of the error and report it.

### Step 3C. Service account (for a server, GitHub Actions or when a person cannot get access)

A service account is a robot account with its own OAuth credential. Only an administrator can make it.

1. The administrator opens <https://admin.atlassian.com>, goes to **Directory**, **Service accounts**, and makes an account, for example `railhand-bot`.
2. The administrator makes an OAuth 2.0 credential for the account with the same scopes as in step 3B, but without `offline_access`.
3. The administrator adds the account to your Jira project (with the rights in [Credentials](#credentials)) and to your Confluence space.
4. You get the client ID and the client secret. Keep them as secrets in `RAILHAND_ATLASSIAN_CLIENT_ID` and `RAILHAND_ATLASSIAN_CLIENT_SECRET`.
5. Use these config lines. There is no login command and no token file:

```yaml
atlassian:
  siteUrl: https://yourcompany.atlassian.net
  auth:
    method: oauth2-client-credentials
    clientIdEnv: RAILHAND_ATLASSIAN_CLIENT_ID
    clientSecretEnv: RAILHAND_ATLASSIAN_CLIENT_SECRET
    # cloudId: "<cloud ID>"      # optional, else it is found by the site URL
```

Stories are still found by the label. In `local` mode the module keeps only the stories that are assigned to the account `atlassian.userEmail`, or that you added by name. So a service account on a laptop needs `atlassian.userEmail` with your own e-mail. For a shared server use `mode: service` (see the README of `@railhand/cli`). The service account is the author of the comments and of the spec pages.

This method is covered by tests with a fake server. The first real request is a human step and is not checked yet.

### People who cannot create a token

Some organizations block API tokens (for security rules) or allow only short tokens. Then these options are available. They are listed from the easiest to the hardest.

1. **Ask for a token to be allowed.** An administrator can allow API token creation for your account or for a group. A text for this request is in [Ask your administrator](#ask-your-administrator).
2. **Use OAuth 2.0 with your own login** (step 3B). It needs no API token. It needs an OAuth app that your organization allows.
3. **Use a service account** (step 3C). It needs an administrator once.
4. **Use the `markdown` tracker.** Stories and specs are files on your computer. You lose the Jira and Confluence part, but the rest of the orchestrator works the same.

**A token copied from the browser is not supported, and it is not advised.** You can see session cookies or temporary tokens in the developer tools of the browser, for example `cloud.session.token`. The module has no auth method for them, and it does not read them. The reasons:

- A session cookie is your full login, not a limited key. It has none of the scopes or the expiry date of an API token, and it also reaches everything that your single sign-on and multi-factor login protect.
- It ends after some hours or when you log out, and it cannot be renewed by a program. The orchestrator runs for many hours, so it would stop in the middle of a story.
- Atlassian does not offer cookie login for scripts. A change in the web page can break it without notice.
- If your organization blocked API tokens on purpose, a session cookie goes around that rule. This can break the security policy of your company, even if it works on a technical level.

If the options above do not fit, talk to your administrator or security team. They can say which way is allowed.

### Ask your administrator

You can copy this text and change the names:

> Hello, I want to use the open source tool `railhand` with our Jira project `PAY` and our Confluence space `ENG`. The tool calls the public Atlassian REST API with a login that is limited to these two products. Please choose one of these options.
>
> 1. Allow me to create an API token (with scopes `read:jira-work`, `write:jira-work`, `read:jira-user` and the Confluence content scopes), with an expiry date that your policy allows.
> 2. Or approve my OAuth 2.0 (3LO) app `railhand-jdoe` for our site, with the same scopes.
> 3. Or make a service account with an OAuth 2.0 credential and add it to the project `PAY` and the space `ENG`.
>
> The tool needs these rights: browse and create issues, edit and transition issues, add comments, create attachments, link issues, and in Confluence add pages, page properties and change the page status.

### Step 4. Keep the secrets

The token, the client secret and the refresh token give access to your Jira and Confluence. The config file holds only the names of the variables. It never holds a value. Never put a secret into a repository, into a chat or into a ticket.

On macOS or Linux, keep the values in a file that only you can read:

```bash
mkdir -p ~/.railhand
umask 077
cat > ~/.railhand/atlassian.env <<'EOF'
export RAILHAND_ATLASSIAN_EMAIL=jdoe@yourcompany.example
export RAILHAND_ATLASSIAN_TOKEN=<your token>
EOF
chmod 600 ~/.railhand/atlassian.env
```

Load the file in the shell that starts `railhand`:

```bash
source ~/.railhand/atlassian.env
```

A better place on macOS is the Keychain. Save the secret once. The command asks for the value, so it does not stay in your shell history:

```bash
security add-generic-password -a "$USER" -s railhand-atlassian-token -w
export RAILHAND_ATLASSIAN_TOKEN="$(security find-generic-password -s railhand-atlassian-token -w)"
```

In GitHub Actions use repository secrets with the same variable names. On a server use the secret store of your platform (for example a Kubernetes secret).

### Step 5. Prepare Jira and Confluence

1. **Jira statuses.** The default status map needs these statuses in the workflow of the project: `In Progress`, `Needs Refinement`, `Refined`, `Ready for Review`, `BLOCKED`, `Ready for Development`, `Ready for Testing` and `Closed` (the full map is in the spec, section 3.1). The issue types `Story` and `Sub-task` and the link type `Blocks` must exist. Names of your project can differ. Then map them in `jira.workflow` (see [Configuration reference](#configuration-reference)). A project that has no `Needs Refinement` or `Refined` status works with the labels `ai-needs-refinement` and `ai-refined`.
2. **Jira rights.** Your account needs the rights listed in [Credentials](#credentials). `check-workflow` tests the two that are most often missing.
3. **Confluence statuses.** The three page statuses (default names `Ready for review`, `Approved` and `Changes requested`) must exist in the space. Open the space, **Space settings**, **Content statuses** and add the missing ones. The API cannot add them. If the space cannot have the names, map your own names in `confluence.status`, for example `{ review: Ready for review, approved: Verified, changes: In progress }`.
4. **Base page.** Make an empty page that only holds the spec pages. The orchestrator makes one child page for each story. Give the page a clear name, for example `AI specs`.

### Step 6. The full config

Save this as `~/.railhand/config.yaml` and change the values. It uses the API token. For another method, change the `auth` block as in step 3B or 3C.

```yaml
mode: local

user:
  name: jdoe
  githubLogin: jdoe
  email: jdoe@yourcompany.example

modules:
  tracker: atlassian
  agent: claude-code
  notifiers: [desktop, jira-mention]

repositories:
  roots: [~/projects]

codeHosts:
  - id: public
    type: github
    apiUrl: https://api.github.com
    orgs: [yourcompany]
    botReviewer: none
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }

atlassian:
  siteUrl: https://yourcompany.atlassian.net
  auth:
    method: api-token
    emailEnv: RAILHAND_ATLASSIAN_EMAIL
    tokenEnv: RAILHAND_ATLASSIAN_TOKEN
  userEmail: jdoe@yourcompany.example

jira:
  label: railhand
  pollIntervalMinutes: 1       # a short time is good for a first test. The default is 10
  projects:
    PAY: {}

confluence:
  basePageId: "123456789"
  status: { review: Ready for review, approved: Approved, changes: Changes requested }
```

### Step 7. Check the setup and start

```bash
source ~/.railhand/atlassian.env
railhand config show                      # shows the merged config and no secret
railhand atlassian check-workflow PAY     # exit code 0: the project is ready
railhand doctor                           # the line "atlassian: ok" names your Jira user and the space
railhand serve
```

If a check prints an `ERROR:` line, fix it before you go on. The text says what is missing. The most common lines are a missing Jira status, a missing right and a missing Confluence status. `check-workflow` runs fast and changes nothing, so you can repeat it.

### Step 8. Work with a story

1. Make a Jira issue of the type Story. Write what you want in the description. Add one line `repository: public:yourcompany/your-repo` (the code host ID, the owner and the repository). Without this line the first questions ask for the repository.
2. Add the label `railhand` and assign the issue to yourself. In `local` mode the orchestrator takes only your stories within the poll time. You can also run `railhand start PAY-123`, then the assignee does not matter. See [Which stories are yours](docs/how-it-works.md#which-stories-are-yours).
3. When the story status is `Needs Refinement`, open the issue. The orchestrator wrote **one comment** with the questions `Q1`, `Q2` and so on, and mentioned you. Each question has a context text and a list of options with the letters `A`, `B`, `C` and so on. The last letter is always "other". Answer in **one comment**. Start each answer on a new line with the question number, then the letter of your choice. For "other", write its letter and your own text. A short note after the letter is fine:

```text
Q1: B
Q2: C, but only for new orders
Q3: D, my own answer with more words
```

The orchestrator saves each answer in `decisions.md` (the page "Clarifications log" in Confluence) with the question, the context, all options, your words and the text of the option that you chose. Nobody needs to look up what `B` meant.

   Each comment of the orchestrator ends with a small paragraph in light gray text that starts with `railhand:`. It is a marker, and Jira cannot hide text, so you see it. Do not delete it. The orchestrator uses it to find its own comments.

4. Set the Jira status to `Refined`. The orchestrator never sets this status itself. Without this step it waits.
5. The first question round is the approval of the commands of the repository profile. Answer it with `Q1: approve`, or with `Q1: change` and the new commands.
6. When the spec is ready, open the base page in Confluence. There is a root page for your story and one page for each part. Read them. Write your comments on the pages to ask for changes, and set the Confluence status of the **root page** to `Changes requested`. To accept the spec, set the status of the root page to `Approved`. The orchestrator reads only the status of the root page.
7. The orchestrator makes a sub-task for each part and opens a draft pull request. The story ends in `HUMAN_REVIEW` (the Jira status that the map names for it). Review and merge the pull requests yourself.

### Step 9. Remove access

When you stop to use the orchestrator, remove the label `railhand` from open stories, stop `railhand serve` and remove the access:

- API token: open the token page of step 3A and choose **Revoke**.
- OAuth 2.0 (3LO): delete the app in the developer console, and delete the file `oauth.json`.
- Service account: ask the administrator to remove the credential.
- Delete the environment file or the Keychain entry.

## Make changes

Code is in `src/`:

- `src/index.ts`, `src/client.ts`, `src/config.ts`: the module provider, the HTTP client and the config schema.
- `src/jira/`: one file for each part of the issue tracker, the state store, and the Markdown to ADF converter (`adf.ts`).
- `src/confluence/`: the docs store, pages, page status, comments and the Markdown to Confluence storage format converter.
- `src/auth/`: one file for each auth method (`api-token.ts`, `oauth2-3lo.ts`, `client-credentials.ts`) and `index.ts` with `createAuth`.
- `src/commands/`: `railhand atlassian login` and `check-workflow`. `src/mention.ts` is the notifier `jira-mention`.
- `src/settings/`: the settings section `atlassian.jira-workflow` (`section.ts`), the view (`view.ts`, `mapping.ts`), the typed draft (`draft.ts`), the choices and status lists (`choices.ts`), the layers of the status map (`layers.ts`), the check rules (`validate.ts`), the YAML change (`changes.ts`) and what was read from Jira (`knowledge.ts`). `src/jira/projects.ts` reads the project list, the statuses and the rights.
- `test/`: tests with a stateful fake Jira (`fake-jira.ts`), a fake Confluence (`fake-confluence.ts`) and a fake token endpoint (`oauth-rig.ts`) on `127.0.0.1`. No test calls a real site.

Write the test first, then the code. The full rules are in [AGENTS.md](AGENTS.md).

The most typical change is a new auth method:

1. Write a failing test in `test/` that uses the fake token endpoint `test/oauth-rig.ts`, like `test/client-credentials.test.ts`.
2. Add a new case to `AuthSchema` in `src/config.ts` and a new file in `src/auth/`.
3. Add the method to `createAuth` in `src/auth/index.ts`. The method gives the `Authorization` header and the base URLs at each call.
4. Describe the method in [Credentials](#credentials) and run the commands in the next section.

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/atlassian
npx eslint packages/modules/atlassian
npm test -w @railhand/atlassian
npm run build -w @railhand/atlassian
```

Run one test file:

```bash
node --test --conditions=source packages/modules/atlassian/test/status.test.ts
```

On a Mac whose default Node.js is older than 24.12, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Documentation

The pages of `docs/` explain the module for a person who uses `railhand`. Start with the overview. This README keeps the long setup guide for each login method.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its ports and modes, where it fits and what you need |
| [docs/configuration.md](docs/configuration.md) | All keys of the blocks `atlassian`, `jira` and `confluence`, the variables and the examples |
| [docs/how-it-works.md](docs/how-it-works.md) | The flow of a story, the functions, the data that the module keeps and its limits |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What the checks print and the causes and fixes of common problems |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin). |
| Module ID | `atlassian` (adapters `jira`: `IssueTracker` and `StateStore`, `confluence`: `DocsStore`, `jira-mention`: `Notifier`) |
| Commands | `check-workflow`, `login` |
| Modes | `local`, `github-actions`, `service` |
| Milestone | M3 (`oauth2-client-credentials`: M5) |
| License | Apache 2.0 |
| Spec | [atlassian.md](../../../docs/spec/packages/atlassian.md) |

**What it has.** The Jira tracker, the state store in issue properties, the status map, comments with mentions, sub-tasks, links, attachments, Markdown to ADF, the command `check-workflow`, the Confluence `DocsStore` (pages, page status, comments), Markdown to the Confluence storage format, the notifier `jira-mention`, the command `railhand atlassian login`, and three auth methods: `api-token`, `oauth2-3lo` and `oauth2-client-credentials` (for a service account). The module uses only the public Jira REST API v3 and Confluence REST API v1 through `ModuleContext.http`.

## Configuration reference

The module reads the three config blocks `atlassian`, `jira` and `confluence`. Only `atlassian` is required.

```yaml
modules: { tracker: atlassian }
atlassian:
  siteUrl: https://yourcompany.atlassian.net      # required
  auth:                                           # required
    method: api-token
    emailEnv: RAILHAND_ATLASSIAN_EMAIL             # the name of a variable, never the value
    tokenEnv: RAILHAND_ATLASSIAN_TOKEN
    # cloudId: "<cloud ID>"                       # only for a scoped token (see Credentials). oauth2-3lo has no such key
    # --- or OAuth 2.0 (3LO), then run `railhand atlassian login` once ---
    # method: oauth2-3lo
    # clientIdEnv: RAILHAND_OAUTH_CLIENT_ID        # names of variables, never the values
    # clientSecretEnv: RAILHAND_OAUTH_CLIENT_SECRET
    # scopes: [read:jira-work, write:jira-work, ..., offline_access]   # default list, see Credentials
    # callbackPort: 8977                          # default. 0 (a free port) is for tests only, see Credentials
    # --- or a service account, for GitHub Actions and service mode (no login, no file) ---
    # method: oauth2-client-credentials
    # clientIdEnv: RAILHAND_ATLASSIAN_CLIENT_ID    # names of variables, never the values
    # clientSecretEnv: RAILHAND_ATLASSIAN_CLIENT_SECRET
    # cloudId: "<cloud ID>"                       # optional, else it is found with accessible-resources
  # userEmail: jdoe@yourcompany.example           # your Jira account (not the git author). Local mode: the assignee whose stories are tracked
jira:
  label: railhand                                  # default
  pollIntervalMinutes: 10                         # default
  subTask: { issueType: Sub-task, linkType: Blocks }   # defaults
  bugIssueTypes: [Bug]                            # default, these issue types give the story kind bug
  workflow:                                       # all projects, all keys are optional
    story: { HUMAN_REVIEW: Code Review }          # state: status name (any case) or status ID. "" means no change
    subTask: { PLANNED: To Do, DONE: Done }
    answered: Refined                             # default
    final: [Closed, Done]                         # default
    transitionFields: { Done: { resolution: Done } }   # fields of the transition into a status
  projects:                                       # default {}, the same keys as `workflow`, for one project
    PAY: { workflow: { story: { SPEC_REVIEW: Spec Review } } }
confluence:                                       # the DocsStore and `check()` use it
  basePageId: "123456789"                         # required to publish specs, the root page under which the spec pages are made
  status: { review: Ready for review, approved: Approved, changes: Changes requested }
  mermaidMacro: ""                                 # empty: a code macro with language mermaid. Else the macro name of a Confluence app
```

The default status map is the one of the spec (section 3.1). A state that is not in the map does not change the status (`SPEC_REVIEW`, `CANCELLED` and `DONE` of a story, and `REBASING` of a part). The order of the layers is: defaults, then `jira.workflow`, then `jira.projects.<KEY>.workflow` for the keys of that project only. In `transitionFields` the status names ignore case, so `done` in a project replaces `Done` of all projects.

A key that ends with `Env` holds the name of an environment variable. The name must match `^[A-Z][A-Z0-9_]*$` (capital letters, digits and `_`, starting with a letter).

Defaults that `railhand config show` does not print:

- `jira.workflow.answered` (`Refined`) and `jira.workflow.final` (`[Closed, Done]`) have their defaults in the code of the module, not in the config schema. So `config show` prints them only when your config sets them.
- `jira.pollIntervalMinutes` is read by the engine (`serve/health.ts`) for the poll time and the heartbeat of `serve`, not by the module.

Environment variables (`RAILHAND__<PATH>`, see the [configuration guide](../../core-engine/docs/guide/configuration.md)) work for the keys of a plain block, for example `RAILHAND__ATLASSIAN__SITE_URL`, `RAILHAND__ATLASSIAN__USER_EMAIL`, `RAILHAND__JIRA__POLL_INTERVAL_MINUTES` and `RAILHAND__CONFLUENCE__STATUS__REVIEW`. They do not work for the keys inside `atlassian.auth` or inside a map with free keys (`jira.projects`, `jira.workflow.story`, `jira.workflow.subTask`, `jira.workflow.transitionFields`). `RAILHAND__ATLASSIAN__AUTH__METHOD` stops the start with `No config key matches this variable`. Only the whole block or the whole map has a variable, and its value is YAML text, for example `RAILHAND__ATLASSIAN__AUTH='{method: api-token, emailEnv: RAILHAND_ATLASSIAN_EMAIL, tokenEnv: RAILHAND_ATLASSIAN_TOKEN}'` or `RAILHAND__JIRA__PROJECTS='{PAY: {}}'`.

`atlassian.userEmail` is an addition to the spec. In `local` mode the module tracks only the stories that are assigned to this user, or that this user added by name. Without it the user of the credentials (`GET /rest/api/3/myself`) is used. You set it in the `atlassian` block, or with the variable `RAILHAND__ATLASSIAN__USER_EMAIL` when it must be a secret. The engine asks the module for this account with `currentUser` (AC-1810.3), so this key is the only place for your Jira e-mail. `user.email` is the e-mail of the git author. It is never used to look for a Jira account and it can be another address. See [Who you are](../../../docs/identities.md).

The notifier `jira-mention` is on whenever `modules.tracker` is `atlassian` (AC-1805.2). The engine adds it after the notifiers of `modules.notifiers` when you do not list it, as it does with `markdown-attention` for the tracker `markdown`. You can still list it to set its place in the order, for example `modules.notifiers: [desktop, jira-mention]`. For a question round the person gets two comments: the question comment of the tracker and a short notice of this notifier.

## Credentials

- `auth.emailEnv` and `auth.tokenEnv` name two environment variables. The module reads them at each call. Make the token at <https://id.atlassian.com/manage-profile/security/api-tokens>. The calls use basic auth with `email:token`.
- A normal API token works against `siteUrl` (`https://<site>/rest/api/3/...` and `https://<site>/wiki/rest/api/...`).
- A scoped API token needs the gateway. Set `auth.cloudId` and the module uses `https://api.atlassian.com/ex/jira/<cloudId>` and `https://api.atlassian.com/ex/confluence/<cloudId>/wiki`. The cloud ID is in `https://<site>/_edge/tenant_info`. The classic scopes are `read:jira-work`, `write:jira-work` and `read:jira-user`. The Confluence scopes are listed under `oauth2-3lo` below.
- `oauth2-3lo` (OAuth 2.0 with a person logging in). Make an OAuth 2.0 (3LO) app at <https://developer.atlassian.com/console/myapps/>, add the callback URL `http://127.0.0.1:8977/callback` (the same port as `callbackPort`) and the scopes. Atlassian accepts only a redirect URL that the app lists, so use a fixed port. `callbackPort: 0` (a free port) is for tests only and cannot work with a real app. Put the client ID and the client secret in two environment variables and name them in `clientIdEnv` and `clientSecretEnv`. Then run `railhand atlassian login`. It opens the browser, gets the code on `http://127.0.0.1:<port>/callback`, finds the cloud ID of `siteUrl` and keeps the tokens in `<dataDir>/oauth.json` (`<home>/.railhand/atlassian-oauth.json` on Windows) with the file mode 600. The module refreshes the access token one minute before it expires and keeps the new refresh token. The calls go to `https://api.atlassian.com/ex/jira/<cloudId>` and `.../ex/confluence/<cloudId>/wiki`. The default scopes are `read:jira-work`, `write:jira-work`, `read:jira-user`, `read:confluence-content.all`, `write:confluence-content`, `read:confluence-space.summary`, `read:confluence-props`, `write:confluence-props` and `offline_access` (needed for the refresh token). The scope list for the Confluence status calls is not checked against a real site yet (see `e2e/SMOKE.md`).
- `oauth2-client-credentials` (OAuth 2.0 for a service account, no person). Make a service account and an OAuth 2.0 credential for it in the Atlassian administration (admin.atlassian.com, Directory, Service accounts), give the credential the scopes of the table above without `offline_access`, and put the client ID and the client secret in two environment variables named in `clientIdEnv` and `clientSecretEnv`. The module asks `https://api.atlassian.com/oauth/token` with `grant_type: client_credentials`, the client ID, the client secret and `audience: api.atlassian.com`. The token lives 60 minutes and is kept in memory only. The module asks for a new one 5 minutes before the end. There is no login command and no token file, so it works in a job with a fresh work folder. The cloud ID is `auth.cloudId` or the one that `accessible-resources` gives for `siteUrl`. The calls go to `https://api.atlassian.com/ex/jira/<cloudId>` and `.../ex/confluence/<cloudId>/wiki`. The service account must be added to the Jira project and to the Confluence space like a person.
- The user needs, in each Jira project, the rights Browse projects, Create issues, Edit issues, Transition issues, Add comments, Create attachments and Link issues. `check-workflow` tests "Create attachments" and "Link issues". It also reads "Delete own attachments" and "Edit issues" and only warns when one is missing: the module deletes old copies of `state-history.json`, and it changes the label of a finished story from `jira.label` to `<jira.label>-done`.
- In Confluence the user needs the right to add pages under the base page, to add page properties and to change the page status in the space.
- The token goes only in the `Authorization` header to the host of `siteUrl` (or the gateway). It is never logged.

## `doctor`

`railhand doctor` and the start of `serve` call `check()`. It runs `GET /rest/api/3/myself` and prints the user. When `confluence.basePageId` is set, it reads that page with `expand=space`, prints the space key and checks that the three names of `confluence.status` exist in the space (`GET /wiki/rest/api/space/<key>/state`, names without case). A missing name makes the check fail. For each project key under `jira.projects` it runs the workflow check of `check-workflow`. A missing status or right makes the check fail. Without any project in `jira.projects` it only warns that no workflow was checked and names `railhand atlassian check-workflow <project>`. It also warns about each key of `workflow.story` and `workflow.subTask` that is not a state, for example a typo, because such a key has no effect. `run-once` does not run the check.

`railhand atlassian check-workflow <project>` checks one project. It reads `GET /rest/api/3/project/<key>/statuses` and `GET /rest/api/3/mypermissions` and prints `ERROR:` lines for each mapped status that is missing for an issue type of the project (all issue types except sub-tasks and `Epic` for stories, the type of `jira.subTask.issueType` for sub-tasks) and for a missing right. Exit code 0: ready, 1: errors, 2: wrong call. A missing `Needs Refinement` or answered status is only a warning, because the labels `ai-needs-refinement` and `ai-refined` replace them. A status of `final` or `transitionFields` that no issue type of these has is also only a warning (`WARNING:` line), also for the default list `[Closed, Done]`. With `confluence.basePageId` the command also checks the three Confluence status names and prints an `ERROR:` line for each missing name.

## Limits per system

- Search: `POST /rest/api/3/search/jql` with `nextPageToken`, 100 issues per page. The module stops at 20 pages (2000 issues) and logs a warning.
- Issue property: at most 32768 bytes. The module keeps the last 20 history entries in it and the full history in the attachment `state-history.json`. A larger record fails with kind `permanent` and the size.
- Attachments: the limit of the site (`GET /rest/api/3/attachment/meta`). A larger file fails with kind `permanent` before anything is deleted. `attach` uploads the new file first and then deletes the old attachments with the same name, so a failed upload keeps the old file.
- Rate limits: Jira Cloud answers 429 with `Retry-After`. `ctx.http` retries and the error has kind `transient`.
- Each poll reads one property for each changed issue and each new labeled issue. The module remembers issues that it saw with a property, so a start search costs one call for each issue that was never seen.

- Confluence: a page list answers 50 pages at a time and the module follows the paging. One publish costs a few calls for each spec page (list children, create or update, property, status). A page with the same content gets no new version. Comments are read with 100 for each call.
- Confluence page titles are unique in a space, so the module uses `<key>: <heading>`, `<key> part NN: <title>` and `<key> Clarifications log`. A title is cut at 255 characters.
- OAuth: the access token lives 60 minutes. The refresh token is replaced at each refresh, so only one process should use one `oauth.json` for a long time.

## Troubleshooting

- `The environment variable X is not set or empty`: export the variable that `auth.emailEnv` or `auth.tokenEnv` names in the shell that starts `railhand`.
- `check()` fails with HTTP 401: the email or the token is wrong. A scoped token also needs `auth.cloudId`. A token that has expired also gives 401, so make a new one.
- You cannot create an API token: see [People who cannot create a token](#people-who-cannot-create-a-token) for OAuth 2.0, a service account and the text for your administrator.
- The approval round or a question round does not move after you answered: check that the answer comment has the lines `Q1: ...` and that the Jira status is `Refined` (see step 8 of the [Setup guide](#setup-guide-for-users)).
- `BLOCKED: ... has no direct transition from "A" to "B"`: the Jira workflow has no transition from the current status straight to the target status. Add the transition, or change `jira.workflow` so that the state maps to a status that can be reached. The engine blocks the story or part with this text.
- `check-workflow` says a status does not exist: the status is not in the workflow of that issue type. Add it, or set the state to another status, or to `""` for no change.
- A person changed a status and nothing happens: only the signals of FR-1804 count (`Needs Refinement`, the answered status, `BLOCKED`, the `final` statuses). Other changes are logged.
- `The Atlassian token request was refused (HTTP 401 ...)`: the method is `oauth2-client-credentials` and the client ID or the secret is wrong, or the credential was removed. Check the two variables.
- `The service account has no access to <site>`: the credential belongs to another site, or the service account is not added to the site. Check `siteUrl` and the product access of the account.
- `No Atlassian login was found ... Run "railhand atlassian login"`: the method is `oauth2-3lo` and `oauth.json` is missing. Run the login. The same text appears when the refresh failed (the refresh token expired after 90 days without use, or the access of the app was removed). A short outage of Atlassian (HTTP 429, 5xx or a network error) is not this error. It is a `transient` error and the engine tries again.
- `The token file ... has schemaVersion N`: `oauth.json` was written by another version of `railhand`. Use the newer `railhand`, or delete the file and run the login on purpose. The module never replaces such a file by itself.
- The login says the state is wrong or the browser shows a redirect error: the callback URL of the OAuth app must be exactly `http://127.0.0.1:<callbackPort>/callback`. If the port is busy, change `callbackPort` and the app.
- The login says "no access to <site>": the person chose another site on the Atlassian page. Run the login again and choose the site of `siteUrl`.
- `The Confluence status "X" ... does not exist in the space`: add the status in the space settings (content statuses), or change `confluence.status`. Run `railhand atlassian check-workflow <project>` to check again.
- `confluence.basePageId is not set`: the `DocsStore` needs the base page. Set the ID of the page under which the spec pages are made.
- Questions are not found after a person answered: each answer must start a line with the question number, for example `Q1: my answer` in a comment after the question comment.

## Chosen details

The spec leaves these details open. Each one was chosen as the simplest solution that changes no contract, test or gate.

- **Slug check.** `ConfluenceDocsStore.publishSpec` refuses a part slug that does not match `^[a-z0-9][a-z0-9-]{0,62}$` before it creates a page. The slug is only a label in a page property and in review comments, but it comes from an agent result. The Jira attachment names (`spec-NN-<slug>.md`) are made from the checked slug in core-engine.
- **State layout.** The property `railhand` of a story is `{ schemaVersion, kind: "story", owner, added?, historyTotal?, record? }`. `acceptStart` writes it without `record`, so the issue is no longer a start. `added` is true for a story that a person added by name, and `save` keeps it. `save` adds the record with the last 20 history entries. `load` reads `state-history.json` only when `historyTotal` is larger than the entries in the record. The attachment is written before the property, so a reader never sees a cut history without its file. `readIssue` does not list this file, so it is not an input of the agents. The property of a sub-task is `{ schemaVersion, kind: "part", storyKey, number, state, specHash }` and a new sub-task gets it inside the create call, so a retry cannot make a second one. `record.revision` grows by one and the passed object gets the new value.
- **Owner.** In `local` mode the owner of a start is the configured account. In the other modes it is the Jira account ID of the user who added the label (the last `labels` entry of the change log that added it, else the reporter).
- **Stories of one account (`local` mode).** `findStarts`, `listChanged` and `listActive` use one rule (`src/jira/ownership.ts`): a story that the account added by name is its own, a story with a record stays with the account that started it, and else the assignee decides. Jira cannot filter by the property, so the module filters after the search.
- **Finding starts.** The JQL is `labels = "railhand" ORDER BY created DESC`. Jira cannot search the property, so the module reads the property of each issue that it has not seen yet.
- **Polls.** `listChanged(since)` subtracts 5 minutes from `since` and formats the time in the time zone of `GET /myself`. It returns the story key also for a changed sub-task (sub-tasks carry the label, so one query sees both).
- **Hidden marker.** ADF cannot hide text. The marker paragraph is the last paragraph of the comment, in a light grey text colour. A question round also has the paragraph `railhand-questions: <id>, <id>` before the marker, so `readAnswers` can map `Q1`, `Q2` to the question IDs.
- **Answers.** `readAnswers` reads comments after the question comment, skips comments of the module (a marker line at the start or at the end, see `Hidden marker`), and takes lines that start with `Q<n>:` (also `Q<n>.`, `Q<n>)` and `Q<n> -`). A later answer to the same question wins. It returns the answers that exist, even when not all questions have one. A comment of a person that only has the text `railhand:` inside a sentence is still read.
- **Users.** `findUserByEmail` only takes an active account of the type `atlassian`, never an `app` or `customer` account. The email must match without case. One such user without a visible email is also taken, because Jira finds a user by a hidden email but does not show it. A result without `accountType` is read as `atlassian`.
- **No transition.** `setStatus` throws an `OrchError` of kind `permanent` with a message that starts with `BLOCKED:` and names both statuses. The engine blocks the story or part on a permanent error. `setStatus` always reads the issue first (the issue type tells story from sub-task and the status tells whether a call is needed), so a state without a target in the map still checks that the issue exists.
- **Labels instead of statuses.** When `NEEDS_REFINEMENT` maps to `""` or to a status that the project does not have (`GET /project/<key>/statuses`), the module adds `ai-needs-refinement` and returns it in `ExpectedStatus.labels`. The label `ai-refined` then gives the signal `answered`. It also gives `answered` when the project has no answered status, even when the question was asked with a status. Any later `setStatus` of the story removes `ai-needs-refinement` and `ai-refined`. The module never sets the answered status.
- **Links.** `setBlockedBy(key, blockers)` creates a link with the blocker as `inwardIssue` and `key` as `outwardIssue`, so `key` shows "is blocked by" the blocker. It keeps the blocker keys of its own links in the issue property `railhand-links` and removes only these. A real Jira checked this direction in the manual smoke test (TC-2213).
- **Transition fields.** The value of `resolution` and `priority` is sent as `{ name }`. Other values are sent as written in the config.
- **Kinds.** An issue type from `jira.bugIssueTypes` (default `Bug`) is a `bug`, all others are a `feature`. The kind `review` comes from the analysis, not from the type.
- **Priority.** The position in `GET /rest/api/3/priority`. A missing or unknown priority is 3.
- **Time.** All times from Jira are turned into UTC ISO strings with `Z`.
- **Property checks.** The properties `railhand` and `railhand-links` are checked with a schema. A `schemaVersion` above 1 or a value of an unknown shape is a `permanent` error that names the issue. The module never takes such an issue as a new start and never overwrites its property. The poll (`findStarts` and `listChanged`) skips an issue with a bad property, writes a warning with the issue and the property, and goes on with the other issues. Fix or remove the property by hand. `load` of that story still fails.
- **Start without a record.** `acceptStart` writes the property before the engine saves the record. A story whose property has no record is still a start, so a failed first save does not lose the story.
- **Sub-task lookup.** `upsertSubTask` finds an existing sub-task in the field `subtasks` of the story and reads the property of each one. It does not use the search index, which can miss an issue that was created a moment ago.
- **Page limit.** A search stops at 20 pages of 100 issues. `listChanged` and `listActive` then fail with a `transient` error, because a cut list would lose changes. `findStarts` only logs a warning.
- **Sent once.** The status transition and the issue link are sent once (`retries: 0`), like the comment, the sub-task create and the upload. The repeated action sees that the status or link already exists.
- **ADF safety.** A link or image in ADF keeps its link only for `http`, `https` and `mailto` addresses. Other targets and relative targets give the plain text. A text gets one mark of each type, so bold inside bold is one bold mark. A heading or table inside a list item or block quote becomes paragraphs, a block quote there gives its own blocks and a rule is left out. A text over 30000 characters is cut with a short note, because Jira accepts at most 32767.
- **History copies.** When the delete of an old attachment is refused (HTTP 403), the new file stays and a warning is logged. `load` reads the `state-history.json` with the highest ID and cuts it to `historyTotal`. A copy that is gone (HTTP 404) or whose content does not fit the record gives a warning, and the next older copy is read. Any other error of the download fails `load` with its kind, so a short outage never shortens the history.
- **Confluence pages.** One root page `<key>: <first heading of the index>` under `confluence.basePageId`, and under the root one page `<key> part NN: <title>` for each part and `<key> Clarifications log`. Each page has the page property `railhand-key` with `{ schemaVersion: 1, key, role: root | part | clarifications, number?, slug?, contentHash }`. `publishSpec` lists the children of the parent with the expanded property. A page without the property but with the same title is taken over (this repairs a crash between the create call and the property call). It writes a page only when the hash of title and body changed, so a second publish does not add versions. Removed parts leave their page, delete it by hand. A missing clarifications text gives the page a short placeholder text. A page of the story whose property has a `schemaVersion` above 1 stops `publishSpec`, `readReview` and `startNewReview` with a `permanent` error, and the page is not written. The links are `<siteUrl>/wiki/pages/viewpage.action?pageId=<id>`.
- **Confluence status.** The names of `confluence.status` are looked up (without case) in `GET /wiki/rest/api/space/<key>/state` and set with `PUT /wiki/rest/api/content/<id>/state?status=current` and the body `{ "id": <state id> }`. `publishSpec` and `startNewReview` set the review status on the root page. `readReview` reads `GET .../content/<id>/state`: the approved name gives `approved`, the changes name gives `changes-requested`, everything else (also no status) gives `pending`. These call shapes are from the public docs and are checked in the manual smoke test (`e2e/SMOKE.md`).
- **Review comments.** `readReview` reads the footer and inline comments of the root page and of each page that has the property (`GET .../child/comment?location=footer&location=inline`). Resolved comments are left out. The `file` of a comment is `NN-<slug>.md` for a part, `decisions.md` for the clarifications log and empty for the root page. The text of an inline comment starts with the marked text.
- **Storage format.** `markdownToStorage` uses the `marked` lexer like the ADF converter. Code is the `code` macro (CDATA, a `]]>` inside code is split). A `mermaid` block is the same macro with language `mermaid`, or `<ac:structured-macro ac:name="<mermaidMacro>">` with the code in a plain text body when `confluence.mermaidMacro` is set. Task list items are text with `[ ]` or `[x]` like in ADF. An image with an `http` or `https` address is `ac:image`, other images become their alt text. The fixtures `test/fixtures/convert.md` and `convert.storage.xml` are written by hand from the public docs and a person must review them.
- **Notifier `jira-mention`.** It needs `storyKey` and posts one comment on that Jira issue for each notification, with a `mention` node for each recipient (the `id` of a recipient is the Jira account ID) and the marker `railhand:<key>:notify-<kind>-<time in ms>`. A notification without a story is only logged. The marker is the last line of the comment, so `readAnswers` never reads these comments as answers.
- **OAuth 2.0 (3LO).** `oauth.json` is `{ schemaVersion: 1, cloudId, accessToken, accessTokenExpiresAt, refreshToken, scope? }`. It is written to a temp file with mode 600 and renamed. The login uses the state value against forged calls, one server on `127.0.0.1` and waits at most 5 minutes (with the clock of the module context). The browser opens with `open`, `xdg-open` or `rundll32` (no shell). When that fails, the URL printed in the terminal is enough. The client ID and secret are read from variables at each use and never written to `oauth.json`.
- **OAuth login details.** The browser page "The login is done" is sent only after the token exchange and the file write worked. When they fail, the page says that the login failed and the reason is in the terminal. A busy `callbackPort` gives a plain `permanent` error that names the option. The browser program gets only the variables `PATH`, `HOME`, `DISPLAY`, `WAYLAND_DISPLAY`, `DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR`, `SystemRoot`, `USERPROFILE` and `LANG` (the list of the `desktop` module), so it never sees a secret. A token file with a `schemaVersion` other than 1 is never read as "no login" and never replaced (D-20): the login and the refresh stop with a `permanent` error. A refresh that fails with a `transient` error (HTTP 429, 5xx, network) is passed on as `transient`, and only the other failures say "log in again".
- **No PKCE.** The login does not use PKCE. The app is a confidential client: the client secret stays in the local process (read from a variable, never written to a file) and the token request is made by the same process. The `state` value is random for each login and is checked on the callback. The callback server listens on `127.0.0.1` only and stops after the login.
- **Confluence writes.** A page create, a page update and a page property write are sent once (`retries: 0`, D-47). The engine repeats the whole action, and the adoption by title and the hash property make a repeat safe. HTTP 409 on these writes (an old page version or property version) is a `transient` error, so the engine lists the pages again and repeats. A page that has the wanted status already gets no new status write, so it gets no new page version.
- **Storage text.** Before the conversion `markdownToStorage` removes the control characters that XML 1.0 does not allow (U+0000 to U+0008, U+000B, U+000C and U+000E to U+001F), also in code blocks, because Confluence refuses such a body. The macro name and the macro parameter names are escaped like other attribute values.
- **`oauth2-client-credentials`.** The code is in `src/auth/client-credentials.ts`. The request body is `{ grant_type, client_id, client_secret, audience }` as JSON. The variables are read at each request, never written to disk. A transient error (HTTP 5xx or 429) is passed on as `transient`. Any other refusal is `permanent`, and its message names the two variables and holds no secret. Calls at the same time share one request. The login command refuses this method. The request format follows the public Atlassian documentation for service account credentials. It is checked only against a fake server, and the first real request is a human step.
- **Extension points.** `src/auth/index.ts` (`createAuth`) and the `AuthSchema` in `src/config.ts` get a new case for each auth method. An auth method gives the `Authorization` header and the base URLs at each call (`AtlassianAuth`). `oauth2-3lo` is the model: `src/auth/oauth2-3lo.ts` has the token file, the refresh and `readClient`, and `OAuthEndpoints` is the seam for a fake token server in tests.
- **Real calls.** Tests use only the fake HTTP server on `127.0.0.1` and fixtures written by hand from the public API docs. The first call against a real Jira and Confluence site, and a real OAuth login, are human steps (`e2e/SMOKE.md`) and are not done yet.
- **Settings section.** `open` makes no HTTP call. The three actions `load-from-jira`, `change-scope` and `validate` read Jira with `GET` requests only, with the signal of the core, and each one is marked "Reads Jira". The button of `load-from-jira` is in the group Scope, `validate` has its button at the end, and `change-scope` has no button because the select `scope` runs it. The answers (project keys and statuses) are kept for the life of the module instance. `load-from-jira` always reads again, `change-scope` reads the statuses of the new project only after a load and only when it has not read them yet. The choices of a status field are `@inherit` (the key is not in the block), `@none` (the empty text), the ID of a status, `@text:<value>` (before a load) and `@raw:<value>` (a value that names no status of the list). An option value may have spaces (core-api section 3.11, decided by Kiryl), because a status name has them.
- **Settings YAML.** A status is written by its name. It is written by its ID only when the config named it by its ID or when two statuses of the list have the same name (D-71). The change is the whole block of the scope. An empty block is a change without a value, so the core removes it. A list, an object or a `null` (which clears a field) in `transitionFields` is copied unchanged.
- **Settings sources.** A value that a preset, a variable or an argument gives is not in the file block of the draft: the row inherits it and the label names the source. It still counts in the check. A field of `transitionFields` from such a source has no row and is not written. A map that the file gives only in part is copied as a whole. When the draft sets a key that a variable gives, the check warns that the variable wins over the file (D-75).
- **Settings check.** The rules E1, E1a and E4 use `checkWorkflowMap` (the pure part of `check-workflow`). It has a fourth argument `{ project, subTaskType }` for the messages, in addition to the three arguments of the spec. The check also keeps the warning of `check-workflow` about the right "Delete own attachments". When Jira does not answer, the check gives one warning, and E2, E3 and W1 still run by the status text.
