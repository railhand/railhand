# @railhand/desktop

Shows a desktop pop-up when the `railhand` orchestrator needs a person to act, for local runs on macOS, Linux and Windows.

## Why this package exists

When you run the orchestrator on your own computer, it can work for a long time without you. Then it needs an answer, a spec review or a pull request review, and you may not look at the terminal. This module tells you with a pop-up. It is a separate module because it starts programs of the operating system, which only makes sense on a developer computer and not in GitHub Actions or in a container.

## What it does

- Shows a pop-up when a person must act: a new question round, a spec review, `BLOCKED`, a pull request that is ready for review and so on.
- Works on macOS (`osascript`), Linux (`notify-send`) and Windows (`powershell.exe`).
- Needs no config block and no secret. It calls no network service.
- Adds to the console notifier of the core, which is always on. If the pop-up program is missing, you still get the console message.

## Install

The module is bundled in the `railhand` distribution. You install nothing extra:

```bash
npm install --global @railhand/cli
railhand doctor
```

`railhand doctor` shows a warning when the pop-up program of your system is missing.

To work on the code of this repository, install the workspace from the repository root:

```bash
npm ci --ignore-scripts
```

## Configure

The module has no config block. Add `desktop` to the list of notifiers in your config file (by default `~/.railhand/config.yaml`). The mode must be `local`, and `user.name` is required in this mode:

```yaml
mode: local

user:
  name: jdoe

modules:
  notifiers: [desktop]
```

