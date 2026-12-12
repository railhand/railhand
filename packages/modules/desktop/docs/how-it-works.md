# desktop: how it works

Use this page to learn how the module `desktop` builds a pop-up, which program it starts on each system and which limits and safety rules it keeps.

## Main flow

The engine owns the notification. The module answers one call, `notify`, on the `Notifier` port. This is the path of one pop-up.

Figure: the steps from a notification of the engine to the pop-up or to a warning.

```mermaid
flowchart TB
  A[engine: a person must act]:::core --> B[dispatcher hides secrets in the text]:::core
  B --> C[console notifier]:::core
  B --> D[desktop: build title and text]:::module
  D --> E[choose the program of the system]:::module
  E --> F[start it with an argument list and 10 s limit]:::external
  F -->|exit code 0| G[pop-up shown]:::done
  F -->|missing, error or timeout| H[module rejects with an error]:::blocked
  H --> I[dispatcher logs the warning Notifier failed]:::blocked
  I --> J[other notifiers and the step go on]:::core
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the engine, green is the module, gray is the program of your system, teal is a shown pop-up and red is a failure.

The module never decides what happens after a failure. The dispatcher of the engine logs it and goes on.

## Functions

The module implements the `Notifier` port. It also has a start function and a check.

### Start

The provider makes one notifier with the ID `desktop`. It reads no config, because the schema is an empty strict object. The module supports the mode `local` only, and the engine checks this at start.

### Title and text

The module builds two texts from the notification.

- The title is `railhand <key>`. The key is the story key, else the project key, else the kind of the notification, for example `railhand TASK-0001` or `railhand breaker`.
- The text is `<title of the notification>: <action>`.

The module cleans both texts in two ways.

1. Each control character becomes one space. This covers line breaks, tabs, `ESC` and the range of code points `U+007F` to `U+009F`. A pop-up always has one line. A line break of two characters (`CR` and `LF`) gives two spaces.
2. A text that starts with `-` gets one space in front. So `notify-send` and `osascript` never read it as an option. The title always starts with `railhand`, so only the text needs this.

The module does not cut a long text. It sets no length limit, so your system decides how much of it shows. The engine hides secrets in `title`, `action`, `where` and `report` before the module sees them. The module does not use `where`, `report` or the recipients.

### The program of each system

The module chooses the program by `process.platform`. It starts the program with an argument list and never with a shell.

macOS:

```text
osascript -e 'on run argv' -e 'display notification (item 2 of argv) with title (item 1 of argv)' -e 'end run' "<title>" "<text>"
```

Linux and every system other than macOS and Windows:

```text
notify-send "<title>" "<text>"
```

Windows:

```text
powershell.exe -NoProfile -NonInteractive -Command <fixed toast script>
```

On Windows the title and the text go in the environment variables `RAILHAND_NOTIFY_TITLE` and `RAILHAND_NOTIFY_TEXT`. The fixed script is `TOAST_SCRIPT` in `src/commands.ts`. It reads the two variables and uses the toast template `ToastText02`. It sets the texts with `CreateTextNode`, so they are plain text and never XML. Windows shows a toast only for a registered application ID. The script uses the ID of Windows PowerShell, so the toast has the name and the icon of PowerShell.

### The environment of the program

The helper `exec` of the engine never adds your full environment. The module gives the program only these variables, and only when they are set:

| Variable | Use |
|---|---|
| `PATH`, `HOME`, `LANG` | Find the program and set the user and the language. |
| `DISPLAY`, `WAYLAND_DISPLAY` | Reach the screen on Linux. |
| `DBUS_SESSION_BUS_ADDRESS`, `XDG_RUNTIME_DIR` | Reach the notification service on Linux. |
| `SystemRoot`, `USERPROFILE` | Needed by Windows programs. |
| `RAILHAND_NOTIFY_TITLE`, `RAILHAND_NOTIFY_TEXT` | Only on Windows. The title and the text. |

A token or a variable with the prefix `RAILHAND_` never reaches the program, except the two Windows variables above.

### Check

`check()` is the function behind `railhand doctor`. It starts a harmless probe command and shows no pop-up:

| System | Probe |
|---|---|
| macOS | `osascript -e 'return 1'` |
| Linux and others | `notify-send --version` |
| Windows | `powershell.exe -NoProfile -NonInteractive -Command 'exit 0'` |

The check always passes. When the probe fails, the program is missing or the exit code is not 0, the check adds one warning. The probe only proves that the program starts. It does not prove that a screen or a notification service exists. See [Troubleshooting](troubleshooting.md#check-the-module).

## Files and data

The module writes no file and calls no network service. It keeps no state between calls.

| Item | Where | Note |
|---|---|---|
| Data folder | `<workDir>/modules/desktop/` | The engine makes the empty folder for each module. The module never writes into it. |
| Warnings | `<workDir>/logs/railhand.log` | The line `Notifier failed` with the fields `notifier`, `kind` and `error`. `serve` and `run-once` also print it. |

The default of `workDir` is `~/.railhand/work`. The module does not read or write any other file.

## Limits and safety

| Rule | What it means |
|---|---|
| Time limit | Each call of the program, also the probe, stops after 10 seconds. A stopped call gives the error `<program> timed out`. |
| No shell | The module starts the program with an argument list. A title such as `a"; rm -rf ~; "b` stays one argument. |
| No text in a script | The title and the text are arguments on macOS and Linux and environment values on Windows. They are never part of a script text. |
| Allowed environment | The program gets only the variables of the table above. |
| No retry | The module tries once. The engine marks a story notice as sent when the dispatcher returns, and the dispatcher returns also after a failure. So a missed pop-up is not shown again. |
| Failure is a warning | A missing program, an exit code other than 0 or a timeout rejects the call. The dispatcher logs a warning and calls the other notifiers. The step never stops. |
| Local mode only | The module works in `local` mode only, because it needs a screen. |

The error texts are `Cannot start <program>: not found on PATH` for a missing program, `<program> exited with code <n>: <error output>` for a failed program and `<program> timed out`. The first comes from the helper `exec` and the other two from the module.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration](configuration.md)
- [Run modes of the whole system](../../../core-engine/docs/guide/run-modes.md)
