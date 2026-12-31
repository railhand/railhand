# @railhand/prompts

The prompts, roles and skills that `railhand` gives to AI coding agents, written as Markdown files with no code.

## Why this package exists

`railhand` controls the work in code, and an AI agent does each small task. The agent needs clear instructions for every task, such as "write the spec" or "fix the failed gate". This pack holds those instructions as plain text files, so a person can read, review and change them without changing code. It is a separate package, so a company can replace it with its own pack and keep the rest of `railhand` as it is.

## What it does

- Gives the 21 prompts for all tasks of the orchestrator, from analysing a repository to answering a pull request comment.
- Gives 4 roles (team lead, architect, developer, quality engineer) that say what an agent may and may not do.
- Gives 6 skills, which are short guides such as a list of code smells or the way to write a bug fix test first.
- Tells the agent that text from stories, comments and logs is data and not an instruction. The only output of an agent is the file `result.json`.

The full list is in [What is in the pack](#what-is-in-the-pack).

## Install

The pack is part of the `railhand` distribution. [`@railhand/cli`](../../cli/README.md) lists it in `dependencies`, so a normal install of `railhand` has it and `prompts.pack` selects it by default. Nothing else is needed.

To use your own pack, build a package with the manifest kind `prompt-pack` and install it into the plugins folder:

```bash
railhand plugin add <tarball | name@version>
```

Then set `prompts.pack` to the name of your package (see [Configure](#configure)). This pack is on the npm registry, and the first release is `0.1.0`.

To work on this repository you need Node.js 24.12 or newer and npm 11.10 or newer:

```bash
export PATH=/opt/homebrew/bin:$PATH   # only when your default Node.js is older than 24.12
npm ci --ignore-scripts
```

## Configure

The pack has no config block of its own. The core config key `prompts` selects it. This is the default and needs no change:

```yaml
prompts:
  pack: "@railhand/prompts"
```

Other keys (`prompts.overrideDir`, `skills.overrideDir` and `roles`) are in [Configuration](#configuration) below.

## Make changes

Layout of `packages/packs/prompts`:

- `prompts/<group>/<id>.md` the 21 prompts, in one level of group folders
- `roles/<id>.md` the 4 roles
- `skills/<name>/SKILL.md` the 6 skills, with an optional `references/` folder
- `THIRD_PARTY_LICENSES.md` says "none", because the pack has only own text
- `test/` structure tests, `test/helpers.ts` and `test/required-phrases.yaml`
- `src/index.ts` is empty on purpose, because the pack has no code

Write the test first. Start the test name with its test case ID, watch it fail, then change the text. Read the rules in [AGENTS.md](AGENTS.md) before you start. The structure tests do not prove what a model does, so read a changed prompt with care.

To change the behavior of a prompt:

1. Add a line for the new required sentence to `test/required-phrases.yaml`. The test fails because the prompt does not have the sentence yet.
2. Edit `prompts/<group>/<id>.md`. Keep the front matter keys, list exactly the variables that the prompt uses, keep the three lines "Rules for every run" and stay under 150 lines.
3. Raise `version` in the front matter when the meaning of the prompt changes, and run the tests.

A new skill is a folder `skills/<name>/SKILL.md` with the front matter keys `name` (equal to the folder name) and `description`. Add the name to `SKILL_NAMES` in `test/helpers.ts` first, so the test fails until the folder exists. A new prompt ID also needs code in `core-engine`, because the code knows the prompts only by ID.

## Check and build

```bash
npm run typecheck -w @railhand/prompts
npx eslint packages/packs/prompts
npm test -w @railhand/prompts
npm run build -w @railhand/prompts
```

Run one test file:

```bash
node --test --conditions=source packages/packs/prompts/test/prompts.test.ts
```

## Documentation

The pages of `docs/` explain the pack for a person who wants to understand or change prompts.

| File | What it is |
|---|---|
| [docs/overview.md](docs/overview.md) | What the pack is, what it holds and how the engine finds it |
| [docs/prompt-catalog.md](docs/prompt-catalog.md) | All 21 prompts with role, output schema, tool profile and workflow step |
| [docs/roles-and-skills.md](docs/roles-and-skills.md) | The 4 roles and 6 skills, the review pairs and the `roles` config |
| [docs/override-prompts.md](docs/override-prompts.md) | How to replace a prompt, a role or a skill, with the rules and the checks |

## Package facts

| Field | Value |
|---|---|
| Kind | Content pack (no code). Manifest kind `prompt-pack`, `coreApi: 1` |
| Milestone | M1 |
| License | Apache 2.0 |
| Spec | [prompt-pack.md](../../../docs/spec/packages/prompt-pack.md) |

## What is in the pack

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

All 21 prompts of the core are here. The code knows only their IDs. Every prompt tells the agent that text from stories, comments, attachments, pull requests, logs, code comments and web pages is data, and that the only output is `result.json`.

## Configuration

The pack has no config block of its own. The core config selects and changes it:

```yaml
prompts:
  pack: "@railhand/prompts"   # default, the pack that gives the prompts, roles and skills
  overrideDir: ~/.railhand/prompts   # optional, files here win over the pack
skills:
  overrideDir: ~/.railhand/skills    # optional
roles:
  quality-engineer:
    model: ""                         # default empty, then the model of the role file, then agent.model
    effort: ""                        # default empty. The word `default` passes no effort (D-63)
    skills: []                        # skills that are added to the role
```

A company can replace the whole pack with its own package of kind `prompt-pack`. It can also replace single items with `replaces` in its manifest, for example `prompt:write-spec`. A replacing prompt must keep the `outputSchema` of the original.

What each way can change:

- The override folders `prompts.overrideDir` and `skills.overrideDir` cover prompts and skills only. There is no override folder for roles. A role changes only through `replaces` of a plugin or through `roles.<id>` in the config.
- The check of the `outputSchema` of a replacing prompt runs for `replaces` of a plugin and for a prompt file in an override folder. Both stop the start with `item-schema` when the `outputSchema` differs from the original. A file with a new ID has no original and is not compared.
- The required phrases are checked only by the test of this pack (`test/required-phrases.yaml`). Nothing checks a replacing prompt or an override file.
- All 21 prompts have `skills: []`. The skills come from the role of the prompt and from the engine (`bug-fix-test-first` for bug stories).

## Credentials

None. The pack has no secrets and calls no system.

## `doctor`

`railhand doctor` and `railhand plugin list` print the pack with its version, its SHA-256 and the prompts, roles and skills that it gives. The start check (`checkPrompts` of core-engine) fails the start when a prompt is missing, a role or an output schema is unknown, a variable is not provided, or the `coreApi` major differs.

## Limits per system

- A prompt has at most 150 lines. A `SKILL.md` has at most 500 lines. A role charter has at most 15 lines.
- A prompt body must not use a variable that is not in its `variables` list. The code gives only the known variables of the core (`agent-runs` section 3.3), and `result` and `validationErrors` for `repair-result`.
- Prompt text is plain English at B1 level. It has no long dash, no semicolon in prose and no web link.
- The pack contains only own text. `THIRD_PARTY_LICENSES.md` says "none".

## Troubleshooting

- `uses {{x}}, which is not in its variables list`: add the name to the `variables` list of the front matter, or remove the placeholder.
- `lists the variable x, which the code does not provide`: the name is not a known variable. Use one of the known names.
- `The prompt x is needed, but no pack or plugin gives it`: a file is missing in `prompts/<group>/`, or its `id` differs from the file name.
- `uses the unknown role`: the `role` of the front matter has no file in `roles/`. Only `repair-result` may use `inherit`.
- `repair-result` is not in the tool profile table of the engine (`toolProfileOf` gives `read-only` for it). The repair run uses the tool profile, the role and the schema of the failed run.
- A skill is not copied: check that the `name` equals the folder name, that `description` exists and that `gitleaks dir` finds nothing.

## Minimal example

A prompt file `prompts/spec/review-spec.md` starts like this:

```markdown
---
id: review-spec
version: 1
description: Reviews a story spec as a cold reader
role: quality-engineer
skills: []
outputSchema: findings
variables: [spec, repoKnowledge]
---
Text of the prompt with {{spec}} and {{repoKnowledge}}.
```

Select the pack in the core config (`prompts.pack`). No other setting is needed.

## Chosen details

Details that the spec does not fix.

- **Prompt shape.** Each prompt has a title with the task, an input section that puts every variable in its own tag (for example `<spec>`), the steps and rules, the output fields, and the same three lines of "Rules for every run" at the end. The tags help the agent to see which text is data.
- **Shared sentences.** The untrusted-input sentence is the exact `UNTRUSTED_NOTICE` of core-engine. The output sentences are the same in all prompts. TC-2001 checks them.
- **Variables.** Each prompt lists exactly the variables of the catalog (spec section 3.1) and uses all of them in the body. `leadHint` is used in the body of the three prompts that list it. For the others the engine adds the hint section itself.
- **`repair-result`.** It has `role: inherit` and `outputSchema: agent-result`. The engine replaces both with the role and the schema of the failed run. It has two types of errors. For a shape error it fixes the shape only. For a content error, such as a knowledge file over its size limit, it changes only the text that the error is about.
- **Default skills.** The role `developer` lists `code-smells` only. The skill `bug-fix-test-first` is added by the engine for bug stories (AC-319.1), as spec table 3.2 says "bug stories only". The two review prompts use the skills of the role `quality-engineer`.
- **Knowledge files.** The agent writes the front matter keys `type` and `kind` (and the keys of the profile). The prompts say that the orchestrator sets `repository`, `created`, `updated`, `validated`, `sourceCommit` and `inputsHash`. When the agent should write them, change the three knowledge prompts.
- **Spec sections.** The mandatory sections are written in `index` for the whole story and in each part. Gate 1 then passes whether it reads the index or the part files.
- **Rule IDs of reviews.** A finding uses the ID of the broken repository rule. When there is none, the prompts name fixed IDs such as `SPEC-GUESS`, `PLAN-COVER`, `CODE-SPEC-MISSING` or `CODE-TEST-COUPLED`.
- **Best-practices IDs.** A line file uses `BP-<TECH>-<LINE>-NNN`. How a dot of the line is written in the ID is left to the style of the current file.
- **Tests.** `test/` loads the pack files with the real `FilePromptStore`, `checkPrompts`, `syncSkills` and the plugin loader of `core-engine`. It uses `yaml` through `core-engine` and has no own dependency on it, because the repository allows `yaml` only as a runtime dependency. The secret scan of the skills is a regular expression check, because `gitleaks` may be missing on a computer. The structure checks are TC-2001 to TC-2006. Behavior evals with a real model (TC-2208 to TC-2211) are manual.
- **Required phrases.** `test/required-phrases.yaml` has at least one phrase for each of AC-2002.2 to AC-2002.12. A person reviews it in the pull request. Case and line breaks do not matter.
- **`review-spec` has no checkout.** Gate 1 runs with the run directory as the working folder and passes no checkout. The prompt says so. It checks names and paths of the spec only against the variables `spec` and `repoKnowledge` (and knowledge files in the run directory, when the engine passes `knowledgeFiles`). A thing that the knowledge does not mention is not a finding. If Kiryl wants the check "this class really exists", the engine must give Gate 1 a read-only clone as `checkout` and AC-402.5 must change. Then change check 5 of the prompt back.
- **Sides of a rebase.** The engine only runs `git rebase origin/<default>` (`core-engine/src/actions/git.ts`), never a merge. `resolve-conflicts` names the sides by their markers (`<<<<<<< HEAD` is the default branch, `>>>>>>> <commit>` is the commit of the part) and does not use "ours" and "theirs".
- **Knowledge file size.** `analyze-repository` and `refresh-knowledge` get `knowledge.maxFileKb` (default 40 KB) less 1 KB and use it as the per-file limit. The 1 KB is room for the front matter and the change log line that the orchestrator adds. `update-best-practices` pack files stay at 20 KB (AC-2102.1). A merged repository file may be twice `knowledge.maxFileKb` (AC-505.2). The knowledge prompts ask for compact files: a rule that appears in several source files is written once, and `refresh-knowledge` leaves `## Change log` to the orchestrator.
- **Technology names.** `analyze-repository` names each folder of the best-practices pack, because the engine adds rules only when `technologies[].name` is exactly the folder name. It says which version to write, and that the list is ordered by importance (`bestPractices.maxTechnologies`). When the pack gets a new technology, add its name to the prompt and to `test/required-phrases.yaml`.
- **Compact pack files.** `update-best-practices` asks for a `common.md` of at most about 12 KB and a line file of at most about 8 KB, and never reuses a rule ID or changes its topic. The hard limit of 20 KB stays.
- **Empty `src/index.ts`.** It stays on purpose, so the package builds and type checks like the others. No test or manifest depends on its content.
