# @railhand/github

Code host module for `railhand` that works with GitHub: clone data, branches, draft pull requests, checks, review threads, bot review and code search.

## Why this package exists

`railhand` must open pull requests, read the result of checks and answer review comments. All of this needs the GitHub API. This module holds that code, so the core does not depend on one code host and a team can later use another host. One module serves github.com and GitHub Enterprise Server at the same time.

## What it does

- Opens pull requests as drafts and never merges them. The workflow leaves them as drafts (a person marks them ready).
- Reads pull requests, changed files, checks, job logs, review threads and reviews.
- Posts review comments, replies to threads and resolves threads.
- Asks for human reviewers and, when you choose it, for the Copilot review.
- Searches code in the organizations that you list.
- Logs in with a token or with a GitHub App. The config names the environment variables and never holds a secret.
- Never runs `git`. The engine runs `git` with the login data that this module gives.

## Install

This module is part of the `railhand` command. The package `@railhand/cli` lists it in its `dependencies`, so you need no extra step. To install the command, follow the [README of the cli package](../../cli/README.md).

To work on the code, use Node.js 24.12 or newer and run this in the repository root:

```bash
npm ci --ignore-scripts
```

On a Mac with an older default Node.js, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Configure

This module has no `modules` entry. It is loaded for each entry of the core list `codeHosts` that has `type: github`. Add the entry to your config file (`~/.railhand/config.yaml`):

```yaml
codeHosts:
  - id: public                           # the host ID in repository references, for example public:yourcompany-oss/my-repo
    type: github
    apiUrl: https://api.github.com       # GitHub Enterprise Server: https://github.yourcompany.example/api/v3
    orgs: [yourcompany-oss]              # URLs and code search are limited to these owners
    botReviewer: copilot                 # copilot | none (default none)
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }   # the name of a variable, never the token itself
```

Then set the token in the shell that starts `railhand` and check the setup:

```bash
export RAILHAND_GITHUB_TOKEN=<token>
railhand doctor
```

For a GitHub App, all keys and defaults, and the token rights, see [Configuration reference](#configuration-reference) and [Credentials](#credentials).

## Make changes

Code is in `src/`. The main files:

- `index.ts` (provider with `create` and `check`), `config.ts` (schema), `site.ts` (API, GraphQL and web URLs)
- `auth.ts` (token source and `gitAuthEnv`), `app-auth.ts` (PEM key and the JWT of a GitHub App)
- `client.ts` (REST, paging and GraphQL helpers, every call goes through `ctx.http`)
- `code-host.ts` (the `CodeHost` class) that calls `repo-info.ts`, `pulls.ts`, `pull-read.ts`, `reviewers.ts`, `checks.ts`, `threads.ts`, `bot-review.ts`, `reviews.ts` and `search.ts`
- `test/fixtures/` (JSON answers written by hand from the public API docs), `test/helpers.ts` (fake HTTP server on `127.0.0.1`), `test/fake-github.ts`

Write the test first. Start the test name with its test case ID, see the root [AGENTS.md](../../../AGENTS.md). Tests never call the real GitHub. The rules for this package are in [AGENTS.md](AGENTS.md).

A typical change is a new `CodeHost` method: add a fixture, write the failing test against the fake server, add the function in a small file next to the others, and call it from `code-host.ts`.

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/github
npx eslint packages/modules/github
npm test -w @railhand/github
npm run build -w @railhand/github
```

Run one test file:

```bash
node --test --conditions=source packages/modules/github/test/<file>.test.ts
```

## Documentation

The user pages of this module are in `docs/`. Read them in this order.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its port and modes, where it fits and what you need |
| [docs/configuration.md](docs/configuration.md) | The `codeHosts` keys, the secrets and examples for a token, a GitHub App and Enterprise Server |
| [docs/how-it-works.md](docs/how-it-works.md) | The main flow, the port functions, the data and the limits and safety rules |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What `railhand doctor` prints and the causes and fixes of common problems |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin). |
| Module ID | `github` (adapter port `CodeHost`, one adapter for each `codeHosts[]` entry, with the ID of the entry) |
| Modes | `local`, `github-actions`, `service` |
| Milestone | M1 (token auth), M5 (GitHub App auth). |
| License | Apache 2.0 |
| Spec | [github.md](../../../docs/spec/packages/github.md) |

The module makes one `CodeHost` for each `codeHosts[]` entry with `type: github`. It works with github.com and with GitHub Enterprise Server at the same time. It uses only the public REST and GraphQL APIs through `ModuleContext.http`. It never runs `git`. The engine runs `git` with the environment from `gitAuthEnv`. It never merges. Pull requests are opened as drafts.

## Configuration reference

The module reads the core list `codeHosts` (D-25). It makes a `CodeHost` only for the entries with `type: github`. But the schema of an entry applies the GitHub rules (`apiUrl` must be a GitHub API URL, `auth` must be a token or an App) to every entry of the list, whatever its `type`. So an entry of another host type that does not pass these rules stops the start of this module. A future code host module with other keys needs a change of this schema first (see the spec, [github.md](../../../docs/spec/packages/github.md)).

```yaml
codeHosts:
  - id: public                           # required, the host ID in repository references (public:owner/name)
    type: github                         # required
    apiUrl: https://api.github.com       # for Enterprise Server: https://github.yourcompany.example/api/v3
    orgs: [yourcompany-oss]              # default []. With names: only URLs and code search of these owners
    botReviewer: none                    # copilot | none, default none
    reviewers: []                        # logins, default []. Empty: GitHub uses CODEOWNERS
    reviewerTeams: []                    # team slugs, default []
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }   # required, the name of a variable, never the token
    # or, for a GitHub App:
    # auth: { appIdEnv: RAILHAND_GITHUB_APP_ID, privateKeyEnv: RAILHAND_GITHUB_APP_KEY, installationId: 123456 }  # installationId is optional
