---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# Best-practices pack: Specification

| Field | Value |
|---|---|
| Package | `@railhand/best-practices`, folder `packages/packs/best-practices`, kind `best-practices-pack` |
| Milestone | M1 (task T-18) |
| Index | [README](../README.md) |

## 1. Purpose

General rules for one technology and version line, used when the repository has no rule of its own. A rule of the repository always wins. The content comes only from public sources.

```
best-practices/
  <technology>/
    index.md      versionModel, lines, latest checked release, date of the last check
    common.md     rules true for all current version lines
    <line>.md     rules of one version line: new features, deprecated and removed APIs, changed defaults, migration notes
    history/      older files of this technology (not read, not created yet)
```

## 2. Requirements

#### FR-2101 Technologies and version lines
- AC-2101.1 THE pack SHALL have folders for `kotlin`, `java`, `spring-boot`, `grpc`, `webflux`, `python`, `javascript`, `typescript` (D-06), `junit` (lines 5 and 6, added on the decision of the owner of 2026-11-22, because many repositories still use JUnit 5 and new code uses the latest line) and `android`, `angular`, `gradle`, `ktor`, `maven`, `micronaut`, `nodejs`, `quarkus`, `react` and `vue` (added on a later decision of the owner, D-06).
- AC-2101.2 EACH `index.md` SHALL have front matter `technology`, `versionModel` (`minor` for Kotlin, Spring Boot, gRPC, WebFlux, Python, TypeScript, `major` for Java, JUnit, JavaScript as ECMAScript editions, Android as the target SDK API level, Angular, Gradle, Ktor, Maven, Micronaut, Node.js, Quarkus, React and Vue), `lines[]`, `latest`, `checked`.
- AC-2101.3 THE pack SHALL keep the latest version line that has a file and each line used by the two JVM fixture repositories, and SHALL keep older files in `<technology>/history/`.
- AC-2101.4 THE prompts `analyze-repository` and `refresh-knowledge` SHALL name a technology like its folder in the pack and SHALL ask for a version that is only a number. `analyze-repository` SHALL order the list by importance, because only the first `bestPractices.maxTechnologies` entries get best practices (TC-2105, and the phrases of TC-2004).

#### FR-2102 File content
- AC-2102.1 EACH file SHALL follow the knowledge file rules (FR-505): front matter with `updated`, rule IDs (`BP-<TECH>-NNN` in `common.md`, `BP-<TECH>-<LINE>-NNN` in a line file), each rule in full with a short good and bad example, no external links, at most 20 KB, and a `## Change log`. The check requires only the `## Change log` section, not `## Rules`, and it does not read the key `line:` of a line file.
- AC-2102.2 THE pack SHALL declare `coreApi: 1` in its manifest and SHALL have no code.
- AC-2102.3 THE first version of every file SHALL be created by the implementing agent from public official docs and reviewed by a person in the PR (human gate of T-18).
- AC-2102.4 THE files SHALL stay compact, because they go into prompts: `common.md` at most about 12 KB and a line file at most about 8 KB (the hard limit of AC-2102.1 stays 20 KB). The prompt `update-best-practices` SHALL ask for this, and never to reuse the ID of a removed rule or to change the topic of a rule ID (checked by the phrases of TC-2004).

## 3. Design

Each rule block:

```markdown
### BP-KOTLIN-002 Use val by default
Declare local variables and properties with `val`. Use `var` only when the value must change.
Good: `val total = items.sumOf { it.price }`
Bad: `var total = 0; items.forEach { total += it.price }`
```

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-2101 | AC-2101.1, AC-2101.2 | the pack | a structure test | 19 folders, each `index.md` valid |
| TC-2102 | AC-2101.3 | `index.md` lines and the fixture profiles | test | the fixture lines exist |
| TC-2103 | AC-2102.1, AC-2102.2 | every file | `checkKnowledgeFile` of core-engine and the manifest schema | no finding |
| TC-2104 | AC-2102.3 | the PR of T-18 | person review (`manual`) | approved by a person |
| TC-2105 | AC-2101.4 | the folders of the pack and the prompts `analyze-repository` and `refresh-knowledge` | a repository test | each prompt names every technology folder |
| TC-540 | AC-2102.1 | a pack file over 20 KB and `knowledge.maxFileKb` set to 40 | `best-practices update` | it is not saved with the message `The file has <n> bytes, the limit is 20480 bytes`, and no file is written |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-2101 | TC-2101 (T-18), TC-2102 (T-20, after the fixtures exist), TC-2105 (T-18, `scripts/test`) | T-18, T-20 |
| FR-2102 | TC-540 (T-80), TC-2103, TC-2104 | T-18, T-80 |
