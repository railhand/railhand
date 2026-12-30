# Errors and schemas

Read this page to learn the error type of `railhand` and the schemas of the result files. After it, you can throw the right kind of error, and you know the shape of each file that an agent writes.

## How errors and result files fit

Two things in this package keep the engine safe. The first is the error type `OrchError`. Every failure becomes an `OrchError` with a kind, and the kind decides what the Team Lead does. The second is the set of output schemas. Each prompt names one schema, and the engine accepts the result file of an agent only when it passes that schema.

Figure: an HTTP answer or an agent result becomes an OrchError, and the Team Lead acts on its kind.

```mermaid
flowchart LR
  HA[HTTP answer of a system]:::external --> EF[errorFromHttp]:::core
  EF --> OE[OrchError with a kind]:::core
  PR[prompt names an output schema]:::pack --> AG[agent writes result.json]:::agent
  AG --> SC{passes the schema in outputSchemas}:::core
  SC -->|yes| OK[typed result]:::done
  SC -->|no after one repair run| OE
  OE --> TL[Team Lead reads the kind]:::core
  TL -->|transient| W[wait and retry]:::core
  TL -->|permanent| BL[block]:::blocked
  TL -->|agent or unknown| AD[ask the advisor]:::core
  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A
  classDef pack fill:#FFE8CC,stroke:#E07B00,color:#1A1A1A
  classDef agent fill:#FFD9E6,stroke:#D6336C,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
  classDef done fill:#D4F5F0,stroke:#0F9D8A,color:#1A1A1A
  classDef blocked fill:#FFD6D6,stroke:#CC2222,color:#1A1A1A
```

Legend: blue is the core, orange is a prompt, pink is an agent run, gray is an outside system, teal is success and red is a stop.

## The error type

The class `OrchError` extends `Error`. A module makes it with `ctx.error(kind, message, details?)`. The engine and the tools make it with `new OrchError(kind, message, options)`.

| Member | Meaning |
|---|---|
| `kind` | One of `transient`, `permanent`, `agent` or `unknown`. |
| `system` | The system that failed, for example `github`. The default is `unknown`. |
| `retryAfterMs?` | The wait time before a retry, in milliseconds. |
| `httpStatus?` | The HTTP status code, when the error came from an HTTP answer. |
| `details?` | A map with more facts. |
| `cause?` | The original error, as in any `Error`. |

The kind is the most important part. Choose it with care.

| Kind | Use it for | What the Team Lead does |
|---|---|---|
| `transient` | A temporary problem, for example HTTP 429 or 503. | Waits, then retries. The wait is `retryAfterMs`, else 10 seconds doubled each time up to 5 minutes. It blocks after too many retries. |
| `permanent` | A problem that a retry cannot fix, for example HTTP 401 or 404. | Blocks at once. |
| `agent` | A failed agent run: a stall, a timeout, a crash, or a missing or invalid result file. | Asks the advisor. |
| `unknown` | A problem that you cannot classify. | Asks the advisor. |

The Team Lead rules are in [Team Lead](../../core-engine/docs/internals/team-lead.md). A block means that a person must read the report and then run `railhand resume <key>`.

## Helpers for errors

| Helper | What it does |
|---|---|
| `isOrchError(value)` | A type guard. It is also true for an error from another copy of this package, where `instanceof` fails. |
| `errorFromHttp(status, headers, now, options?)` | Makes an `OrchError` from an HTTP error answer. |
| `errorMessage(error)` | Gives the message of an `Error`, or the text of any other value. |
| `errorCode(error)` | Gives the `code` string of a Node.js error, for example `ENOENT`. Any other value gives `undefined`. |

The function `errorFromHttp` sets the kind from the status code:

| Status | Kind |
|---|---|
| 408, 429 and 500 to 599 | `transient` |
| 400, 401, 403, 404 and 422 | `permanent` |
| Any other status | `unknown` |

