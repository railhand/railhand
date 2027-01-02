# Examples

Use this page to pick an example file of the package, copy it and check it with `railhand config show`. Each example holds placeholders only and never a secret.

## The example files

The package ships six example files in the folder `examples/`. The five config files are in `examples/config/`. The workflow file is in `examples/github-actions/`.

| File | What it is for | Mode | Tracker | Agent |
|---|---|---|---|---|
| `examples/config/local-markdown.yaml` | Stories as Markdown files, GitHub with a token, desktop messages. The simplest start. | `local` | `markdown` | `claude-code` |
| `examples/config/local-atlassian.yaml` | Jira and Confluence, GitHub Enterprise Server, a commented `slackWebhook` block. | `local` | `atlassian` | `claude-code` |
| `examples/config/local-model.yaml` | Stories as Markdown files, GitHub with a token, and a local model server that you start yourself (Splash). | `local` | `markdown` | `pi` |
| `examples/config/github-actions.yaml` | The config of the workflow. It uses a GitHub App and `claudeCode.authEnv`. | `github-actions` | `atlassian` | `claude-code` |
| `examples/config/service.yaml` | The config of the Docker image. It uses a GitHub App, a Slack webhook and a commented `web` block. | `service` | `atlassian` | `claude-code` |
| `examples/github-actions/railhand.yml` | A GitHub Actions workflow. It is not a `railhand` config. | `github-actions` | not used | not used |

Each config file is complete, so you can read it from top to bottom. No file uses a preset (`extends`).

## Where the files are

After an install from npm, the folder is in the global `node_modules`. After a clone, it is `packages/cli/examples/` in the clone.

macOS and Linux:

```bash
ls "$(npm root --global)/@railhand/cli/examples/config"
```

Windows (PowerShell):

```powershell
Get-ChildItem "$(npm root --global)\@railhand\cli\examples\config"
```

## Copy an example

1. Make the folder of your config. The default config file is `~/.railhand/config.yaml`.
2. Copy the example. This command uses `local-markdown.yaml`.

   macOS and Linux:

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
3. Open the copy and change the values that name you, your GitHub organization and your folders. The next section lists them.

## Use the file with RAILHAND_CONFIG

`railhand` picks the config file in this order: the option `--config <file>`, then the variable `RAILHAND_CONFIG`, then `~/.railhand/config.yaml`. A file that you name and that does not exist is an error.

Use `RAILHAND_CONFIG` when you keep the file in another place or when you try an example without a copy.

macOS and Linux:

```bash
export RAILHAND_CONFIG="$HOME/work/railhand-local.yaml"
railhand config show
```

Windows (PowerShell):

```powershell
$env:RAILHAND_CONFIG = "$HOME\work\railhand-local.yaml"
railhand config show
```

The command `railhand config show` prints one line for each value with the source of the value. A secret shows only as the name of its variable. The example files name variables and never hold a value, so the command prints no secret. Use `--config <file>` to look at an example in place:

```bash
railhand config show --config "$(npm root --global)/@railhand/cli/examples/config/service.yaml"
```

## What to change in each file

All files:

- Change `user.name`. It is the author of the commits.
- Set the `orgs` of the code host to your GitHub user or organization. The code host reads repository and pull request URLs of these owners only.
- Keep the placeholders `yourcompany` and `yourcompany.atlassian.net` only until you replace them with your own values.

This is the smallest useful config. It follows `local-markdown.yaml`:

```yaml
# example-config
mode: local
user:
  name: jdoe
  githubLogin: jdoe
  email: jdoe@yourcompany.example
modules:
  tracker: markdown
  agent: claude-code
repositories:
  roots: [~/projects]
codeHosts:
  - id: public
    type: github
    apiUrl: https://api.github.com
    orgs: [yourcompany-oss]
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }
markdown:
  dir: ~/railhand
claudeCode:
  command: claude
```

| File | Also change | Environment variables to set |
|---|---|---|
| `local-markdown.yaml` | `repositories.roots`, `markdown.dir` | `RAILHAND_GITHUB_TOKEN` |
| `local-atlassian.yaml` | `atlassian.siteUrl`, `atlassian.userEmail`, `jira.projects`, `confluence.basePageId` | `RAILHAND_ATLASSIAN_EMAIL`, `RAILHAND_ATLASSIAN_TOKEN`, `RAILHAND_GITHUB_TOKEN`, and `SLACK_WEBHOOK_URL` only when you turn on `slack-webhook` |
| `local-model.yaml` | `repositories.roots`, `markdown.dir`, and `localModel.model` when the server has more than one model | `RAILHAND_GITHUB_TOKEN`, and the variable of `localModel.apiKeyEnv` only when the server needs a key |
| `github-actions.yaml` | `user.email`, `codeHosts[0].auth.installationId`, `atlassian.siteUrl`, `jira.projects`, `confluence.basePageId` | `ANTHROPIC_API_KEY`, `RAILHAND_ATLASSIAN_EMAIL`, `RAILHAND_ATLASSIAN_TOKEN`, `RAILHAND_GITHUB_APP_ID`, `RAILHAND_GITHUB_APP_KEY` |
| `service.yaml` | The same keys as `github-actions.yaml`, and `limits` | The five variables of `github-actions.yaml` and `SLACK_WEBHOOK_URL` |

The three local files let you leave out `user.email`. Then `railhand` uses `git config --global`. A public repository shows the e-mail of the author, so use a no-reply address there. The files for `github-actions` and `service` need both `user.name` and `user.email`, because the runner and the image have no git identity.

The key `limits.maxParallelRuns` of `github-actions.yaml` must equal `max-parallel` of the workflow. See [GitHub Actions](github-actions.md).

## Set the variables

The config names the variables and never holds the values. Set them in the terminal where you run `railhand`.

macOS and Linux:

```bash
export RAILHAND_GITHUB_TOKEN=<your GitHub token>
```

Windows (PowerShell):

```powershell
$env:RAILHAND_GITHUB_TOKEN = "<your GitHub token>"
```

The variable lives only in this terminal. See [Getting started in local mode](../../core-engine/docs/guide/getting-started-local.md) for the token rights and for a way to keep the variable.

## Check an example

1. Print the merged config:

   ```bash
   railhand config show
   ```

2. Run the doctor. It checks the plugins, the module checks, `git` and `gitleaks`:

   ```bash
   railhand doctor
   ```

   The module checks of the doctor can call the real systems that your config names, for example Jira. Run it with your own tokens.
3. Start `railhand` only when the doctor passes. A start can write to your tracker and your code host and can start agent runs that cost money.

## Next steps

- [GitHub Actions](github-actions.md)
- [Docker](docker.md)
- [Configuration](../../core-engine/docs/guide/configuration.md)
