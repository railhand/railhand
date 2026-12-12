# Who you are: git author and tracker account

`railhand` uses two different identities. They are two settings, and they do not need to be the same address.

| Identity | Keys | What it is used for | Who can see it |
|---|---|---|---|
| Git author | `user.name` and `user.email` | The author and the committer of every commit that `railhand` makes | Everybody who can read the git history. In a public repository this is everybody |
| Tracker account (Jira) | `atlassian.userEmail` | The Jira account that is "you": the owner of your stories in local mode, and the account that the web page uses when you add a story | Only Jira and the logs of `railhand` |
| Login to the Atlassian API | `atlassian.auth.emailEnv` and `tokenEnv` | The e-mail and the API token for the calls to Jira and Confluence. This is a third value, and it is a secret | Nobody |

`user.email` is never used to look for an account in a tracker. `atlassian.userEmail` is never used in a commit. One value is never copied into the other.

`user.githubLogin` has no effect on the commits. The login to GitHub is set in `codeHosts[].auth`.

## What happens when a key is not set

| Key | When it is missing |
|---|---|
| `user.name` or `user.email` | `railhand` leaves the identity to git. In `local` mode git uses the global config of your machine (`git config --global user.name`). In a container, in GitHub Actions or on a server there is no such config. The first commit fails with `Author identity unknown` and the story is blocked |
| `atlassian.userEmail` | `railhand` uses the user of the API token (`GET /rest/api/3/myself`). This is right when your API token belongs to you |

If you set only one of `user.name` and `user.email`, git is used for both. `railhand` does not mix a value of the config with a value of git.

`railhand doctor` tells you before the first story where the git author comes from. It prints one of these lines and never prints the name or the e-mail:

| Line of `doctor` | Meaning |
|---|---|
| `Git author: user.name and user.email of the config` | Both keys are set. The commits use them |
| `Git author: the git config of this machine` | The keys are not both set, and `git config user.name` and `git config user.email` both have a value |
| `warning: user.name and user.email are not both set, and git has no identity. ...` | There is no identity. The first commit fails with `Author identity unknown`. The warning does not change the exit code of `doctor` |

## Do not put a company address in a public repository

Commits stay in the history for ever. Use an address that you are happy to show:

- A GitHub no-reply address: `<id>+<login>@users.noreply.github.com`. Find your ID with `gh api user --jq .id`. Commits with this address are still linked to your GitHub account.
- Any text, for example `jdoe`. Git accepts it, but GitHub cannot link the commits to your account.

Set the address on GitHub too: Settings, Emails, "Block command line pushes that expose my email".

## Ways to set the values

Choose one way for each key. A value of an environment variable wins over the file.

### 1. In the config file

The simplest way for `local` mode on your own machine. Do this only for values that are not private.

```yaml
user:
  name: jdoe
  email: 12345+jdoe@users.noreply.github.com   # git author, public
atlassian:
  siteUrl: https://yourcompany.atlassian.net
  userEmail: jane.doe@yourcompany.example      # Jira account, private
```

### 2. In environment variables (the value is not in the file)

