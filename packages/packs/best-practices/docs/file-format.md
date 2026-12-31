# Format of a library file

This page shows the exact format of the files in the pack. After it, you can write a file that passes the checks of `railhand` and of the pack tests.

## Path layout

All files are in a folder of a technology, directly in the root of the package. The library reads only the files `<technology>/<file>.md`. It ignores the folders `history` and `docs` and all other files.

```text
packages/packs/best-practices/
  kotlin/
    index.md      the version lines and the latest checked version
    common.md     rules that are true for all lines
    2.3.md        rules of the line 2.3
    2.4.md        rules of the line 2.4
    2.5.md        rules of the line 2.5
    history/      older line files, not read (not created yet)
```

Names follow these rules:

- A folder name and a file name start with a letter or a digit. They use only letters, digits, dots, dashes and underscores.
- The folder name is the name of the technology, for example `spring-boot`. It must be the same name that the knowledge step writes in `profile.md`.
- A line file is named `<line>.md`, for example `2.4.md`. Each line in `index.md` needs one file with this name.
- A folder holds no other `.md` file. The pack test fails when a file is not `index.md`, `common.md` or a line file.

## Front matter of `index.md`

The index starts with YAML front matter between two lines of three dashes.

| Key | Needed by | Meaning |
|---|---|---|
| `technology` | the check and the merge | The name of the technology. Equal to the folder name |
| `versionModel` | the merge | `minor` takes two numbers of a version (`4.1`). `major` takes the first number (`21`) |
| `lines` | the merge | The version lines that have a file, oldest first |
| `latest` | the pack test | The newest checked release, for example `2.4.21` |
| `checked` | the pack test | The date of the last check, as `YYYY-MM-DD` |
| `updated` | the check | The date of the last change, as `YYYY-MM-DD` |

Write each value of `lines`, `latest`, `checked` and `updated` in quotes. Without quotes, YAML reads `2.10` as the number 2.1, and the line is wrong.

The pack tests add more rules for the index:

- The lines are unique.
- The newest line is the last item of `lines`.
- The line of `latest` is in `lines` and has a file.

The body of the index is free text. It explains the lines and how to find the version of a repository. It must have the section `## Change log`.

## Front matter of `common.md` and of a line file

| Key | Needed by | Meaning |
|---|---|---|
| `technology` | the pack test | The name of the technology. Equal to the folder name |
| `updated` | the check | The date of the last change, as `YYYY-MM-DD` |
| `line` | nobody | The version line. All line files of the pack have it, and no check reads it |

The date `updated` matters. The knowledge step merges a repository again only when this date changes, and it warns when the date is older than `bestPractices.maxAge`.

## Sections of a rule file

A rule file has this order:

1. A title with one `#`.
2. The section `## Rules` with the rule blocks.
3. The section `## Change log`.

The check requires only the section `## Change log`. It matches the heading without regard to case. The merge copies the text from the first `###` heading up to the next `##` heading. So keep all rules together and put no other `##` section between them.

## Rule blocks and rule IDs

A rule block starts with a heading of level 3, then the rule in full, then one `Good:` line and one `Bad:` line.

| File | Pattern of the ID | Example |
|---|---|---|
| `common.md` | `BP-<TECH>-NNN` | `BP-KOTLIN-002` |
| line file | `BP-<TECH>-<LINE>-NNN` | `BP-KOTLIN-2.4-009` |

`<TECH>` is the folder name in capital letters without dashes. The folder `spring-boot` gives `SPRINGBOOT`. `<LINE>` is the line as written in `index.md`. `NNN` has three digits.

The pack tests require this:

- Each ID matches the pattern of its file exactly.
- Each `###` heading of a rule file is a rule heading with such an ID and a title.
- The only `##` headings of a rule file are `## Rules` and `## Change log`.
- An ID is unique in the whole pack. Never reuse the number of a removed rule, and never change the topic of a rule ID, because a team replaces a rule by its ID.
- A `common.md` has at least 8 rules. A line file has at least 3 rules.
- Each rule has a line that starts with `Good:` and a line that starts with `Bad:`.

The `Good:` and `Bad:` lines are short. They use inline code and not a code fence. The tests find the rule headings only outside code fences.

## Size, links and secrets

- A file has at most 20 KB. This is the limit of AC-2102.1, and the pack tests use 20. The merged file of a repository may have twice `knowledge.maxFileKb`.
- Keep files compact: `common.md` at most about 12 KB and a line file at most about 8 KB. These are guidelines and no check reads them.
- A file has no `http://` and no `https://` text, also not in code. Name a source in words.
- A file has no secret. The pack test looks for common key patterns. The engine also runs `gitleaks dir` when it saves a file.
- The pack tests also reject the long dash.

## Change log

The section `## Change log` is a list. Each item starts with a date and says what changed:

```markdown
## Change log

- 2026-12-12: first version, written from the public documentation.
```

Add one item for each change, and set `updated` to the same date. The command `best-practices update` sets `updated` and adds the log line that the agent gives.

## What the checks reject

The function `checkKnowledgeFile` in `packages/core-engine/src/knowledge/checks.ts` checks a file with the kind `library` (a rule file) or `library-index` (an index). It returns findings. The pack test `TC-2103` runs it on every file, and a finding fails the test.

| Code | Kind | Message of the finding |
|---|---|---|
| `front-matter` | both | The file has no valid YAML front matter |
| `property` | both | The front matter has no `updated` |
| `property` | `library-index` | The front matter has no `technology` |
| `rule-ids` | `library` | The file has no rule with an ID like BP-001 |
| `section` | both | The file has no section "## Change log" |
| `size` | both | The file is larger than the limit in bytes |
| `link` | both | The file has an http or https link |
| `secret` | when saving | The scan with `gitleaks dir` found a problem |

The check of the kind `library` finds a rule by a heading of level 3 or 4, or by a list item that starts with the ID. The pack tests are stricter. They need the heading of level 3 and the exact ID pattern above. The index has no rule check. It has one more reader: `parseIndex` returns nothing when `technology` or `versionModel` is missing or wrong, and then the engine skips the technology.

## An example

This example uses a made-up technology named `examplelang`. It is not part of the pack. The index of the folder `examplelang`:

```markdown
---
technology: examplelang
versionModel: minor
lines: ["1.1", "1.2"]
latest: "1.2.4"
checked: "2026-12-12"
updated: "2026-12-12"
---
# Examplelang: index

Rules for Examplelang. The version line is the first two numbers of the version.

- `common.md`: rules for all lines.
- `1.1.md` and `1.2.md`: rules of one line.

## Change log

- 2026-12-12: first version.
```

The file `examplelang/1.2.md`:

```markdown
---
technology: examplelang
line: "1.2"
updated: "2026-12-12"
---
# Examplelang 1.2: rules

## Rules

### BP-EXAMPLELANG-1.2-001 Use the new parser for text files
The new parser is stable in 1.2. Use it for all text input. The old parser is deprecated and does not read files that use another encoding.
Good: `parse(text)`
Bad: `legacyParse(text)`

## Change log

- 2026-12-12: first version.
```

The file `examplelang/common.md` has the same shape, with the IDs `BP-EXAMPLELANG-001` and up. A real `common.md` has at least 8 rules, and a real line file has at least 3.

## Next steps

- [Add a technology or a version line](add-a-technology.md)
- [Overview of the pack](overview.md)
- [Knowledge in the engine](../../../core-engine/docs/internals/knowledge.md)
