# Getting started in local mode

Use this page to go from a clean computer to a first story. At the end, a draft pull request waits for your review. The steps are for macOS, Linux and Windows.

## Before you start

This run is real. It calls the Claude model, which costs money, and it creates a branch and a draft pull request in a GitHub repository. Use a test repository that you own. The default limits are `agent.maxCostUsd: 10` for one agent run and `limits.maxStoryCostUsd: 50` for one story. Lower them in your config when you want to be careful.

You need these things:

| Need | Why |
|---|---|
| Node.js 24.12 or newer (26 is the best choice) | Runs `railhand`. |
| `git` | Clones the repository and makes the commits. |
| `gitleaks` 8.19 or newer | Scans for secrets. `railhand doctor` checks it. |
| Claude Code (`claude`), installed and logged in | The AI agent of this guide. |
| A GitHub token | Lets `railhand` read the repository and open a pull request. |
| A test repository on GitHub and a local folder for your clones | The code that the story changes. |

Figure: the first story from your file to a draft pull request.

```mermaid
flowchart LR
  A[you write a story file]:::person --> B[railhand reads it]:::core
  B --> C[Claude asks questions]:::agent
  C --> D[you answer]:::person
  D --> E[Claude writes the spec]:::agent
  E --> F[you approve it]:::person
  F --> G[Claude writes the code]:::agent
  G --> H[draft pull request on GitHub]:::external
  H --> I[you review]:::person
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: purple is you, blue is `railhand`, pink is an agent run and gray is GitHub.

## Install

1. Check the tools. Run these commands in a terminal. On Windows use PowerShell:

   ```bash
   node --version
   git --version
   gitleaks version
   claude --version
   ```

2. Install what is missing.
   - Node.js and `git`: use the installer of your system or a version manager.
   - `gitleaks`: on macOS run `brew install gitleaks`. On Linux and Windows, download the archive of the newest release from [the gitleaks releases](https://github.com/gitleaks/gitleaks/releases) and put the program in a folder of your `PATH`.
   - Claude Code: install it as Anthropic describes. The package is `@anthropic-ai/claude-code`.
3. Check if `railhand` has a release in the npm registry:

   ```bash
   npm view @railhand/cli version
   ```

   The command prints a version number when a release exists. It stops with the error `E404` when there is no release yet. Then choose one of the two ways.
4. **A release exists.** Install the command from npm:

   ```bash
   npm install --global @railhand/cli
   railhand --help
   ```

   Use `railhand` in every command of this guide as it is written.
5. **There is no release.** Work from a clone of the repository. Run these commands in the folder where you keep your projects:

   ```bash
   git clone https://github.com/railhand/railhand.git
   cd railhand
   npm ci --ignore-scripts
   node --conditions=source packages/cli/src/bin.ts --help
   ```

   Run each `railhand` command of this guide as `node --conditions=source packages/cli/src/bin.ts`, from the root of the clone. For example, `railhand doctor` becomes `node --conditions=source packages/cli/src/bin.ts doctor`. Do not use `npm install`. It changes the lock file.

## Create the configuration YAML

1. Create the folder and copy the example. The example file is `local-markdown.yaml` in `examples/config/` of the package `@railhand/cli`. After an install from npm, that folder is in the global `node_modules`. In a clone, it is `packages/cli/examples/config/`. These commands are for an install from npm. macOS and Linux:

   ```bash
   mkdir -p ~/.railhand
   cp "$(npm root --global)/@railhand/cli/examples/config/local-markdown.yaml" ~/.railhand/config.yaml
   ```

   Windows (PowerShell):

   ```powershell
   New-Item -ItemType Directory -Force "$HOME\.railhand"
   Copy-Item "$(npm root --global)\@railhand\cli\examples\config\local-markdown.yaml" "$HOME\.railhand\config.yaml"
   ```

   In a clone, use `packages/cli/examples/config/local-markdown.yaml` as the source of the copy.

2. Open `~/.railhand/config.yaml` and change these values:
   - `user.name` and `user.githubLogin`: your name and your GitHub login.
   - `user.email`: the e-mail of the git author. The history of the repository shows it. Use your GitHub no-reply address.
   - `codeHosts[0].orgs`: your GitHub user or organization.
   - `repositories.roots`: the folder with your clones. `railhand` also makes the folder `railhand-checkouts` in the first root.
   - `markdown.dir`: the folder for your story files. The default is `~/railhand`.
3. Optional: remove the line `notifiers: [desktop]` when you do not want desktop messages.

On the first start, the `markdown` module makes these files and folders in `markdown.dir`: `README.md`, `templates/`, `inbox/`, `stories/` and `archive/`. It also writes `BOARD.md` and `ATTENTION.md`.

## Provide the GitHub and Claude Code tokens

1. Create a GitHub token for your test repository. A fine-grained token needs the permissions Contents, Pull requests, Issues, Commit statuses, Actions and Metadata. See the [README of the `github` module](../../../modules/github/README.md) for the access level of each.
2. Set the variable that `codeHosts[0].auth.tokenEnv` names. Replace the placeholder with your token.

   macOS and Linux:

   ```bash
   export RAILHAND_GITHUB_TOKEN=<your GitHub token>
   ```

   Windows (PowerShell):

   ```powershell
   $env:RAILHAND_GITHUB_TOKEN = "<your GitHub token>"
   ```

   The variable lives only in this terminal. To keep it, add the line to your shell profile. On Windows, run `setx RAILHAND_GITHUB_TOKEN "<your GitHub token>"` and open a new terminal.
3. Log in to Claude Code once. Run `claude` and follow the login in the browser. In local mode, `railhand` then uses this login, and you set no variable. Claude Code keeps the login in the macOS Keychain, in `~/.claude/.credentials.json` on Linux, and in `%USERPROFILE%\.claude\.credentials.json` on Windows.
4. If you prefer a token over the login, set `claudeCode.authEnv`. The next section shows how to get the token.

## Get a Claude Code OAuth token

An OAuth token is useful when the agent must not use your login, and it is required in GitHub Actions and service mode. It needs a Claude Pro, Max, Team or Enterprise plan. The command `claude setup-token` makes a token that lasts one year. It prints the token and does not save it.

1. Run the command. A browser window opens. Approve the access.

   ```bash
   claude setup-token
   ```

2. Copy the token from the terminal. Do not write it in a file of the repository.
3. Set the variable, in the same way on each system.

   macOS and Linux:

   ```bash
   export CLAUDE_CODE_OAUTH_TOKEN=<your Claude Code token>
   ```

   Windows (PowerShell):

   ```powershell
   $env:CLAUDE_CODE_OAUTH_TOKEN = "<your Claude Code token>"
   ```

4. Name the variable in your config:

   ```yaml
   # example-config
   claudeCode: { authEnv: CLAUDE_CODE_OAUTH_TOKEN }
   ```

The sandbox keeps only the variable that `authEnv` names. See [Configuration](configuration.md#provide-github-and-claude-code-tokens).

## Check the setup

1. Print the config and look at the source of each value:

   ```bash
   railhand config show
   ```

2. Run the doctor:

   ```bash
   railhand doctor
   ```

   It lists the loaded modules and checks `git`, `gitleaks` and the module checks. Fix each line that fails. See [Troubleshooting](troubleshooting.md). Do not go on while the doctor fails.

## Run your first story

1. Write a story file. Name it `add-discount.md`:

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

   The value of `repository` has the form `host:owner/name`. The host is the `id` of your `codeHosts` entry.
2. Give the file to `railhand`. This copies it to `inbox/` of `markdown.dir`:

   ```bash
   railhand start add-discount.md
   ```

3. Start the loop in a terminal that has the variables:

   ```bash
   railhand serve
   ```

   The first poll moves the file to `stories/TASK-0001/` and starts the analysis. `serve` runs until you press `Ctrl+C`.

## Answer questions

The agent usually asks questions first. The story is then in the state `NEEDS_REFINEMENT`.

1. Open `ATTENTION.md` in `markdown.dir`. It names the file to open.
2. Open `stories/TASK-0001/questions/round-01.md`. Each question has options with letters.
3. Write the letter of your choice after each `Answer:`. For "other", write your own text.
4. Set `status: answered` in the front matter at the top of the file. Save the file.

At the next poll, the answers go to `stories/TASK-0001/files/decisions.md` and the analysis goes on. A second round can follow. After `limits.maxRefinementRounds` rounds, the story is `BLOCKED`.

## Approve the specification

1. Wait until `ATTENTION.md` asks for a spec review. The state is `SPEC_REVIEW`.
2. Read `stories/TASK-0001/spec/index.md` and the part files `spec/01-<slug>.md`.
3. Open `stories/TASK-0001/spec-review.md`. Write one comment on each line under `## Comments`. Start a line with a file name to comment on that file.
4. Set `decision: approved` in the front matter. Use `decision: changes-requested` when the spec needs work. After a change request, the agent writes a new spec and you review it again.

