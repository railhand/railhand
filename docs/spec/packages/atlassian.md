---
type: spec
status: Approved
updated: 2027-01-02
approved: 2026-10-25
tags: [railhand, spec, package]
---
# atlassian module: Specification

| Field | Value |
|---|---|
| Package | `@railhand/atlassian`, folder `packages/modules/atlassian`, module ID `atlassian` |
| Ports | `IssueTracker` and `StateStore` (adapter `jira`), `DocsStore` (adapter `confluence`), `Notifier` (`jira-mention`) |
| Config keys | `atlassian`, `jira`, `confluence` |
| Modes | `local`, `github-actions`, `service` |
| Milestone | M3 (tasks T-25, T-26), `oauth2-client-credentials` M5 (task T-32), settings section M5.1 (task T-50) |
| Index | [README](../README.md) |

## 1. Purpose

The second tracker setup, for Jira Cloud and Confluence Cloud of any site. Site URL, project keys, status map, issue types, link type, labels and the Confluence base page are config values.

## 2. Requirements

#### FR-1801 Tracked issues and polling
- AC-1801.1 `findStarts` (read only) SHALL find new starts with JQL `labels = railhand` (label from `jira.label`, without sub-tasks, AC-1802.8) for issues that are not started yet: an issue without the issue property `railhand` is a start, and so is a story whose property has no record yet (`acceptStart` writes the property before the first save, and a failed save must not lose the story). The owner SHALL be the user who added the label (from the change log). WHEN the change log has no such entry (for example the label was set when the issue was created), the owner SHALL be the reporter, and `unknown` when the issue has no reporter. In `local` mode AC-1801.31 applies instead of these owner rules: the owner of a start is the configured account, and the change log is not read. The configured account is `atlassian.userEmail`, else the user of the credentials.
- AC-1801.2 EACH poll SHALL run one query `labels = railhand AND updated >= "<last successful poll minus 5 minutes>"` with `POST /rest/api/3/search/jql` and `nextPageToken` paging, with the time formatted in the time zone of `GET /rest/api/3/myself`. The first poll after start SHALL have no time filter. It SHALL leave out sub-tasks (AC-1802.8) and SHALL read the oldest issues first.
- AC-1801.3 THE adapter SHALL read the full issue and the comments only for changed issues, and WHILE the mode is `local` it SHALL keep only the stories of AC-1801.31 (JQL cannot search properties).
- AC-1801.31 WHILE the mode is `local` THE `findStarts`, `listChanged` and `listActive` of the module SHALL give only the stories of the configured account, so several people can run their own orchestrator on one project (D-151). The other modes give every story with the label.
  1. A new story is a story of the account WHEN the Jira assignee of the story is the account. The reporter, the user who added the label and the assignee of a sub-task do not count.
  2. A story that a person added by name (an explicit start request, AC-302.7) is a story of that account, whoever is the assignee. `acceptStart` SHALL write `added: true` into the story property, every later write of the property SHALL keep it, and it SHALL add the label `jira.label` to the issue (in every mode, because every poll searches by the label). `acceptStart` SHALL keep the record of a story that has one. An explicit start of a sub-task is refused (AC-1802.8).
  3. A story with a record stays with the account in `owner` of the property, because its spec, plans and outcomes are in the work folder of that machine. WHEN a story that was not added by name is assigned to another account or to nobody THE first orchestrator SHALL take no further step for it (a unit that runs ends normally), and the new assignee SHALL NOT take it over. The module of the new assignee writes one `warn` line for it in `listActive`. WHEN the story is assigned to the first account again THE work goes on.

#### FR-1802 State in issue properties
- AC-1802.1 `StateStore.save` SHALL write the issue property `railhand` with the record and only the last 20 history entries. WHEN the history has more than 20 entries, THE full history SHALL be the attachment `state-history.json` (D-22), written before the property.
- AC-1802.2 IF the property JSON is over 32768 bytes after the cut THEN THE save SHALL fail with kind `permanent` and the size.
- AC-1802.3 EACH sub-task SHALL have its own property with the part state, the story key, the part number and the spec hash, and `upsertSubTask` SHALL find an existing sub-task by the story key and the part number before it creates one. WHEN the spec hash differs, THE summary and the description SHALL be written again. THE lookup SHALL first read the property of a sub-task that this instance knows, else the field `subtasks` of the story (`fields=subtasks`) and then the property of each sub-task, and SHALL NOT use the search index, which can miss a sub-task that was created a moment ago (D-47). A new sub-task SHALL have the story as parent, the type `jira.subTask.issueType`, the label `jira.label` and the property in the create call.
- AC-1802.4 WHEN the property `railhand` or `railhand-links` of an issue has a `schemaVersion` above 1, or a shape that the module does not know, THE module SHALL fail with kind `permanent` that names the issue and the property (D-20). It SHALL NOT treat the issue as a new start and SHALL NOT overwrite the property. `findStarts`, `listChanged` and `listActive` SHALL skip such an issue, write a `warn` log line that names the issue and the property, and go on with the other issues (OD-09). `load` of that story still fails until a person fixes the property by hand.
- AC-1802.5 WHEN the history is longer than the property holds, `load` SHALL read the newest copy of `state-history.json` that has at least that many entries and passes the record check, and SHALL cut it to that length. A copy that is gone (404) or not valid is skipped with a `warn` line. WHEN no copy can be used, `load` SHALL give the record with the entries of the property and write a `warn` line. Any other download error SHALL fail `load`, so a short outage never deletes history.
- AC-1802.6 WHEN `save` writes the first record of a story in `DONE` or `CANCELLED` THE module SHALL, after the property write, remove the label `jira.label` and add the label `<jira.label>-done` (by default `railhand-done`) in one edit of the issue (D-152). The property stays, so `load` still gives the record, and the story SHALL NOT be a start again, also when a person reopens the issue or adds `jira.label` again. A failed edit, for example without the permission "Edit issues", SHALL only write a `warn` line and SHALL NOT fail `save`.
- AC-1802.7 WHEN `listChanged` finds a story in `DONE` or `CANCELLED` that has the label `jira.label` (an earlier version finished it, the edit of AC-1802.6 did not happen, or a person added the label again) THE module SHALL make the edit of AC-1802.6. In `local` mode it SHALL do this only for a story whose property has the configured account as `owner`, so an orchestrator never writes to the story of another account. `findStarts` and `listActive` SHALL NOT write (AC-809.4).
- AC-1802.8 THE queries without a time filter (`findStarts`, `listActive` and the first poll) SHALL leave out sub-tasks with `issuetype not in subTaskIssueTypes()`, so a sub-task is not a story. A poll with a time filter SHALL keep them, because a changed sub-task gives its story. An explicit start of a sub-task SHALL fail with kind `permanent` that names the issue, and SHALL write nothing.
- AC-1802.9 WHEN the first poll reaches the page limit of 2000 issues THE module SHALL first make the edits of AC-1802.7 for the issues that it read, and then fail with kind `transient`. A repeated poll then reads fewer issues when some of them were finished.

