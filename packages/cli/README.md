# @railhand/cli

The installable `railhand` command with all open source modules and packs, example configs, a GitHub Actions example and a Docker image.

## Why this package exists

`railhand` is made of many packages: a core, modules for each external system, and content packs. A user should not have to find and install each one. This package is the one thing to install. It lists all open source packages as dependencies, so the `railhand` command works at once. It has no logic of its own. It only decides which packages ship together.

## What it does

- Gives the `railhand` command. Run `railhand --help` to see all commands.
- Bundles all open source modules (trackers, code host, agents, notifiers, web page) and the two content packs, so they load without any setup.
- Ships five example config files for the modes `local`, `github-actions` and `service`.
- Ships a GitHub Actions workflow example and a `Dockerfile` for the mode `service`. The `Dockerfile` is in the repository and not in the npm package (`files` of `package.json` has no `Dockerfile`).
- Does not bundle the login plugins `auth-oidc` and `auth-ldap`. Add them with `railhand plugin add`.

The packages are listed in [Bundled packages](#bundled-packages).

## Install

You need Node.js 24.12 or newer and `git`. The command `railhand doctor` also needs `gitleaks` 8.19 or newer. The agent CLI of your choice must be installed and logged in, for example `claude` for the `claude-code` module.

```bash
npm install --global @railhand/cli
railhand --version
railhand --help
railhand doctor
```

The packages are on the npm registry, and the first release is `0.1.0`. To install code that is not released, use tarballs. The command `npm run pack:smoke` in this repository shows how (it needs `npm run build` first). To add a login plugin later, run `railhand plugin add <tarball | name@version>`.

To work on this repository you need Node.js 24.12 or newer and npm 11.10 or newer:

```bash
export PATH=/opt/homebrew/bin:$PATH   # only when your default Node.js is older than 24.12
npm ci --ignore-scripts
node --conditions=source packages/cli/src/bin.ts --help   # run the command from the source files
```

## Configure

The package has no config block of its own. Each module has its own block, and the config file is `~/.railhand/config.yaml` (or the file that `--config` or `RAILHAND_CONFIG` names). This is a minimal config for local mode with Markdown stories, Claude Code and GitHub. It follows `examples/config/local-markdown.yaml`:

```yaml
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
    auth: { tokenEnv: RAILHAND_GITHUB_TOKEN }   # the name of a variable, never the token itself
markdown:
  dir: ~/railhand
claudeCode:
  command: claude
```

`user.name` and `user.email` are the author of the commits. They are not your Jira account, and the e-mail shows in the history of every repository that `railhand` pushes to. Use a no-reply address for a public repository. Your Jira account is set in `atlassian.userEmail`. See [Who you are: git author and tracker account](../../docs/identities.md) for all ways to set them, also as secrets.

Check it with `railhand config show --config <file>`. The other example files and the step by step start are in [Quick start](#quick-start-local-mode-markdown-stories) and [Configuration](#configuration) below.

## Make changes

Layout of `packages/cli`:

- `src/bin.ts` calls `runMain` of `core-engine` with the folder of this package. It has no other logic.
- `src/dist-dir.ts` finds the package folder, `src/index.ts` exports it
- `examples/config/*.yaml` the five example configs (placeholders only)
- `examples/github-actions/railhand.yml` the workflow example
- `Dockerfile` and `.dockerignore` for the image of the mode `service` (in the repository only, not in the npm package)
- `test/` tests of the entry, the examples, the Docker files and the workflow example

Write the test first. Start the test name with its test case ID, watch it fail, then write the code. Read the rules in [AGENTS.md](AGENTS.md) before you start.

To add an example config:

1. Add the new file name to the expected list in `test/examples.test.ts`. The test fails because the file does not exist.
2. Add `examples/config/<name>.yaml`. Use only the placeholders `yourcompany`, `github.yourcompany.example` and `yourcompany.atlassian.net`, and name each secret by its environment variable.
3. Run the tests. They run `config show` on each example with dummy values.

To bundle a new open source module, add it to `dependencies` in `package.json` and to the list that `test/bin.test.ts` checks. This changes `package-lock.json`, so ask Kiryl first.

## Check and build

```bash
npm run typecheck -w @railhand/cli
npx eslint packages/cli
npm test -w @railhand/cli
npm run build -w @railhand/cli
```

Run one test file:

```bash
node --test --conditions=source packages/cli/test/examples.test.ts
```

Before a pull request, run the pack smoke test. It needs the full build:

```bash
npm run build && npm run pack:smoke
```

## Documentation

The pages of `docs/` explain what this package is, how to install it and how to use its examples, the workflow and the Docker image. The page style is in [STYLE.md](../core-engine/docs/STYLE.md).

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the distribution is, what it bundles and what it does not |
| [docs/install.md](docs/install.md) | Install from npm or from a clone, add a plugin and the login modules |
| [docs/examples.md](docs/examples.md) | The example files, how to copy them and how to check them |
| [docs/github-actions.md](docs/github-actions.md) | The GitHub Actions workflow, its secrets and a local debug run |
| [docs/docker.md](docs/docker.md) | Build and run the Docker image in service mode |

## Package facts

| Field | Value |
|---|---|
| Kind | Distribution package. |
| Milestone | M1 (GitHub Actions example and Docker image: M5) |
| License | Apache 2.0 |
| Spec | [distribution.md](../../docs/spec/packages/distribution.md) |

The package has no logic of its own. `dist/bin.js` calls `runMain` of `@railhand/core-engine` with the folder of this package as `distributionDir`. The plugin loader reads the `dependencies` of this package, so each bundled package is loaded without any setup.

## Quick start (local mode, Markdown stories)

```bash
mkdir -p ~/.railhand
cp "$(npm root --global)/@railhand/cli/examples/config/local-markdown.yaml" ~/.railhand/config.yaml
# edit user.name, codeHosts and repositories.roots in that file
export RAILHAND_GITHUB_TOKEN=<your GitHub token>
railhand config show     # prints each value and where it comes from
railhand doctor          # checks the plugins, the modules, git and gitleaks
railhand serve           # polls the folder ~/railhand
```

Write a story file in `~/railhand/inbox/` or run `railhand start <file>`. See the README of the `markdown` module.

## Bundled packages

| Kind | Packages |
|---|---|
| Trackers and docs | `markdown`, `atlassian` (Jira and Confluence) |
| Code host | `github` |
| Agents | `claude-code`, `cursor-cli`, `copilot-cli` |
| Knowledge and checks | `best-practices-library`, `coverage-jacoco` |
| Notifiers and web | `desktop`, `slack-webhook`, `web-ui` |
| Packs | `@railhand/prompts`, `@railhand/best-practices` |

`auth-oidc` and `auth-ldap` are not bundled. They are plugins for the login of the web page in service mode. Install them with `railhand plugin add`. `auth-oidc` has no runtime dependency. `auth-ldap` brings its library `ldapts` inside its package. Version `0.1.0` of `auth-ldap` does not, so `plugin add` refuses it with exit code 2.

## Configuration

This package has no config block. These example configs are shipped in `examples/config/`. All values are placeholders (`yourcompany`, `github.yourcompany.example`, `yourcompany.atlassian.net`) and no secret is written in them.

| File | Mode | Tracker | Agent | Notes |
|---|---|---|---|---|
| `local-markdown.yaml` | `local` | `markdown` | `claude-code` | GitHub with a token, desktop notifications |
| `local-atlassian.yaml` | `local` | `atlassian` (Jira and Confluence) | `claude-code` | API token of Atlassian, GitHub Enterprise Server, a commented `slackWebhook` block and the option `jira-mention` |
| `local-model.yaml` | `local` | `markdown` | `pi` | A local model server (`localModel` with the provider `splash`), no key and no cost |
| `github-actions.yaml` | `github-actions` | `atlassian` | `claude-code` | GitHub App, `claudeCode.authEnv` is required |
| `service.yaml` | `service` | `atlassian` | `claude-code` | GitHub App, Slack webhook, a commented `web` block |

Run `railhand config show --config <file>` to see the merged config of a file. The environment variables that the files name (`RAILHAND_GITHUB_TOKEN`, `RAILHAND_ATLASSIAN_EMAIL`, `RAILHAND_ATLASSIAN_TOKEN`, `ANTHROPIC_API_KEY`, `RAILHAND_GITHUB_APP_ID`, `RAILHAND_GITHUB_APP_KEY`, `SLACK_WEBHOOK_URL`) must be set when the process runs. `config show` itself does not read them.

## GitHub Actions example

`examples/github-actions/railhand.yml` is a workflow for the mode `github-actions`. Copy it to `.github/workflows/` of a repository that holds your config as `.github/railhand.yaml` (start from `examples/config/github-actions.yaml`). It has four jobs:

- `list-due` runs `railhand run-once --list-due --json` and gives the story keys to the next job. A manual start with the input `issue` runs one key. The input `action` is `run` (default), `resume` or `cancel`. A blocked story is resumed with `action: resume` and the input `issue`, because the mode has no running process that could read a request. The block report in the tracker names this way for the mode `github-actions`.
- `run` has one matrix entry for each key and runs `railhand run-once --issue <key>`. It uses `concurrency: railhand-<key>` and `max-parallel: 1`. The number must equal `limits.maxParallelRuns` of the config. The job gets a GitHub App token with `actions/create-github-app-token`, restores the repository knowledge and the build caches, limits the agent step to 90 minutes (the job has 120) and always uploads the log files. The run folders of the agents are not uploaded, because they hold the text of the story. The cache of the story folder holds them, so use a private repository.
- `after-review` starts the workflow again after a review of a pull request. A review run itself does no work, because GitHub runs it in the scope of the pull request, where a saved cache is not seen by the scheduled runs.
- `watchdog` runs on a second schedule and starts the workflow again when the last successful work run is older than 30 minutes. A work run is a run where the job `list-due` ended with success. The successful runs of the watchdog do not count, because they skip `list-due`.

Secrets are named in the file and never written: `ANTHROPIC_API_KEY`, `RAILHAND_ATLASSIAN_EMAIL`, `RAILHAND_ATLASSIAN_TOKEN`, `RAILHAND_GITHUB_APP_ID` and `RAILHAND_GITHUB_APP_KEY`. The variable `RAILHAND_GITLEAKS_SHA256` holds the SHA-256 of the gitleaks archive of the pinned version. Pin each `uses:` line to a full commit SHA before real use. Set `RAILHAND_CLAUDE_CODE_VERSION` in the file to the tested version of `@anthropic-ai/claude-code` (the value `X.Y.Z` is a placeholder and the install fails until you change it). Both global installs use `--ignore-scripts`. This also skips the postinstall of `@anthropic-ai/claude-code` that installs its native binary, so the workflow runs `install.cjs` of that package by hand and then `claude --version`. Both jobs install `gitleaks`, because every start scans the skills of the prompt pack. In GitHub Actions mode use a long-lived token from `claude setup-token` for `CLAUDE_CODE_OAUTH_TOKEN`, not the short-lived token of your own login. A comment or a review that a bot wrote does not start the workflow, so the own comments of the orchestrator make no loop. To debug the mode on your machine, read "Debug GitHub Actions mode locally" in the README of `@railhand/core-engine`.

**Private values in secrets, not in the file.** Your config file is in the repository. Values such as your e-mail address, the Atlassian site URL or the Confluence page ID can be private. In local mode this is fine. In GitHub Actions mode you can keep them out of the file: delete the key from `.github/railhand.yaml`, save the value as a repository secret (GitHub encrypts it) and set it with an `RAILHAND__<PATH>` variable in the `env` of every step that runs `railhand` (both jobs). The loader maps the name to the key without case, so `RAILHAND__ATLASSIAN__SITE_URL` is `atlassian.siteUrl`. A value for a string key stays text, so a page ID needs no quotes.

| Key | Variable | Example in the `env` of the step |
|---|---|---|
| `user.name` | `RAILHAND__USER__NAME` | `${{ vars.RAILHAND_GIT_NAME }}` |
| `user.email` (the git author) | `RAILHAND__USER__EMAIL` | `${{ secrets.RAILHAND_GIT_EMAIL }}` |
| `atlassian.siteUrl` | `RAILHAND__ATLASSIAN__SITE_URL` | `${{ secrets.RAILHAND_ATLASSIAN_SITE_URL }}` |
| `atlassian.userEmail` (your Jira account) | `RAILHAND__ATLASSIAN__USER_EMAIL` | `${{ secrets.RAILHAND_JIRA_EMAIL }}` |
| `confluence.basePageId` | `RAILHAND__CONFLUENCE__BASE_PAGE_ID` | `${{ secrets.RAILHAND_CONFLUENCE_BASE_PAGE_ID }}` |

Use two different secrets for the git e-mail and the Jira e-mail. The git e-mail is written into every commit. A key that is missing in the file and in the environment stops the start with a message that names the key. The page [Who you are](../../docs/identities.md) explains the two identities and the other ways to set them (Docker, Kubernetes, the git config of the machine).

## Docker image and service mode

The `Dockerfile` of this package builds a Linux image for the mode `service`: one `railhand serve` process, for example in Kubernetes. The image is based on `node:26-bookworm-slim` and has `git`, a pinned `gitleaks` and the packages of this repository. It has no secret, no agent CLI (such as `claude`) and no language toolchain. A team adds them with its own image (see below).

| Item | Value |
|---|---|
| User | `orch`, UID and GID 10001 |
| Code | `/app` (owned by root, read only for the process) |
| Plugins | `/app/plugins` (`RAILHAND__PLUGINS__DIR`), writable. Put it on a volume or add plugins in your own image |
| Volume | `/data` holds `workDir` (`/data/work`), `HOME` (`/data/home`) and the build caches (`/data/cache`) |
| Environment | `RAILHAND__MODE=service`, `RAILHAND__WORK_DIR=/data/work`, `RAILHAND__PLUGINS__DIR=/app/plugins` |
| Start | `ENTRYPOINT ["railhand"]` and `CMD ["serve"]` |
| Health | `HEALTHCHECK` runs `railhand health` (exit 0 when the heartbeat file of `serve` is new enough) |

### Build

A local build makes an image with the code of your clone, so it installs the packages from tarballs. `scripts/docker-context.ts` makes the build context (tarballs, `package.json`, `package-lock.json`, `Dockerfile` and `.dockerignore`). Do not use the repository folder as the build context.

```bash
npm run build
npm run docker:context -- --out /tmp/railhand-context
docker build \
  --build-arg GITLEAKS_VERSION=8.28.0 \
  --build-arg GITLEAKS_SHA256=<SHA-256 of the linux archive for your CPU> \
  -t yourcompany/railhand:local /tmp/railhand-context
```

`GITLEAKS_SHA256` has no default. The build stops with a clear message when it is empty, and `sha256sum -c` stops it when the archive does not match. The pinned values are in `scripts/gitleaks-checksums.json` (a person pins them with `npm run install-gitleaks -- --pin`). The value is for the CPU of the build: `gitleaks_<version>_linux_x64.tar.gz` for amd64 and `gitleaks_<version>_linux_arm64.tar.gz` for arm64. `npm run docker:smoke` does the build and the checks of the CI job `docker` (it picks the pinned value of your CPU). It never pushes an image.

### Run and configure

```bash
docker run --rm --init -v railhand-data:/data \
  -v "$PWD/config.yaml:/etc/railhand/config.yaml:ro" -e RAILHAND_CONFIG=/etc/railhand/config.yaml \
  -e ANTHROPIC_API_KEY -e RAILHAND_ATLASSIAN_EMAIL -e RAILHAND_ATLASSIAN_TOKEN \
  -e RAILHAND_GITHUB_APP_ID -e RAILHAND_GITHUB_APP_KEY yourcompany/railhand:local
```

- Start from `examples/config/service.yaml`. All secrets come from environment variables, the config names only the variables. Set `user.name` and `user.email`: they are the author of the commits. The image has no git identity, so without them the first commit stops the story with `Author identity unknown`. They can come from `RAILHAND__USER__NAME` and `RAILHAND__USER__EMAIL` (see [Who you are](../../docs/identities.md)).
- Without `RAILHAND_CONFIG`, the image reads `/data/home/.railhand/config.yaml`.
- `docker run --rm <image> doctor` lists the packages, `git` and `gitleaks`. The module checks fail until the agent CLI and the logins exist.
- Use `--init` (or `shareProcessNamespace` in Kubernetes), so that finished child processes of agent runs are collected.
- `SIGTERM` stops `serve` in at most 25 seconds with exit code 0. Keep `terminationGracePeriodSeconds` at 30 or more. `docker stop` waits only 10 seconds by default and then kills the process (exit code 137), so use `docker stop -t 30` or `--stop-timeout 30` in `docker run`.
- Run only one container for one `/data` volume. A second `serve` on the same `workDir` stops with the message that names the PID that holds the lock.

### Kubernetes example

```yaml
kind: Deployment
apiVersion: apps/v1
metadata:
  name: railhand
spec:
  replicas: 1
  strategy:
    type: Recreate
  selector:
    matchLabels:
      app: railhand
  template:
    metadata:
      labels:
        app: railhand
    spec:
      terminationGracePeriodSeconds: 30
      securityContext:
        runAsNonRoot: true
        runAsUser: 10001
        runAsGroup: 10001
        fsGroup: 10001
      containers:
        - name: railhand
          image: registry.yourcompany.example/yourcompany/railhand:0.2.0
          env:
            - name: RAILHAND_CONFIG
              value: /etc/railhand/config.yaml
            - name: ANTHROPIC_API_KEY
              valueFrom:
                secretKeyRef: { name: railhand-secrets, key: anthropic-api-key }
            - name: RAILHAND_ATLASSIAN_TOKEN
              valueFrom:
                secretKeyRef: { name: railhand-secrets, key: atlassian-token }
          livenessProbe:
            exec:
              command: ["railhand", "health"]
            initialDelaySeconds: 120
            periodSeconds: 60
            timeoutSeconds: 15
          readinessProbe:
            exec:
              command: ["railhand", "health"]
            initialDelaySeconds: 30
            periodSeconds: 30
            timeoutSeconds: 15
          volumeMounts:
            - { name: data, mountPath: /data }
            - { name: config, mountPath: /etc/railhand, readOnly: true }
      volumes:
        - name: data
          persistentVolumeClaim:
            claimName: railhand-data
        - name: config
          configMap:
            name: railhand-config
```

The `Recreate` strategy and one replica are needed because the process holds a lock on the work folder. `railhand health` exits with 1 until the first poll has written the heartbeat, so the probes have an initial delay. Add the other variables of your config (`RAILHAND_GITHUB_APP_ID`, `RAILHAND_GITHUB_APP_KEY`, `RAILHAND_ATLASSIAN_EMAIL`, `SLACK_WEBHOOK_URL`) in the same way.

### Add toolchains with your own image

The image is generic. Add the agent CLI, the JDK, Maven or Gradle in an image of your team that starts from it. Switch back to the user 10001 at the end.

```dockerfile
FROM yourcompany/railhand:0.2.0
USER root
RUN apt-get update \
    && apt-get install -y --no-install-recommends openjdk-17-jdk-headless maven \
    && rm -rf /var/lib/apt/lists/* \
    && npm install --global --ignore-scripts @anthropic-ai/claude-code \
    && node "$(npm root --global)/@anthropic-ai/claude-code/install.cjs"
USER 10001:10001
```

The login plugins (`auth-oidc`, `auth-ldap`) can be added the same way with `RUN railhand plugin add <package>@<version>` while you are `USER 10001`.

## Credentials

The package holds no secret. Each module names the environment variables that it needs, see the README of the module. The config never has a secret value, only the name of a variable.

## `doctor`

`railhand doctor` lists every bundled module and both packs with version, hash and what they provide. For each module that the config selects, it runs the `check()` of the module. It also prints the versions of `git` and `gitleaks`.

With a fresh install and no config file, `doctor` lists all the packages and ends with exit code 1 when `gitleaks` is missing. This is the normal result on a new machine. Run `npm run install-gitleaks` in the repository, or install `gitleaks` from its release page.

The pack smoke test (`npm run pack:smoke`, gate G-10) installs this package from tarballs and checks that `doctor` lists all bundled packages. See `scripts/README.md`.

## Limits per system

- The package needs Node.js 24.12 or newer (`engines`).
- `railhand` works with the packages that are installed next to it. A package that is listed in `dependencies` but missing on disk is a start problem (`plugin-missing`).
- A package of `dependencies` without an `railhand` field (for example `core-api` and `core-engine`) is not a plugin and the loader ignores it.
- Login plugins and other plugins go to the plugins folder (`plugins.dir`, default `~/.railhand/plugins`), never into this package.

## Troubleshooting

- `railhand: command not found` after a global install: add the output of `npm prefix --global` plus `/bin` to your `PATH`.
- `... is listed in .../package.json but is not installed`: the install is not complete. Run the install again, without `--omit` flags that remove dependencies.
- `doctor` exits with 1 and says `gitleaks: MISSING`: install `gitleaks` 8.19 or newer.
- `[step 9] <block>: unknown key`: the module of the block is not installed or not selected. For `oidc` and `ldap` run `railhand plugin add`.
- `uses zod 3.x, but core-api uses zod 4.x`: a plugin was built with another `zod` major version.

## Minimal example

```bash
npm install --global @railhand/cli
railhand config show --config "$(npm root --global)/@railhand/cli/examples/config/local-markdown.yaml"
```

## Chosen details

Details that the spec does not fix. Each entry says what was chosen and why.

- **Entry.** `src/bin.ts` calls `runMain` (and not `main`), because `runMain` sets `process.exitCode`. The process can then end by itself and open handles can close. The folder is `distributionDirOf(import.meta.url)`, which is the folder above `src/` or `dist/`.
- **Test of the entry.** The tests start `src/bin.ts` with `--conditions=source` as a real process, and run `main` in the same process with `distributionDir` set to this folder. This is the folder that holds the `node_modules` links of the workspace.
- **Example configs.** No preset is used (`extends`), because no content pack with presets exists yet. Each file is a full config, so a user can read it from top to bottom. `service.yaml` has no `web` block, because the web login needs a plugin that is not bundled. The block is in the file as a comment.
- **`github-actions.yaml` and `service.yaml`.** They use the Atlassian API token and the GitHub App key (`appIdEnv`, `privateKeyEnv`). The method `oauth2-client-credentials` of Atlassian can replace the API token in both files. `installationId` is a placeholder number.
- **`codeHosts` in `configKeys` of the `github` module.** The `github` module lists the core key `codeHosts` in its `configKeys` (D-25). This clashed with the rule that a key has one owner, and `railhand` did not start with the `github` module installed. `core-engine` has `SHARED_CORE_KEYS` for this: a module may list such a key, the core schema stays the only owner and checks the key, and the module gets the value through its own `configSchema`.
- **Pack smoke test.** The scripts install the packages from tarballs into a temp project, not with `npm install --global`, because a global install has no `overrides` and npm would then ask the registry for `@railhand/core-api`. The layout in `node_modules` is the same. The test runs `doctor` with a small config that selects no module with a network check.

- **Docker build context.** The Dockerfile expects a prepared context and not the repository folder. `scripts/docker-context.ts` packs the packages with `npm pack`, writes a `package.json` (like the pack smoke test, with `overrides` to the tarballs) and makes the `package-lock.json` with `npm install --package-lock-only`. The image then runs `npm ci --omit=dev --ignore-scripts` as the spec asks. Versions of `zod`, `yaml` and `marked` are exact in the package files, so the lock file is stable. After the packages are published, the context can use the registry instead of tarballs.
- **Gitleaks in the image.** `GITLEAKS_VERSION` and `GITLEAKS_SHA256` are build arguments. `GITLEAKS_SHA256` is for the CPU of the build, so one build gives one CPU. The release workflow builds `linux/amd64` only.
- **`HOME` and caches.** `HOME` is `/data/home` and the npm and Gradle caches are in `/data/cache`, so the volume holds the caches (D-17). Maven uses `~/.m2` inside `HOME`.
- **No config file in the image.** The default file is `$HOME/.railhand/config.yaml`. The image does not set `RAILHAND_CONFIG`, because a named file that is missing is an error and `doctor` must run without a file.
- **Docker smoke test.** `npm run docker:smoke` (gate G-11, `scripts/docker-smoke.ts`) builds the image, checks the user, entry point, command, volume, environment and health check, and runs `doctor` with `examples/config/service.yaml` and dummy variables. Exit code 1 of `doctor` is accepted, because the image has no agent CLI and the logins are dummy. The test needs the list of packages, `git`, `gitleaks` and no start problem. The Atlassian site URL is moved to a closed local port, so no real system is called.
- **Release workflow.** The workflow calls `ci.yml` (`workflow_call`), so a release needs all CI jobs. The job `guard` checks that the tag is on `main` and equals the version of every package. It was written and never run. See the comment at its top for the steps that a person must do.