The module supports the mode `local` only. In the modes `github-actions` and `service` the start fails with a `wrong-mode` error. `railhand doctor` prints it as `Start problem: Module desktop does not support the mode service (it supports local)`. A missing `user.name` in `local` mode is a start problem too (`user.name is required in the mode local`). Only `doctor`, `serve` and `run-once` find these two problems. `railhand config show` does not, because it only merges and checks the keys. Details, limits per system and troubleshooting are in [Configuration reference](#configuration-reference) and the sections after it.

## Make changes

Code is in `src/`:

- `src/index.ts`: the module provider (the default export) and `check()`.
- `src/notifier.ts`: `DesktopNotifier`, the title and text rules, the tool probe.
- `src/commands.ts`: the argument lists for each system and the fixed Windows toast script.
- `test/`: tests with a fake process spawner (`test/helpers.ts`). No test starts a real program.

Write the test first, then the code. The full rules for coding agents and people are in [AGENTS.md](AGENTS.md).

The most typical change is a new way to show a pop-up on one system:

1. Write a failing test in `test/notifier.test.ts` that checks the program and the argument list.
2. Change `notifyCommand` and `probeCommand` in `src/commands.ts`. Pass the title and the text as arguments or environment values, never inside a script text.
3. Run the commands in the next section.

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/desktop
npx eslint packages/modules/desktop
npm test -w @railhand/desktop
npm run build -w @railhand/desktop
```

The build needs the `dist` of `core-api`. If it fails, run `npm run build -w @railhand/core-api` first.

Run one test file:

```bash
node --test --conditions=source packages/modules/desktop/test/notifier.test.ts
```

On a Mac whose default Node.js is older than 24.12, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Documentation

The user pages of this module are in `docs/`. Read them in this order.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its port and modes, where it fits and what you need |
| [docs/configuration.md](docs/configuration.md) | How to turn the module on with `modules.notifiers`, the core keys it depends on and the environment form |
| [docs/how-it-works.md](docs/how-it-works.md) | The main flow, the program of each system, the environment of the program and the limits and safety rules |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What `railhand doctor` prints and the causes and fixes of common problems |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin). |
| Module id | `desktop` |
| Mode | `local` only |
| Milestone | M1 |
| License | Apache 2.0 |
| Spec | [notifiers.md](../../../docs/spec/packages/notifiers.md) |

The module runs a program of the system with an argument list and no shell. The `console` notifier of `core-engine` is always on, so this module only adds a pop-up.

## Configuration reference

The module has no config block and no config keys. The module schema is an empty strict object. A block `desktop:` at the top level of the config is an error: the start stops with `[step 9] desktop: unknown key desktop`. Turn it on with `modules.notifiers: [desktop]` in the core config, as shown in [Configure](#configure).

## Credentials

None. The module reads no secret and calls no network service.

## `doctor`

`railhand doctor` runs `check()`. It runs a harmless probe command and shows no notification:

| System | Probe |
|---|---|
| macOS | `osascript -e 'return 1'` |
| Linux and others | `notify-send --version` |
| Windows | `powershell.exe -NoProfile -NonInteractive -Command 'exit 0'` |

When the program is missing or fails, `check()` passes with a warning, and only the `console` notifier works (AC-1602.3). On Linux the probe only starts `notify-send --version`. This needs no screen, so on a server without a desktop session `doctor` can say `ok` and the real pop-up still fails (`notify-send exited with code 1`).

## Limits per system

| System | Program | Notes |
|---|---|---|
| macOS | `osascript` | Part of macOS. The text goes in as script arguments (`argv`), never in the script text. macOS may ask once to allow notifications for the script runner. |
| Linux | `notify-send` | Package `libnotify-bin` or `libnotify`. It needs a desktop session with a notification service (`DBUS_SESSION_BUS_ADDRESS`). It does not work over plain SSH or in a container. |
| Windows | `powershell.exe` | Windows PowerShell 5.1 shows a toast. The title and the text are in the environment variables `RAILHAND_NOTIFY_TITLE` and `RAILHAND_NOTIFY_TEXT`. |

The call has a timeout of 10 seconds. The mode is `local` only, so the module is not used in `github-actions` and `service` mode.

## Troubleshooting

- `doctor` warns that `notify-send` is missing: install `libnotify-bin` (Debian and Ubuntu) or `libnotify` (Fedora and Arch). Until then only the console notifier works.
- No pop-up on macOS: open System Settings, Notifications, and allow notifications for "Script Editor" or your terminal.
- No pop-up on Windows: check that Focus assist or Do not disturb is off. Run `powershell.exe -NoProfile -Command 'exit 0'` to see that PowerShell starts.
- A log warning `Notifier failed` with `desktop`: the program exited with an error. The warning has the error text of the program. The step is never stopped by this. The warning is in `<workDir>/logs/railhand.log` (default `~/.railhand/work/logs/railhand.log`), not in `process.jsonl`. The engine does not send the notification again, because the dispatcher catches the error and the story notice counts as sent.

## Minimal example

```ts
import desktop from '@railhand/desktop';

// The core does this for you. `ctx` is the ModuleContext of the module.
const instance = await desktop.create({}, ctx);
const check = await desktop.check(instance); // ok is true, warnings list a missing tool
```

## Chosen details

Details that the spec does not fix. Each entry says what was chosen and why.

- **Title and text.** The title is `railhand <key>`. The key is the story key, else the project key, else the kind of the notification. The text is `<title>: <action>`.
- **No cut.** The module never cuts the text. It sets no length limit, so the system decides how much of a long text shows.
- **Control characters.** Line breaks and other control characters in the text become one space each, so a notification always has one line.
- **Leading dash.** A text that starts with `-` gets one space in front, so `notify-send` and `osascript` never read it as an option. The spec fixes the argument list, so `--` is not used.
- **Environment.** The module passes only a short list of variables to the program, not the full environment: `PATH`, `HOME`, `DISPLAY`, `DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR`, `SystemRoot`, `USERPROFILE`, `LANG` and `WAYLAND_DISPLAY`. No token or other secret goes to the program. On Windows it adds the two `RAILHAND_NOTIFY_*` variables. The module may read `process.env` because the `ModuleContext` has no environment access. The tests pass their own environment.
- **Toast application ID.** Windows 10 and 11 drop a toast from an application ID that is not registered. The script uses the well-known ID of Windows PowerShell (`POWERSHELL_APP_ID`), which is always registered. The toast shows the name and icon of PowerShell. The manual Windows smoke test must check that the toast appears (no Windows machine was available for the review).
- **Toast script.** The fixed script (`TOAST_SCRIPT` in `src/commands.ts`) uses the `ToastText02` template and `CreateTextNode`, so the texts are plain text and never XML. The script has no text of a notification.
- **Failure.** `notify()` rejects when the program is missing, exits with a code other than 0 or times out. The dispatcher of the core logs a warning (AC-1601.4).
- **Other systems.** A system other than macOS and Windows uses `notify-send`.
- **`zod`.** The package lists `zod` as a peer dependency (as the `markdown` module does) because the module schema uses it. The root `package-lock.json` already lists this peer dependency.
- **Tests.** The tests give the module a `ModuleContext` whose `exec` is a fake process spawner (from `testModuleContext`). No test starts a real program.