#### FR-1803 Status map and transitions
- AC-1803.1 THE adapter SHALL use the default status map of section 3.1, changed by `jira.workflow` (all projects) and `jira.projects.<KEY>.workflow` (one project, only its own keys). A value is a status name (without case) or a status ID. A state not in the map SHALL not change the status, and an empty value means the same. A key of `jira.projects` matches the project without case. A status in `transitionFields` of a project replaces the same status (without case) of `jira.workflow`.
- AC-1803.2 `setStatus` SHALL use the transition that leads straight to the target status, with the field values of `jira.workflow.transitionFields`, and IF none exists THEN the story or part SHALL become `BLOCKED` with the names of both statuses. The error is of kind `permanent`, and its message starts with `BLOCKED:` and names both statuses. A text value of `resolution` or `priority` is sent as `{ "name": <value> }`.
- AC-1803.3 AT start and with `railhand atlassian check-workflow <project>` THE adapter SHALL check that the project has a story issue type and the sub-task type `jira.subTask.issueType`, that each status of the map `story` and the `answered` status exist for every story issue type, that each status of the map `subTask` exists for the sub-task type, and that the user has the permissions "Create attachments" and "Link issues". A failed point SHALL stop the start with a message. A missing status of `NEEDS_REFINEMENT` or a missing `answered` status SHALL give only a warning (AC-1804.2). A missing permission "Delete own attachments" SHALL give only a warning, because old copies of `state-history.json` then stay. AT start THE adapter SHALL check only the projects that are keys of `jira.projects`, and WHEN `jira.projects` is empty it SHALL add a warning to the result of `check()` that the workflow was not checked, and name the command `check-workflow`. `check()` SHALL also warn about a key of a `story` or `subTask` map that is not a state. `check-workflow` exits with 0 when no check failed, 1 when a check failed and 2 for a wrong call.
- AC-1803.4 WHEN the user does not have the permission "Edit issues" in a project THE check of AC-1803.3 SHALL give only a warning, because finished stories then keep the label `jira.label` (AC-1802.6).

#### FR-1804 Signals of people
- AC-1804.1 THE adapter SHALL report a status that differs from the expected status as a person change: `Needs Refinement` gives `needs-refinement`, the `answered` status (default `Refined`) gives `answered`, `BLOCKED` gives a pause after the current step, a status of `jira.workflow.final` gives `final`. Any other change SHALL only be logged.
- AC-1804.2 WHERE a story has no status for `NEEDS_REFINEMENT` (the value is empty or the issue type does not have it) THE adapter SHALL add the label `ai-needs-refinement`. The label `ai-refined` SHALL give `answered` WHEN the module asked with the label, or WHEN the issue type has no `answered` status. WHEN the story moves to another state, THE adapter SHALL remove both labels. The adapter SHALL never set `Refined` itself.

#### FR-1805 Comments and mentions
- AC-1805.1 THE adapter SHALL write comments in ADF with `mention` nodes (account IDs) for the recipients and the marker `railhand:<key>:<kind>-<n>` as the last paragraph in light grey text, and SHALL look for the marker before posting. The comment of a question or approval round SHALL also have the paragraph `railhand-questions: <question IDs>` before the marker.
- AC-1805.2 THE notifier `jira-mention` SHALL post a comment that mentions the recipients for each notification. It SHALL be on whenever `modules.tracker` is `atlassian`: the engine adds it after the notifiers of `modules.notifiers` when the config does not list it (the same rule as `markdown-attention`, AC-1108.2), so a person learns about a spec to review, a block or a ready story from the Jira issue. The comment ends with the marker `railhand:<key>:notify-<kind>-<ms>`, where `<ms>` is the time of the post in milliseconds. The marker only tells `readAnswers` that the comment is not an answer. A notification has no stable ID, so the notifier is best effort and has no marker lookup: it sends the post once (`retries: 0`), a failed post is logged by the dispatcher and is not repeated (OD-10), and a notification without a story is only logged.
- AC-1805.3 THE adapter SHALL find the question comment of a round by the marker `railhand:<key>:round-<n>` for a question round and by the marker `railhand:<key>:approval-<n>` for an approval round of a repository profile. Both kinds share one number sequence, and `readAnswers` SHALL read the answers that follow the comment of either kind.
- AC-1805.4 THE comment of a question round SHALL tell the person to write the number of the question and the letter of the chosen option (for example `Q1: B`), and to write the letter of "other" with an own text (for example `Q2: D, my own answer`). `readAnswers` returns the exact words of the person.
- AC-1805.5 `readAnswers` SHALL skip a comment whose first or last line is a marker of the orchestrator. An answer starts with a line `Q<n>:` (also `Q<n>.`, `Q<n>)` or `Q<n>-`), where `<n>` is the number of a question of the round, and goes on to the next such line. A later answer to the same question replaces an earlier one.
- AC-1805.31 EVERY person who can comment on the issue SHALL be able to answer a round (AC-1805.3), in every mode. THE module SHALL NOT filter answers by the author, the assignee, the reporter or the owner.

#### FR-1806 Markdown conversion
- AC-1806.1 THE module SHALL convert Markdown to ADF (Jira) and to the Confluence storage format with the `marked` lexer and own renderers for headings, paragraphs, lists, tables, code blocks, inline code, links, bold and italic. In ADF one text SHALL NOT have two marks of one type, for example for bold inside bold (`**a __b__ c**`), because Jira refuses it. The outer mark stays.
- AC-1806.2 A `mermaid` code block SHALL become a code block with language `mermaid`, or the macro named in `confluence.mermaidMacro` when set.
- AC-1806.3 A Markdown link SHALL become a link in the Confluence storage format only WHEN its scheme is `http`, `https` or `mailto`, or it has no scheme (a relative link or `#`). Any other scheme gives the link text without a link. In ADF the rule is stricter, because a link mark needs an absolute address: only `http`, `https` and `mailto` keep the link, and any other link, also a relative one, becomes plain text. In ADF the same rule applies to an image, which becomes a link with the alt text. In the Confluence storage format an image is embedded only WHEN its address is `http` or `https`. Any other address gives the alt text.
- AC-1806.4 A text that is only an HTML comment, such as the hidden marker `<!-- railhand:... -->` of the orchestrator, SHALL NOT appear in the Confluence storage format, so a person never sees it on a page.
- AC-1806.5 THE module SHALL cut a Markdown text over 30000 characters for Jira and add a short note. In ADF a heading or a table inside a list item or a block quote SHALL become paragraphs with its text, a block quote there SHALL give its own blocks and a rule there is left out, because Jira refuses these blocks (D-57). THE module SHALL remove the control characters that XML does not allow before it makes the storage format.
- AC-1806.6 THE module SHALL read Jira text (ADF) back as Markdown. A card gives its URL, a date gives `YYYY-MM-DD`, a status label and an emoji give their text, a task list gives `- [ ]` and `- [x]` lines, and an unknown node gives the text of its children.