A key of a plain block can be set with a variable that starts with `RAILHAND__`. A key below a list of objects, a map with free keys or a choice between forms (for example `atlassian.auth`) has no variable. Use the variable of the whole value for it, see [Configuration](../packages/core-engine/docs/guide/configuration.md#environment-variables). Use `__` between the levels and `_` between the words of a name. The case does not matter.

| Key | Variable |
|---|---|
| `user.name` | `RAILHAND__USER__NAME` |
| `user.email` | `RAILHAND__USER__EMAIL` |
| `atlassian.userEmail` | `RAILHAND__ATLASSIAN__USER_EMAIL` |

```bash
export RAILHAND__USER__NAME=jdoe
export RAILHAND__USER__EMAIL=12345+jdoe@users.noreply.github.com
export RAILHAND__ATLASSIAN__USER_EMAIL=jane.doe@yourcompany.example
railhand serve
```

You can remove the key from the file, or leave it. The variable wins. An empty variable counts as not set. `railhand config show` prints the source of each value, for example `env:RAILHAND__USER__EMAIL`.

The value of such a variable is not masked in `railhand.log`. Only the values that come through the secret keys (`...Env` keys, for example `atlassian.auth.tokenEnv`) are masked. Do not put a token into an `RAILHAND__` variable.

### 3. In GitHub Actions secrets

Save each value as a repository secret and give it to every step that runs `railhand` (the jobs `list-due` and `run` of the example workflow):

```yaml
env:
  RAILHAND__USER__NAME: ${{ vars.RAILHAND_GIT_NAME }}
  RAILHAND__USER__EMAIL: ${{ secrets.RAILHAND_GIT_EMAIL }}
  RAILHAND__ATLASSIAN__USER_EMAIL: ${{ secrets.RAILHAND_JIRA_EMAIL }}
```

Use two different secrets for the two e-mail addresses. Do not use the secret of the API login (`RAILHAND_ATLASSIAN_EMAIL`) for the git author, because that address would then be in every commit.

A fixed no-reply address is not private. A repository variable (`vars.`) is enough for it. GitHub hides the value of a secret in the console, but the commit still shows the address in the history.

### 4. In Docker

The image has no git identity. Give the values with `-e` or with a file:

```bash
docker run --rm --init -v railhand-data:/data \
  -v "$PWD/config.yaml:/etc/railhand/config.yaml:ro" -e RAILHAND_CONFIG=/etc/railhand/config.yaml \
  -e RAILHAND__USER__NAME -e RAILHAND__USER__EMAIL -e RAILHAND__ATLASSIAN__USER_EMAIL \
  -e RAILHAND_ATLASSIAN_EMAIL -e RAILHAND_ATLASSIAN_TOKEN \
  yourcompany/railhand:local
```

`-e NAME` without a value takes the value from your shell. Do not write the value in the command, because it stays in the shell history. `--env-file` reads a file with `NAME=value` lines.

### 5. In Kubernetes

Put the values in a secret and map them to the variables:

```yaml
env:
  - name: RAILHAND__USER__NAME
    value: railhand-bot
  - name: RAILHAND__USER__EMAIL
    valueFrom: { secretKeyRef: { name: railhand, key: git-email } }
  - name: RAILHAND__ATLASSIAN__USER_EMAIL
    valueFrom: { secretKeyRef: { name: railhand, key: jira-email } }
```

### 6. With the git config of the machine (local mode only)

Leave `user.name` and `user.email` out of the file and the environment. `railhand` then makes commits with the identity of `git config --global`. This is the best way when you already set a public identity there.

Check it: `git config --global user.name` and `git config --global user.email`. Both must be set.

## Examples

### A. Local mode, company Jira, public GitHub

```yaml
mode: local
user:
  name: jdoe
  email: 12345+jdoe@users.noreply.github.com    # public
modules: { tracker: atlassian, agent: claude-code }
atlassian:
  siteUrl: https://yourcompany.atlassian.net
  userEmail: jane.doe@yourcompany.example       # not in any commit
  auth: { method: api-token, emailEnv: RAILHAND_ATLASSIAN_EMAIL, tokenEnv: RAILHAND_ATLASSIAN_TOKEN }
```

The commits show `jdoe <12345+jdoe@users.noreply.github.com>`. Jira sees `jane.doe@yourcompany.example`.

### B. GitHub Actions with a private config

The file `.github/railhand.yaml` has no e-mail at all. The workflow sets the three variables of the section "In GitHub Actions secrets".

### C. A service for a team (Docker or Kubernetes)

Use a bot identity for the commits, not the name of a person:

```yaml
user:
  name: railhand-bot
  email: railhand-bot@yourcompany.example
```

In service mode the owner of a story is the account of the person who added the label, so no Jira e-mail is needed. `atlassian.userEmail` is not used to filter the stories of a service.

## Check the result

```bash
railhand doctor                               # the line `Git author:` or a warning
railhand config show                          # the value and its source of user.name, user.email and atlassian.userEmail
git log -3 --format='%an <%ae> | %cn <%ce>'  # in a clone that railhand pushed
```

For a public repository also look at the pull request on GitHub: open a commit and check the author line.

## Troubleshooting

| Message or sign | Cause and fix |
|---|---|
| `Author identity unknown` in the report of a blocked story | `user.name` or `user.email` is not set and the machine has no global git identity. Set both (see the ways above), then run `railhand resume <KEY>` |
| `No Jira user has the email ... (atlassian.userEmail)` | The Jira search does not find the address, or the profile hides the address. Use the address that is visible in your Jira profile, or remove the key and use the user of the API token |
| A story that you added on the web page is not found again by the poll | In local mode the owner is the Jira account of `atlassian.userEmail`, else the user of the API token. Make sure that this is your account |
| A company address is in the commits of a public repository | Rewrite the author of the commits (`git filter-branch --env-filter` or `git filter-repo`) and push with `--force-with-lease`. Then ask GitHub Support to remove the old commits, because GitHub keeps them reachable by their hash for some time |
