# scripts

For contributors and CI. This folder has the repository checks and helper commands of the monorepo. They are written in TypeScript. Node.js runs the `.ts` files directly (type stripping), so there is no build step.

Run the six repository checks together:

```bash
npm run check:repo
```

The tests of the scripts are in `scripts/test/`:

```bash
npm run test:scripts    # coverage thresholds: 90 % lines, 80 % branches
```

## Repository checks (gate G-04)

`npm run check:repo` runs these six checks. Each one can also run alone.

| Script | Command | What it does |
|---|---|---|
| `check-repo.ts` | `npm run check:repo` | Gate G-04. Runs the six checks below and exits with 1 when any has a finding. Option `--root <folder>` |
| `blocked-words.ts` | `node scripts/blocked-words.ts` | NFR-02. Fails when a file name or a line has a word of the environment variable `BLOCKED_WORDS` (words separated by new lines or commas). Prints the path and the line number, never the word. Without the variable it prints "skipped" and exits with 0. With `BLOCKED_WORDS_REQUIRED=true` a missing variable is a finding (CI sets this on pushes to `main`) |
| `package-docs.ts` | `node scripts/package-docs.ts` | NFR-09. Each workspace package needs a non-empty `README.md` and `AGENTS.md`, and a `LICENSE` with the Apache License 2.0. The `README.md` must have the `##` sections `Why this package exists`, `What it does`, `Install`, `Configure`, `Make changes` and `Check and build` in this order (other sections may sit anywhere, headings in code blocks do not count). Each finding names the package and the section |
| `allowed-deps.ts` | `node scripts/allowed-deps.ts` | NFR-11 and NFR-13. Runtime libraries: `zod`, `yaml`, `marked`, and `ldapts` only in `auth-ldap`. Dev tools: `typescript`, `@types/node`, `eslint`, `@eslint/js`, `typescript-eslint`. Versions of `dependencies`, `devDependencies` and `optionalDependencies` must be exact |
| `long-strings.ts` | `node scripts/long-strings.ts` | NFR-07. Fails when a non-test `.ts` file in `packages/` has a string or template literal over 400 characters |
| `check-tc-ids.ts` | `node scripts/check-tc-ids.ts` | Test-strategy section 2. Checks the test case IDs in test names against `docs/spec/tc-index.json` and `docs/tasks-done.json` (see [`docs/tasks-done.json`](#docstasks-donejson) and [`docs/spec/tc-index.json`](#docsspectc-indexjson)) |
| `check-docs.ts` | `node scripts/check-docs.ts` | FR-2301 to FR-2308. Checks the pages in the `docs/` folders of the packages (see below). A package is checked from the moment a task of its group (T-39 to T-44) is in `docs/tasks-done.json`, so until then the check has no finding |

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

## Build and release checks

Run `npm run build` first for all three.

| Script | Command | What it does |
|---|---|---|
| `pack-smoke.ts` | `npm run pack:smoke` | Gate G-10, TC-1001. Runs `npm pack` for each public workspace package and installs `railhand` and the packages it needs from the tarballs into a temp project (`--ignore-scripts`, first `--offline`, then `--prefer-offline` for the external libraries only). Runs `railhand --help`, `railhand config show` on the example config and `railhand doctor`. Checks that every bundled module and both packs are listed from the distribution, and that `auth-oidc` and `auth-ldap` are not. Exit code 1 for a finding |
| `docker-context.ts` | `npm run docker:context -- --out <folder>` | Makes the build context of the Docker image: tarballs of `railhand` and the packages it needs, `package.json`, `package-lock.json` (from `npm install --package-lock-only`), `Dockerfile` and `.dockerignore` of `packages/cli` |
| `docker-smoke.ts` | `npm run docker:smoke [-- --tag <t> --context <folder> --gitleaks-sha256 <hex>]` | Gate G-11, TC-1004. Needs Docker. Makes the context, builds the image with the pinned gitleaks SHA-256 of the CPU (or the value of `--gitleaks-sha256`, which is NOT a pin), checks user 10001, entry point, command, volume, environment and health check, and runs `doctor` in the container. Never pushes. Stops with a message when no SHA-256 is pinned |

## Helpers

| Script | Command | What it does |
|---|---|---|
| `scrub-fixture.ts` | `npm run scrub-fixture -- [--check] <file or folder>...` | AC-1307.3 and TC-1312. Replaces tokens, email addresses and home folders in recorded fixtures with placeholders. Rewrites files in place. With `--check` it only reports |
| `install-gitleaks.ts` | `npm run install-gitleaks` | Installs the pinned gitleaks release and checks its SHA-256 (see [gitleaks pin](#gitleaks-pin)) |
| `build-tc-index.ts` | `npm run tc-index` | Writes `docs/spec/tc-index.json` from the spec. With `--check` it only compares (see [How the index is made](#how-the-index-is-made)) |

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
- `check-tc-ids` fails when a test name has an ID that is not in `tests`. It also fails when the first task of a test case is in `docs/tasks-done.json` and no test has the ID. Skipped and todo tests do not count. Only test names written as plain strings are read.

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