#### FR-1807 Attachments and links
- AC-1807.1 `attach` SHALL replace an attachment with the same file name: it reads the old attachments, uploads the new file first, and then deletes the old attachments with the same name, so a failed upload keeps the old file. It SHALL fail with kind `permanent` when the file is over the site limit from `GET /rest/api/3/attachment/meta`, and when attachments are off on the site. A refused delete of an old copy (403) SHALL only write a `warn` line, and a 404 means that the copy is gone.
- AC-1807.2 `setBlockedBy` SHALL create issue links of type `jira.subTask.linkType` (default `Blocks`), SHALL keep the blocker keys of its own links in the issue property `railhand-links`, SHALL remove its own link when the list no longer has the blocker, and SHALL never remove a link without this mark.
- AC-1807.3 THE adapter SHALL send a write that is not idempotent only once (`retries: 0` of `ctx.http`). In Jira these are the sub-task create, the comment (also the `jira-mention` comment), the attachment upload, the issue link create and the status transition. In Confluence these are the page create, the page update and the page property writes (create and update). The engine repeats the whole action, and the comment marker of AC-1805.1, the property lookup of AC-1802.3, the check of existing links and of the current status, and the adoption by title and the `contentHash` of AC-1808.1 keep a repeat from making a second item. WHEN Confluence answers 409 to one of its writes (the page or its property has a new version), THE error SHALL be `transient`, so the engine repeats the action and the pages are listed again. The `jira-mention` comment has no such lookup (AC-1805.2).

#### FR-1808 Confluence pages and approval
- AC-1808.1 `publishSpec` SHALL create or update under `confluence.basePageId` one root page, one child page per part and a child page "Clarifications log" with the title `<key> Clarifications log`, found again by a page property `railhand-key`. The title of the root page SHALL be `<key>: <first heading of the index>`, and the key SHALL not be repeated when that heading starts with `<key>` as a whole word (a longer key such as `PAY-10` is not a match for `PAY-1`). WHEN the index has no heading, the root title SHALL be `<key>: Spec`. The title of a part page SHALL be `<key> part NN: <part title>`. A page title SHALL be cut at 255 characters. A part slug that does not match `^[a-z0-9][a-z0-9-]{0,62}$` SHALL fail with kind `permanent` before any write. The property SHALL hold the key, the role, the part number and slug, and `contentHash`, the SHA-256 hash of the title and the body that were written last, and a page with the same `contentHash` SHALL get no write. A page without the property and with the same title under the same parent SHALL be adopted (a crash can leave it between the create call and the property call). A part that a later spec no longer has SHALL keep its page, because `publishSpec` never deletes a page.
- AC-1808.2 `publishSpec` SHALL set the page status `confluence.status.review` (default "Ready for review") on the root page with `PUT /wiki/rest/api/content/{id}/state`. Each such PUT makes a new page version, so THE adapter SHALL read the current status first and SHALL skip the PUT when it already matches (without case).
- AC-1808.3 `readReview` SHALL read the status of the root page and return `approved` for `confluence.status.approved` (default "Approved"), `changes-requested` for `confluence.status.changes` (default "Changes requested"), else `pending`, plus the footer and inline comments of all spec pages. Resolved comments SHALL be left out. An inline comment starts with the text that it marks.
- AC-1808.4 AT start and in `check-workflow` THE adapter SHALL check that the three status names exist in the space (D-23).
- AC-1808.5 `startNewReview` SHALL set the status of the root page back to `confluence.status.review`. `readReview` and `startNewReview` of a story that was never published SHALL fail with kind `permanent`.
- AC-1808.6 A page whose property `railhand-key` has a `schemaVersion` above 1 SHALL NOT count as a page without the property. WHEN such a page has the story key in its property, or the title of a page that `publishSpec` is about to write, THE module SHALL fail with kind `permanent` that names the page, and SHALL NOT write it (D-20, D-135).

#### FR-1809 Authentication
- AC-1809.1 `api-token` SHALL use basic auth with `emailEnv` and `tokenEnv`, and a scoped token SHALL use `https://api.atlassian.com/ex/jira/{cloudId}` and `.../ex/confluence/{cloudId}` as base URLs. `api-token` SHALL take the cloud ID from `atlassian.auth.cloudId` of the config and SHALL NOT call `accessible-resources`: without `cloudId` it uses `siteUrl` (a normal, unscoped token). `accessible-resources` applies to the OAuth methods only: `oauth2-3lo` calls it once at login, and `oauth2-client-credentials` calls it when `cloudId` is not set. WHEN that answer is not a list of sites with a text `id` and a text `url`, THE module SHALL fail with a `permanent` error (D-53).
- AC-1809.2 `oauth2-3lo` SHALL run `railhand atlassian login`, which opens the browser, receives the code on `http://127.0.0.1:<port>/callback`, and keeps the refresh token in `<dataDir>/oauth.json` with file mode 600 (on Windows in `<user home>/.railhand/atlassian-oauth.json`), refreshing the access token before it expires. The module writes the file with `ctx.fs.writeFileAtomic`. A token answer without an access token is a `permanent` error and never replaces the token file. The login SHALL follow these rules:
  - The port is `atlassian.auth.callbackPort` (default 8977), and the OAuth app must list this redirect URL. The value 0 picks a free port and is for tests only, because Atlassian refuses a redirect URL that the app does not list. A busy port is a `permanent` error that names the key.
  - The scopes are `atlassian.auth.scopes`. The default list has the Jira and Confluence scopes of the module and `offline_access`, which gives the refresh token.
  - THE login SHALL send a random `state` value and SHALL accept only a callback with the same value. Any other callback is answered with 400 and does not end the login.
  - THE login SHALL wait for the browser for 5 minutes, then it fails and no file is written. A failed token exchange never gives a "done" page.
  - PKCE is not used (D-57). The client secret stays in the local process, the redirect goes to 127.0.0.1 only, and the `state` value is checked.
  - WHEN the refresh of the access token fails with kind `transient` (429, 5xx or a network error), THE error SHALL stay `transient`, so a short outage does not ask for a new login. Any other failure SHALL be a `permanent` error with the text to run `railhand atlassian login` again.
  - WHEN the token file has a `schemaVersion` other than 1, THE module SHALL stop with a `permanent` error and SHALL NOT replace the file, neither at a request nor at a login (D-20). A missing file, a broken file or a file without a version is "no login", and a new login writes it.
  - On a computer that is not macOS or Windows THE login SHALL start `xdg-open` detached in its own process group, without pipes, and SHALL NOT stop it, because `xdg-open` can run the browser as its child (D-133). It SHALL NOT wait for the end of `xdg-open` after the login. WHEN `xdg-open` cannot start or ends with an error, THE login SHALL tell the person to open the URL by hand and SHALL go on.
  - The browser program SHALL get only the variables of AC-1602.4 without the two toast variables.
  - `railhand atlassian login` exits with 0 after a login, 1 when it fails and 2 for a wrong call or another auth method.
- AC-1809.3 `oauth2-client-credentials` (M5) SHALL get a token with the client ID and secret variables and get a new one 5 minutes before the 60 minutes expire.
- AC-1809.4 `check()` SHALL call `GET /rest/api/3/myself` and the Confluence space of the base page.

