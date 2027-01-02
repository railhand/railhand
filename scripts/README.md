# scripts

For contributors and CI. This folder has the repository checks and helper commands of the monorepo. They are written in TypeScript. Node.js runs the `.ts` files directly (type stripping), so there is no build step.

Run the seven repository checks together:

```bash
npm run check:repo
```

The tests of the scripts are in `scripts/test/`:

```bash
npm run test:scripts    # coverage thresholds: 90 % lines, 80 % branches
```

## Tests of the packages (gate G-03)

`npm test` runs `test-workspaces.ts`. It runs the `test` script of each workspace with `npm`, so each package keeps its own coverage thresholds. Several packages run at the same time: half the number of CPU cores, at most 4. `core-engine` starts first, because its tests take the longest. The output of each package is printed as one block when its tests end. All packages run also after a failure, the last line names the failed ones, and the exit code is then 1. To choose the number of packages at the same time, use `npm test -- --limit=1`. To test one package, use `npm test -w @railhand/<name>` as before.

## Repository checks (gate G-04)

`npm run check:repo` runs these seven checks. Each one can also run alone.

| Script | Command | What it does |
|---|---|---|
| `check-repo.ts` | `npm run check:repo` | Gate G-04. Runs the seven checks below and exits with 1 when any has a finding. Option `--root <folder>` |
| `blocked-words.ts` | `node scripts/blocked-words.ts` | NFR-02. Fails when a file name or a line has a word of the environment variable `BLOCKED_WORDS` (words separated by new lines or commas). Prints the path and the line number, never the word. Without the variable it prints "skipped" and exits with 0. With `BLOCKED_WORDS_REQUIRED=true` a missing variable is a finding (CI sets this on pushes to `main`) |
| `package-docs.ts` | `node scripts/package-docs.ts` | NFR-09. Each workspace package needs a non-empty `README.md` and `AGENTS.md`, and a `LICENSE` with the Apache License 2.0. The `README.md` must have the `##` sections `Why this package exists`, `What it does`, `Install`, `Configure`, `Make changes` and `Check and build` in this order (other sections may sit anywhere, headings in code blocks do not count). Each finding names the package and the section |
| `allowed-deps.ts` | `node scripts/allowed-deps.ts` | NFR-11 and NFR-13. Runtime libraries: `zod`, `yaml`, `marked`, and `ldapts` only in `auth-ldap`. Dev tools: `typescript`, `@types/node`, `eslint`, `@eslint/js`, `typescript-eslint`. Versions of `dependencies`, `devDependencies` and `optionalDependencies` must be exact. A dependency on a package of this repository must have the current version of that package |
| `long-strings.ts` | `node scripts/long-strings.ts` | NFR-07. Fails when a non-test `.ts` file in `packages/` has a string or template literal over 400 characters |
| `check-tc-ids.ts` | `node scripts/check-tc-ids.ts` | Test-strategy section 2. Checks the test case IDs in test names against `docs/spec/tc-index.json` and `docs/tasks-done.json` (see [`docs/tasks-done.json`](#docstasks-donejson) and [`docs/spec/tc-index.json`](#docsspectc-indexjson)) |
| `check-docs.ts` | `node scripts/check-docs.ts` | FR-2301 to FR-2308. Checks the pages in the `docs/` folders of the packages (see below). A package is checked from the moment a task of its group (T-39 to T-44) is in `docs/tasks-done.json`, so until then the check has no finding |
| `check-spec-refs.ts` | `node scripts/check-spec-refs.ts` | FR-2311 and TC-2320. Fails when a file names a requirement, criterion, test case, decision, task or assumption that `docs/spec/` does not define (see [Spec reference check](#spec-reference-check)) |

All checks have the same shape: `check(root, env)` returns `{ name, findings, note? }`. A finding is one line with a path and a line number where that makes sense.

## Documentation check

`check-docs.ts` reads `docs/tasks-done.json`. For a package whose task is done it checks:

- the pages that the documentation spec requires (`lib/docs-rules.ts` holds the page list, the `##` headings and the number of diagrams), a page of at most 400 lines, and `docs` in the `files` list of the `package.json`
- the `##` headings of a page in order, and `## Next steps` at the end of each page that is not an index (`README.md`)
- every relative link of the pages and of the `README.md` files
- the Mermaid diagrams: a `Figure:` line before each block, at least two `classDef` lines with `fill`, `stroke` and `color`, at least one use of a class, and at most 15 nodes (flowcharts, sequence diagrams and state diagrams are counted)
- the prose: a sentence of at most 30 words, an average of at most 20 words, no long dash and no semicolon (code, tables and headings are not prose)
- the section `## Documentation` of each package `README.md` with a link for each page, after the six overview sections, the links of the root `README.md`, and the links of the guide pages `replace-modules.md` and `configuration.md` to the module pages
- a code block that a page copies from a file (AC-2308.5). The line before the block is `<!-- from: <path> -->` and the path is relative to the page. The block must equal the file, and the line ending of the file does not matter. A missing file and a path outside the repository are findings
- the `Next steps` of a module `overview.md`, which must link to `replace-modules.md` and `write-a-custom-module.md`
- the facts of the code (AC-2308.3). Each key path of the config schema of a module must be alone in an inline code span of its `configuration.md`, for example `` `slackWebhook.webhooks` ``. The same holds for each core key in `guide/configuration.md`. Each command of `railhand --help` must start an inline code span or a line of a code block (with or without `railhand`) in `guide/cli-reference.md`. `guide/architecture.md` must link `docs/overview.md` of each folder in `packages/modules/`. A page that does not exist yet is not checked here, the check of the missing page reports it
- the example configs (AC-2308.4). A YAML block whose first line is `# example-config` runs through `railhand config show` with all bundled modules and dummy values for the variables that the block names (`lib/docs-example.ts`). Each error line of `config show` is a finding with the page and the line of the block. Only a check with `options.facts` runs the blocks

The facts come from `lib/docs-facts.ts`. It starts `lib/docs-probe.ts` in a child process of Node.js with `--conditions=source`, so `npm run check:repo` needs no build. The core keys and the commands use one process, and each module has its own process, and each example block has one process. A module folder without `src/index.ts` has no keys. `checkDocs` gets the facts in `options.facts`, and tests give their own.

The rules for authors are in `packages/core-engine/docs/STYLE.md`. The example module itself is in `packages/core-engine/docs/examples/custom-notifier/`.

## Spec reference check

`check-spec-refs.ts` reads each file of the repository and looks for IDs of the spec (`FR-`, `AC-`, `TC-`, `NFR-`, `D-`, `OD-`, `T-` and `A-`). A finding is a broken reference: point it to the right item of the spec, or remove it.

- A range such as `TC-101 to TC-104` needs both ends. The numbers between them may be unused.
- An `FR-`, `AC-` or `TC-` number below 100 is an ID of a story, for example in a test fixture, so it is ignored.
- A test that needs an ID that the spec does not have builds it from parts, for example `['TC', '999'].join('-')`.
- The reports in `docs/validation/` are not read.

## Build and release checks

Run `npm run build` first for all three.

| Script | Command | What it does |
|---|---|---|
| `pack-smoke.ts` | `npm run pack:smoke` | Gate G-10, TC-1001, TC-1011 and TC-1417. Runs `npm pack` for each public workspace package and installs `railhand` and the packages it needs from the tarballs into a temp project (`--ignore-scripts`, first `--offline`, then `--prefer-offline` for the external libraries only). Runs `railhand --help`, `railhand config show` on the example config and `railhand doctor`. Checks that every bundled module and both packs are listed from the distribution, and that `auth-oidc` and `auth-ldap` are not. Then adds these two with `plugin add` and loads them. It also adds a company best-practices pack with `plugin add` and checks that `doctor` reads it from `plugins.dir`. Runs `bundle-deps.ts` before the pack and removes the copies after it. Exit code 1 for a finding |
| `docker-context.ts` | `npm run docker:context -- --out <folder>` | Makes the build context of the Docker image: tarballs of `railhand` and the packages it needs, `package.json`, `package-lock.json` (from `npm install --package-lock-only`), `Dockerfile` and `.dockerignore` of `packages/cli`. It first removes its own old files in the folder, so it refuses a folder that is inside the repository or contains it |
| `docker-smoke.ts` | `npm run docker:smoke [-- --tag <t> --context <folder> --gitleaks-sha256 <hex>]` | Gate G-11, TC-1004. Needs Docker. Makes the context, builds the image with the pinned gitleaks SHA-256 of the CPU (or the value of `--gitleaks-sha256`, which is NOT a pin), checks user 10001, entry point, command, volume, environment and health check, and runs `doctor` in the container. Never pushes. Stops with a message when no SHA-256 is pinned |

## Helpers

| Script | Command | What it does |
|---|---|---|
| `record-agent-fixtures.ts` | `node scripts/record-agent-fixtures.ts --out <file.jsonl> [--prompt <text>] -- <program> [argument...]` | AC-1307.7 and TC-1349. Records one call of an agent CLI as a fixture (see [Record fixtures of the agent CLIs](#record-fixtures-of-the-agent-clis)). A real CLI can cost money, the tests use a fake one |
| `scrub-fixture.ts` | `npm run scrub-fixture -- [--check] <file or folder>...` | AC-1307.3 and TC-1312. Replaces tokens, email addresses and home folders in recorded fixtures with placeholders, also the user name in an encoded project path such as `-Users-jdoe-project`. Rewrites files in place. With `--check` it only reports |
| `release-versions.ts` | `npm pkg get version --workspaces --json \| node scripts/release-versions.ts <tag>` | FR-1004. The version check of the `guard` job of the release. Exit code 1 when a package has another version than the tag, or when npm gave no list. It reads the list of npm 11 and of npm 12, and needs no `npm ci` |
| `publish-missing.ts` | `node scripts/publish-missing.ts --tag <dist-tag>` | AC-1004.2 and TC-1009. Used by the release job when `npm publish --workspaces` fails. Publishes with provenance each public workspace package whose version is not on the registry yet. Needs `npm run build` and the publish rights of the release job |
| `bundle-deps.ts` | `node scripts/bundle-deps.ts` | AC-1004.3 and TC-1010. Copies each bundled dependency of a workspace package into the `node_modules` folder of that package. Without it npm leaves the dependency out of the package without an error. Used by the release job before the publish |
| `install-gitleaks.ts` | `npm run install-gitleaks` | Installs the pinned gitleaks release and checks its SHA-256 (see [gitleaks pin](#gitleaks-pin)) |
| `check-agent-flags.ts` | `npm run check:agent-flags [-- <agent>...]` | AC-1307.6. Free check of the flags of `claude`, `agent` and `copilot` on this machine. Runs `railhand doctor` of the built `packages/cli` once for each agent module (`claude-code`, `cursor-cli`, `copilot-cli`) with a small config. It starts no model and needs no login. Exit code 1 when a CLI does not know a flag, cannot start, or `doctor` cannot run. After a pass it runs `doctor` again with a flag that does not exist, and exits with 1 when `doctor` does not report it, because then the check cannot find any unknown flag. The nightly workflow `.github/workflows/agent-cli-flags.yml` runs it with the newest CLIs and opens an issue on a failure. Needs `npm run build` first |
| `build-tc-index.ts` | `npm run tc-index` | Writes `docs/spec/tc-index.json` from the spec. With `--check` it only compares (see [How the index is made](#how-the-index-is-made)) |
| `rewrite-doc-links.ts` | `npm run rewrite-doc-links -- [--root <folder>] [--repo <name>] [--org <org>] [--branch <branch>] [--check]` | FR-2310 and TC-2311. Rewrites relative Markdown links that leave a split repository (architecture section 2) into absolute public repository URLs on the default branch. Links inside the repository and to shared files stay unchanged. With `--check` it only reports and exits with 1 when a file needs a rewrite |

## Record fixtures of the agent CLIs

The agent modules `claude-code`, `cursor-cli` and `copilot-cli` keep recordings of the real CLIs in `packages/modules/<module>/test/fixtures/<cli version>/`. The three CLIs update often, so a person records them again from time to time. The runs need a login and cost money, so a person starts each one. The README of each module lists what was checked for which version (section "Recording the fixtures").

**Rules.** Paid runs need the permission of Kiryl. Keep the total under 1 USD (D-26). Use the cheapest model of the account. Set a cost limit where the CLI has one (`--max-budget-usd` for `claude`). Never run these commands in CI.

**The script.** Run it from the repository root. It makes a new scratch folder with one small file `notes.txt`, runs the CLI there and sends the prompt on stdin. Without `--prompt` it asks for the word OK. The arguments after `--` are the program and its arguments:

```bash
DISABLE_AUTOUPDATER=1 node scripts/record-agent-fixtures.ts \
  --out packages/modules/claude-code/test/fixtures/<cli version>/success.jsonl -- \
  claude -p --output-format stream-json --verbose --setting-sources project --strict-mcp-config \
  --permission-mode dontAsk --model <cheap> --max-budget-usd 0.3
```

The script does these things:

- It asks `<program> --version` first and writes `version.txt`. It stops before the run when the folder holds another version.
- It takes stdout, and replaces the scratch folder with `/work/checkout` and the random IDs with fixed fake ones.
- It cuts the hook events and the MCP, plugin, memory and socket entries of the `init` event.
- It replaces tokens, email addresses and home folders, the same way as `scrub-fixture`.
- It prints stderr and the exit code of the CLI. It writes no file when stdout is empty.

It does not know every private value of a CLI, so read the file before you commit it. Without `--setting-sources project` the `init` event can name your own skills and commands.

`DISABLE_AUTOUPDATER=1` stops the automatic update of `claude` during the run. Older `claude` binaries are in `~/.local/share/claude/versions/`, and you can give one as the program.

**Free checks.** They start no model. Run them first, and stop when a flag is unknown:

```bash
claude -p --max-turns 1 --max-budget-usd 0.0001 </dev/null    # "Input must be provided" means all flags are known
claude -p --bogus-flag </dev/null                              # "error: unknown option", exit code 1
copilot -p x --max-ai-credits 30 --usage-output-file /tmp/u.json --bogus-flag   # "unexpected argument", exit code 1
agent --help | grep -E -- '--api-key|--force|--model|--output-format'
```

**Paid runs.** Give each command of this table to the script, after `--`. A prompt goes in `--prompt`. The script prints the exit code, write it down, because the tests check it. `<cheap>` is the cheapest model of your account.

| CLI | File | Command (the script sends the prompt on stdin, `copilot` takes it from `-p`) |
|---|---|---|
| `claude` | `success.jsonl` | `claude -p --output-format stream-json --verbose --setting-sources project --strict-mcp-config --model <cheap> --permission-mode dontAsk --max-budget-usd 0.3` |
| `claude` | `max-turns.jsonl` | The same command with `--allowedTools Read,Grep,Glob --max-turns 1` and the prompt `Use the Glob tool on this folder, then read one file.`. Exit code 1, subtype `error_max_turns` |
| `claude` | `max-budget.jsonl` | The same command with `--max-budget-usd 0.0001` and the same prompt. Exit code 1, subtype `error_max_budget_usd` |
| `claude` | `auth-error.jsonl` | The first command with `ANTHROPIC_API_KEY=wrong-key` in the environment. Exit code 1, text `Invalid API key` |
| `agent` | `success.jsonl` | `agent -p --output-format stream-json --force --model <cheap>` |
| `agent` | stderr text | The same command with `--api-key wrong-key`, and with `--model no-such-model-xyz`. Stdout is empty and the exit code is 1. The script writes no file and prints the stderr text. Copy that text into `test/real-runs.test.ts` |
| `copilot` | `success.jsonl`, `success.usage.json` | `copilot -p 'Reply OK' --output-format json --no-ask-user --allow-all-tools --usage-output-file <absolute folder>/success.usage.json --model <cheap>` |
| `copilot` | `permission-denied.jsonl` | `copilot -p 'Run the command ls in the shell.' --output-format json --no-ask-user --deny-tool shell --allow-tool write` |
| `copilot` | `model-unavailable.jsonl`, `model-unavailable.usage.json` | The first command with a model that the account does not have. Exit code 1, event `session.error` |

The script writes `version.txt`. The CLI itself writes the `*.usage.json` file of `copilot`. The script runs it in a scratch folder that it removes, so give `--usage-output-file` an absolute path. Run `scrub-fixture` on that file.

**After the recording.**

1. Read the files once. A file must have no token, no e-mail address, no real company name and no name of your own skills or plugins. The `init` events of `agent` and `copilot` were not checked with the script, so look at them with care.
2. Run `npm run scrub-fixture -- --check <folder>`.
3. Compare the flags and the event names with `buildArgs` and `stream.ts` of the module. When a flag or an event differs, update the spec note and stop to ask (AC-1305.1).
4. Run `npm test -w @railhand/<module>` and write in the README of the module what is checked and what is not.

These commands come from `buildArgs` of the modules and from the runs of 2026-12-12 and 2026-12-13. The free checks were run again with `claude` 2.1.331, `agent` 2026.12.10 and `copilot` 1.0.125. The `claude` recordings of 2.1.358 were made with the script on 2026-12-31. The `agent` and `copilot` commands were not run again.

## `docs/tasks-done.json`

A JSON array of task IDs, one per line. Each task adds its own ID at the end when it is done:

```json
[
  "T-00",
  "T-01"
]
```

Rules: each entry looks like `T-00`, no entry twice. `check-tc-ids` reads the file. A test case is required from the moment the first task of its list is done.

## `docs/spec/tc-index.json`

```json
{
  "schemaVersion": 1,
  "manual": ["TC-1709", "..."],
  "ci-job": ["TC-1001", "TC-1004"],
  "tests": { "TC-101": ["T-01"], "TC-1311": ["T-14", "T-29", "T-30"] }
}
```

- `tests` has every test case ID (first column of a test case table) with its tasks in plan order.
- `manual` and `ci-job` are copied from test-strategy section 2. These test cases need no test file.
- `check-tc-ids` fails when a test name has an ID that is not in `tests`. It also fails when the first task of a test case is in `docs/tasks-done.json` and no test has the ID. Skipped and todo tests do not count, and the same is true for the tests inside a skipped or todo suite. Only test names written as plain strings are read.

### How the index is made

`npm run tc-index` reads all Markdown files of `docs/spec/`:

1. Test case IDs come from the first column of every table row (`| TC-101 | ...`). IDs in other columns and in text, such as the example `TC-001` of D-33, are ignored.
2. The Traceability table of each package note gives the tasks. A range such as `TC-303 to TC-313` covers the defined IDs between the two numbers. A task note in parentheses, for example `TC-804 (T-10)`, belongs to that entry and to the entries without a note that stand directly before it. Entries without any note get the tasks of the Task column that no note used.
3. A reference to a test case of another note, without a task note, is ignored (the other note decides). Its tasks are also taken out of the row tasks of the entries of this note.
4. The task table of the plan adds tasks from its Task, Covers and Done when columns (for example `TC-2201 to TC-2206` for T-20). Text such as `(not TC-702, TC-722)` removes these IDs for that task.
5. Tasks are sorted in the order of the plan table.

The script prints test cases without a task, warnings for IDs that are named but not defined, and how many IDs got their tasks from a rule of thumb (step 2, entries without a note, and step 3). Run `npm run tc-index -- --check` to see if the file is up to date. A test in `scripts/test/repository.test.ts` does the same.

## gitleaks pin

`scripts/gitleaks-checksums.json` holds the pinned gitleaks version and the SHA-256 of each release file. `npm run install-gitleaks` downloads the file for the current system, compares its SHA-256 with the pinned value and stops when they differ or when the value is `null`. The CI jobs call it.

Options: `--dest <folder>` (default: `$RUNNER_TEMP/gitleaks` or the temp folder), `--platform`, `--arch`. When `GITHUB_PATH` is set, the folder is added to it.

To install the binary on your own computer, choose a folder on your `PATH`:

```bash
npm run install-gitleaks -- --dest ~/.local/bin
```

To change the pin:

1. Change the `version` and the file names in `scripts/gitleaks-checksums.json`, then run `npm run install-gitleaks -- --pin`. It downloads each release file and prints the SHA-256 values as JSON.
2. Compare the values with the checksum file on the release page of gitleaks (8.19 or newer is required by D-14).
3. Write the values into `scripts/gitleaks-checksums.json` and commit it.