The function also reads a wait time from the headers and sets `retryAfterMs`. The header `Retry-After` can be a number of seconds or an HTTP date. When it is missing, the headers `x-ratelimit-remaining` with the value `0` and `x-ratelimit-reset` (Unix seconds) give the wait. The function sets `retryAfterMs` for any status that has these headers, not only for 429 and 403. A `403` with a wait time is a rate limit, so its kind is `transient`. The default message is `HTTP <status>` and the default system is `http`.

```ts
import { errorFromHttp } from '@railhand/core-api';

const error = errorFromHttp(429, new Headers({ 'retry-after': '7' }), new Date());
// error.kind is 'transient' and error.retryAfterMs is 7000
```

A module rarely calls this function, because `ctx.http` already throws the right `OrchError`.

## Output schemas

An output schema describes the result file of one kind of prompt. The prompts are files of the prompt pack, and each one names its schema in the field `outputSchema` of its front matter. The agent writes the file `result.json`. The engine checks it with the schema. An invalid file starts one `repair-result` run, and the prompt `repair-result` uses the schema of the failed run.

The map `outputSchemas` has one schema for each ID. The type `OutputSchemaId` is the union of the IDs, and `OUTPUT_SCHEMA_IDS` is the list.

```ts
import { outputSchemas } from '@railhand/core-api';

function isValidFindings(text: string): boolean {
  return outputSchemas.findings.safeParse(JSON.parse(text)).success;
}
```

The prompt pack `@railhand/prompts` writes the prompts. The engine reads and checks the results. This table lists every schema, its purpose and the prompts that use it:

| ID | Purpose | Prompts that use it |
|---|---|---|
| `requirements-review` | The analysis of a story: requirements, Definition of Ready checks and open questions. | `analyze-requirements` |
| `spec` | The spec of a story: a root document, parts, assumptions and questions. | `write-spec`, `fix-spec` |
| `findings` | The problems that a review found, with a severity and a rule ID. | `review-spec`, `review-plan`, `review-code-standards`, `review-code-spec` |
| `plan` | The plan of one part: a Markdown plan and the coding tasks. | `write-plan`, `fix-plan` |
| `agent-result` | The result of a code run: a summary, the changed files and notes. | `implement-part`, `fix-gate`, `fix-findings`, `resolve-conflicts` |
| `pr-description` | The title and the body of a pull request. | `write-pr-description` |
| `pr-comment` | The decision on one review comment: fix the code or reply. | `handle-pr-comment` |
| `lead-decision` | The advice of the Team Lead advisor for a failure. | `lead-triage` |
| `repo-knowledge` | The knowledge files of a repository. | `analyze-repository` |
| `knowledge-refresh` | The change of one knowledge file, or no change. | `refresh-knowledge`, `fix-profile` |
| `best-practices-update` | The change of best practices files, or no change. | `update-best-practices` |

These are the fields of each schema. A field with `?` is optional. All other fields are required, and a list may be empty.

| ID | Fields |
|---|---|
| `requirements-review` | `kind`, `pullRequestUrl?`, `targetRepository?`, `relatedRepositories[]`, `requirements[]` (`id`, `text`, `acceptanceCriteria[]`), `dorChecks[]` (`id`, `passed`, `note`), `questions[]`, `glossaryConflicts[]` |
| `spec` | `index`, `parts[]` (`number`, `title`, `slug`, `delivers`, `content`, `requirementIds[]`, `acceptanceCriteriaIds[]`, `testCaseIds[]`, `dependsOn[]`), `assumptions[]` (`id`, `text`, `default`), `questions[]` |
| `findings` | `findings[]` (`id`, `severity`, `ruleId`, `location?` with `path` and `line?`, `quote`, `text`, `fix`), `summary` |
| `plan` | `plan`, `tasks[]` (`id`, `title`, `requirementIds[]`, `testCaseIds[]`, `touches[]`, `dependsOn[]`) |
| `agent-result` | `summary`, `changedFiles[]`, `notes[]`, `planProblem?` (`reason`, `missing[]`) |
| `pr-description` | `title`, `body` |
| `pr-comment` | `action` (`fix` or `reply`), `reply`, `needsHuman?` (a person must decide before the work can continue) |
| `lead-decision` | `action`, `reason`, `hint?`, `waitUntil?`, `report` |
| `repo-knowledge` | `profile`, `standards`, `limitations`, `glossary`, `differences[]` |
| `knowledge-refresh` | `changed`, `content?`, `changeLogLine?` |
| `best-practices-update` | `changed`, `files[]` (`path`, `content`), `changeLogLine?` |

