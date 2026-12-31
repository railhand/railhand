# Docker image

Use this page to build the Docker image of `railhand` and to run it in service mode. You also learn about the volume, the plugins folder, the health check and how to stop the container.

The file is `Dockerfile` in the folder of the cli package. It is in the repository and not in the npm package. See the [Dockerfile](../Dockerfile).

## Before you start

A running container does real work. It reads and writes Jira and GitHub with your credentials and calls the Claude model, which costs money. Start with the command `doctor`, as the steps below show.

You need Docker, Node.js 24.12 or newer and a clone of the repository. See [Install railhand](install.md). The image has `git` and `gitleaks`. It has no agent CLI, no language toolchain and no secret.

## What the image contains

Figure: how the image is built and what a container uses.

```mermaid
flowchart LR
  T[tarballs and lock file]:::data --> D[stage deps]:::core
  K[stage gitleaks with SHA-256 check]:::core --> I[final image]:::core
  D --> I
  I --> C[container, railhand serve]:::core
  V[volume at data]:::data --> C
  P[plugins folder in app]:::data --> C
  F[config file]:::data --> C
  C --> X[Jira and GitHub]:::external
  C --> H[health check]:::done
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
```

Legend: blue is a build stage or the container, yellow is a file or a folder, gray is an outside system and teal is the health check.

| Item | Value |
|---|---|
| Base | `node:26-bookworm-slim` |
| Tools | `git` and a pinned `gitleaks` with a SHA-256 check |
| User | `orch`, UID and GID 10001 |
| Code | `/app`, owned by root, so the process cannot change it |
| Plugins | `/app/plugins`, writable |
| Volume | `/data` holds the work folder `/data/work`, `HOME` at `/data/home` and the caches at `/data/cache` |
| Environment | `RAILHAND__MODE=service`, `RAILHAND__WORK_DIR=/data/work`, `RAILHAND__PLUGINS__DIR=/app/plugins` |
| Start | `ENTRYPOINT ["railhand"]` and `CMD ["serve"]` |

The Dockerfile has three stages. The stage `gitleaks` downloads the release and stops when the SHA-256 does not match. The stage `deps` runs `npm ci --omit=dev --ignore-scripts` on the tarballs. The last stage copies both results and sets the user and the environment.

## Build the image

This build makes an image with the code of your clone, so it installs the packages from tarballs. Release `0.2.0` also has the image `ghcr.io/railhand/railhand:0.2.0`. The image is public, so you can pull it without a login. It is built only for `linux/amd64`. Pull it with `docker pull --platform linux/amd64 ghcr.io/railhand/railhand:0.2.0`. On an `arm64` computer, for example a Mac with Apple Silicon, add the same `--platform` option to `docker run`. The script `scripts/docker-context.ts` makes the build context. Do not use the repository folder as the build context.

1. Build the packages and make the context. Run these commands in the root of the clone.

   macOS and Linux:

   ```bash
   npm run build
   npm run docker:context -- --out /tmp/railhand-context
   ```

   Windows (PowerShell):

   ```powershell
   npm run build
   npm run docker:context -- --out "$env:TEMP\railhand-context"
   ```

