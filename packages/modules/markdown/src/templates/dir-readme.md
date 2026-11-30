# Railhand folder

This folder is shared between you and the orchestrator `railhand`. You can open it in any editor or as an Obsidian vault.

## Start a story

1. Copy `templates/story.md` (or `templates/bug.md`) into `inbox/` and give it any file name.
2. Fill in the title and the text. Keep the front matter (the lines between the two `---` lines).
3. Set `status: ready` when the story is complete. A file with `status: draft` is ignored.
4. The orchestrator moves the file to `stories/<KEY>/story.md` and adds the key.

To review a pull request of another developer, run `railhand review <pull request URL>`.

## What waits for you

- `ATTENTION.md` lists everything that waits for you now, with the file to open and what to do.
- `BOARD.md` lists all stories with their state and who acts next.

Both files are written by the orchestrator. Do not edit them.

## Answer questions

The orchestrator writes questions to `stories/<KEY>/questions/round-NN.md`. Write your answer after each `Answer:` line. When all answers are done, change `status: open` to `status: answered`.

## Review a spec

The orchestrator writes the spec to `stories/<KEY>/spec/`. Read `spec/index.md`, then open `spec-review.md`. Write one comment on each line. Start a line with a file name to comment on that file, for example `01-api.md: rename the field`. Then set `decision: approved` or `decision: changes-requested`.

## Other requests

Add one of these lines to the front matter of `story.md`. The orchestrator removes the line after it reads it.

- `request: resume` continues a story that is blocked.
- `request: cancel` stops the story.
- `request: refine` goes back to the questions.

Finished stories move to `archive/` after some days.