#### FR-1810 Users and priority
- AC-1810.1 `findUserByEmail` SHALL use the Jira user search and return the account ID of an active account of type `atlassian` whose email matches without case. WHEN the search gives exactly one such account and Jira hides its email, THE adapter SHALL return that account.
- AC-1810.2 THE adapter SHALL map the Jira priority to 1 to 5 by its position in `GET /rest/api/3/priority` (first is 1, positions after the fifth are 5). WHEN an issue has no priority, or a priority that is not in the list, the priority SHALL be 3.
- AC-1810.3 `currentUser` SHALL return the Jira account of the configured person: the user that the search finds for `atlassian.userEmail`, else the user of the credentials (`GET /rest/api/3/myself`). IF no Jira user has `atlassian.userEmail` THEN it SHALL fail with a `permanent` error that names the key. The module SHALL NOT read `user.email`, because that key is the e-mail of the git author (AC-213.1).

#### FR-1811 Settings section "Jira workflow" (M5.1)
A person sets the status map of FR-1803 and the signals of FR-1804 in the page "Settings" (web-ui FR-1706) and gets the YAML (D-64 to D-80). The section only reads Jira.
- AC-1811.1 THE module SHALL give one settings section (core-api section 3.11) with the ID `atlassian.jira-workflow`, the title "Jira workflow", `configPaths` `jira.workflow` and `jira.projects.*.workflow`, and `changesEffect` reads with the label "Reads Jira". Its actions SHALL be `load-from-jira` ("Load projects and statuses from Jira", `discardsDraft: false`), `change-scope` ("Change the scope", `discardsDraft: true`) and `validate` ("Check", `discardsDraft: false`), each with the effect reads and the label "Reads Jira".
- AC-1811.2 `open` SHALL make no HTTP call (D-76). It SHALL build the view from the config only: the scope `@all`, the project options from the keys of `jira.projects`, and the status options from the values of the config and the default map of section 3.1. Such an option has the value `@text:<value>` and the label `<value>`, because its status ID is not known yet. After `load-from-jira` a `@text:` value that names a status of the list becomes the ID of that status, and one that names no status becomes `@raw:<value>` (AC-1811.7). The view SHALL show the info "Statuses are not loaded yet. Use Load projects and statuses from Jira." until `load-from-jira` ran.
- AC-1811.3 WHEN there are more than 1998 projects, THE lists SHALL show the projects of the config, the scope, the reference project and then the first others in sort order, with the warning `info-projects-cut` (D-82). THE view SHALL have the elements of section 3.4 in this order: the group "Scope" with the select `scope` (`@all` "All projects (jira.workflow)" and one option per project, `refresh: change-scope`) and, in the scope `@all`, the select `referenceProject` ("Project for the status list", `refresh: load-from-jira`, by default the first key of `jira.projects` in sort order, else empty until the projects are loaded) and the button of `load-from-jira` as the last element of the group, the mapping `story` with one row per story state in the order of `StoryState` (12 rows), the mapping `subTask` with one row per part state in the order of `PartState` (13 rows), the select `answered`, the toggle `finalInherit` and the multiselect `final`, the rows element `transitionFields`, the info texts of AC-1811.9, and the button of `validate`. The action `change-scope` has no button, because the select `scope` runs it (D-85).
- AC-1811.4 EACH mapping row SHALL show the value after the merge of AC-1803.1 with the draft (`effective`) and its source (`source`): `default`, `all projects`, `project <KEY>`, the `SettingsSource` of the core in plain words (`file <path>`, `preset <file>`, `variable <NAME>`, `argument`), or `your change` when the chosen status is not the value that the config file has in the block of the scope. The choices of a row SHALL be `@inherit` with the label "Inherit: <value of the layer below> (<source>)", `@none` with the label "Do not change the status", and each status of the list with its status ID as the value. Several rows MAY have the same status.
- AC-1811.5 THE choice `@inherit` SHALL mean that the key is not in the block of the scope (D-75). In a project scope the value then comes from `jira.workflow`, else from the default map. In the scope `@all` it comes from the default map. WHEN a preset, a variable or an argument gives the value of the key (its `SettingsSource` is not the config file) THE row SHALL stay on `@inherit` with the label "Inherit (from the preset <file>: <value>)", "Inherit (from the variable <NAME>: <value>)" or "Inherit (from the argument: <value>)", the value SHALL stay out of the generated block, and it SHALL still count in the checks of AC-1811.10. WHEN the draft sets a key that a variable gives THE check SHALL give a warning that names the variable and says that it wins over the config file (D-75, rule W2). `@none` SHALL write `""`. A default status of the scope `@all` cannot be removed, only replaced or set to `@none`. The same rule holds for `answered` (the choice `@inherit`), for `final` (`finalInherit` on means that the key is not in the block, off means that the block has the whole list), and for `transitionFields` (a status without a row means that the block has no key for it).
- AC-1811.6 `load-from-jira` SHALL read the projects with `GET /rest/api/3/project/search` (`maxResults=50`, at most 40 pages, so at most 2000 projects, sorted by key), and the statuses of the scope project, or of `referenceProject` in the scope `@all`, with `GET /rest/api/3/project/{key}/statuses`, not from the cache. The story options SHALL be each status of at least one story issue type (each type that is not a sub-task type and not `Epic`, as in AC-1803.3), and the label of a status that some story types do not have SHALL name them, for example "Code Review (not in Bug)" (D-73). The part options SHALL be the statuses of the type `jira.subTask.issueType`. The answers SHALL be kept for the life of the module instance.
- AC-1811.7 WHEN a value of the config names no status of the list THE row SHALL keep it chosen as `@raw:<value>` with the label "<value> (not found in the workflow)", and the check SHALL report rule E1 for it. A value SHALL never be replaced without a message.
- AC-1811.8 `change-scope` SHALL build the view of the new scope from the config and SHALL drop the draft of the old scope. It SHALL read the statuses of the new project only WHEN `load-from-jira` ran before in this module instance.
- AC-1811.9 THE view SHALL have these info texts: "When NEEDS_REFINEMENT has no status, the labels ai-needs-refinement and ai-refined are used. When the project has no answered status, the label ai-refined is used (AC-1804.2).", "The orchestrator never sets the answered status itself.", "A change is used after a restart of railhand.", and, when the config has one, "A list or an object in transitionFields is shown here read-only and is kept as it is."
- AC-1811.10 `validate` and `changes` SHALL check the draft with the rules of section 3.5 and give one message for each finding. The messages SHALL end with the info "Statuses and permissions were checked. Transitions between statuses were not checked. Without a direct transition the story becomes BLOCKED while it runs (AC-1803.2)." WHEN the statuses and permissions were not checked, THE last info SHALL be "Transitions between statuses were not checked. Without a direct transition the story becomes BLOCKED while it runs (AC-1803.2)." In the scope `@all` THE checks SHALL run for `referenceProject` and for each key of `jira.projects`, each with its own merged map after the draft (D-74). WHEN no project is known (no `referenceProject` and no key in `jira.projects`), E1, E1a and E4 SHALL give the warning of AC-1811.11 with the reason "no project is chosen". Rules E1, E1a and E4 SHALL use the function `checkWorkflowMap` that `check-workflow` and the start check also use, so a draft that passes here passes AC-1803.3.
- AC-1811.11 WHEN Jira does not answer, or answers with an error, THE rules E1, E1a and E4 SHALL give one warning "Statuses and permissions were not checked: <reason>. Run railhand atlassian check-workflow <project> before the start." Rules E2 and E3 SHALL still run: they compare status IDs when the statuses are known, else the texts without case. This warning SHALL NOT stop Generate (D-74).
- AC-1811.12 `changes` SHALL return one change for the path of the scope (`jira.workflow` or `jira.projects.<KEY>.workflow`) with the whole block: `story` and `subTask` with the rows that are not `@inherit`, `answered` when it is not `@inherit`, `final` when `finalInherit` is off, and `transitionFields` with the rows and the kept read-only values. A row with `@none` SHALL give `""`. A status SHALL give its name (D-71), except when the config names the same status by its ID, or when two statuses of the list have this name with other IDs: then it SHALL give the ID. `@raw:<value>` and `@text:<value>` SHALL give the value. An empty map SHALL be left out. WHEN the whole block is empty THE change SHALL have no value (remove the block). For a project the key `jira.projects.<KEY>` stays, because it turns on the start check of the project (AC-1803.3).
- AC-1811.13 THE rows of `transitionFields` SHALL have the columns `status` (a select of the statuses), `field` (text), `type` (`text`, `number` or `boolean`) and `value` (text) (D-68, D-72). A `number` value that is not a finite number, a `boolean` value other than `true` or `false`, an empty field name, and two rows with the same status and field SHALL be errors with `fieldId: transitionFields`. A config value that is a list or an object SHALL be shown in an info text and copied into the block unchanged. A `null` value is copied unchanged in the same way, without the info text. The editor has at most 100 rows. A row without a status SHALL also be an error.
- AC-1811.14 THE section SHALL send only `GET` requests to Jira, with the `AbortSignal` of the core (`CallOptions.signal` of `client.ts`). The OAuth methods MAY send the `POST` of a token request before them. No view, message or change SHALL hold a token, a client secret or the value of a variable that an `*Env` key names.

