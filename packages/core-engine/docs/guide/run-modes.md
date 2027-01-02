# Run modes

Use this page to choose how to run `railhand`, to see which modules each mode allows and to start it in that mode.

## The three modes

The key `mode` (or the option `--mode`) selects one of three modes. One run uses exactly one agent module and one tracker setup.

| | `local` | `github-actions` | `service` |
|---|---|---|---|
| Where | Your computer: macOS, Linux or Windows | One GitHub Actions job for each event or schedule | A Linux Docker image, one instance, for example in Kubernetes |
| Command | `railhand serve`, or `railhand run-once` from cron or Task Scheduler | `railhand run-once`, then the job ends | `railhand serve` |
| Agent | `claude-code`, `cursor-cli`, `copilot-cli` or `pi` (cloud or local model) | `claude-code` or `pi` with an API key or OAuth token from secrets | `claude-code` or `pi` (API key, OAuth token or local model) |
| Tracker | `markdown` or `atlassian` | `atlassian` only | `atlassian` only |
| Web page | Optional, no login, only on `127.0.0.1` | No | Optional, only with a login plugin |
| Identity | Your own logins | A GitHub App and repository secrets | Service identities |

Figure: the three modes and where the process runs.

```mermaid
flowchart LR
  subgraph Local
    L1[your computer]:::core --> L2[railhand serve]:::core
  end
  subgraph Actions[GitHub Actions]
    A1[schedule or event]:::external --> A2[job: run-once]:::core
  end
  subgraph Service
    S1[container]:::core --> S2[railhand serve]:::core
  end
  L2 --> T[tracker and code host]:::external
  A2 --> T
  S2 --> T
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: blue is a process of `railhand` and gray is an outside system.

## Which modules work in which mode

Each module names its modes in its manifest. The start stops with a message when the config selects a module for another mode. `yes` means supported, `opt` means optional and `-` means not supported.

| Module | `local` | `github-actions` | `service` |
|---|---|---|---|
| `markdown` | yes | - | - |
| `claude-code` | yes | yes | yes |
| `pi` | yes | yes | yes |
| `github` | yes | yes | yes |
| `best-practices-library` | yes | yes | yes |
| `coverage-jacoco` | yes | yes | yes |
| `console` (core) | yes | yes | yes |
| `desktop` | opt | - | - |
| `web-ui` | opt | - | opt |
| `atlassian` | yes | yes | yes |
| `slack-webhook` | opt | opt | opt |
| `cursor-cli`, `copilot-cli` | yes | - | - |
| `auth-oidc` | opt, with `web-ui` | - | opt, with `web-ui` |
| `auth-ldap` | - | - | opt, with `web-ui` |

## Local

Local mode is for one developer. `railhand` uses your own logins, so you need no API key for the agent. The example config files are `local-markdown.yaml` and `local-atlassian.yaml` in [`packages/cli/examples/config/`](../../../cli/examples/config/local-markdown.yaml).

1. Create the config and set the tokens. See [Configuration](configuration.md).
2. Check the setup:

   ```bash
   railhand doctor
   ```

3. Run it. Choose one of these two ways:

   ```bash
   railhand serve
   railhand run-once
   ```

   `serve` runs until you stop it. It polls the tracker and handles your commands at the next tick. `run-once` handles everything that is due and exits. Use it from cron on macOS and Linux or from Task Scheduler on Windows.

With the `atlassian` tracker, local mode works only on the Jira stories that are assigned to you, or that you added by name (`railhand start <KEY>` or the web page). So several developers can use one Jira project and do not take the stories of each other. See [Which stories are yours](../../../modules/atlassian/docs/how-it-works.md#which-stories-are-yours). With the `markdown` tracker every story file is handled.

The agent works in a new full clone for each part, so it never changes your working copy. The only change that `railhand` itself makes to a local clone of yours is `git pull --ff-only` of a related repository on a clean default branch. Set `repositories.pullDefaultBranch` to `false` to turn it off. A clone on another branch, and a repository that a story names by its folder, are used as they are. See [Related repositories](concepts.md#related-repositories).

## GitHub Actions

In this mode a GitHub Actions job runs `railhand run-once`. The job has no running process, so each run starts with an empty work folder and uses clones instead of local checkouts. Messages of the `console` notifier become `::notice::` lines. The tracker is `atlassian`. With the agent `claude-code`, the key `claudeCode.authEnv` is required.

The example files are [`packages/cli/examples/config/github-actions.yaml`](../../../cli/examples/config/github-actions.yaml) and `packages/cli/examples/github-actions/railhand.yml`. Copy the workflow to `.github/workflows/` and the config to `.github/railhand.yaml`. The workflow has three jobs:

- `list-due` runs `railhand run-once --list-due --json` and passes the keys of the stories that need work.
- `run` runs `railhand run-once --issue <key>` for each key. It uses `concurrency: railhand-<key>` and `max-parallel: 1`. The number must equal `limits.maxParallelRuns`.
- `watchdog` starts the workflow again when the last successful work run is older than 30 minutes.

The workflow has an input `action` with the values `run`, `resume` and `cancel`. A blocked story is resumed with `action: resume` and the input `issue`, because no process could read a request file.

Before real use, pin each `uses:` line to a full commit SHA and set the tested version of the agent package. The secrets are `ANTHROPIC_API_KEY` (or `CLAUDE_CODE_OAUTH_TOKEN`), `RAILHAND_ATLASSIAN_EMAIL`, `RAILHAND_ATLASSIAN_TOKEN`, `RAILHAND_GITHUB_APP_ID` and `RAILHAND_GITHUB_APP_KEY`. The example workflow uses Claude Code. The `pi` module with DeepSeek needs changes in the config and in the workflow. See the full steps in [GitHub Actions](../../../cli/docs/github-actions.md#deepseek-key-in-github-actions). This mode runs real jobs that write to Jira and GitHub, so test it first with the steps of [Debug GitHub Actions mode locally](#debug-github-actions-mode-locally).

Not tested: the login with a GitHub App and the schedule of the workflow on a real repository. The files are checked by tests that read the YAML.

## Service

In service mode one `railhand serve` process runs in a container, for example in Kubernetes. The Docker image of the `cli` package has `git`, `gitleaks` and the packages of `railhand`. It has no agent CLI and no language toolchain. Build your own image from it that adds `claude` and the tools of your team.

1. Start from [`packages/cli/examples/config/service.yaml`](../../../cli/examples/config/service.yaml). Set `user.name` and `user.email`. They are the author of the commits, and the image has no git identity.
2. Give all secrets as environment variables. The config names only the variables.
3. Run the container with a volume for `/data`:

   ```bash
   docker run --rm --init -v railhand-data:/data \
     -v "$PWD/config.yaml:/etc/railhand/config.yaml:ro" -e RAILHAND_CONFIG=/etc/railhand/config.yaml \
     -e ANTHROPIC_API_KEY -e RAILHAND_ATLASSIAN_EMAIL -e RAILHAND_ATLASSIAN_TOKEN \
     -e RAILHAND_GITHUB_APP_ID -e RAILHAND_GITHUB_APP_KEY yourcompany/railhand:local
   ```

Run only one container for one `/data` volume. A second `serve` on the same work folder stops and names the process that holds the lock. The image sets `RAILHAND__MODE=service` and `RAILHAND__WORK_DIR=/data/work`. A health check runs `railhand health`.

`SIGTERM` stops `serve` in at most 25 seconds. Keep `terminationGracePeriodSeconds` at 30 or more, or use `docker stop -t 30`. The web page in service mode needs a login plugin, `auth-oidc` or `auth-ldap`.

Not tested: a stop in a real Kubernetes cluster. The Kubernetes example is in the README of the `cli` package.

## How much an agent is isolated

An agent and the commands of your repository run as the same user as `railhand`. The sandbox limits their environment variables and tools. It does not isolate processes. A process that they start can go on after the run and can change files of that user.

For strict process isolation run `railhand` in a container or on a machine that is new for each job. The container protects your computer and your files. Inside one container the agent still runs as the same user as `railhand`.

## Debug GitHub Actions mode locally

You can run the same steps on your computer without a runner.

1. Run one story the way a job does. Leave out `--issue` to run everything that is due:

   ```bash
   railhand run-once --mode github-actions --fresh-work-dir --issue PAY-123
   ```

   The folder is new at each start and is deleted at the end. Set the same variables as a job in your shell.
2. Look at what would happen, with no write:

   ```bash
   railhand run-once --mode github-actions --fresh-work-dir --dry-run
   railhand run-once --list-due --json
   ```

   `--dry-run` prints one JSON line for each action. `--list-due --json` prints the list that the first job gives to the matrix job.
3. Optional: run the workflow file with [act](https://github.com/nektos/act). `act` cannot make the GitHub App token. Give it a secrets file. The step with `actions/create-github-app-token` needs a real App or a skip:

   ```bash
   act workflow_dispatch -W packages/cli/examples/github-actions/railhand.yml --secret-file .secrets --input issue=PAY-123 -j run
   ```

   Use `act` to check the YAML and the order of the steps. Use the commands of step 1 to check `railhand` itself.

## Next steps

- [Configuration](configuration.md)
- [The CLI reference](cli-reference.md)
- [The README of the cli package](../../../cli/README.md)
