# desktop: troubleshooting

Use this page to check that the module `desktop` can show a pop-up and to find the cause of a common problem. For problems of the whole system, see the [troubleshooting page of the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Check the module

The module runs its check when you run `railhand doctor` and when `railhand serve` starts. The check starts one harmless program call. It shows no pop-up and sends nothing over the network. A missing program gives a warning and never a failure.

1. Add `desktop` to `modules.notifiers`. See [Configuration](configuration.md#minimal-example).
2. Run the check:

   ```bash
   railhand doctor
   ```

3. Find the line that starts with `desktop:` under `Module checks`. Find the line `Notifiers:` below it. It must list `desktop`.

These are the results:

| Line | Meaning |
|---|---|
| `desktop: ok (desktop: osascript works)` | The probe worked on macOS. On Linux the text names `notify-send` and on Windows it names `powershell.exe`. |
| `desktop: ok (desktop: osascript not available)` and below it `warning: osascript is missing or does not work, so desktop notifications are off and only console notifications work.` | The program is missing, ends with an exit code other than 0 or takes more than 10 seconds. Only `console` and the notifier of the tracker work. |
| `Start problem: Module desktop does not support the mode github-actions (it supports local)` | The config selects `desktop` in another mode. `doctor` ends with exit code 1. |

A warning of `desktop` does not change the exit code of `railhand doctor`. The probe proves only that the program starts. It does not prove that a screen or a notification service exists. No `railhand` command sends a test pop-up. You get the first real one when a story needs you.

To test the pop-up by hand, run the command of your system. These commands are not part of the module. They show a real pop-up on your own screen.

macOS:

```bash
osascript -e 'display notification "It works" with title "railhand test"'
```

Linux:

```bash
notify-send "railhand test" "It works"
```

Windows (PowerShell). This only proves that PowerShell starts. The toast script of the module is long, so it is not repeated here:

```powershell
powershell.exe -NoProfile -NonInteractive -Command "exit 0"
```

## Common problems

When a pop-up does not appear, read the warning `Notifier failed` first. It is in the file `<workDir>/logs/railhand.log`, and `serve` and `run-once` print it. The line has the fields `notifier` (here `desktop`), `kind` and `error`. The default of `workDir` is `~/.railhand/work`.

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| Program missing | `doctor` warns `... is missing or does not work`. The log has `Cannot start notify-send: not found on PATH`. | The program is not installed, or the `PATH` of the terminal does not have it. | Linux: install `libnotify-bin` (Debian and Ubuntu) or `libnotify` (Fedora and Arch). Windows: check that `powershell.exe` starts. Until then only the console message works. |
| Server without a screen | `doctor` shows `ok`, but the log has `notify-send exited with code 1: <text of the program>`. | The probe `notify-send --version` needs no screen, but a real pop-up needs a desktop session and a notification service. A plain SSH session or a container has none. | Run `railhand` in a desktop session. On a server, remove `desktop` and use [`slack-webhook`](../../slack-webhook/docs/overview.md) or the console. |
| Program fails | `<program> exited with code <n>: <error output>` | The program ended with an error. The text after the colon comes from the program. | Run the test command of the section above and read the output. |
| Program too slow | `<program> timed out` | The program ran more than 10 seconds and was stopped. | Run the test command by hand. Close what blocks the program, for example a dialog. |
| No pop-up on macOS, no warning | The program worked, but nothing shows. | macOS may block notifications of the script runner. It may also hide them in a focus mode. | Open System Settings, Notifications. Allow notifications for `Script Editor` or for your terminal. Turn off the focus mode. |
| No toast on Windows, no warning | The program worked, but no toast shows. | Focus assist or Do not disturb may hide it. The toast comes from Windows PowerShell and has its name and icon. | Turn off Focus assist. Run the check of the section above. No test in this repository starts a real toast, so report the result if it still fails. |
| Wrong mode | `Module desktop does not support the mode github-actions (it supports local)` | `desktop` is selected in `github-actions` or `service` mode. | Remove `desktop` from `modules.notifiers`, or change `mode` to `local`. |
| Unknown block | `[step 9] desktop: unknown key desktop` | The config has a block named `desktop`. The module has no block. | Delete the block. Turn the module on with `modules.notifiers`. |
| Unknown module name | `modules.notifiers names "desktops", but no installed module or adapter has this ID` | A typo in the list. | Write `desktop`. |
| Variable is not a list | `modules.notifiers: Invalid input: expected array, received string` | The variable `RAILHAND__MODULES__NOTIFIERS` holds `desktop` and not `[desktop]`. | Write the value with brackets. See [Configuration](configuration.md#environment-variables-and-secrets). |
| Module not allowed | `Module desktop is not in modules.allowed (...)` | The key `modules.allowed` is set and does not list `desktop`. | Add `desktop` to the list. |
| Name missing | `user.name is required in the mode local` | The key `user.name` is not set. | Set `user.name`. |
| Pop-up shown once only | A pop-up was missed, and it does not come again. | The module does not retry. The engine counts a story notice as sent after the dispatcher returns, also after a failure. | Read the story in the tracker or in `ATTENTION.md`. The console message is also in the output of `serve`. |
| Pop-up on the wrong computer | You expect the pop-up on your laptop, but `railhand` runs on another machine. | The module starts the program where `railhand` runs. | Run `railhand` on your own computer, or use `slack-webhook`. |
| Text looks changed | A line break shows as a space, or the text has a space at the start. | The module turns control characters into spaces and puts one space before a text that starts with `-`. | No fix is needed. This is the safety rule. |
| Text looks cut | The pop-up ends in the middle of a sentence. | The module cuts nothing. Your system may show only a part of a long text. | Read the full text in the story files or in the console message. |

## Next steps

- [Configuration](configuration.md)
- [How it works](how-it-works.md)
- [Troubleshooting of the whole system](../../../core-engine/docs/guide/troubleshooting.md)