## 3. Design

### 3.1 Default status map

| Story state | Jira status |
|---|---|
| `ANALYZING`, `SPEC_DRAFTING`, `PLANNING`, `IMPLEMENTING`, `REVIEWING` | `In Progress` |
| `NEEDS_REFINEMENT` | `Needs Refinement` |
| `SPEC_REVIEW`, `CANCELLED`, `DONE` | no change |
| `HUMAN_REVIEW`, `REVIEWED` | `Ready for Review` |
| `BLOCKED` | `BLOCKED` |

| Part state | Sub-task status |
|---|---|
| `PLANNING`, `PLAN_REVIEW`, `CODING`, `GATES`, `AI_REVIEW`, `FIXING`, `PR_REVIEW` | `In Progress` |
| `PLANNED` | `Ready for Development` |
| `REBASING` | no change |
| `HUMAN_REVIEW` | `Ready for Review` |
| `DONE` | `Ready for Testing` |
| `BLOCKED` | `BLOCKED` |
| `CANCELLED`, and a removed part | `Closed` |

### 3.2 Config blocks

```yaml
atlassian:
  siteUrl: https://yourcompany.atlassian.net
  auth: { method: api-token, emailEnv: RAILHAND_ATLASSIAN_EMAIL, tokenEnv: RAILHAND_ATLASSIAN_TOKEN }
  # api-token with a scoped token: add cloudId: "<cloud ID>" to auth
  # oauth2-3lo: auth: { method: oauth2-3lo, clientIdEnv: RAILHAND_OAUTH_CLIENT_ID, clientSecretEnv: RAILHAND_OAUTH_CLIENT_SECRET, callbackPort: 8977, scopes: [<default scopes>] }
  # oauth2-client-credentials: auth: { method: oauth2-client-credentials, clientIdEnv: RAILHAND_ATLASSIAN_CLIENT_ID, clientSecretEnv: RAILHAND_ATLASSIAN_CLIENT_SECRET, cloudId: "<cloud ID>" }
  userEmail: jdoe@yourcompany.example
jira:
  label: railhand
  bugIssueTypes: [Bug]
  pollIntervalMinutes: 10
  subTask: { issueType: Sub-task, linkType: Blocks }
  workflow:
    story: { HUMAN_REVIEW: Code Review }
    subTask: { PLANNED: To Do, DONE: Done }
    answered: Refined
    final: [Closed, Done]
    transitionFields: { Done: { resolution: Done } }
  projects: {}
confluence:
  basePageId: "123456789"
  status: { review: Ready for review, approved: Approved, changes: Changes requested }
  mermaidMacro: ""
```

The default scopes of `oauth2-3lo` are `read:jira-work`, `write:jira-work`, `read:jira-user`, `read:confluence-content.all`, `write:confluence-content`, `read:confluence-space.summary`, `read:confluence-props`, `write:confluence-props` and `offline_access`.

`confluence.basePageId` is optional for the config check. Without it `publishSpec`, `readReview` and `startNewReview` fail with kind `permanent`, and the status names are not checked.

Optional key `atlassian.userEmail`: the e-mail of the Jira account of the person. In `local` mode the module takes only the stories that are assigned to this account, or that this account added by name (AC-1801.31). Without it the user of the credentials (`GET /rest/api/3/myself`) is used. The engine asks the module for this account with `currentUser` (AC-1810.3), so it is the only place for the Jira e-mail. It is not `user.email`: that key is the e-mail of the git author and may be another address (AC-213.1). The value can come from the variable `RAILHAND__ATLASSIAN__USER_EMAIL`, so it can be a secret (AC-213.3).

Other keys:
- `atlassian.auth.cloudId` is for a scoped API token (AC-1809.1) and is optional for `oauth2-client-credentials`. `oauth2-3lo` finds the cloud ID at login and keeps it in the token file, so it has no such key.
- For `oauth2-3lo`, `clientIdEnv` and `clientSecretEnv` are the names of the variables with the client ID and the client secret, `callbackPort` is the port of the redirect URL (default 8977, 0 only for tests), and `scopes` replaces the default scope list (AC-1809.2). `oauth2-client-credentials` has `clientIdEnv` and `clientSecretEnv` too. A key that ends with `Env` is always the name of a variable, never the value.
- `jira.bugIssueTypes` (default `[Bug]`) lists the issue types (without case) whose story kind is `bug`. Any other issue type gives `feature`.
- `jira.label` has no white space, because Jira labels cannot hold it. A value with a space fails the config check.
- `jira.workflow.answered` (`Refined`) and `jira.workflow.final` (`[Closed, Done]`) have their defaults in the code of the adapter, not in the schema. So `railhand config show` does not print them when the config does not set them.
- `jira.pollIntervalMinutes` is read by the engine (`serve/health.ts`, for the poll time and the heartbeat), not by the module.
- Environment variables (FR-204): a variable `RAILHAND__<PATH>` works for a key of a plain block, for example `RAILHAND__ATLASSIAN__SITE_URL`, `RAILHAND__ATLASSIAN__USER_EMAIL`, `RAILHAND__JIRA__POLL_INTERVAL_MINUTES` and `RAILHAND__CONFLUENCE__STATUS__REVIEW`. The keys of `atlassian.auth` (the choice of three methods) and the keys inside a map with free keys (`jira.projects`, `jira.workflow.story`, `jira.workflow.subTask`, `jira.workflow.transitionFields`) have no variable of their own. A variable for such a key, for example `RAILHAND__ATLASSIAN__AUTH__METHOD`, stops the start with "No config key matches this variable". Only the whole block or the whole map has a variable, and its value is YAML text: `RAILHAND__ATLASSIAN__AUTH`, `RAILHAND__JIRA__PROJECTS` and `RAILHAND__JIRA__WORKFLOW__STORY`.

