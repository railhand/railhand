# @railhand/coverage-jacoco

Module for `railhand` that reads a JaCoCo XML coverage report and turns it into the normalized coverage model of `core-api`.

## Why this package exists

`railhand` checks the test coverage of the new code that an agent writes. Java and Kotlin projects write this data as a JaCoCo XML report, and the core must not know that format. This module reads the report and gives the core a simple list of covered and missed lines for each file. It is a separate module, so support for another format, such as lcov, can be added without a change in the core.

## What it does

- Reads one JaCoCo XML report file and returns the covered lines, the missed lines and the methods of each source file.
- Gives each method its first and last line, its line coverage and, when the report has it, its complexity.
- Reads only the attributes `ci` and `mi` of each `<line>`, and the `LINE` and `COMPLEXITY` counters of each `<method>`. It reads no `BRANCH` counter, so the model has no branch data.
- Walks `<group>` elements, so reports of several modules work.
- Uses its own small XML reader. It loads no entity, no DTD and no file that the report names.
- Does no math, reads no git diff and knows no thresholds. The engine does that.
- Needs no setup and no secret.

## Install

This module is part of the `railhand` command. The package `@railhand/cli` lists it in its `dependencies`, so you need no extra step. To install the command, follow the [README of the cli package](../../cli/README.md).

To work on the code, use Node.js 24.12 or newer and run this in the repository root:

```bash
npm ci --ignore-scripts
```

On a Mac with an older default Node.js, run `export PATH=/opt/homebrew/bin:$PATH` first.

## Configure

This module has no config block and no config keys. It is the default coverage reader, so you need no entry. To name it, write this in your config file (`~/.railhand/config.yaml`):

```yaml
modules:
  coverage: [coverage-jacoco]
```

The path and the format of the report are not set in the config of the orchestrator. They come from the profile of the repository that the agent works on (the front matter of `profile.md`). Set these two keys there:

```yaml
coverageReport: build/reports/jacoco/test/jacocoTestReport.xml
coverageFormat: jacoco
```

