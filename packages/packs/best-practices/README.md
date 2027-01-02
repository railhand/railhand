# @railhand/best-practices

General best-practices rules for 19 technologies as Markdown files, used when a repository has no rule of its own.

## Why this package exists

An AI agent writes better code when it knows the common good practices of the language and the framework version of a repository. Many repositories have no written rules, so `railhand` needs a default set. This pack is that set, written as plain Markdown files with no code. Teams that want other rules can add their own rules on top of it. It is a separate package so that the rules can change without a change of the program.

## What it does

- Gives rules for Kotlin, Java, Spring Boot, gRPC, WebFlux, Python, JavaScript, TypeScript, JUnit, Android, Angular, Gradle, Ktor, Maven, Micronaut, Node.js, Quarkus, React and Vue (about 900 rules).
- Keeps the rules per version line of a technology, for example Kotlin 2.5 or Java 25, and a `common.md` for rules that are true for all lines.
- Gives each rule an ID, a short text, one good example and one bad example.
- Is read by the module `best-practices-library`. A rule of the repository always wins over a rule of this pack.
- Needs a review by a person before the rules are trusted (see [Status](#status)).

## Install

The pack is part of the `railhand` distribution. [`@railhand/cli`](../../cli/README.md) lists it in `dependencies`, so a normal install of `railhand` has it. Nothing else is needed.

To use your own rules, set `bestPracticesLibrary.overrideDir` (your rules replace rules of this pack by rule ID) or, in local mode, `bestPracticesLibrary.dir`. See [Configure](#configure). The rewrite after the first release removed or replaced many rule IDs. An override of a removed ID has no effect, so compare your override files with the pack after an update. A company can use its own pack instead: add it with `railhand plugin add` and name it in `bestPracticesLibrary.pack`, see [Make a best practices pack](../../core-engine/docs/guide/write-a-custom-module.md#make-a-best-practices-pack). This pack is on the npm registry, and the first release is `0.1.0`.

To work on this repository you need Node.js 24.12 or newer and npm 11.10 or newer:

```bash
export PATH=/opt/homebrew/bin:$PATH   # only when your default Node.js is older than 24.12
npm ci --ignore-scripts
```

## Configure

The pack has no config block of its own. The module `best-practices-library` reads it. This is the default and needs no change:

```yaml
modules:
  bestPractices: library
bestPracticesLibrary:
  pack: "@railhand/best-practices"
```

The keys `dir` and `overrideDir` are described in the README of [best-practices-library](../../modules/best-practices-library/README.md). A short summary is in [Configuration](#configuration) below.

## Make changes

Layout of `packages/packs/best-practices`:

- `<technology>/index.md` lists the version lines and the latest checked version
- `<technology>/common.md` has the rules for all lines
- `<technology>/<line>.md` has the rules of one version line, for example `kotlin/2.5.md`
- `<technology>/history/` is for older line files. It does not exist yet
- `test/` structure tests, provider tests, `test/helpers.ts` and `test/fixture-lines.test.ts`
- `src/index.ts` is empty on purpose, because the pack has no code

The technologies are `kotlin`, `java`, `spring-boot`, `grpc`, `webflux`, `python`, `javascript`, `typescript`, `junit`, `android`, `angular`, `gradle`, `ktor`, `maven`, `micronaut`, `nodejs`, `quarkus`, `react` and `vue`. Read the rules in [AGENTS.md](AGENTS.md) before you start. Write the rules in your own words and do not add a link. A person must review each content change, see [Review steps](#review-steps).

To add a rule or a version line:

1. Add a rule at the end of the file with the next free number. Never reuse the number of a removed rule, and never change the topic of a rule ID.
2. For a new version line: add `<line>.md`, add the line to `lines` of `index.md` (oldest first), and set `latest` and `checked`. Move a file that is no longer needed to `history/` and remove its line from `lines`.
3. Set `updated` in the front matter and add a line to `## Change log`. The core merges again when `updated` is newer.
4. Keep the files compact: `common.md` at most about 12 KB and a line file at most about 8 KB.
5. Run the tests. They check the structure, the IDs, the front matter, the size, links and secrets.

For a new technology, add its folder to `files` in `package.json` and to `TECHNOLOGIES` in `test/helpers.ts` first. The test then fails until the folder is complete. A TC-2101 test compares every folder that has an `index.md` with the list `TECHNOLOGIES`, so the tests fail for a folder that is not in the list. Keep the list and the folders equal. Also add the name to the prompts `analyze-repository` and `refresh-knowledge` of the [prompt pack](../prompts/README.md), because the engine adds rules only when the name in `profile.md` is the folder name. The test TC-2105 checks this.

## Check and build

```bash
npm run typecheck -w @railhand/best-practices
npx eslint packages/packs/best-practices
npm test -w @railhand/best-practices
npm run build -w @railhand/best-practices
```

Run one test file:

```bash
node --test --conditions=source packages/packs/best-practices/test/structure.test.ts
```

## Documentation

The pages in `docs/` explain the pack for a person who wants to add or change rules.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the pack is, its technologies and how the rules reach an agent |
| [docs/file-format.md](docs/file-format.md) | The exact format of `index.md` and of a rule file, and what the checks reject |
| [docs/add-a-technology.md](docs/add-a-technology.md) | Add a technology or a version line, check it and get it reviewed |

## Package facts

| Field | Value |
|---|---|
| Kind | Content pack (no code), manifest kind `best-practices-pack`. |
| Milestone | M1 |
| License | Apache 2.0 |
| Spec | [best-practices-pack.md](../../../docs/spec/packages/best-practices-pack.md) |

## Status

The content is written by agents from public official documentation and then fact checked by agents. A person must review it before the rules are trusted (manual step, test case TC-2104). The owner accepted the first version of 9 technologies on 2026-11-28. The content of 2027-01-02 (10 new technologies and a rewrite of the other 9) has no review by a person yet. See "Review steps" below.

The pack holds general rules for one technology and one version line. They are used when a repository has no rule of its own. A rule of the repository always wins. The module `best-practices-library` reads the files, and the core merges `common.md` and the file of the version line into `best-practices/<technology>.md` of a repository (FR-509).

## Content

| Folder | Version model | Lines | Latest checked |
|---|---|---|---|
| `kotlin` | minor | 2.3, 2.4, 2.5 | 2.5.0 |
| `java` | major | 17, 21, 25 | 25 (LTS, the latest line with a file) |
| `spring-boot` | minor | 3.5, 4.0, 4.1, 4.2 | 4.2.1 |
| `grpc` | minor | 1.85, 1.86 | 1.86.0 |
| `webflux` | minor | 6.2, 7.0, 7.1 (Spring Framework) | 7.1.1 |
| `python` | minor | 3.11, 3.12, 3.13, 3.14, 3.15 | 3.15.3 |
| `javascript` | major | 2024, 2025, 2026 (ECMAScript editions) | 2026 |
| `typescript` | minor | 5.9, 6.0, 7.0, 7.1 | 7.1.2 |
| `junit` | major | 5, 6 | 6.1.3 (use the line of the repository, the latest line for new code) |
| `android` | major | 36, 37 (`targetSdk` API level) | 37.2 |
| `angular` | major | 21, 22 | 22.3.4 |
| `gradle` | major | 8, 9 | 9.9.4 |
| `ktor` | major | 3 | 3.6.3 |
| `maven` | major | 3 | 3.10.3 |
| `micronaut` | major | 4, 5 (Micronaut platform) | 5.2.11 |
| `nodejs` | major | 22, 24, 26 | 26.15.1 |
| `quarkus` | major | 3, 4 (Quarkus platform) | 4.0.2.1 |
| `react` | major | 18, 19 | 19.3.1 |
| `vue` | major | 3 | 3.5.48 |

About 900 rules. Each folder has `index.md`, `common.md` and one file for each line. The folder `history/` is for older files and does not exist yet, because no line has been moved there.

## Configuration

The pack has no config block. It is read by `best-practices-library` (key `bestPracticesLibrary.pack`, default `@railhand/best-practices`). To use another pack or a local folder, set `bestPracticesLibrary.pack`, `dir` or `overrideDir` as described in the README of that module.

## Credentials

None.

## `doctor`

`railhand doctor` runs the check of `best-practices-library`. It fails when this package cannot be resolved with `import.meta.resolve("@railhand/best-practices/package.json")`. The package keeps the export `./package.json` for this reason.

## Limits per system

- A pack file has at most 20 KB (AC-2102.1). This is the hard limit. To keep the prompts small, keep `common.md` at most about 12 KB and a line file at most about 8 KB. The merged file of a repository may have twice `knowledge.maxFileKb` (AC-505.2). The prompt `update-best-practices` also says 20 KB, and `railhand best-practices update` checks that limit.
- No `http://` or `https://` link in a file. Describe a source in words.
- The key `line:` in the front matter of a line file is not checked by any test or check. The check requires the section `## Change log` and does not require `## Rules`.
- The technology folders are directly in the package root. Only `<technology>/<file>.md` is read. The folder `history` is ignored.
- Rule IDs are `BP-<TECH>-NNN` in `common.md` and `BP-<TECH>-<LINE>-NNN` in a line file. `<TECH>` is the folder name in capital letters without a dash (`SPRINGBOOT`). IDs are unique in the whole pack. An ID is never used again and never gets another topic, because a team replaces a rule by its ID.
- A rule starts with `### <ID> <title>`, has a short text and one `Good:` and one `Bad:` line.

## Troubleshooting

- `kotlin/2.6.md is missing` notification: the repository uses a line that has no file. The core uses the newest older line. Add the file with `railhand best-practices update kotlin --version 2.6`, or write it by hand and add the line to `lines` of `index.md`. The core reads only a line that is in `lines` and has its file.
- `railhand best-practices update` fails with `best-practices source is read only` (exit code 2) when `bestPracticesLibrary.dir` is not set, because the installed pack is read only. Set `bestPracticesLibrary.dir` to a folder that you can write to, then run the command again.
- A test names a rule ID: fix the ID, a heading or a missing `Good:` or `Bad:` line in that file.
- `checkKnowledgeFile` finds a link or a missing `## Change log`: remove the link or add the section.

## Minimal example

```markdown
---
technology: kotlin
updated: "2027-01-02"
---
# Kotlin: common rules

## Rules

### BP-KOTLIN-002 Avoid the not-null assertion and unsafe casts
`!!` and `as T` fail at runtime when the value is null or has another type. Use `?:`, `requireNotNull` with a message, `as?` or a better type. Where `!!` is needed, say why in a comment.
Good: `val name = user.name ?: return Result.NotFound`
Bad: `val name = user.name!!`

## Change log

- 2027-01-02: first version.
```

## Review steps

This is the manual test TC-2104. A person with knowledge of the technology does this in the pull request. The result is a written approval in the pull request.

1. Open `index.md` of each technology. Compare `lines`, `latest` and `checked` with the official release page of the technology. Change the values when they are wrong.
2. Read each rule against the official documentation. Check version facts (what is new, deprecated, removed or changed in a default), option names, class names and property names. The most risky files are the ones for the newest lines, for example `kotlin/2.5.md`, `spring-boot/4.2.md`, `webflux/7.1.md`, `python/3.15.md`, `typescript/7.1.md`, `android/37.md`, `angular/22.md` and `quarkus/4.md`. The folders added on 2027-01-02 have no earlier review at all. The agents could read some sources only in part.
3. Check that each rule is correct, useful and not a matter of taste. Remove a rule that you would not enforce in a review.
4. Check that no text is copied from a book, a blog or the documentation. Each rule must be written in your own words.
5. Check the English: plain words, no long dash, no semicolon in prose, no link.
6. Run the tests (`npm test -w @railhand/best-practices`) and add a `## Change log` line for each change.
7. Approve the pull request only when all steps are done.

## Chosen details

- **Rule ID part for Spring Boot.** The folder is `spring-boot` and the ID part is `SPRINGBOOT`, because the check of the core accepts letters and digits in the parts.
- **`webflux` lines.** WebFlux is a part of Spring Framework, so its lines are `6.2`, `7.0` and `7.1` of Spring Framework. The index tells how to map a Spring Boot version to a line.
- **`java` lines.** Only the LTS versions 17, 21 and 25 have files. `17.md` is also used for 18 to 20, `21.md` for 22 to 24, and `25.md` for 26 and 27, through the fallback of the core. `25.md` also covers APIs that became final in Java 22 to 24. `latest` is `25`, because AC-2101.3 needs a file for the latest line (test `TC-2101 ... keeps the latest version line`, for all technologies). Decision of Kiryl (OD-02, closed): there is no `27.md`, and AC-2101.3 says "latest line that has a file". A new LTS file (`29.md`) is added when Java 29 is out.
- **`javascript` lines.** The line is the ECMAScript edition year (`2024` to `2026`), as `versionModel: major` takes the first number of a version.
- **`android` lines.** The line is the `targetSdk` API level (`36`, `37`). A repository with level 35 or lower gets only `common.md`.
- **`micronaut` and `quarkus` lines.** The line is the major version of the platform, not of one module.
- **One line only.** `ktor`, `maven` and `vue` have only the line `3`. There is no stable Ktor 4 or Maven 4, and Vue 2 reached end of life. An older major gets only `common.md`, which is written for the line `3`.
- **`grpc` lines.** The lines are the minor releases of gRPC Java (`1.85`, `1.86`). The rules for contracts and operations of all lines are in `common.md`.
- **One line file for each repository.** A repository gets `common.md` and one line file. So a rule for two or more lines, such as `spring-boot` 4.0 to 4.2, is repeated in each of their files with its own ID. Change all copies together.
- **Size.** `common.md` and the newest line file together are about 13 KB to 19 KB. Many `common.md` files are close to 12 KB, so a new rule there needs room from another rule first.
- **Both examples.** The test requires a `Good:` and a `Bad:` line in every rule, as AC-2102.1 asks for a short good and bad example.
- **Fixture lines (TC-2102).** `test/fixture-lines.test.ts` reads `fixtures/technologies.json` (Kotlin 2.4.21, Spring Boot 4.1.2 and Java 21) and checks that each version has its own line in the index, with its file and `common.md`. It also checks that the file matches `pom.xml` and `build.gradle.kts` of the fixtures. When a line is retired, change the fixtures too.
- **Development dependencies.** The tests use `core-engine` (checks), `core-api` (manifest schema), `core-testkit` and `best-practices-library` (provider test) as dev dependencies. The package has no runtime dependency and no code. `src/index.ts` is an empty export on purpose. It stays so that the package builds and type checks like the others, and no test or manifest depends on its content.
- **Secret scan.** `gitleaks` is not needed. The test uses a small list of patterns. The core runs the real `gitleaks dir` scan when it saves a merged file.