There is no key `modules.docs`. The tracker, the state store and the docs store are all chosen with `modules.tracker`. With `modules.tracker: atlassian` the engine uses the live adapters of this module for the three ports: `jira` (tracker and state store) and `confluence` (docs store). A value that is no adapter ID gives the first live adapter of the port (`pickAdapters` in `packages/core-engine/src/engine/ports.ts`).

### 3.3 Files and tests

`src/index.ts`, `src/client.ts`, `src/auth/*.ts`, `src/jira/tracker.ts`, `src/jira/state-store.ts`, `src/jira/labels.ts`, `src/jira/workflow.ts`, `src/jira/adf.ts`, `src/commands/check-workflow.ts` (T-25), `src/confluence/docs-store.ts`, `src/confluence/storage.ts`, `src/mention.ts`, `src/commands/login.ts` (T-26). Tests use `startFakeHttp` with recorded responses (D-18) and the `core-testkit` contracts.

### 3.4 Settings section: elements and files (M5.1)

| Element ID | Type | Content |
|---|---|---|
| `scope` | select | `@all` or a project key, `refresh: change-scope` |
| `referenceProject` | select | only in the scope `@all`, `refresh: load-from-jira` |
| `story`, `subTask` | mapping | AC-1811.4. Row key: the state. Value: `@inherit`, `@none`, `@text:<value>` (before the statuses are loaded), `@raw:<value>` or a status ID |
| `answered` | select | `@inherit` or a status ID |
| `finalInherit`, `final` | toggle, multiselect | AC-1811.5 |
| `transitionFields` | rows | AC-1811.13 |
| `info-*`, `action-*` | info, action | AC-1811.9, the actions `load-from-jira` (in the group Scope) and `validate` |

Files (T-50): `src/settings/section.ts` (the `SettingsProvider`), `src/settings/view.ts` (the view from the config, the draft and the statuses), `src/settings/draft.ts` (the draft as a typed model), `src/settings/mapping.ts` (the fields of the form), `src/settings/choices.ts` (the choice values and the status lists), `src/settings/layers.ts` (the inherit labels and the sources), `src/settings/knowledge.ts` (what was read from Jira), `src/settings/states.ts` (the story and part states, because a module imports `core-api` for types only), `src/settings/validate.ts` (section 3.5), `src/settings/changes.ts` (AC-1811.12), `src/jira/projects.ts` (the project search, the status read and the permission read). Added lines: `src/index.ts` (`settings: [section]` in the instance), `src/client.ts` (`CallOptions.signal`), `src/jira/workflow-check.ts` (the pure function `checkWorkflowMap(types: ProjectIssueType[], workflow: ResolvedWorkflow, permissions: Record<string, boolean>, options: { project: string; subTaskType: string }): WorkflowReport` (`options` gives the project key and the sub-task issue type for the messages), which `checkWorkflow` calls, so its results stay the same). Test seams: `buildView(input: ViewInput): SettingsView`, `validateDraft(model: WorkflowDraft, facts: JiraFacts): SettingsMessage[]` (`facts` has the config, the statuses of the status project, the projects that were meant to be read, the facts of each project that Jira answered for, and the reason when Jira did not answer), `changesOf(model: WorkflowDraft, config: JiraConfig, statuses: JiraStatus[]): ConfigChange[]`. HTTP tests use `startFakeHttp`.

### 3.5 Check rules of the settings section (D-74)

The adapter reads a status in this order (`readSignals` in `src/jira/status.ts`): the status of `NEEDS_REFINEMENT`, the `answered` status, the status of `BLOCKED`, a status of `final`. So when two of these signals use one status, the later one never comes.

| Rule | Finding | Level | Stops Generate |
|---|---|---|---|
| E1 | A chosen status does not exist for a story issue type, or for the sub-task type in the map `subTask` | error | yes |
| E1a | E1 for `NEEDS_REFINEMENT` or for `answered` | warning: "Labels are used instead" for `NEEDS_REFINEMENT`, "The label ai-refined is used instead" for `answered` | no |
| E2 | Two of the four signal statuses are the same: the status of `NEEDS_REFINEMENT`, `answered`, the status of `BLOCKED` and each status of `final`. The text names the lost signal, for example "Done is in answered and in final. Done is always read as answered, so the signal final never comes" | error | yes |
| E3 | A story state or a part state maps to the `answered` status (AC-1804.2) | error | yes |
| E4 | The permission "Create attachments" or "Link issues" is missing, or the project has no story issue type or no sub-task type named `jira.subTask.issueType` | error | yes |
| W1 | A story state other than `DONE` and `CANCELLED` maps to a status of `final`. Text: "While the story is in <state>, a person who closes the issue is not seen" (principle 10) | warning | no |
| W2 | The draft sets a key that a variable gives. Text: "The variable <NAME> sets <key>. It wins over the config file, so this value has no effect until the variable is removed." | warning | no |
| W3 | The permission "Delete own attachments" is missing | warning | no |
| W4 | The permission "Edit issues" is missing (AC-1803.4) | warning | no |
| I1 | `NEEDS_REFINEMENT` is `@none` | info about the labels | no |
| I2 | always, at the end | an info of AC-1811.10 | no |

The map `subTask` has no W1, because the orchestrator itself sets `Done` and `Closed` for parts (section 3.1).

## 4. Test cases