See [Configuration reference](#configuration-reference) for more.

## Make changes

Code is in `src/`:

- `index.ts` (module provider, default export), `reader.ts` (`JacocoReader`, builds the model), `xml.ts` (a small tokenizer, no XML library)
- `test/reader.test.ts`, `test/module.test.ts` (provider contract), `test/helpers.ts` (report writers and the 20 MB generator)
- `test/fixtures/` (reports with their expected results)

Write the test first. Start the test name with its test case ID, see the root [AGENTS.md](../../../AGENTS.md). The rules for this package are in [AGENTS.md](AGENTS.md).

A typical change is a new report case. Put `<name>.xml` and `<name>.expected.json` into `test/fixtures/`. The fixture test picks up every such pair, so you need no new test code. Then change `src/reader.ts` until the test passes.

## Check and build

Run these from the repository root:

```bash
npm run typecheck -w @railhand/coverage-jacoco
npx eslint packages/modules/coverage-jacoco
npm test -w @railhand/coverage-jacoco
npm run build -w @railhand/coverage-jacoco
```

Run one test file:

```bash
node --test --conditions=source packages/modules/coverage-jacoco/test/<file>.test.ts
```

## Documentation

The user pages of this module are in `docs/`. Read them in this order.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the module does, its port and modes, where it fits and what you need |
| [docs/configuration.md](docs/configuration.md) | The module has no keys. The page shows `modules.coverage`, the profile keys of the report and the related gate limits |
| [docs/how-it-works.md](docs/how-it-works.md) | The main flow, how a report becomes the coverage model, the files and the limits and safety rules |
| [docs/troubleshooting.md](docs/troubleshooting.md) | What `railhand doctor` prints and the causes and fixes of common problems |

## Package facts

| Field | Value |
|---|---|
| Kind | Module (plugin). |
| Module ID | `coverage-jacoco` (adapter `jacoco`, port `CoverageReader`) |
| Modes | `local`, `github-actions`, `service` |
| Milestone | M1 |
| License | Apache 2.0 |
| Spec | [coverage-jacoco.md](../../../docs/spec/packages/coverage-jacoco.md) |

The reader does no math, reads no git diff and knows no thresholds. The engine does that. It has its own small XML tokenizer and no XML library.

## Configuration reference

This module has no config block and no config keys (`configKeys` is empty). It is selected with `modules.coverage`, whose default is `[coverage-jacoco]`.

```yaml
modules:
  coverage: [coverage-jacoco]
```

The path of the report comes from the repository profile, not from this module. The engine reads the keys `coverageReport` (the path in the checkout) and `coverageFormat` (`jacoco` for this module) from the front matter of `profile.md`. Without them, the coverage check is `NOT_VERIFIED`.

## Credentials

None. The reader opens one local file and calls no system.

## `doctor`

`railhand doctor` lists the module with its package hash and the `zod` version. `check()` always passes, because the reader needs no setup. It does not look at its `instance` argument and reads no file, so a wrong report path is not found by `doctor`.

## Limits per system

- The whole report is read into memory as text. A 20 MB report is read in under 5 seconds on a CI runner (TC-1504, the test checks the limit).
- The reader supports the JaCoCo XML format with `<report>`, `<group>`, `<package>`, `<class>`, `<method>`, `<sourcefile>`, `<line>` and `<counter>`. It does not read lcov, Cobertura or the JaCoCo CSV and HTML formats.
- Paths always use `/`, also on Windows, because they come from the report and not from the file system.

## Troubleshooting

- `The file is not a JaCoCo XML report: <path>`: the file has no `<report>` root, or the XML is broken (a tag that is not closed, for example). The message ends with the reason. Check that the path of the profile points to `jacoco.xml` and not to an lcov or HTML file.
- `Cannot read the coverage report <path>`: the file is missing or not readable. The build step that writes the report did not run, or it wrote to another folder.
- A method is missing in the model: JaCoCo gives no `line` attribute to methods without line information (abstract and synthetic methods). The reader skips them.

## Use the reader from code

```ts
import coverage from '@railhand/coverage-jacoco';

// `ctx` is the ModuleContext that the engine gives to a module.
const instance = await coverage.create({}, ctx);
const reader = instance.adapters[0]?.adapter; // CoverageReader with format "jacoco"
const model = await reader.read('build/reports/jacoco/test/jacocoTestReport.xml');
// { files: [{ path: 'com/example/Foo.kt', coveredLines: [5, 6], missedLines: [9], methods: [...] }] }
```

## Chosen details

The spec leaves these details open. Each one was chosen as the simplest solution that changes no contract, test or gate.

- **Dependency `zod`.** The architecture table lists no dependency for this module, but a `ModuleProvider` needs a `zod` schema for its config. The module has a strict empty schema, so `zod` is a peer dependency (same major version as `core-api`). No runtime dependency was added.
- **Method order.** Methods of one file are sorted by `firstLine`. This includes methods of inner classes and lambdas that JaCoCo puts in other `<class>` elements of the same source file. The `lastLine` of a method is the line before the next method that starts on a later line, or the last `<line>` of the file. A lambda, a local function or a method of an anonymous or local class does not end the range of the method around it. Two methods that start on the same line get the same `lastLine`.
- **Methods without a `LINE` counter** (or with an empty one) get `lineCoverage: 0`. A method without a `COMPLEXITY` counter has no `complexity` field (the `node-mini` fixture writes no complexity).
- **Lines.** A line with `ci > 0` is covered, also when some instructions are missed. A line with `ci = 0` and `mi = 0` is neither covered nor missed. Lines with `nr` below 1 are ignored.
- **Packages without a name** (the default package) give the path `<sourcefile name>` without a leading `/`.
- **Groups.** `<group>` elements (aggregate reports) are walked. A path that appears in two groups gives two entries, and the engine decides what to do with them. The engine finds the entry of a changed file by the longest path suffix match, and for equal paths it takes the first entry. So two files with the same package path in different Maven or Gradle modules (for example `com/example/Util.kt`) cannot be told apart, and the coverage of the first one is used for both.
- **Entities.** Only `&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;` and numeric character references are decoded. Any other entity, such as one that a `DOCTYPE` declares, stays as text. The `DOCTYPE` is skipped and nothing is loaded from a file or a URL.
- **Fixtures.** `test/fixtures/sample.xml` is written by hand with `expected.json` (reviewed by a person in the PR). `TC-1501` also compares every other `<name>.xml` in that folder with `<name>.expected.json`, so a new report needs only the report and its expected file. `maven-kotlin.xml` and `gradle-java.xml` come from the fixture repositories `fixtures/repos/kotlin-maven` and `fixtures/repos/java-gradle` (clean builds, the host name in `<sessioninfo>` replaced by `fixture-host`). Their expected files were written from the reader output and checked number by number against the `<line>` and `<counter>` elements with a second, independent calculation.