A question has the same shape in `requirements-review` and in `spec`. It has `id`, `title`, `context`, `options[]` and `recommended`, which is the text of the recommended option.

### Rules of the schemas

- Every output schema is a strict object. A key that the schema does not list is an error.
- A requirement ID matches `REQ-<digits>`, for example `REQ-001`.
- The `kind` of `requirements-review` is `feature`, `bug` or `review`. It is never `pr-fix`, because the story file declares that kind.
- A finding needs a `ruleId` that is not empty. A `severity` is one of `CRITICAL`, `HIGH`, `MEDIUM` and `LOW`.
- The `slug` of a spec part matches `^[a-z0-9][a-z0-9-]{0,62}$`. It becomes part of a file name and a branch name, so a path or a separator is refused.
- In a `spec`, `dependsOn` holds part numbers. In a `plan`, it holds task IDs.
- The `action` of `lead-decision` is `retry`, `retry-with-hint`, `replan`, `wait` or `block`. The `hint` has at most 2000 characters. The `waitUntil` is a UTC time that ends with `Z`.

The package also exports the types of the parts, for example `Question`, `Requirement`, `SpecPart`, `Finding`, `PlanTask`, `PlanProblem` and `LeadDecisionAction`.

### JSON Schema files

The folder `schemas/` has one file `<id>.schema.json` for each output schema. The script `scripts/write-schemas.ts` writes them with `z.toJSONSchema`, and `npm run build -w @railhand/core-api` runs it first. The files are committed. The test `schemas-drift` fails and names the file when a committed file differs from the schema. The package `exports` also lists `./schemas/*.json`, so a tool can read the files.

## Other schemas

Three more groups of schemas are part of the contract.

| Schema | Purpose | Who uses it |
|---|---|---|
| `StoryRecordSchema` | The saved record of a story, with `schemaVersion` 1. | Every `StateStore` saves it. The engine reads and writes it. |
| `PartRecordSchema` | The saved record of one part, inside a story record. | The same as above. |
| `CoverageModelSchema` | The coverage of a build: files, covered and missed lines and methods. | A `CoverageReader` makes it. The quality gates read it. |

A `StoryRecord` has `schemaVersion`, `revision`, `key`, `kind`, `state`, `stateBefore?`, `owner`, `priority`, `repository?`, `pullRequestUrl?`, `counters`, `costUsd?`, `expected`, `knowledgeVersions`, `handled`, `due`, `lastFailure?`, `decisions`, `history` and `parts`. A `PartRecord` has `number`, `title`, `slug`, `subTaskKey?`, `state`, `stateBefore?`, `specHash`, `planVersion`, `branch?`, `pr?`, `dependsOn`, `counters`, `findingFingerprints`, `handledThreadIds`, `expected?` and `removed?`.

The function `parseStoryRecord(json)` returns a `StoryRecord` or an `OrchError`. It never throws. The error has the kind `permanent` when the `schemaVersion` is higher than the code knows and for any other schema error. A caller checks `result instanceof Error`. A record from before the field `counters.transientRetries` existed still passes, and the field gets the default `{}`.

The `CoverageModel` has `files[]`. Each file has `path` (with `/` separators, for example `com/example/Foo.kt`), `coveredLines[]`, `missedLines[]` and `methods[]`. Each method has `name`, `firstLine`, `lastLine`, `lineCoverage` from 0 to 1 and `complexity?`. The engine maps `path` to a repository file by the longest path suffix match.

## Next steps

- [Ports](ports.md)
- [Overview of core-api](overview.md)
- [Team Lead](../../core-engine/docs/internals/team-lead.md)
