# Getting started in local mode

Use this guide to go from a clean computer to your first reviewed draft pull request. Every step covers macOS, Linux and Windows.

## Before you start

> [!WARNING]
> This walkthrough runs against real external services. It calls Claude (which costs money) and opens a branch and draft pull request on GitHub. Always start with a test repository that you own.

Default spend limits protect your run: `agent.maxCostUsd: 10` per agent run and `limits.maxStoryCostUsd: 50` per story. Lower both values in your config if you want tighter caps.

| Requirement | Purpose |
|---|---|
| Node.js 24.12 or newer (26 LTS recommended) | Runs `railhand`. |
| `git` | Clones repositories, creates branches and pushes commits. |
| `gitleaks` 8.19 or newer | Scans every diff for secrets. `railhand doctor` checks it. |
| Claude Code (`claude`), installed and logged in | Runs the AI agent tasks in this guide. |
| A GitHub personal access token | Lets `railhand` read code and open draft pull requests. |
| A test GitHub repository and a local clone folder | Target repository that the story will change. |

Figure: your first local story across three stages, from a Markdown file to a draft pull request.

```mermaid
flowchart TB
  subgraph S1["1. Setup and Intake"]
    direction LR
    FILE["Write story file<br/>add-discount.md"]:::person --> START["railhand start + serve<br/>stories/TASK-0001"]:::core
    START --> ANALYZE["Claude analyzes repo<br/>Gate 0 readiness"]:::agent
  end

  subgraph S2["2. Questions and Spec Approval"]
    direction LR
    ANS["Answer round-01.md<br/>status: answered"]:::person --> SPEC["Claude writes spec<br/>Gate 1 cold review"]:::agent
    SPEC --> APPROVE["Review spec-review.md<br/>decision: approved"]:::person
  end

  subgraph S3["3. Code, Gates and Draft PR"]
    direction LR
    CODE["Claude codes each part<br/>isolated checkout"]:::agent --> GATES["railhand runs Gates 2 to 6<br/>lint, tests, gitleaks, AI review"]:::core
    GATES --> PR["Draft PR on GitHub<br/>you review and merge"]:::external
  end

  S1 -->|open questions| S2
  S2 -->|approved| S3

  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S3 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: purple is your action, blue is `railhand`, pink is a Claude run and gray is GitHub.

## Install

1. Check the required tools in a terminal (PowerShell on Windows):

   ```bash
   node --version
   git --version
   gitleaks version
   claude --version
   ```

2. Install any missing tool:
   - **Node.js and `git`:** install with your OS package manager or a version manager.
   - **Claude Code:** install `@anthropic-ai/claude-code` as Anthropic describes.
   - **`gitleaks` 8.19 or newer:** must be on `PATH` for `railhand doctor`. See [Install railhand](../../../cli/docs/install.md#what-you-need) for the pinned release and `PATH` commands.

3. Choose how to install `railhand`. The package `@railhand/cli` is on the npm registry, so step 4 is the usual way. Follow step 5 only to run code that is not released. This command shows the newest release:

   ```bash
   npm view @railhand/cli version
   ```

4. **Option A: install from npm.**

   ```bash
   npm install --global @railhand/cli
   railhand --help
   ```

   Use `railhand` directly in all commands below.

5. **Option B: run from a source checkout.**

   A source checkout needs Node.js 24.12 or newer, npm 11.10 or newer, `npm ci --ignore-scripts` and `npm run build`.

   ```bash
   git clone https://github.com/railhand/railhand.git
   cd railhand
   npm ci --ignore-scripts
   npm run build
   node packages/cli/dist/bin.js --help
   ```

   Run every `railhand` command below as `node packages/cli/dist/bin.js <command>` from the clone root. Use `npm ci`, not `npm install`. Run the command in a shell with the needed environment variables.

## Create the configuration YAML

1. Create `~/.railhand` and copy the `local-markdown.yaml` example from `@railhand/cli`. In a clone, use `packages/cli/examples/config/local-markdown.yaml` as the source path.

   macOS:

   ```bash
   mkdir -p ~/.railhand
   cp "$(npm root --global)/@railhand/cli/examples/config/local-markdown.yaml" ~/.railhand/config.yaml
   ```

   Linux:

   ```bash
   mkdir -p ~/.railhand
   cp "$(npm root --global)/@railhand/cli/examples/config/local-markdown.yaml" ~/.railhand/config.yaml
   ```

   Windows (PowerShell):

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\.railhand"
   Copy-Item "$(npm root --global)\@railhand\cli\examples\config\local-markdown.yaml" "$HOME\.railhand\config.yaml"
   ```