```

`apiUrl` is required, with no default, in the core schema of `codeHosts` and in the schema of this module. Write the key in every entry, so the site is always named on purpose.

| Site | `apiUrl` | GraphQL URL |
|---|---|---|
| github.com | `https://api.github.com` | `https://api.github.com/graphql` |
| Enterprise Server | `https://<host>/api/v3` | `https://<host>/api/graphql` |
| Enterprise Cloud with data residency | `https://api.<name>.ghe.com` | `https://api.<name>.ghe.com/graphql` |

Plain `http` is accepted only for a server on your computer (`127.0.0.1`, `localhost` or `[::1]`), for example a fake server in a test. Every other `http` URL stops the start, because the token would go over the network without encryption. A GitHub Enterprise Server on another computer needs `https`.

`auth` is either `tokenEnv`, or `appIdEnv` and `privateKeyEnv` with an optional `installationId` (GitHub App, AC-1202.2).

An entry with names in `orgs` reads repository and pull request URLs of these owners only (AC-1202.6). So you can write several entries for one web host, for example one for each organization. An entry without `orgs` reads every owner, so write it after them. See [Owners and URLs](docs/configuration.md#owners-and-urls).

Environment variables: `codeHosts` is a list, so only the whole list has a variable, `RAILHAND__CODE_HOSTS`, and its value is YAML text. A key inside an entry has none, for example `RAILHAND__CODE_HOSTS__0__API_URL` stops the start with `No config key matches this variable`.

## Credentials

- `auth.tokenEnv` names an environment variable with a GitHub token. A running process keeps the variables that it had at its start, so restart `railhand serve` after you change the token.
- A fine-grained personal access token needs these repository permissions: Contents (read and write), Pull requests (read and write), Issues (write, for labels), Commit statuses (read), Actions (read, for job logs), Metadata (read). A fine-grained personal access token has no `Checks` permission, because the check run endpoints support only GitHub App tokens. On a public repository the check runs are read without it. On a private repository use a GitHub App, or a classic token with the `repo` scope. For the required checks of a protected branch, Administration (read) is also useful. Without it the module logs a warning and reports no required checks from the protection (rules are still read).
- A classic token needs the scope `repo`. For private organizations with single sign-on, authorize the token for the organization.
- **GitHub App.** `appIdEnv` names a variable with the App ID. `privateKeyEnv` names a variable with the private key in PEM format (PKCS1 or PKCS8, one line with `\n` for the line breaks is also accepted, as secret stores often hold it). The module signs an RS256 JWT with `node:crypto` (`iat` 60 seconds in the past, `exp` 9 minutes ahead), finds the installation, asks for an installation token and keeps it until 5 minutes before its `expires_at`. Then it asks again. One entry uses one installation: that of `installationId`, else that of the first name in `orgs` (AC-1202.5). The App needs the rights Contents, Pull requests (read and write), Checks (read), Actions (read) and Commit statuses (read), and it must be installed on the organization or the user. The key is read only from the variable, never from a file path in the config. Neither the key, the JWT nor the installation token is written to a log or into an error message.
- The token is sent only in the `Authorization` header to the host of `apiUrl`. For git calls the token goes into `GIT_CONFIG_*` variables (an `http.<web origin>/.extraheader`), never into a URL or a command argument (D-24).

## `doctor`

`railhand doctor` and the start of `serve` call `check()`. It runs `GET /user` for each host and prints the login. For an App entry it runs `GET /app` with the JWT and prints the App slug. A 401 or 403 fails with the error kind `permanent` and stops the start. A missing token variable stops it with a message that names the variable. `run-once` does not run the check.

## Limits per system

- REST: 5000 requests per hour for a token (15000 for Enterprise Cloud). A rate limit answer (403 or 429 with `Retry-After` or `x-ratelimit-reset`) is an error of kind `transient` with the wait time. A secondary rate limit can come as a 403 without these headers. When `repoInfo` reads the branch protection or the rules and the text of such a 403 says `secondary rate limit` or `abuse detection`, the error is also `transient`, with a wait of 60 seconds. The core does not wait for a reset that is more than 60 seconds away, so the error comes at once and the Team Lead waits. To save requests, a GET sends `If-None-Match` with the ETag of its last answer (each page of a list too), and GitHub does not count a 304 answer in the limit. `repoInfo` is kept for 5 minutes for each repository. One read of an open pull request costs 8 REST requests and 1 GraphQL request without these two savings, so 8 stories in review used more than 5000 requests per hour with a poll of 30 seconds.
- Code search: about 10 requests per minute, only the first 100 hits of each org, and one request per org.
- Pull request files: GitHub lists at most 3000 files. Binary and very large files have no `patch`.
- Review threads: 50 threads per page, up to 100 comments per thread. Lists stop at 100 pages.
- Review body: GitHub accepts 65536 characters. The module cuts each longer review body to 65000. The hidden comment at the end of the body stays. When the body with the inline comments is too long, the list of inline comments comes first, so the cut removes other text.
- Job logs: GitHub keeps them 90 days. A missing log gives an empty text. The last lines of up to 100 logs of completed jobs stay in memory, so a failed check is not downloaded again at each tick.

## Troubleshooting

- `The environment variable X is not set or empty`: export the variable that `auth.tokenEnv` names in the shell that starts `railhand`.
- `check()` fails with HTTP 401: the token is wrong, expired or not authorized for single sign-on.
- A repository link or a pull request URL is not accepted: the entry has names in `orgs` and the owner in the URL is not one of them. Add the owner, or add an entry for it.
- A 403 on `repoInfo` log line `Cannot read the branch protection`: the token has no Administration read right. Add it or accept that required checks come only from rules.
- `its config is not valid: codeHosts.0.apiUrl: Use https://api.github.com or https://<host>/api/v3. Plain http is accepted only for 127.0.0.1, localhost and [::1]`: the `apiUrl` is not one of the three forms of the table above, or it uses `http` for another computer. The text names two forms only, but `https://api.<name>.ghe.com` is also accepted. The check of the config stops the start before the module can write its own text `apiUrl ... is not a GitHub API URL`.
- The Copilot review does not start: set `botReviewer: copilot`, check that Copilot code review is on for the repository, and look for a log line about the GraphQL fallback.
- A review has no inline comments: GitHub answered 422 (a line is not in the diff), so the module sent the comments in the review body and logged the reason.
- `The page link points to another host`: an Enterprise Server answered with a link to another host. Check `apiUrl` and the proxy settings.
- `The variable X does not hold a valid RSA private key in PEM format`: the variable of `privateKeyEnv` is empty, cut, or not a PEM key. Copy the whole file with the `BEGIN` and `END` lines.
- `The App has no installation or several`: the entry has no `installationId` and no `orgs`, and the App is installed more than once. Set `installationId` or list the organization in `orgs`.
- `HTTP 401` on `GET /app`: the App ID does not match the key, or the clock of the machine is wrong by more than a minute.

## Chosen details

The spec leaves these details open. Each one was chosen as the simplest solution that changes no contract, test or gate.

- **Config.** `configSchema` is `{ codeHosts: [...] }` (strict). `botReviewer` defaults to `none`, so no bot request happens by accident. `orgs`, `reviewers` and `reviewerTeams` default to `[]`.
- **Extra files.** `site.ts` (URL rules), `config.ts` (schema), `types.ts` (parts of the REST answers), `pull-read.ts`, `reviewers.ts` and `bot-review.ts` were added to the file list of the spec to keep each file small.
- **Web origin.** `https://github.com` for `api.github.com`, the host of `apiUrl` without `/api/v3` for Enterprise Server, and without `api.` for data residency hosts. The git extra header key is `http.<web origin>/.extraheader`.
- **`parsePullRequestUrl`** also accepts URLs that go on after the number, such as `/pull/12/files`.
- **`parseRepositoryUrl`** (AC-1201.3) reads `https://<web host>/<owner>/<name>` with an optional `.git` and an optional last `/`. A URL with more or fewer path parts, a URL of another host or of an owner that the entry does not read (AC-1202.6) and text that is not a URL give `undefined`. The engine uses it to turn the `repository` of a story into `host:owner/name`.
- **`repoInfo`.** The clone URL is `clone_url` of the API with user and password removed. A 404 on the protection means no protection. A non-rate-limit 403 logs a warning and means no required checks from the protection. A secondary rate limit that only the text of the 403 names is an error, not an empty list. Check names from the protection and from rules are joined without duplicates, protection first.
- **Paging.** The module follows the `Link: rel="next"` header and only to the same origin as `apiUrl`, so the token never goes to another host.
- **`readPullRequest`.** `mergeable` is false only for `mergeable_state` `dirty`. `behind` is true only for `behind`. The state `unknown` (GitHub still computes it) counts as mergeable and not behind. The engine reads again at the next tick.
- **`requestReviewers`.** When the call has no users and no teams, the lists of the config entry are used. With no reviewer at all, there is no call. The pull request author is removed from the users, because GitHub refuses the whole request otherwise (in local mode the person and the orchestrator can use one login). A team may be written as `org/slug` and only the slug is sent.
- **`markReady`** reads the pull request first and does nothing when it is not a draft. The engine has no action that calls it, because the orchestrator never marks a pull request ready (AC-314.1). So nothing calls `markReady` today, and a person marks each pull request ready (AC-1204.2). The method stays in the port for other tools and for a later opt-in feature.
- **`requestBotReview`.** After the REST call the requested reviewers are read back. The bot is a user of the type `Bot` with the login `Copilot` (the list of requested reviewers) or `copilot-pull-request-reviewer[bot]` (the reviews). A login that only starts like these does not count. A 422 on the REST call also goes to the GraphQL fallback. `latestBotReview` reads the reviews even when `botReviewer` is `none`.
- **`readCheckLog`.** It returns the last `maxLines` lines, because the error is at the end. A check is a GitHub Actions job when its URL has `/actions/runs/<id>`. The job ID is taken from `/job/<id>` or else from the check ID. A 404 or 410 gives an empty text.
- **`listReviewThreads`** does not list the comments of a review that is not submitted yet (pending), and a thread that has only such comments. GitHub shows these private drafts to the user of the token.
- **`replyToThread`** reads the first comment of the thread with GraphQL and then uses the REST reply endpoint for that comment.
- **`searchCode`** makes one request per org and returns no hits (with a warning) when `orgs` is empty, because the search would cover the whole host.
- **`createReview`** uses `commitSha` of the input, else the head SHA of the pull request.
- **`listReviews`** gives the submitted reviews of a pull request, oldest first, with their bodies. The engine uses it to look for a hidden marker before it posts a review again. A review that is not submitted yet (pending) is not listed.
- **POST calls that are not idempotent.** A new pull request, a review and a reply to a thread are sent once (`retries: 0`), because a repeat could post twice. When the call fails, the engine repeats the whole action.
- **`resolveThread`** sends only the thread ID, which names the thread on the site. It does not use and does not check the repository argument.
- **GitHub App.** The code is in `src/app-auth.ts` (key parsing and the JWT) and `createTokenSource` in `src/auth.ts`. The installation is found with `GET /orgs/<first org>/installation`, and with `GET /users/<first org>/installation` when the answer is 404. Without `orgs` the module uses `GET /app/installations` and accepts exactly one installation. So only the first entry of `orgs` picks the installation. An App that works in several organizations needs one `codeHosts` entry for each (D-168). The URL parsers of an entry read only the owners of its `orgs`, so these entries can have the same web host. Concurrent calls share one token request. `TokenSource.checkToken()` gives the JWT for `GET /app`, because an installation token cannot read it.
- **Real calls.** Tests use only the fake HTTP server on `127.0.0.1` with fixtures written by hand from the public API docs and with RSA keys that the tests generate. The first call against a real GitHub test repository and the first use of a real GitHub App key are human steps (plan section 4) and are not done yet.