Approval is the point where real work starts. After it, the agent writes code and opens a draft pull request.

## Monitor the story

1. `BOARD.md` has one row for each story with the state and who acts next.
2. `ATTENTION.md` lists what waits for you.
3. `stories/TASK-0001/status.md` has the state of one story and the history of its changes.
4. Run this command in another terminal for the view of the Team Lead:

   ```bash
   railhand lead status
   ```

A part that waits for your review has the state `HUMAN_REVIEW`. A finished part is `DONE`.

## What happened

After the approval, `railhand` made these things:

- One record for each part in `stories/TASK-0001/subtasks/`, for example `TASK-0001-01.md`.
- A new clone for each part in `railhand-checkouts/TASK-0001-01/` under your first root.
- A branch with the name `ai/<sub-task key>-<slug>` in lower case and a draft pull request on GitHub.
- A gate report in the body of the pull request.

Open the pull request, review it and merge it yourself. `railhand` never merges. When all parts are done, the story is `DONE`. A finished story moves to `archive/` after 30 days.

## macOS Linux and Windows

| Topic | macOS | Linux | Windows |
|---|---|---|---|
| Terminal | Terminal, zsh | Any shell | PowerShell |
| Set a variable | `export NAME=value` | `export NAME=value` | `$env:NAME = "value"` |
| Keep a variable | Shell profile | Shell profile | `setx NAME "value"` |
| Claude Code login | Keychain | `~/.claude/.credentials.json` | `%USERPROFILE%\.claude\.credentials.json` |
| `gitleaks` | `brew install gitleaks` | Release archive | Release archive |
| Config path | `~/.railhand/config.yaml` | `~/.railhand/config.yaml` | `%USERPROFILE%\.railhand\config.yaml` |

Write paths in the config with `~` and `/`. `railhand` turns them into the paths of your system. Keychain entries of `railhand` itself are not supported on Windows, so use environment variables there. Close editors that hold a story file open when a move to `archive/` fails on Windows. `railhand` tries again at the next poll.

## Next steps

- [Processing workflow](processing-workflow.md)
- [Configuration](configuration.md)
- [Troubleshooting](troubleshooting.md)