2. Find the SHA-256 of the gitleaks archive for your CPU in `scripts/gitleaks-checksums.json`. The file name is `gitleaks_<version>_linux_x64.tar.gz` for amd64 and `gitleaks_<version>_linux_arm64.tar.gz` for arm64. The value has no default. The build stops with a clear message when it is empty.
3. Build the image:

   macOS and Linux:

   ```bash
   docker build \
     --build-arg GITLEAKS_VERSION=8.28.0 \
     --build-arg GITLEAKS_SHA256=<SHA-256 of the linux archive for your CPU> \
     -t yourcompany/railhand:local /tmp/railhand-context
   ```

   Windows (PowerShell):

   ```powershell
   docker build `
     --build-arg GITLEAKS_VERSION=8.28.0 `
     --build-arg GITLEAKS_SHA256=<SHA-256 of the linux archive for your CPU> `
     -t yourcompany/railhand:local "$env:TEMP\railhand-context"
   ```

One build gives one CPU. The command `npm run docker:smoke` builds the image and checks the user, the entry point, the volume and the health check. It needs Docker and the build, and it never pushes an image.

## Run the container

1. Make your config from `examples/config/service.yaml`. See [Examples](examples.md). Set `user.name` and `user.email`. They are the author of the commits, and the image has no git identity.
2. Check the image with `doctor`. It lists the packages, `git` and `gitleaks`. The module checks fail until the agent CLI and the logins exist:

   ```bash
   docker run --rm yourcompany/railhand:local doctor
   ```

3. Run the service. Give each secret as an environment variable by its name only. Docker then takes the value from your shell.

   macOS and Linux:

   ```bash
   docker run --rm --init --name railhand -v railhand-data:/data \
     -v "$PWD/config.yaml:/etc/railhand/config.yaml:ro" -e RAILHAND_CONFIG=/etc/railhand/config.yaml \
     -e ANTHROPIC_API_KEY -e RAILHAND_ATLASSIAN_EMAIL -e RAILHAND_ATLASSIAN_TOKEN \
     -e RAILHAND_GITHUB_APP_ID -e RAILHAND_GITHUB_APP_KEY yourcompany/railhand:local
   ```

   Windows (PowerShell):

   ```powershell
   docker run --rm --init --name railhand -v railhand-data:/data `
     -v "${PWD}\config.yaml:/etc/railhand/config.yaml:ro" -e RAILHAND_CONFIG=/etc/railhand/config.yaml `
     -e ANTHROPIC_API_KEY -e RAILHAND_ATLASSIAN_EMAIL -e RAILHAND_ATLASSIAN_TOKEN `
     -e RAILHAND_GITHUB_APP_ID -e RAILHAND_GITHUB_APP_KEY yourcompany/railhand:local
   ```

The image does not set `RAILHAND_CONFIG`. Without it, the image reads `/data/home/.railhand/config.yaml`. Add `-e SLACK_WEBHOOK_URL` when your config uses the `slack-webhook` module.

Use `--init`, so that finished child processes of agent runs are collected. In Kubernetes, use `shareProcessNamespace` for the same reason. The [README of the cli package](../README.md) has a Kubernetes example with one replica and the `Recreate` strategy.

## Volumes and the work folder

The volume `/data` holds all state: the work folder, `HOME` and the build caches of npm and Gradle. Run only one container for one volume. A second `serve` on the same work folder stops and names the process that holds the lock.

The web page needs a login plugin in service mode. Without the plugin, leave the `web` block of the config as a comment.

## The plugins folder

The folder `/app/plugins` is the value of `RAILHAND__PLUGINS__DIR`. It is writable for the user `orch`. The login plugins `auth-oidc` and `auth-ldap` are not in the image. There are two ways to add a plugin:

- Keep the folder on a volume and run `railhand plugin add` in a container that uses the same volume. Mount the same volume with `-v railhand-plugins:/app/plugins` in the run command of the service.
- Build your own image that starts from this one and run `railhand plugin add` in a `RUN` line. The image already runs as the user 10001, which can write to `/app/plugins`.

```bash
docker run --rm -v railhand-plugins:/app/plugins yourcompany/railhand:local plugin add @railhand/auth-oidc@0.2.0
```

```dockerfile
FROM yourcompany/railhand:local
RUN railhand plugin add @railhand/auth-oidc@0.2.0
```

Both commands take the plugin from the npm registry, where version `0.1.0` of `auth-oidc` is published. For code that is not released, use a tarball. The agent CLI and the toolchains of your team go into your own image in the same way. Switch to `USER root` for the install and back to `USER 10001:10001` at the end. See the example in the [README of the cli package](../README.md).

## Health check

The Dockerfile has a `HEALTHCHECK` that runs `railhand health` every 60 seconds with a time limit of 15 seconds. The start period is 120 seconds and the number of retries is 3. The command exits with 0 when the heartbeat file of `serve` is young enough. The limit is three poll intervals and at least five minutes. Before the first poll, it exits with 1.

Look at the state of a running container:

```bash
docker inspect --format '{{.State.Health.Status}}' railhand
```

## Stop the container

The Dockerfile sets no `STOPSIGNAL`, so `docker stop` sends `SIGTERM`. The command `serve` stops the running units, saves its state, releases the lock and exits within 25 seconds with exit code 0.

`docker stop` waits only 10 seconds by default and then kills the process with exit code 137. Give it more time:

```bash
docker stop -t 30 railhand
```

In `docker run`, use `--stop-timeout 30`. In Kubernetes, keep `terminationGracePeriodSeconds` at 30 or more.

## Next steps

- [Examples](examples.md)
- [Run modes](../../core-engine/docs/guide/run-modes.md)
- [GitHub Actions](github-actions.md)
