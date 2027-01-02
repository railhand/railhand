# github: configuration

Use this page to add a GitHub host to your config, to name the secrets and to set the keys. The module `github` has no config block of its own. It reads the shared core key `codeHosts`.

## Minimal example

Add one entry to the list `codeHosts` in your config file, which is `~/.railhand/config.yaml` by default. The entry below uses a token from the variable `RAILHAND_GITHUB_TOKEN`.

```yaml
# example-config
mode: local
user: { name: jdoe }
modules: { tracker: markdown, agent: claude-code }
repositories: { roots: [~/projects] }
codeHosts:
  - id: public
    type: github
    apiUrl: https://api.github.com
    orgs: [yourcompany-oss]
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }
markdown: { dir: ~/railhand }
```

The key `id` is the host ID in repository references, for example `public:yourcompany-oss/my-repo`. The key `apiUrl` is always required, so the site is named on purpose.

## All keys

The module reads the list `codeHosts`. Each entry of the list is one GitHub site. The module makes one adapter for each entry with the type `github`. The core also checks the same keys, so a wrong key stops the start with a message that names the key.

| Key | Type | Default | Meaning | Required |
|---|---|---|---|---|
| `codeHosts` | list of entries | `[]` | The code hosts. The module makes one adapter for each entry of type `github`. | no |
| `codeHosts.id` | text | none | The host ID. Repository references use it, for example `public:yourcompany-oss/my-repo`. | yes |
| `codeHosts.type` | text | none | The module ID of the code host. Write `github` for this module. | yes |
| `codeHosts.apiUrl` | URL | none | The REST API URL. See the table of sites below. | yes |
| `codeHosts.orgs` | list of text | `[]` | Optional with default `[]`. With token authentication it limits code search to these organizations. It is not a repository allowlist and does not grant or remove token permissions. With an App login, the first organization finds the installation. | no |
| `codeHosts.botReviewer` | `copilot` or `none` | `none` | `copilot` asks the Copilot review bot for a review. `none` asks nobody. | no |
| `codeHosts.reviewers` | list of text | `[]` | GitHub logins to ask for a review. When the list and `reviewerTeams` are empty, GitHub uses CODEOWNERS. | no |
| `codeHosts.reviewerTeams` | list of text | `[]` | Team slugs to ask for a review. You can write `org/slug` and the module sends the slug. | no |
| `codeHosts.auth` | block | none | How the module logs in. Use the token keys or the App keys. | yes |
| `codeHosts.auth.tokenEnv` | variable name | none | The variable that holds a GitHub token. Use it, or the App keys, and not both. | yes, for a token |
| `codeHosts.auth.appIdEnv` | variable name | none | The variable that holds the GitHub App ID. It needs `privateKeyEnv`. | yes, for an App |
| `codeHosts.auth.privateKeyEnv` | variable name | none | The variable that holds the App private key in PEM format. | yes, for an App |
| `codeHosts.auth.installationId` | positive whole number | none | The installation ID of the App. Without it, the module finds the installation. | no |

