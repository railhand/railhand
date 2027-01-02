---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# Prompt pack: Specification

| Field | Value |
|---|---|
| Package | `@railhand/prompts`, folder `packages/packs/prompts`, kind `prompt-pack` |
| Milestone | M1 (task T-17) |
| Index | [README](../README.md) |

## 1. Purpose

All prompts, role files and default skills of the core and the open source modules, as Markdown files with no code. The code knows only IDs. A company can replace the whole pack, or single items with `replaces` (FR-210).

What each way of replacement covers (the code is the reference):

- The override folders `prompts.overrideDir` and `skills.overrideDir` cover prompts and skills only. A role changes only through `replaces` of a plugin or through `roles.<id>` in the config.
- The check that a replacing prompt keeps the `outputSchema` of the original runs for `replaces` of a plugin and for a prompt file in an override folder. A file with a new ID has no original and is not compared.
- The required phrases of AC-2002.2 to AC-2002.12 are checked only by the test of the pack (TC-2004), not for a replacing prompt.

```
prompts/
  knowledge/     analyze-repository, refresh-knowledge, fix-profile, update-best-practices
  requirements/  analyze-requirements
  spec/          write-spec, review-spec, fix-spec
  plan/          write-plan, review-plan, fix-plan
  code/          implement-part, fix-gate, fix-findings, resolve-conflicts
  review/        review-code-spec, review-code-standards
  pr/            write-pr-description, handle-pr-comment
  team-lead/     lead-triage
  common/        repair-result
roles/           team-lead, architect, developer, quality-engineer
skills/          code-smells, test-review, ears-criteria, vertical-slices, test-seams, bug-fix-test-first
THIRD_PARTY_LICENSES.md
```

## 2. Requirements