| ID | Covers | Given | When | Then |
|---|---|---|---|---|
| TC-1801 | AC-1801.1 | new labeled issue, change log shows `jdoe` added the label | `findStarts` | start with owner `jdoe` |
| TC-1802 | AC-1801.2 | user time zone `Europe/Berlin`, last poll 2026-10-25T10:00:00Z | poll | JQL has `updated >= "2026-10-25 10:55"`, two pages read |
| TC-1803 | AC-1801.3 | local mode, two changed issues of two owners | poll | one issue read in full |
| TC-1804 | AC-1802.1, AC-1802.2, AC-1802.5 | records with 50 history entries, one that is 40 KB after the cut, and history files that are missing, broken, longer or not readable | save, then load | the property has 20 entries and the attachment has 50. The big one: `permanent` with the size. `load` gives the full history from the newest valid copy, else the last 20 entries with a `warn` line, and a failed download fails |
| TC-1805 | AC-1802.3 | a sub-task that exists with the property, and a part with a changed spec hash | `upsertSubTask` | no create call. A changed hash writes the summary and the description again. A new sub-task has the story as parent and the property in the create call |
| TC-1806 | AC-1803.1, AC-1803.2 | project `PAY` map with `SPEC_REVIEW: Spec Review`, and `transitionFields` with a `resolution` | `setStatus(SPEC_REVIEW)` for `PAY` and `PROJ` | transition for `PAY`, no call for `PROJ`. The `resolution` goes as `{ name }` |
| TC-1807 | AC-1803.2 | no direct transition to `Ready for Review` | `setStatus` | `BLOCKED` with both status names |
| TC-1808 | AC-1803.3 | a map that names `Code Review` for a project without such status, a project without the sub-task type, missing permissions, no `jira.projects` and a map key that is not a state | `check-workflow`, `check()` | exit 1 with the status name, 2 for a wrong call. A missing `Needs Refinement` status, the missing right to delete own attachments, no project and the unknown key give only warnings |
| TC-1809 | AC-1804.1, AC-1804.2 | expected `In Progress`, actual `Refined`, and a project with labels only | `readSignals`, `setStatus` | `answered`. Labels: `ai-refined` gives `answered`, and the next state removes both labels |
| TC-1810 | AC-1805.1, AC-1805.4, AC-1805.5 | a comment with the marker already present, a question round, and later comments of a person and of the module | `postMessage`, `postQuestions`, `readAnswers` | no POST for the present marker. A new comment has `mention` nodes and the marker. The answers come by their `Q<n>` lines, and comments with a marker line are skipped |
| TC-1811 | AC-1806.1 to AC-1806.6 | Markdown with a table, a list, code, a `mermaid` block, links and images of several schemes, a long text and control characters, and ADF of a person | convert and read back | equal to `test/fixtures/convert.adf.json` and `convert.storage.xml`, which the implementing agent writes from the public ADF and storage format docs and a person reviews in the PR. Unsafe addresses are plain text, the long text is cut and the ADF is read as Markdown |
| TC-1812 | AC-1807.1, AC-1807.2 | an attachment with the same name, a site with attachments off, a refused delete and a human link | `attach`, `setBlockedBy` | upload then delete. The human link stays. A failed upload keeps the old file, attachments off are `permanent` and a refused delete gives a `warn` line |
| TC-1813 | AC-1808.1 to AC-1808.5 | base page, spec with 2 parts, root status "Approved", status "Approved" missing in the space at start, a resolved comment, a bad slug, an index without a heading and a story that was never published | publish, read, new review | 4 pages, status PUT. Review `approved` without the resolved comment. Start check fails on the missing name. The bad slug and the unpublished story are `permanent`. The root title is `<key>: Spec` |
| TC-1814 | AC-1809.1 to AC-1809.4 | each auth method against the fake server, and a wrong call of `atlassian login` | requests, login | expected `Authorization` headers, refresh before expiry, token file mode 600 on POSIX, exit 0, 1 or 2 of the login, and the browser gets only the allowed variables |
| TC-1815 | AC-1810.1, AC-1810.2 | 6 priorities, and user searches with app, inactive, other and hidden accounts | map, `findUserByEmail` | positions 1 to 5, the sixth is 5. Only one active Atlassian account is found |
| TC-1816 | AC-1802.3, AC-1805.1 | the `jira` adapters | `IssueTracker` and `StateStore` contracts | pass |
| TC-1817 | AC-1805.2 | a `blocked` notification for two recipients | `jira-mention` | one comment with two `mention` nodes |
| TC-1818 | AC-1808.1 | the `confluence` adapter | `DocsStore` contract | pass |
| TC-1819 | AC-1805.3 | a question round 1 and an approval round 2 (marker `approval-2`), then a human comment `Q1: approve` | `readAnswers` for round 2 | the answer of the approval question |
| TC-1820 | AC-1805.2 | tracker `atlassian` with `modules.notifiers` of `[]`, `[desktop]` and `[jira-mention, desktop]`, and the tracker `markdown` | `pickAdapters` | `[jira-mention]`, `[desktop, jira-mention]` and `[jira-mention, desktop]` (once). With `markdown`: no `jira-mention` |
| TC-1821 | AC-1810.3 | `atlassian.userEmail` of a user, no key with credentials of another user, and an unknown email | `currentUser` | the user of the email, then the user of `myself`, then a `permanent` error that names `atlassian.userEmail` |
| TC-1822 | AC-1811.1 to AC-1811.3 | a config with `jira.workflow.story.HUMAN_REVIEW: Code Review` and `jira.projects.PAY`, and a fake HTTP server that counts requests | `open` | 0 requests, the section ID and the three actions with "Reads Jira", the elements in the order of AC-1811.3 with 12 and 13 rows, the button of `load-from-jira` in the group Scope, no button of `change-scope`, and the info that the statuses are not loaded |
| TC-1823 | AC-1811.4, AC-1811.5 | the config of TC-1822, a preset that sets `jira.workflow.subTask.PLANNED: To Do`, and a `sourceOf` that gives `env` for `jira.workflow.answered` | `open` in the scope `@all`, then `change-scope` to `PAY` | `@all`: `HUMAN_REVIEW` shows `Code Review` with the source `file`, its inherit label names `Ready for Review (default)`. `PAY`: the row shows `Code Review` from `all projects`, `PLANNED` inherits "from the preset", `answered` shows the source `variable RAILHAND__JIRA__WORKFLOW__ANSWERED` |
| TC-1824 | AC-1811.6, AC-1811.8 | the config of TC-1822, a fake Jira with 120 projects (3 pages), the project `PAY` with the types `Story` (`In Progress`, `Code Review`), `Bug` (`In Progress`) and `Sub-task` (`To Do`, `Done`) | `load-from-jira`, a change of the draft, then `change-scope` to `OPS` | 3 search requests and 1 status request, the option "Code Review (not in Bug)", part options `To Do` and `Done`, `change-scope` drops the changed draft and reads `OPS` |
| TC-1825 | AC-1811.7 | the config `HUMAN_REVIEW: Code Review` and a workflow without that status | `load-from-jira`, then `validate` | the row keeps `@raw:Code Review` with "(not found in the workflow)", and an E1 error that names the status and the type |
| TC-1826 | AC-1811.10, AC-1811.9 | one draft for each rule of section 3.5, and the scope `@all` with `referenceProject: PAY` and `jira.projects` `PAY` and `OPS`, where `OPS` lacks a status that `jira.workflow` uses | `validate` | one message per rule with the level of the table, E1 for `OPS`, the last message is the info of AC-1811.10, and no W1 for `subTask: { DONE: Done }` with `final: [Closed, Done]` |
| TC-1827 | AC-1811.10, AC-1811.11 | a fake Jira that answers 503, and a draft with `answered: Done` and `final: [done]` | `validate` and `changes`, then the same with `final: [Closed]` | one warning "Statuses and permissions were not checked" and an E2 error found by the text without case. With `final: [Closed]` only the warning, with the level `warning`, so Generate goes on. When nothing was checked, the last info does not say that statuses and permissions were checked |
| TC-1828 | AC-1811.12 | drafts of the scope `PAY`: all `@inherit`, one `@none`, one status by name, a status that the config names by its ID `10001`, `@raw:Old`, `@text:Code Review` before a load, two statuses named `Review` with other IDs, `answered` and `final` inherited and set | `changes` | no value for the all `@inherit` draft, `""`, the name, `10001`, `Old`, `Code Review`, the ID for `Review`, and `answered` and `final` only when set |
| TC-1829 | AC-1811.13 | `transitionFields` rows `Done/resolution/text/Done`, `Done/storyPoints/number/3`, `Done/flag/boolean/true`, a row `x/number/abc`, a row `yes/boolean`, an empty field, two rows `Done/resolution`, and a config value `{ Done: { labels: [a, b] } }` | `validate` and `changes` | the values `Done`, `3` and `true` with their types, five errors with `fieldId: transitionFields`, and `labels: [a, b]` in the block unchanged |
| TC-1830 | AC-1811.14 | a fake HTTP server that records the methods, the variable `RAILHAND_ATLASSIAN_TOKEN=secret-token-123`, and a status request that waits 30 s | `open`, `load-from-jira`, `validate`, `changes`, and an abort of the signal during the slow request | only `GET` requests, no JSON of a result holds `secret-token-123`, and the abort ends the call at once |
| TC-1831 | AC-1802.4 | a bad property (a `schemaVersion` of 2, or a wrong shape) on one issue, a good start or story on another, and a part of the bad story | `findStarts`, `listChanged` and `listActive`, and `findStarts` with a Jira error that is not about the property | the bad issues are skipped with a `warn` line that has the issue and the property, the other issues are returned, no write is made, and the other error is still thrown |
| TC-1832 | AC-1806.1 | bold inside bold, italic inside italic and strike inside strike, also in a list item | convert to ADF | one text node with one mark of each type |
| TC-1833 | AC-1809.2 | Linux, a fake `xdg-open` that runs the "browser" in the foreground, and one that starts it in the background and ends | `atlassian login` | the login ends with exit 0 and no message, the browser process still runs, and `ctx.exec` is not used |
| TC-1834 | AC-1808.6 | published pages of a story, then a `schemaVersion` of 2 in the property of the root page or of a part page, with and without the story key | publish, read, new review, and publish of another story | `permanent` with the page ID and no write of the story. The other story is published |
| TC-1835 | AC-1807.3 | a fake Jira and Confluence that answer 502 to one write that is not idempotent, and 409 to a page update | the write | one request with `retries: 0`, and the error is `transient` |
| TC-1843 | AC-1801.31 | labelled issues that are assigned to the configured account (label added by another user), to another account and to nobody, in the modes `local`, `service` and `github-actions` | `findStarts` of two accounts | in `local` mode each account gets only its own issue with itself as owner, and no change log is read. The other modes get every issue |
| TC-1844 | AC-1801.31 | a started story that is assigned to another account and back, and a changed sub-task of such a story | `listActive`, `listChanged` and `findStarts` of both accounts | no account works on it while it is assigned to the other one, with one `warn` line. Back, the first account goes on after a restart. `service` mode lists it |
| TC-1845 | AC-1801.31 | an issue without the label that is assigned to another account, added by name | `acceptStart`, `save`, a new module instance | the label is added, the story stays with the account after the restart, `added` stays after `save`, and the assignee does not get it |
| TC-1846 | AC-1801.31 | an added story whose first save did not happen | `findStarts` of both accounts, then `acceptStart` of the found start | a start again only for the account that added it, and `added` stays |
| TC-1847 | AC-1801.31, AC-302.8 | a story with a record that is assigned to another account | an explicit `acceptStart` of its owner | the record is unchanged and `listActive` gives the story again |
| TC-1848 | AC-1805.31 | a question round and a comment of a user who is not the assignee or the reporter | `readAnswers` in `local` mode | the answer |
| TC-1849 | AC-1802.6 | a story with an own `jira.label` and another label, records in `DONE` and `CANCELLED` | `save` before the end, at the end and once more | no edit before the end, then one edit that removes the label and adds `<label>-done`. The other label stays and `load` gives the record |
| TC-1850 | AC-1802.6, AC-1802.7, AC-1803.4 | a user who may not edit issues | `save` of a `DONE` record, then the first poll of a new instance with the right, `check()`, and the settings check | `save` works with a `warn` line and the label stays until the poll moves it. `check()` and the settings check only warn |
| TC-1851 | AC-1802.7 | finished stories that still have the label, of two accounts, and one active story | `listActive`, `findStarts`, then `listChanged` in `local` and `service` mode | the first two write nothing. The poll moves the finished stories, in `local` mode only those of the configured account |
| TC-1852 | AC-1802.6, AC-1802.7 | a finished story that is reopened and gets the label again | `findStarts`, `listActive` and `listChanged` of a new instance | no start and not active, the poll moves the label again and the record stays |
| TC-1853 | AC-1802.8 | labelled sub-tasks, one with the property of a part and one without | `findStarts`, `listActive`, the first poll, a later poll and an explicit `acceptStart` | only the poll with a time filter keeps sub-tasks. The explicit start is `permanent` and writes nothing |
| TC-1854 | AC-1802.9 | a search that does not end and has a finished story on its first page | first poll | the story gets `<label>-done`, then the poll fails with kind `transient` |

