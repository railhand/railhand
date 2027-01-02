# github: how it works

Use this page to learn which calls the module `github` makes during a story, which files it uses and which limits and safety rules it keeps.

## Main flow

The engine owns the story. The module only answers the calls of the engine on the `CodeHost` port. This is the path of one part of a story, from the clone to the review.

Figure: the calls of the engine to the module during one part of a story.

```mermaid
flowchart TB
  A[engine asks repoInfo]:::core --> B[module reads repository, protection and rules]:::module
  B --> C[engine asks gitAuthEnv and runs git clone]:::core
  C --> D[agent codes and engine pushes the branch]:::agent
  D --> E[module opens or finds the draft pull request]:::module
  E --> F[module lists checks and reads failed logs]:::module
  F -->|a check failed| D
  F -->|all passed| G[module asks the Copilot bot for a review]:::module
  G --> H[module lists threads, replies and resolves]:::module
  H --> I[module asks human reviewers]:::module
  I --> J[a person reviews and merges]:::person
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
```

Legend: blue is the engine, green is the module `github`, pink is the agent and purple is a person.

The step with the bot review runs only when the entry has `botReviewer: copilot`. With `none`, the module answers `disabled` and makes no call. A person merges the pull request. The module has no merge method.

## Functions

The module implements the `CodeHost` port. Each group below is a set of port methods.

### Repositories

`repoInfo` gives the default branch, the clone URL without credentials, the names of the required checks and the up-to-date rule. The required checks come from the branch protection and from the rules of the branch, without duplicates. A missing protection gives no checks. The module keeps the answer for 5 minutes for each repository.

### Clone and push login

`gitAuthEnv` gives three environment variables for the `git` calls of the engine. They add an extra HTTP header with the token for the web host of the entry. The token never appears in a URL or in a command argument.

### Branches and pull requests

- `findPullRequest` finds the open pull request of a branch.
- `openDraftPullRequest` opens a pull request with `draft: true`. When GitHub answers 422, the module looks for the open pull request of the branch and returns it.
- `updatePullRequest` changes the title, the body or the base branch.
- `readPullRequest` reads state, head commit, body, labels, all commits and all files with their patch. A conflict is `mergeable_state` `dirty`. Behind the base branch is `behind`.
- `addLabels` adds labels.
- `markReady` turns a draft into a ready pull request. The engine never calls it (AC-314.1), so a person marks each pull request ready. The method stays in the port for other tools.

### Reviewers and bot review

- `requestReviewers` asks users and teams for a review. With no names in the call, it uses `reviewers` and `reviewerTeams` of the entry. The author of the pull request is removed from the users. With no name left, it makes no call, and GitHub uses CODEOWNERS.
- `requestBotReview` asks the Copilot bot with REST. It reads the requested reviewers back and uses a GraphQL call when the bot is missing. The bot is an account of the type `Bot` with the login `Copilot` or `copilot-pull-request-reviewer[bot]`.
- `latestBotReview` returns the newest review of the bot after a given time.

### Checks

- `listChecks` merges the check runs and the commit statuses of one commit into one list.
- `readCheckLog` returns the last lines of the log of a GitHub Actions job. A check of another CI system gives an empty text.

### Review threads and reviews

- `listReviewThreads` reads all threads with their comments and the author type, `Bot` or `User`. A comment of a review that is not submitted yet is not listed.
- `replyToThread` replies to the first comment of a thread.
- `resolveThread` marks a thread as resolved.
- `createReview` posts one review with the event `COMMENT` and inline comments.
- `listReviews` lists the submitted reviews with their text. The engine looks there for its hidden marker before it posts a review again.

### Search and URLs

- `searchCode` searches code in the organizations of `orgs`, one request for each organization.
- `parsePullRequestUrl` and `parseRepositoryUrl` read URLs of the web host of the entry only. With names in `orgs`, they read URLs of these owners only. For other hosts and owners they return `undefined`.

## Files and data

The module reads and writes no file. It does not write into its `dataDir` either. It reads only environment variables, through the secrets reader of the engine.

It keeps a few things in memory. A restart clears all of them:

- The ETag and the text of the last answers of GET calls, at most 300 answers. An answer of more than 500000 characters is not kept.
- The answer of `repoInfo` for each repository, for 5 minutes.
- The last lines of the logs of completed jobs, at most 100 logs. A log that was read once is not downloaded again.
- The installation token of a GitHub App, until 5 minutes before it expires.

The engine writes the log lines of the module into its own log files. The engine also holds the checkouts and the story files. See [Platform](../../../core-engine/docs/internals/platform.md) for the work folder.

## Limits and safety

### Requests, retries and limits

- Each call goes through `ctx.http` of the engine. It has a time limit of 30 seconds.
- A transient error is retried up to 3 times, after 1, 2 and 4 seconds or after the time that GitHub names. Network errors, HTTP 408, 429 and 5xx are transient. A 403 with a `Retry-After` header or with `x-ratelimit-remaining: 0` is a rate limit and also transient. For the branch protection and the rules, a 403 whose text says `secondary rate limit` or `abuse detection` is transient too, with a wait of 60 seconds.
- A connection that breaks while the module reads an answer is also a transient error. The module does not send the request again. The engine repeats the step later.
- GraphQL reports an error in an answer with HTTP 200. A rate limit there is transient and has the wait time of the headers. The text `Something went wrong` without an error type is a failure of the GitHub server, so it is transient too.
- A wait of more than 60 seconds is not served inside the call. The error comes at once, and the Team Lead waits.
- The errors 400, 401, 403, 404 and 422 are permanent.
- A call that is not safe to repeat is sent only once. These are a new pull request, a review and a reply to a thread. When the call fails, the engine repeats the whole action and looks for its hidden marker first.
- A GET sends `If-None-Match` with the ETag of the last answer. GitHub does not count a 304 answer in the rate limit, so a read of an unchanged pull request costs no quota.
- A list is read page by page with 100 items per page, up to 100 pages. A longer list stops with a warning. Review threads come 50 for each page, with up to 100 comments in each thread.
- The module follows a `Link` header only to the same host as `apiUrl`. A link to another host is a permanent error.
- Code search reads the first 100 hits of each organization. With an empty `orgs`, it makes no search and logs a warning.
- A review body over 65000 characters is cut at the end. The hidden comment of the engine stays as the last line. When GitHub answers 422 for the inline comments, the module sends them once more inside the body and logs the reason. When that body is too long, the list of comments comes first, so the cut removes other text.

### Safety rules

- Pull requests are always drafts. The module has no merge method. Reviews use the event `COMMENT` only.
- The token goes only into the `Authorization` header to the host of `apiUrl`. For `git`, it goes only into the variables of `gitAuthEnv`.
- The token is not sent over plain `http` to another computer. `apiUrl` accepts `http` only for `127.0.0.1`, `localhost` and `[::1]`.
- The module never writes a token, a private key or a login token of an App into a log line or an error message.
- The clone URL has no user name and no password.
- A missing variable gives a permanent error that names the variable. It never shows a value.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [The ports of core-api](../../../core-api/docs/ports.md)