2. Open `~/.railhand/config.yaml` and update these keys:

   | Key | What to set |
   |---|---|
   | `user.name` | Your display name. |
   | `user.githubLogin` | Your GitHub username. |
   | `user.email` | Git author email (use your GitHub no-reply address). |
   | `codeHosts[0].orgs` | Your GitHub user or organization name, and every other owner whose repository or pull request URL you want to use. |
   | `repositories.roots` | Local folder with your clones. `railhand` creates `railhand-checkouts` in the first root for all its clones. See [Where files and repositories live](concepts.md#where-files-and-repositories-live). |
   | `markdown.dir` | Folder for stories and boards (default `~/railhand`). See [Where files and repositories live](concepts.md#where-files-and-repositories-live). |

3. Optional: remove `notifiers: [desktop]` if you prefer console logs only.

The first `railhand start` or `railhand serve` makes `README.md`, `templates/`, `inbox/`, `stories/`, `archive/`, `BOARD.md` and `ATTENTION.md` inside `markdown.dir`. `railhand doctor` makes nothing.

## Provide the GitHub and Claude Code tokens

1. Create a GitHub token for your test repository:
   - Use a fine-grained token only for a public repository. Grant Contents, Pull requests, Issues, Commit statuses, Actions and Metadata.
   - For a private repository, create a classic token with the `repo` scope. A fine-grained token has no `Checks` permission, so the story stops when it reads the checks. A GitHub App also works.

   See the [README of the `github` module](../../../modules/github/README.md) for exact access levels.
2. Export the variable named in `codeHosts[0].auth.tokenEnv`:

   macOS:

   ```bash
   export RAILHAND_GITHUB_TOKEN=<your GitHub token>
   ```

   Linux:

   ```bash
   export RAILHAND_GITHUB_TOKEN=<your GitHub token>
   ```

   Windows (PowerShell):

   ```powershell
   $env:RAILHAND_GITHUB_TOKEN = "<your GitHub token>"
   ```

   To persist the variable, add the `export` line to your shell profile on macOS or Linux. On Windows, run `setx RAILHAND_GITHUB_TOKEN "<your GitHub token>"` and open a new terminal.

3. Log in to Claude Code once by running `claude` and completing browser login. In local mode, `railhand` reuses that login without extra variables. Claude Code stores credentials in the macOS Keychain, `~/.claude/.credentials.json` on Linux, and `%USERPROFILE%\.claude\.credentials.json` on Windows.
4. Prefer an explicit token instead of your personal login? Set `claudeCode.authEnv` as shown next.

## Get a Claude Code OAuth token

An OAuth token keeps agent runs separate from your interactive login. It needs a Claude Pro, Max, Team or Enterprise plan. GitHub Actions and service mode need an API key or an OAuth token, so you can also use an Anthropic API key there.

1. Generate a one-year token in a terminal. A browser window opens to approve access:

   ```bash
   claude setup-token
   ```

2. Copy the printed token. Never commit it into any repository file.
3. Export the variable in your terminal:

   macOS:

   ```bash
   export CLAUDE_CODE_OAUTH_TOKEN=<your Claude Code token>
   ```

   Linux:

   ```bash
   export CLAUDE_CODE_OAUTH_TOKEN=<your Claude Code token>
   ```

   Windows (PowerShell):

   ```powershell
   $env:CLAUDE_CODE_OAUTH_TOKEN = "<your Claude Code token>"
   ```

4. Reference the variable name in `~/.railhand/config.yaml`:

   ```yaml
   # example-config
   claudeCode: { authEnv: CLAUDE_CODE_OAUTH_TOKEN }
   ```

> [!TIP]
> The agent sandbox strips unrelated environment variables and passes only the variable named by `authEnv`. See [Configuration](configuration.md#provide-github-and-claude-code-tokens).

## Check the setup

1. Inspect the resolved configuration and see where every value came from:

   ```bash
   railhand config show
   ```

2. Run `doctor` to verify plugins, modules, `git`, `gitleaks` and credentials:

   ```bash
   railhand doctor
   ```

   Fix every failing check before you continue. See [Troubleshooting](troubleshooting.md) if a check fails.

## Run your first story

1. Create a story file named `add-discount.md`:

   ```markdown
   ---
   status: ready
   type: feature
   title: Add a discount endpoint
   repository: public:yourcompany-oss/demo-service
   ---
   ## Goal
   The shop can ask for the discount of an order.

   ## Acceptance criteria
   - A request with an order ID returns the discount in percent.
   - An unknown order ID returns an error with the status 404.
   ```

   Format `repository` as `<host-id>:<owner>/<repo>`, matching the `id` in `codeHosts`.

   A full repository URL also works, for example `repository: https://github.com/railhand/railhand`. Use the URL of the repository root, not a folder or file inside it. The owner must be in `codeHosts[].orgs`, when that list has names. A URL only in the body text is not the `repository` field. See [Where files and repositories live](concepts.md#where-files-and-repositories-live).

2. Submit the file into `inbox/` inside `markdown.dir`:

   ```bash
   railhand start add-discount.md
   ```

3. Start the orchestrator loop in the terminal that has `RAILHAND_GITHUB_TOKEN` and, when used, the agent key variable such as `CLAUDE_CODE_OAUTH_TOKEN`:

   ```bash
   railhand serve
   ```

   On the first poll, `railhand` moves the story into `stories/TASK-0001/` and begins analysis. Press `Ctrl+C` whenever you want to stop cleanly.

## Answer questions

When requirements have open gaps, the story enters `NEEDS_REFINEMENT` and waits for your answers.

1. Open `ATTENTION.md` in `markdown.dir` to see which file waits for you.
2. Open `stories/TASK-0001/questions/round-01.md`.
3. Fill in each `Answer:` line with a choice letter (or your own text for "other"), then set `status: answered` in the front matter. Change nothing else: `railhand` finds each answer by its heading, for example `## Q1.`. An answered file looks like this:

   ```markdown
   ---
   key: TASK-0001
   round: 1
   status: answered
   created: 2026-12-27T10:00:00.000Z
   marker: railhand:TASK-0001:round-1
   questions: [Q-1]
   ---
   # TASK-0001: questions, round 1

   How to answer: after each "Answer:" write the letter of the option that you choose, for example "B". If you choose "other", write its letter and your own text, for example "D: my own answer". You can add a short note after a colon, for example "B: because of the contract". Then set status: answered.

   ## Q1. Which number format does the discount use?
   Context: The story does not say how to round a percent.
   - A (recommended): Integer percent from 0 to 100
   - B: Decimal with two places
   - C: other, please describe

   Answer: A
   ```

4. Save the file. On the next poll, `railhand` records your choices in `files/decisions.md` and resumes analysis. After `limits.maxRefinementRounds` rounds, the story becomes `BLOCKED`.

## Approve the specification

> [!IMPORTANT]
> No code changes happen until you approve the specification.

1. Wait until `ATTENTION.md` shows `SPEC_REVIEW`.
2. Read `stories/TASK-0001/spec/index.md` and every part file (`spec/01-<slug>.md`).
3. Open `stories/TASK-0001/spec-review.md`, add optional line comments under `## Comments` (prefix a line with a file name to target that file), and set your decision:

   ```markdown
   ---
   decision: approved
   ---
   ## Comments
   ```

4. Save the file. Use `decision: changes-requested` if the specification needs edits. The agent then revises the specification for another review round.

## Monitor the story

Keep track of progress through the generated Markdown files or the CLI:

| View | What it shows |
|---|---|
| `BOARD.md` | Every story, its current state, who acts next and pull request links. |
| `ATTENTION.md` | Everything waiting for you (questions, spec reviews, blocked units, PRs). |
| `stories/TASK-0001/status.md` | Detailed state and full transition history for one story. |
| `railhand lead status` | Live Team Lead view: running units, queue order, breakers and recent failures. |

Run the CLI view in a second terminal at any time:

```bash
railhand lead status
```

A part waiting for your code review shows `HUMAN_REVIEW`. A merged part shows `DONE`.

## What happened

After approval, `railhand` organized all outputs cleanly on disk and on GitHub:

```text
~/railhand/
├── BOARD.md
├── ATTENTION.md
└── stories/TASK-0001/
    ├── status.md
    ├── files/decisions.md
    ├── questions/round-01.md
    ├── spec/index.md
    ├── spec-review.md
    └── subtasks/TASK-0001-01.md
```

For each part, `railhand` also created:

- An isolated checkout in `<first-root>/railhand-checkouts/TASK-0001-01/`.
- A lowercase branch `ai/<sub-task-key>-<slug>` and a **draft pull request** on GitHub.
- A full quality-gate report inside the pull request description.

Review the draft pull request and merge it yourself. `railhand` never merges. Once all parts are merged, the story reaches `DONE` and moves to `archive/` after 30 days.

## macOS Linux and Windows

| Topic | macOS | Linux | Windows |
|---|---|---|---|
| Terminal | Terminal (`zsh`) | Any shell | PowerShell |
| Set env variable | `export NAME=value` | `export NAME=value` | `$env:NAME = "value"` |
| Persist env variable | Shell profile | Shell profile | `setx NAME "value"` |
| Claude Code login | macOS Keychain | `~/.claude/.credentials.json` | `%USERPROFILE%\.claude\.credentials.json` |
| `gitleaks` | `brew install gitleaks` | Release archive | Release archive |
| Config path | `~/.railhand/config.yaml` | `~/.railhand/config.yaml` | `%USERPROFILE%\.railhand\config.yaml` |

Always write config paths with `~` and `/`. `railhand` converts them for your operating system automatically. Windows does not support `railhand` keychain entries, so use environment variables there. If a move to `archive/` fails on Windows because an editor holds a file open, close the editor and `railhand` will retry on the next poll.

## Next steps

- [Processing workflow](processing-workflow.md)
- [Configuration](configuration.md)
- [Troubleshooting](troubleshooting.md)
