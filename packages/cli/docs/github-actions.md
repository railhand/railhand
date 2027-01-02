# GitHub Actions workflow

Use this page to run `railhand` in GitHub Actions with the example workflow of this package. You learn what each part does, which secrets to set and how to test the setup on your computer first.

The file is `examples/github-actions/railhand.yml`. It runs the mode `github-actions`. See [Run modes](../../core-engine/docs/guide/run-modes.md) for the rules of this mode.

## Before you start

A real run of this workflow writes to Jira and GitHub and calls the Claude model, which costs money. Test the setup on your computer first, with the steps of [Debug the workflow on your computer](#debug-the-workflow-on-your-computer).

The workflow installs `@railhand/cli` from the npm registry. The key `RAILHAND_VERSION` in the workflow selects the version, and version `0.1.0` is on the registry. To see the newest version, run `npm view @railhand/cli version`.

## How the workflow works

The workflow has four jobs. No `railhand` process stays alive between runs, so each run starts with an empty work folder.

Figure: the four jobs of the workflow and the systems they use.

```mermaid
flowchart LR
  S[schedule or event]:::external --> L[job list-due]:::core
  H[person starts it by hand]:::person --> L
  L -->|keys of stories| R[job run, one entry for each key]:::core
  L -->|nothing is due| N[stop]:::done
  R --> A[claude agent]:::agent
  R --> T[Jira and GitHub]:::external
  R --> G[run log artifact]:::data
  W2[second schedule]:::external --> W[job watchdog]:::core
  W -->|starts the workflow again| S
  V[review of a pull request]:::external --> AR[job after-review]:::core
  AR -->|starts the workflow again| S
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is a job, purple is a person, pink is an agent run, gray is an outside system, yellow is a file and teal is a stop.

### Triggers

| Trigger | What it does |
|---|---|
| `schedule` with `*/10 * * * *` | The work run, every 10 minutes. |
| `schedule` with `7,37 * * * *` | The watchdog. |
| `workflow_dispatch` | A manual start with the inputs `issue` and `action`. |
| `issue_comment` and `pull_request_review` | Optional. They make `railhand` react at once to a comment or a review. Delete them when a delay of ten minutes is fine. A review only starts the job `after-review`. |

The input `issue` is a story key such as `PAY-123`. The input `action` is `run` (default), `resume` or `cancel`. The actions `resume` and `cancel` need the input `issue`. A blocked story is resumed with `action: resume`, because no running process could read a request file.

Warning: a manual `cancel` or `resume` can be dropped without a message. It waits while a job of the same story runs, and GitHub keeps only one waiting job for each story. A scheduled run can then replace your waiting job. Check in the list of runs that your manual run was not cancelled, and start it again when it was.

The workflow never reads the text of a comment. It does not start for a comment or a review that a bot wrote, so the own comments of `railhand` make no loop.

### Job list-due

This job decides what to do. It does not write to any system.

1. It checks out the repository, sets up Node.js 26 and installs `@railhand/cli` with `--ignore-scripts`.
2. It installs `gitleaks` and checks its SHA-256, because every start scans the skills of the prompt pack.
3. With an input `issue`, it checks that the key looks like `PAY-123` and uses it. Otherwise it runs `railhand run-once --list-due --json`, which prints the keys of new starts and of due stories as a JSON array. A story whose state cannot be read is not in this list, and the command still exits with code 0. A run of the workflow with the input `issue` for such a story fails.
4. It writes the outputs `keys` and `has-work`. The next job runs only when `has-work` is `true`.

### Job run

This job has one matrix entry for each key. Each entry runs for one story.

- It uses `concurrency: railhand-<key>` and `max-parallel: 1`. The number must equal `limits.maxParallelRuns` in your config.
- It gets a GitHub App token with `actions/create-github-app-token`.
- It restores three caches: the knowledge of the repositories, the folder of the story and the build caches (`~/.m2`, `~/.gradle`, `~/.npm`). The story folder holds the spec and the results of the units. A story in `SPEC_REVIEW` cannot go on without it.
- It saves the knowledge and the story folder also after a failed or cancelled run. See [How the state is saved](#how-the-state-is-saved). The build caches are saved only after a successful job.
- It installs `@railhand/cli` and `@anthropic-ai/claude-code` with `--ignore-scripts`. Then it runs `install.cjs` of the agent package by hand, because `--ignore-scripts` skips the install of the native binary. The install comes before the restore of the build caches. The cache of `~/.npm` was written by builds of earlier stories, so the install of the tools must not read it. Keep this order.
- The step "Run railhand for one story" has a limit of 90 minutes. The job has 120, so the upload of the log still has time.
- It always uploads the log files as an artifact for 14 days: the folder `logs/` and the file `run-log.jsonl` of each story. The run folders of the agents are not uploaded, because their prompts and context files hold the text of the story and are not masked. The cache of the story folder holds these private files too, so use this workflow in a private repository only.

The last step depends on the input `action`:

```bash
railhand run-once --mode github-actions --issue "${ISSUE_KEY}"
railhand resume "${ISSUE_KEY}" --mode github-actions --issue "${ISSUE_KEY}"
railhand cancel "${ISSUE_KEY}" --mode github-actions --issue "${ISSUE_KEY}"
```

The option `--issue` keeps `resume` and `cancel` on the story of the job, because the job has no folder for the other stories. So the input `issue` must be a story key. A sub-task key stops the command with a message that names the story. A `resume` of the story also resumes its blocked parts. No command can cancel one part.

### How the state is saved

The knowledge and the story folder have a step `actions/cache/restore` before the run and a step `actions/cache/save` after it. The save steps use `if: always()`. So the state is kept when the poll of the tracker fails, when the step reaches its limit of 90 minutes and when you cancel the job.

- Nothing is saved when the step "Run railhand for one story" never started. A missing or empty folder is not saved.
- When that step did not succeed, the workflow first deletes each `agent.log` of the story folder. A killed run did not hide the secrets in it.
- The key has `github.run_attempt`, so a re-run of a job can save again. The next run restores the newest state.
- The lock file of the work folder is not in a saved folder, so a killed job does not block the next run.
- When the cache service fails during a restore, the run starts with an empty folder, the same as for a new story. Check the log of the restore step when a story lost its spec.

### Job after-review

GitHub runs the event `pull_request_review` for the merge commit of the pull request. A cache that such a run saves is visible only to that pull request, so the next scheduled run would not see the work. So this run does no work. The job `after-review` only starts the workflow again with `gh workflow run`, on the default branch. It runs only for a review of a person on a pull request of the same repository, and it needs no secret of your own.

### Job watchdog

The watchdog runs on the second schedule. It uses `GITHUB_TOKEN` with `permissions: actions: write`. It finds the last successful work run. A work run is a run where the job `list-due` ended with success. When that run is older than 30 minutes, the watchdog starts the workflow again with `gh workflow run`.

## Set up the workflow

1. Copy `examples/github-actions/railhand.yml` to `.github/workflows/railhand.yml` of a repository.
2. Copy `examples/config/github-actions.yaml` to `.github/railhand.yaml` in the same repository. Change the values that name your organization, your Jira site and your project. See [Examples](examples.md).
3. Create a GitHub App with these rights: Contents and Pull requests (read and write), Checks (read), Actions (read) and Commit statuses (read). Install it for your organization.
4. Add these repository secrets. Never write a value into a file of the repository.

   | Secret | Used for |
   |---|---|
   | `ANTHROPIC_API_KEY` | The agent. Set `claudeCode.authEnv: ANTHROPIC_API_KEY` in the config. |
   | `DEEPSEEK_API_KEY` (optional) | The agent module `pi` with DeepSeek, in place of `ANTHROPIC_API_KEY`. It needs more changes, see [DeepSeek key in GitHub Actions](#deepseek-key-in-github-actions). |
   | `RAILHAND_ATLASSIAN_EMAIL` | The Atlassian account. |
   | `RAILHAND_ATLASSIAN_TOKEN` | The Atlassian API token. |
   | `RAILHAND_GITHUB_APP_ID` | The GitHub App. |
   | `RAILHAND_GITHUB_APP_KEY` | The private key of the GitHub App. |
   | `SLACK_WEBHOOK_URL` (optional) | The Slack webhook URL of the module `slack-webhook`. The name is the one that `slackWebhook.webhooks` holds in your config. Remove the `#` before the line `SLACK_WEBHOOK_URL` in the `env` of the step "Run railhand for one story". |

   The example workflow does not pass `SLACK_WEBHOOK_URL`. When you turn on the `slack-webhook` module, add a secret with this name and pass it in the `env` of the steps that run `railhand`. The example workflow does not do it for you.

5. Add the repository variable `RAILHAND_GITLEAKS_SHA256`. It holds the SHA-256 of the gitleaks archive `gitleaks_8.28.0_linux_x64.tar.gz`. The pinned values are in `scripts/gitleaks-checksums.json` of the repository.
6. Pin each `uses:` line to a full commit SHA. Use the same SHA for `actions/cache`, `actions/cache/restore` and `actions/cache/save`, because they are folders of one repository.
7. Set `RAILHAND_CLAUDE_CODE_VERSION` in the `env` block of the workflow to the exact version of `@anthropic-ai/claude-code` that you tested. The value `X.Y.Z` is a placeholder on purpose, so the install fails until you change it.
8. Check `RAILHAND_VERSION` in the same block. It is the version of `@railhand/cli` that the jobs install.

The workflow also sets `RAILHAND_CONFIG` to `.github/railhand.yaml` and `RAILHAND__WORK_DIR` to a folder in the runner temp folder. You do not set them.

The agent in this mode needs a long-lived credential, never the short-lived token of your own login. To use an OAuth token instead of an API key, run `claude setup-token` and save the result as the secret `CLAUDE_CODE_OAUTH_TOKEN`. Then add it to the `env` of the step "Run railhand for one story" and name it in `claudeCode.authEnv`.

### DeepSeek key in GitHub Actions

The example workflow and the example config use the agent `claude-code`. The DeepSeek keys alone do not change the agent. The config stays valid, and Claude Code gets the model `deepseek-flash`. To use the module `pi` with DeepSeek, do all of these steps. Skip steps 7 and 8 of the list above, but check `RAILHAND_VERSION`.

1. Add the repository secret `DEEPSEEK_API_KEY`.
2. In `.github/railhand.yaml`, delete the whole block `claudeCode`. Then select the module and set its keys:

   ```yaml
   modules:
     tracker: atlassian
     agent: pi
     notifiers: [jira-mention]
   pi:
     provider: deepseek
     authEnv: DEEPSEEK_API_KEY
   agent:
     model: deepseek-flash
   ```

3. In the `env` block at the top of the workflow, replace the line `RAILHAND_CLAUDE_CODE_VERSION` with `RAILHAND_PI_VERSION: "1.10.0"`. The module `pi` was checked with this version of `pi`.
4. Replace the whole step "Install railhand and the agent" with this step. It has no Claude Code package, no `install.cjs` and no `claude --version`:

   ```yaml
   - name: Install railhand and the agent
     run: |
       npm install --global --ignore-scripts "@railhand/cli@${RAILHAND_VERSION}" "@earendil-works/pi-coding-agent@${RAILHAND_PI_VERSION}"
       pi --version
   ```

5. In the `env` of the step "Run railhand for one story", replace the line `ANTHROPIC_API_KEY` with this line:

   ```yaml
   DEEPSEEK_API_KEY: ${{ secrets.DEEPSEEK_API_KEY }}
   ```

These steps were not run on a real runner.

A GitHub secret becomes an environment variable only when the workflow maps it in `env:`. The workflow runner does this substitution. Railhand does not fetch GitHub Secrets itself. The name on the left is the environment variable name that `pi.authEnv` must name. The secret name on the right may be different.

See [DeepSeek cloud configuration](../../modules/pi/docs/configuration.md#deepseek-cloud-example) for the model rules. `pi.provider` and `pi.authEnv` are required in `github-actions` mode.

## Keep private values out of the file

Your config file is in the repository. Values such as your e-mail address or the Atlassian site URL can be private. Delete the key from `.github/railhand.yaml`, save the value as a secret and set it with a variable `RAILHAND__<PATH>` in the `env` of the steps that run `railhand`. For example, `RAILHAND__ATLASSIAN__SITE_URL` sets `atlassian.siteUrl`. See the [README of the cli package](../README.md) for the full table.

## Debug the workflow on your computer

You can run the same steps without a runner. The steps are the same as in the section "Debug GitHub Actions mode locally" of [Run modes](../../core-engine/docs/guide/run-modes.md#debug-github-actions-mode-locally).

1. Install `railhand`, `git`, `gitleaks` and the agent CLI as in [Install railhand](install.md). Then set the same variables as a job. Use your own tokens. Set `RAILHAND_CONFIG` to your copy of `github-actions.yaml`. With the module `pi`, set `DEEPSEEK_API_KEY` in place of `ANTHROPIC_API_KEY`.

   macOS and Linux:

   ```bash
   export RAILHAND_CONFIG="$PWD/.github/railhand.yaml"
   export ANTHROPIC_API_KEY=<your Anthropic API key>
   export RAILHAND_ATLASSIAN_EMAIL=<your Atlassian e-mail>
   export RAILHAND_ATLASSIAN_TOKEN=<your Atlassian API token>
   export RAILHAND_GITHUB_APP_ID=<your GitHub App ID>
   export RAILHAND_GITHUB_APP_KEY=<your GitHub App private key>
   ```

   Windows (PowerShell):

   ```powershell
   $env:RAILHAND_CONFIG = "$PWD\.github\railhand.yaml"
   $env:ANTHROPIC_API_KEY = "<your Anthropic API key>"
   $env:RAILHAND_ATLASSIAN_EMAIL = "<your Atlassian e-mail>"
   $env:RAILHAND_ATLASSIAN_TOKEN = "<your Atlassian API token>"
   $env:RAILHAND_GITHUB_APP_ID = "<your GitHub App ID>"
   $env:RAILHAND_GITHUB_APP_KEY = "<your GitHub App private key>"
   ```

2. Look at what would happen. These commands write nothing. The first prints one JSON line for each action. The second prints the list that the job `list-due` gives to the job `run`:

   ```bash
   railhand run-once --mode github-actions --fresh-work-dir --dry-run
   railhand run-once --list-due --json
   ```

   Both commands read your tracker with your tokens.
3. Run one story the way a job does. This is a real run. It writes to Jira and GitHub and costs money. Use a test story:

   ```bash
   railhand run-once --mode github-actions --fresh-work-dir --issue PAY-123
   ```

   The work folder is new at each start. `railhand` deletes it at the end.
4. Optional: run the workflow file with [act](https://github.com/nektos/act). The tool `act` cannot make the GitHub App token, so give it a secrets file:

   ```bash
   act workflow_dispatch -W packages/cli/examples/github-actions/railhand.yml --secret-file .secrets --input issue=PAY-123 -j run
   ```

   Use `act` to check the YAML and the order of the steps. Use the commands of step 2 and 3 to check `railhand` itself.

## Next steps

- [Examples](examples.md)
- [Run modes](../../core-engine/docs/guide/run-modes.md)
- [Docker](docker.md)