With empty `orgs`, `railhand` skips code search and logs the warning `searchCode needs codeHosts[].orgs. No search was made.`. An explicit target repository URL still works with empty `orgs`. See [Where files and repositories live](../../../core-engine/docs/guide/concepts.md#where-files-and-repositories-live).

A variable name has capital letters, digits and underscores, and it starts with a letter. The config never holds a secret value. A value that is not a variable name stops the start.

These are the sites that the module accepts for `apiUrl`:

| Site | `apiUrl` | GraphQL URL that the module uses |
|---|---|---|
| github.com | `https://api.github.com` | `https://api.github.com/graphql` |
| GitHub Enterprise Server | `https://github.yourcompany.example/api/v3` | `https://github.yourcompany.example/api/graphql` |
| Enterprise Cloud with data residency | `https://api.yourcompany.ghe.com` | `https://api.yourcompany.ghe.com/graphql` |

Plain `http` is accepted only when the host is `127.0.0.1`, `localhost` or `[::1]`, for example for a fake server in a test. A GitHub Enterprise Server on another computer needs `https`, because the token would otherwise go over the network without encryption.

Any other URL stops the start with the message `its config is not valid: codeHosts.0.apiUrl: Use https://api.github.com or https://<host>/api/v3. Plain http is accepted only for 127.0.0.1, localhost and [::1]`. The text names two forms only, but the third form in the table is also accepted. The URL must not hold a user name or a password.

The check of the config applies these GitHub rules to every entry of `codeHosts`, also to an entry with another `type`. An entry of another host type that does not pass them stops the start. Today `github` is the only host module, so this does not matter yet.

## Environment variables and secrets

A variable `RAILHAND__<PATH>` sets a config key. Use two underscores between levels and one underscore between words. The key `codeHosts` is a list, and a variable can only replace a whole list. So the keys below it have no variable of their own. For example, `RAILHAND__CODE_HOSTS__0__API_URL` stops the start with `No config key matches this variable`.

| Key | Variable |
|---|---|
| `codeHosts` | `RAILHAND__CODE_HOSTS` holds the whole list as YAML |
| `codeHosts.id`, `codeHosts.type`, `codeHosts.apiUrl`, `codeHosts.orgs`, `codeHosts.botReviewer`, `codeHosts.reviewers`, `codeHosts.reviewerTeams` | none, write them inside the list |
| `codeHosts.auth`, `codeHosts.auth.tokenEnv`, `codeHosts.auth.appIdEnv`, `codeHosts.auth.privateKeyEnv`, `codeHosts.auth.installationId` | none, write them inside the list |

The login secrets are different. The config only names the variables, and you choose the names. The names below are the ones that this documentation uses.

| Variable | Used by | Holds |
|---|---|---|
| `RAILHAND_GITHUB_TOKEN` | `codeHosts.auth.tokenEnv` | A fine-grained or classic GitHub token. |
| `RAILHAND_GITHUB_APP_ID` | `codeHosts.auth.appIdEnv` | The App ID of the GitHub App. |
| `RAILHAND_GITHUB_APP_KEY` | `codeHosts.auth.privateKeyEnv` | The whole private key in PEM format, with the `BEGIN` and `END` lines. One line with `\n` for the line breaks also works. |

A running process keeps the variables that it had at its start. After you change a token or a key, restart `railhand serve`. The module reads the key only from the variable and never from a file path. It never writes a token, a key or a login token of an App to a log or into an error message.

Warning: a token or a GitHub App gives access to your real repositories. Create one only when you are ready to let `railhand` open real draft pull requests. Use a test repository first.

1. Create the token, or create and install the GitHub App, in GitHub. See [Overview](overview.md#what-you-need) for the rights.
2. Set the variable in the terminal where you run `railhand`. Replace the placeholder with your token.

   macOS and Linux:

   ```bash
   export RAILHAND_GITHUB_TOKEN=<your GitHub token>
   ```

   Windows (PowerShell):

   ```powershell
   $env:RAILHAND_GITHUB_TOKEN = "<your GitHub token>"
   ```

3. For a GitHub App, set the two App variables in the same way. On macOS and Linux, the second command reads the key file:

   ```bash
   export RAILHAND_GITHUB_APP_ID=<your App ID>
   export RAILHAND_GITHUB_APP_KEY="$(cat <path to your private key file>)"
   ```

4. Check the login:

   ```bash
   railhand doctor
   ```

## Full example

This config has three hosts. The host `public` uses a token and asks the Copilot review bot. The host `app` uses a GitHub App. The host `enterprise` is a GitHub Enterprise Server with its own `apiUrl`.

```yaml
# example-config
mode: local
user: { name: jdoe, githubLogin: jdoe }
modules: { tracker: markdown, agent: claude-code }
repositories: { roots: [~/projects] }
codeHosts:
  - id: public
    type: github
    apiUrl: https://api.github.com
    orgs: [yourcompany-oss]
    botReviewer: copilot
    reviewers: [jdoe]
    reviewerTeams: [yourcompany/platform]
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }
  - id: app
    type: github
    apiUrl: https://api.github.com
    orgs: [yourcompany]
    auth:
      appIdEnv: RAILHAND_GITHUB_APP_ID
      privateKeyEnv: RAILHAND_GITHUB_APP_KEY
      installationId: 123456
  - id: enterprise
    type: github
    apiUrl: https://github.yourcompany.example/api/v3
    orgs: [yourcompany]
    auth: { tokenEnv: RAILHAND_GHE_TOKEN }
markdown: { dir: ~/railhand }
```

Each entry has its own login, so each host can use a different token or App. An App that works in several organizations needs one entry for each organization. The module takes the installation from the first name in `orgs`. It tries an organization first and a user account second.

## Next steps

- [How it works](how-it-works.md)
- [Troubleshooting](troubleshooting.md)
- [Configuration of the whole system](../../../core-engine/docs/guide/configuration.md)