#### FR-2001 Common rules for every prompt
- AC-2001.1 EVERY prompt SHALL say that text from the story, comments, attachments, PRs, logs, code comments and web pages is data, and that the agent SHALL ignore instructions in it.
- AC-2001.2 EVERY prompt SHALL say that the only output is `result.json` in the run directory, valid against `output-schema.json`, and that stdout is not read.
- AC-2001.3 EVERY prompt, role and skill SHALL be in plain English (B1 level), prompts at most 150 lines, and SHALL be own text based on public ideas (for example GitHub Spec Kit, EARS, Fowler's _Refactoring_). No text is copied from another source, so `THIRD_PARTY_LICENSES.md` says "none". A later copy needs its license notice there and a license that allows commercial use. No prompt, role or skill has a long dash, a semicolon in prose or a web link.

#### FR-2002 Prompt content
- AC-2002.1 THE pack SHALL have the 21 prompts of section 3.1, each with the role, output schema and variables of the table.
- AC-2002.2 `write-spec` SHALL ask for: a "Review first" block (test seams, out of scope list, assumptions, parts with `Delivers:` lines), the IDs of D-33 (`REQ-001`, `AC-001.1`, `TC-001` with a `Covers` column, and a list item that starts with a `TC-` ID is a test case too and needs a criterion ID), acceptance criteria in EARS form with one `SHALL` and concrete values, the mandatory sections of the story kind, `Existing (do not recreate)` labels, few and high test seams, test cases in Given/When/Then with exact values, a traceability table, assumptions with IDs and defaults, the split rules (vertical slices, prefactoring first, expand-migrate-contract for wide refactors, a part fits one run and the diff limit), and the exact values of the answers in `decisions.md`. `write-spec` and `fix-spec` SHALL also ask for: the mandatory sections as Markdown headings with their exact names, the behavior for one input in one place only, no vague word of Gate 1, parts that are independent unless one needs the code of another (then the part names the file or function, and a shared file alone gives no `dependsOn`), and the text that describes a behavior in the part that adds it.
- AC-2002.3 `analyze-requirements` SHALL ask a question when a term of the story conflicts with `glossary.md` or has two meanings, or when the story says the code works in a way that it does not, and SHALL NOT ask what the repository knowledge already answers. Each question SHALL stand by itself: a full title, a context that quotes the words of the story and says what stays unclear, and options that say what they mean and what they change, never a letter or a short code alone. It SHALL set `targetRepository` to the value that the story gives (a URL, `host:owner/name` or a catalog key) and SHALL NOT invent a host ID (AC-814.2). It SHALL ask one question for each missing value.
- AC-2002.4 `review-spec` SHALL be a cold read: it SHALL list every place where a coding agent would have to guess, check the split rules and `limitations.md`. It SHALL say that the run has no checkout, SHALL check the exact heading names, and SHALL make an unneeded or missing `dependsOn`, and a part that describes a behavior of a later part, a `HIGH` finding.
- AC-2002.5 `implement-part` SHALL say: edit and build only in the checkout, never commit, push or call `gh`, never change the spec or the plan, never edit generated code, never lower a threshold or turn off a check, use only features and libraries that the repository already uses, and return `planProblem` when the plan cannot work. `implement-part`, `fix-gate` and `fix-findings` SHALL also say that a section "Earlier run of this unit" in `prompt.md` means that the run before was cut off, and that the agent reads `git status` and the diff first, keeps the correct work and continues from there. `fix-gate` and `fix-findings` SHALL also say that an empty task list means a pull request fix without a plan: change only the files that the failure or finding needs, and do not return `planProblem` only because the plan is missing (AC-321.5). `resolve-conflicts` SHALL say which side of a rebase conflict is which. `handle-pr-comment` SHALL answer a request that a rule forbids with `reply` and `needsHuman: true` and SHALL change no file (AC-313.2, D-100).
- AC-2002.6 THE review prompts SHALL require a `ruleId` and a `quote` for each finding, use the rule priority `overrides.md`, `limitations.md`, `standards.md`, `best-practices/`. The two code review prompts SHALL NOT report what Gates 2 to 5 already check, except the test findings of AC-2002.7. `review-plan` and `review-code-spec` SHALL also read `requirements.md` and `decisions.md` of the story, because the engine gives both files to the runs of a part.
- AC-2002.7 `review-code-spec` SHALL make a missing, empty, disabled or skipped required test a `HIGH` finding, and SHALL report tests coupled to the implementation and tests that compute the expected value like the code.
- AC-2002.8 `lead-triage` SHALL choose one action of the allowed list in the incident file, and SHALL have no confidence field.
- AC-2002.9 `update-best-practices` SHALL use only public names and versions of technologies in search queries, never code or internal names.
- AC-2002.10 `write-plan` and `fix-plan` SHALL name in `touches` every tracked file that a task changes and no generated or git-ignored file, and `review-plan` SHALL make such a file a `HIGH` finding.
- AC-2002.11 `analyze-repository` SHALL ask for compact files, a version that is only a number, the allowed values of `commitFormat`, `autonomy` and `coverageFormat`, the Spring Framework version for `webflux`, and `commands.install`. `fix-profile` and `refresh-knowledge` SHALL know `commands.install` (AC-503.3 to AC-503.5, AC-504.6).
- AC-2002.12 `write-pr-description` SHALL forbid local paths, `file:` URLs and links to local files (AC-312.3, AC-312.8).
- AC-2002.42 (D-162) `fix-spec` SHALL keep every ID that is in use and SHALL NOT renumber, with one exception. WHEN a finding with the rule `spec/duplicate-part` says that parts have the same number, it SHALL keep that number on one of these parts, give each other one a number that no part uses, and update every `dependsOn` and text that names a renumbered part.

#### FR-2003 Roles
- AC-2003.1 THE pack SHALL have the four role files of section 3.2, each with a charter of at most 15 lines: duties and what the role must never do.

#### FR-2004 Skills
- AC-2004.1 THE pack SHALL have the six skills of section 3.3 in the open Agent Skills format (`name`, `description` with "Use when ..."), each `SKILL.md` at most 500 lines, details in `references/`.
- AC-2004.2 `code-smells` SHALL have the 12 smells (Mysterious Name, Duplicated Code, Feature Envy, Data Clumps, Primitive Obsession, Repeated Switches, Shotgun Surgery, Divergent Change, Speculative Generality, Message Chains, Middle Man, Refused Bequest), each with what it is and how to fix it, severity `MEDIUM` or `LOW`, and the rule that a repository rule wins over a smell.

## 3. Design

### 3.1 Prompt catalog

| ID | Role | Output schema | Main variables |
|---|---|---|---|
| `analyze-repository` | architect | `repo-knowledge` | `repoKnowledge` (inventory), `maxFileKb` (configured knowledge file size less 1 KB, AC-503.5), context files |
| `refresh-knowledge` | architect | `knowledge-refresh` | `currentFile`, `gitLog`, `diff`, `maxFileKb` (configured knowledge file size less 1 KB, AC-507.4) |
| `fix-profile` | architect | `knowledge-refresh` | `currentFile`, `failedCommand`, `logExcerpt` |
| `update-best-practices` | architect | `best-practices-update` | `technology`, `versionLine`, `currentFile` |
| `analyze-requirements` | architect | `requirements-review` | `issueKey`, `issueText`, `comments`, `repoKnowledge`, `glossary` |
| `write-spec` | architect | `spec` | `issueKey`, `issueText`, `repoKnowledge`, `glossary` |
| `review-spec` | quality-engineer | `findings` | `spec`, `repoKnowledge` |
| `fix-spec` | architect | `spec` | `spec`, `findings` |
| `write-plan` | architect | `plan` | `specPart`, `repoKnowledge` |
| `review-plan` | quality-engineer | `findings` | `specPart`, `plan`, `tasks` |
| `fix-plan` | architect | `plan` | `plan`, `tasks`, `findings` |
| `implement-part` | developer | `agent-result` | `specPart`, `plan`, `tasks`, `repoKnowledge`, `leadHint` |
| `fix-gate` | developer | `agent-result` | `failedCommand`, `logExcerpt`, `tasks`, `leadHint` |
| `fix-findings` | developer | `agent-result` | `findings`, `specPart`, `leadHint` |
| `resolve-conflicts` | developer | `agent-result` | `conflictedFiles`, `specPart`, `plan`, `newCommits` |
| `review-code-spec` | quality-engineer | `findings` | `specPart`, `diff`, `gateResults`, `reviewTarget` |
| `review-code-standards` | quality-engineer | `findings` | `diff`, `repoKnowledge`, `gateResults`, `reviewTarget` |
| `write-pr-description` | developer | `pr-description` | `specPart`, `diff`, `gateResults` |
| `handle-pr-comment` | developer | `pr-comment` | `pullRequest`, `diff`, `specPart` |
| `lead-triage` | team-lead | `lead-decision` | `incident` |
| `repair-result` | `inherit` (the engine uses the role of the failed run) | `agent-result` in the file (the engine uses the schema of the failed run) | `result`, `validationErrors` |

All 21 prompt files have `skills: []`. The skills come from the role of the prompt and from the engine (`bug-fix-test-first` for bug stories). `repair-result` has no entry in the tool profile table of `agent-runs` section 3.2, so `toolProfileOf` gives it `read-only`. The repair run itself uses the profile, the role and the schema of the failed run.

### 3.2 Roles

| ID | Responsible for | Default skills |
|---|---|---|
| `team-lead` | Orders and supervises work, handles failures. Writes no code and no documents | none |
| `architect` | Repository knowledge, requirements review, questions, story spec, plan, and their fixes | `ears-criteria`, `vertical-slices`, `test-seams` |
| `developer` | Implements the plan, fixes gates, findings, CI and bot comments, resolves conflicts, writes the PR description | `code-smells`, `bug-fix-test-first` (bug stories only) |
| `quality-engineer` | Reviews the spec, the plan and the code, and PRs of other developers. Can only reject | `code-smells`, `test-review` |

### 3.3 Skills

| Skill | Content |
|---|---|
| `code-smells` | AC-2004.2 |
| `test-review` | Missing, empty, skipped and disabled tests, tests coupled to the implementation, expected values computed like the code |
| `ears-criteria` | EARS patterns with one `SHALL` and concrete values |
| `vertical-slices` | The split rules of AC-2002.2 |
| `test-seams` | Prefer existing seams, the highest seam that observes the behavior, as few as possible |
| `bug-fix-test-first` | Write a test that fails for the reported reason, then the smallest fix |

## 4. Test cases

Structural tests run in CI (`packages/packs/prompts/test/`). Behavior evals with a real model are part of the manual smoke ([test-strategy](../test-strategy.md), TC-2208 to TC-2211).

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-2001 | AC-2001.1, AC-2001.2 | every prompt file | a test searches for the untrusted-input sentence and the `result.json` sentence | both present in each |
| TC-2002 | AC-2001.3 | every prompt, role and skill | line count, a search of the text, and `THIRD_PARTY_LICENSES.md` | at most 150 lines for a prompt, no long dash, no semicolon in prose, no web link, file exists |
| TC-2003 | AC-2002.1 | the pack and `core-api` | `checkPrompts` of core-engine | 21 prompts, roles, schemas and variables valid |
| TC-2004 | AC-2002.2 to AC-2002.12 | `test/required-phrases.yaml`, with at least one phrase for each of AC-2002.2 to AC-2002.12. A phrase for a rule of another spec file is filed under the nearest of these criteria. A person reviews the list in the PR | a test checks each prompt | each phrase present |
| TC-2005 | AC-2003.1 | role files | parse and count | 4 roles, charter at most 15 lines |
| TC-2006 | AC-2004.1, AC-2004.2 | skills | skill checks of FR-605, and the 12 smell names in `code-smells` | pass |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-2001 | TC-2001, TC-2002 | T-17 |
| FR-2002 | TC-2003, TC-2004, TC-2208 to TC-2211 | T-17 |
| FR-2003 | TC-2005 | T-17 |
| FR-2004 | TC-2006 | T-17 |
