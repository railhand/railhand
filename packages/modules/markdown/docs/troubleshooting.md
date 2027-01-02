# markdown: troubleshooting

Use this page when the module `markdown` does not do what you expect. After it, you can check the module with `railhand doctor` and fix the most common problems with your files.

## Check the module

The module has a check that `railhand doctor` runs. `doctor` does not create or change a file. It tests that the folder `markdown.dir` is readable and writable, and it counts your stories and inbox files. It also lists each person file that the module cannot read.

When the folder does not exist yet, the check is `ok` and says that the first `railhand serve`, `run-once` or `start` makes it. It fails when the folder cannot be made.

1. Run the doctor:

   ```bash
   railhand doctor
   ```

2. Find the block `Module checks:` in the output. A good result looks like this:

   ```text
   Module checks:
     markdown: ok (Folder /Users/jdoe/railhand is ready: 2 stories, 1 inbox files)
   ```

3. A problem file adds a warning line. The text after the path is the reason:

   ```text
   Module checks:
     markdown: ok (Folder /Users/jdoe/railhand is ready: 2 stories, 1 inbox files)
       warning: inbox/broken.md: type: type must be feature, bug, review or pr-fix
   ```

4. A bad folder gives a failure and the exit code 1:

   ```text
   Module checks:
     markdown: FAILED (The folder /Users/jdoe/railhand is not readable and writable)
   ```

5. Fix the folder or the file. Then run the doctor again.

The check reads the files at this moment. After the next poll, `ATTENTION.md` lists the same files under the heading `Files that railhand cannot read`. To see the value of each key, run `railhand config show`.

## Common problems

| Problem | Message or sign | Cause | Fix |
|---|---|---|---|
| A file stays in `inbox/` | `ATTENTION.md` has a `Problem:` line, for example `status: status must be draft or ready` | The front matter is missing or wrong. Other reasons are `title: title is required`, `type: type must be feature, bug, review or pr-fix`, `priority: priority must be highest, high, medium, low or lowest` and `The file has no front matter. Start the file with a block between two "---" lines.` | Fix the file. The module reads it again at the next poll. |
| A `pr-fix` or `review` file stays in `inbox/` | `pullRequest: a story of type pr-fix needs the URL of the pull request` | The file has no URL in `pullRequest`. A `pr-fix` file also has no URL in the text. | Set `pullRequest` to the URL of the pull request. |
| A file is ignored | No message | The file has `status: draft`, or it does not end with `.md` | Set `status: ready` and use the ending `.md`. |
| Bad YAML | `The front matter is not valid YAML: ...` | A line of the front matter is not valid YAML. A frequent cause is a title with a colon and no quotes. | Fix the YAML. Put the title in quotes when it has a colon. |
| The story does not go on after your answers | The story still waits. `ATTENTION.md` may show `status must be open or answered` | The round file does not have `status: answered`, or the value is wrong. | Set `status: answered` in the front matter of the round file and save it. |
| The spec decision is not seen | `decision must be pending, approved or changes-requested` | The value of `decision` in `spec-review.md` has another spelling. | Write one of the three values. |
| A blocked story stays blocked | `ATTENTION.md` and `status.md` show the story as blocked | The story needs your action. Nothing runs by itself. | Fix the cause. Add `request: resume` to the front matter of `story.md`, or run `railhand resume <key>`. |
| The command `start` fails | `The file <file> does not exist` or `The story file is not valid: <reason>` | The path is wrong, or the file fails the same checks as an inbox file. | Fix the path or the front matter. Nothing is written when the file is not valid. |
| The command `review` fails | `"<text>" is not a pull request URL` | The argument is not a URL that starts with `http://` or `https://`. | Give the full URL of the pull request. |
| A module command prints a usage line | `Usage: railhand markdown start <file>` or `Usage: railhand markdown review <pull-request-url>`, exit code 2 | The call has no argument or more than one argument. | Give exactly one argument. |
| `state.json` is broken | `state.json of TASK-0001 is not valid JSON: ...` | The file was edited by hand or damaged. The error kind is `permanent`. `run-once` exits with code 1 until the file can be read. | Restore the file from a backup. Do not edit it by hand. |
| A story is not found | `The story TASK-0009 does not exist in <folder>` or `"<text>" is not a story key like TASK-0001 or a sub-task key like TASK-0001-01` | The key has a typo, or the story folder was removed or renamed. | Use the key of a folder in `stories/` or `archive/`. |
| `story.md` is gone or invalid | `story.md is missing in stories/TASK-0001` or `story.md of stories/TASK-0001 cannot be used: <reason>` | You deleted or broke the file in an active story. | Restore the file or fix the reason that the message shows. |
| `attention.json` is too new | `<dataDir>/attention.json has schemaVersion 2, but this railhand reads 1. Update railhand.` | A newer `railhand` wrote the file. | Update `railhand`. |
| The folder is not usable | `The folder <folder> is not readable and writable` | The user of `railhand` has no right on the folder, or the folder is on a drive that is not mounted. | Change the rights or set `markdown.dir` to another folder. |
| The folder is behind a broken link | `The folder <folder> cannot be used: <path> is a link to a place that does not exist` | `markdown.dir`, or a folder above it, is a link. Its target is gone, for example a drive that is not mounted. | Mount the drive, fix the link or set `markdown.dir` to another folder. |
| The mode is wrong | `Module markdown does not support the mode service (it supports local)` | The module works in `local` mode only. | Use `mode: local`, or choose another tracker such as `atlassian`. |
| The config is wrong | `Module markdown: its config is not valid: markdown.keyPrefix: Use letters and digits only, starting with a letter` | A value of the block is wrong, or the block has an unknown key. | Fix the key that the message names. See [Configuration](configuration.md). |
| A spec part is refused | `The part slug "<slug>" is not allowed. Use lower case letters, digits and hyphens only` | The part name in the agent result has other characters. The module writes no file for this spec. | Read the log of the run to see the part name. |
| A finished story is not archived | Log line `Cannot archive a story now, it is tried again at the next poll` or `Cannot archive a story, the archive folder exists` | An editor holds a file (Windows), or `archive/<KEY>` exists already. | Close the editor. Rename or remove the old `archive/<KEY>` folder. |
| An edit of `BOARD.md` or `ATTENTION.md` is lost | The text is back after a step | Both files are generated and written again after each step. | Do not edit them. Edit `story.md` and the round and review files. |

If a problem is not in the table, read the log of the process. Its path is `<workDir>/logs/railhand.log`. See [Troubleshooting in the guide](../../../core-engine/docs/guide/troubleshooting.md).

## Next steps

- [How the module works](how-it-works.md)
- [Troubleshooting in the guide](../../../core-engine/docs/guide/troubleshooting.md)
