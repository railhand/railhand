# desktop: overview

Use this page to learn what the module `desktop` does, where it fits and what you need. After it you can decide if you want pop-ups on your computer.

## What it does

The module `desktop` is a notifier, which tells a person that they must act. It shows a pop-up on your screen, for example when a story waits for an answer, a spec review or a pull request review. It starts one small program of your system: `osascript` on macOS, `notify-send` on Linux or `powershell.exe` on Windows. It has no config block, reads no secret and calls no network service. When the program is missing, only the console message shows and the work goes on.

## Ports and modes

The module has no config block. You turn it on by adding `desktop` to the core key `modules.notifiers`. See [Configuration](configuration.md) for the steps.

| Item | Value |
|---|---|
| Package | `@railhand/desktop` |
| Module ID | `desktop` |
| Port | `Notifier` |
| Adapter ID | `desktop` |
| Config keys of its own | none (`configKeys` is empty) |
| Core API | 1 |

| Run mode | Works | Note |
|---|---|---|
| `local` | yes | The pop-up appears on the computer where `railhand` runs. |
| `github-actions` | no | The start stops with `Module desktop does not support the mode github-actions (it supports local)`. |
| `service` | no | The start stops with the same kind of message. |

The module needs no other module. The `console` notifier of the engine is always on, so `desktop` only adds a pop-up. For a server, use [`slack-webhook`](../../slack-webhook/docs/overview.md) or another notifier.

## Where it fits

The engine does not know how a pop-up works. It sends a notification to its dispatcher. The dispatcher hides secrets in the text and then calls each notifier in turn. The first is `console`. Then come the notifiers of `modules.notifiers` in the order of the list, and last the notifier of the tracker.

Figure: the module `desktop` between the dispatcher of the engine and the program of your system.

```mermaid
flowchart LR
  CFG[modules.notifiers]:::data --> DIS
  ENG[core-engine]:::core -->|a person must act| DIS[dispatcher]:::core
  DIS --> CON[console]:::core
  DIS --> DSK[desktop]:::module
  DIS --> TRK[tracker notifier]:::module
  DSK -->|argument list, no shell| OS[osascript, notify-send or powershell.exe]:::external
  OS --> POP[pop-up on your screen]:::person
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
```

Legend: blue is the engine, green is a module, gray is a program of your system, yellow is config and purple is you.

The module shows each kind of notification that the engine sends. The title of every pop-up is `railhand` and a key. The key is the story key, else the project key, else the kind.

| Kind | When it appears | Text of the pop-up (example) |
|---|---|---|
| `questions` | A question round waits for your answers. | `Questions for TASK-0001: Answer the questions` |
| `reminder` | The working days passed without an answer. | `Reminder: TASK-0001 waits for your answer: Answer the questions` |
| `spec-review` | The spec waits for your review. | `Spec of TASK-0001 is ready for review: Review the spec, then approve it or request changes` |
| `blocked` | A story stopped and needs a decision. | `TASK-0001 is blocked: Read the report, then resume or cancel the story` |
| `pr-ready` | A part has a pull request that waits for a review. | `<sub-task> is ready for review: Review the pull request` |
| `story-ready` | All parts wait for a review, or a review request is done. | `TASK-0001 is ready for review: Review the pull requests` |
| `best-practices-missing` | A best practices file is missing. | `Best practices for <technology> <version> are missing: railhand best-practices update ...` |
| `breaker` | A circuit breaker opens or closes. | `Breaker of <system> is open: No new unit that needs <system> starts for a while. Running units continue.` |
| `process-crash` | The last run of `railhand` ended without a clean exit. | `The orchestrator stopped without a clean exit: <what to do>` |

The pop-up shows only the title and the action of the notification. It does not show the place, the report or the recipients. For the place, open the story folder or the console message.

## What you need

You need these things before you turn the module on:

- A computer where you sit and where `railhand` runs in `local` mode. A server or a container has no screen for a pop-up.
- Node.js 24.12 or newer for the `railhand` command.
- The key `user.name` in your config, because `local` mode needs it.
- The program of your system, as in the table below.

| System | Program | What you need |
|---|---|---|
| macOS | `osascript` | Nothing to install, it is part of macOS. macOS may ask you once to allow notifications. |
| Linux | `notify-send` | The package `libnotify-bin` (Debian and Ubuntu) or `libnotify` (Fedora and Arch). You also need a desktop session with a notification service. |
| Windows | `powershell.exe` | Windows PowerShell 5.1, which is part of Windows 10 and 11. |

Any other system, such as FreeBSD, uses `notify-send` as well. You need no account and no secret. The page [Troubleshooting](troubleshooting.md) shows how to test the program by hand.

## Next steps

- [Replace modules](../../../core-engine/docs/guide/replace-modules.md)
- [Write a custom module](../../../core-engine/docs/guide/write-a-custom-module.md)
- [Configuration of the module](configuration.md)
