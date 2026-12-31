# Install railhand

Use this page to install the `railhand` command on macOS, Linux or Windows. You also learn how to check the install and how to add a plugin.

## What you need

| Need | Why |
|---|---|
| Node.js 24.12 or newer (26 is the best choice) | Runs `railhand`. |
| `git` | Clones repositories and makes commits. `railhand doctor` needs it on `PATH`. |
| `gitleaks` 8.19 or newer | Scans for secrets. `railhand doctor` needs it on `PATH`. |
| An agent CLI that is installed and logged in | For example `claude` for the `claude-code` module. |
| npm 11.10 or newer | Only when you work from a clone of the repository. |

1. Check the tools. On Windows, use PowerShell:

   ```bash
   node --version
   git --version
   gitleaks version
   ```

2. Install `gitleaks` when it is missing.

   macOS:

   ```bash
   brew install gitleaks
   ```

   Linux:

   ```bash
   # Download gitleaks_<version>_linux_x64.tar.gz (or linux_arm64) from
   # https://github.com/gitleaks/gitleaks/releases and unpack it.
   install -m 0755 gitleaks ~/.local/bin/gitleaks
   gitleaks version
   ```

   Windows (PowerShell):

   ```powershell
   # Download gitleaks_<version>_windows_x64.zip from
   # https://github.com/gitleaks/gitleaks/releases and unpack it.
   # Put gitleaks.exe in a folder of your PATH, then check it.
   gitleaks version
   ```

### Install the pinned gitleaks and set PATH

1. In a clone of the repository, install the pinned release into a folder of your user.

   macOS and Linux:

   ```bash
   npm run install-gitleaks -- --dest "$HOME/.local/bin"
   ```

   Windows (PowerShell):

   ```powershell
   npm run install-gitleaks -- --dest "$HOME\.local\bin"
   ```

   The command downloads release 8.28.0 and checks its SHA-256 from `scripts/gitleaks-checksums.json`.
   On Windows the file is `gitleaks.exe`.
2. Add the folder to `PATH` in the current shell and check the version.

   macOS:

   ```bash
   export PATH="$HOME/.local/bin:$PATH"
   gitleaks version
   ```

   Linux:

   ```bash
   export PATH="$HOME/.local/bin:$PATH"
   gitleaks version
   ```

   Windows (PowerShell):

   ```powershell
   $env:Path = "$HOME\.local\bin;$env:Path"
   gitleaks.exe version
   ```

## Choose how to install

The packages are on the npm registry. The first release is `0.1.0`. To see the newest version, run this command:

```bash
npm view @railhand/cli version
```

- To use a release: go on with [Install from npm](#install-from-npm).
- To run code that is not released, or to change the code: go on with [Install from a clone](#install-from-a-clone).

## Install from npm

1. Install the command:

   ```bash
   npm install --global @railhand/cli
   ```

2. Check that it runs:

   ```bash
   railhand --version
   railhand --help
   ```

Use `railhand` in every command of the guide as it is written. The install puts the examples of this package in `$(npm root --global)/@railhand/cli/examples/`. See [Examples](examples.md).

## Install from a clone

Use this way for code that is not released. A source checkout needs Node.js 24.12 or newer, npm 11.10 or newer, `npm ci --ignore-scripts` and `npm run build`. The repository workflow uses `npm ci`, not `npm install`.

1. Clone the repository, install the packages and build them:

   ```bash
   git clone https://github.com/railhand/railhand.git
   cd railhand
   npm ci --ignore-scripts
   npm run build
   ```

   If your default Node.js is older than 24.12 on a Mac, put a newer one first on your `PATH`. For example, `export PATH=/opt/homebrew/bin:$PATH`.
2. Run the command from the root of the clone:

   ```bash
   node packages/cli/dist/bin.js --help
   ```

3. Read each `railhand` command of the guide as `node packages/cli/dist/bin.js <command>`. For example, `railhand doctor` becomes:

   ```bash
   node packages/cli/dist/bin.js doctor
   ```

   Run the command from a shell that has the needed environment variables.
   Development tests still run source files with `--conditions=source`.

The example files are in `packages/cli/examples/` of the clone.

## Check the install

1. Run the doctor:

   ```bash
   railhand doctor
   ```

2. Read the list. It shows every bundled module and both packs with version, hash and what they provide. It also shows the versions of `git` and `gitleaks`.

A computer with no config file and no `gitleaks` gets the exit code 1 and the line `gitleaks: MISSING`. This is normal on a new machine. Install `gitleaks` and run the doctor again. The module checks of a real config need the agent CLI and your logins. See [Troubleshooting](../../core-engine/docs/guide/troubleshooting.md).

## Add a plugin

A plugin is a package that `railhand` loads from the folder `plugins.dir`. The default folder is `~/.railhand/plugins` on macOS and Linux and `%USERPROFILE%\.railhand\plugins` on Windows.

1. Install a plugin from a tarball or from the registry:

   ```bash
   railhand plugin add ./yourcompany-custom-notifier-0.1.0.tgz
   railhand plugin add @yourcompany/custom-notifier@0.1.0
   ```

2. List the plugins:

   ```bash
   railhand plugin list
   ```

The command `plugin add` uses `npm` and `tar`. It refuses a package with a link or a special file. It also refuses a package that does not contain one of its runtime dependencies and has no `npm-shrinkwrap.json`. See the [CLI reference](../../core-engine/docs/guide/cli-reference.md) and [Write a custom module](../../core-engine/docs/guide/write-a-custom-module.md).

## Add the login modules

The login modules `auth-oidc` and `auth-ldap` are not bundled. The web page needs one of them in service mode. Add one only when you set `web.auth` in your config.

Install the plugin by name:

```bash
railhand plugin add @railhand/auth-oidc@0.1.0
```

For code that is not released, build a tarball in a clone. Then add the tarball. Run the first two commands in the root of the clone:

```bash
npm run build
npm pack --workspace @railhand/auth-oidc
node packages/cli/dist/bin.js plugin add ./railhand-auth-oidc-0.1.0.tgz
```

The package `auth-ldap` brings its library `ldapts` inside the package. Version `0.1.0` does not, so `plugin add` stops with exit code 2. For a tarball of `auth-ldap` from a clone, run `node scripts/bundle-deps.ts` before `npm pack`. See the [README of auth-ldap](../../modules/auth-ldap/README.md). The overviews of the two modules are [auth-oidc](../../modules/auth-oidc/docs/overview.md) and [auth-ldap](../../modules/auth-ldap/docs/overview.md).

## Common problems

macOS and Linux, when the shell says `railhand: command not found` after a global install:

```bash
export PATH="$(npm prefix --global)/bin:$PATH"
```

Windows (PowerShell), for the current terminal:

```powershell
$env:Path = "$(npm prefix --global);$env:Path"
```

Other messages:

- `... is listed in .../package.json but is not installed`: the install is not complete. Run the install again without an `--omit` option.
- `doctor` exits with 1 and says `gitleaks: MISSING`: install `gitleaks` 8.19 or newer.
- `[step 9] <block>: unknown key`: the module of the block is not installed or not selected. For `oidc` and `ldap`, run `railhand plugin add`.

## Next steps

- [Examples](examples.md)
- [Overview of the package](overview.md)
- [Getting started in local mode](../../core-engine/docs/guide/getting-started-local.md)