## 5. Traceability

| FR | TC | Task |
|---|---|---|
| FR-1801 | TC-1801 to TC-1803, TC-1843 to TC-1846 | T-25 |
| FR-1802 | TC-1804, TC-1805, TC-1816, TC-1831, TC-1847, TC-1849 to TC-1854 | T-25 |
| FR-1803 | TC-1806 to TC-1808, TC-1850 | T-25 |
| FR-1804 | TC-1809 | T-25 |
| FR-1805 | TC-1810 (T-25), TC-1816 (T-25), TC-1817 (T-26), TC-1819, TC-1820, TC-1848 (T-25) | T-25, T-26 |
| FR-1806 | TC-1811 (T-25, T-26), TC-1832 (T-25) | T-25 (ADF), T-26 (storage format) |
| FR-1807 | TC-1812 (T-25), TC-1835 (T-25, T-26) | T-25, T-26 |
| FR-1808 | TC-1813, TC-1818, TC-1834 | T-26 |
| FR-1809 | TC-1814 (T-25, T-26, T-32), TC-1833 (T-26) | T-25 (`api-token`), T-26 (`oauth2-3lo`), T-32 (`oauth2-client-credentials`) |
| FR-1810 | TC-1815, TC-1821 | T-25 |
| FR-1811 | TC-1822 to TC-1830 | T-50 |
