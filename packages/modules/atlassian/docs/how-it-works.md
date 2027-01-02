# atlassian: how it works

Use this page to follow one story through Jira and Confluence, to see what the module stores and where, and to know its limits. After it, you can predict what the module writes to your systems.

## Main flow

You add a label to a Jira issue. The module finds the issue, keeps the state of the story in a property of the issue and asks questions in a comment. After you answer, the module publishes the spec as Confluence pages. When you approve the spec, it makes a sub-task for each part.

Figure: one story from the Jira label to the sub-tasks. Green steps are code of the module.

```mermaid
flowchart TB
  subgraph S1["1. Jira Intake and Question Round"]
    direction LR
    LBL["Person adds<br/>railhand label"]:::person --> FIND["findStarts + acceptStart<br/>writes property railhand"]:::data
    FIND --> Q["postQuestions +<br/>jira-mention comment"]:::module
    Q --> ANS["Person replies Q1..Qn<br/>and sets status Refined"]:::person
  end

  subgraph S2["2. Confluence Spec Review"]
    direction LR
    PUB["publishSpec<br/>root + part + log pages"]:::module --> CONF["Confluence root page<br/>status: Ready for review"]:::external
    CONF --> REV["Person sets Approved<br/>or Changes requested"]:::person
    REV -->|changes requested| PUB
  end

  subgraph S3["3. Jira Sub-Tasks and Delivery"]
    direction LR
    SUB["upsertSubTask +<br/>setBlockedBy links"]:::module --> JIRA["Sub-tasks track each part<br/>to HUMAN_REVIEW and DONE"]:::external
  end

  S1 -->|readSignals + readAnswers| S2
  S2 -->|readReview: approved| S3

  style S1 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S2 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  style S3 fill:none,stroke:#8B949E,stroke-width:1.5px,stroke-dasharray:5 5
  classDef person fill:#EBDDFB,stroke:#7B3FC4,color:#1A1A1A
  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A
  classDef data fill:#FFF6B3,stroke:#B39B00,color:#1A1A1A
  classDef external fill:#E6E6E6,stroke:#666666,color:#1A1A1A
```

Legend: purple is a person, green is a step of the module, yellow is stored data and gray is an outside system.

The engine decides each step. The module only does what the engine asks, and it saves the state with `save` after each step. The same story passes these points:

1. The module reads the Jira issue. The label is `jira.label`, and the default is `railhand`. In `local` mode the story must be assigned to you, or you must add it by name. See [Which stories are yours](#which-stories-are-yours).
2. The status of the issue follows the state of the story, as the status map says. For example, `ANALYZING` gives `In Progress`.
3. A question round is one comment. You answer in one comment with lines such as `Q1: B`, and you set the status `Refined`. The module never sets `Refined` itself.
4. When the spec is ready, the module writes one root page, one page for each part and a page "Clarifications log". The root page gets the status `Ready for review`.
5. You read the pages and write comments. You set the status of the root page to `Approved` or `Changes requested`. Comments alone change nothing.
6. After the approval, the engine asks for one sub-task for each part. The sub-task status follows the state of the part. The story ends in `HUMAN_REVIEW`, and you review and merge the pull requests on the code host.

## Functions

Each group below is one part of a port. The names in code are the names of the port methods in `core-api`.

## Which stories are yours

Several people can run `railhand` on their own computers with one Jira project and one label. In `local` mode each orchestrator works only on the stories of one Jira account: `atlassian.userEmail`, else the user of the credentials. Give each person an own account, because two processes with the same account work on the same stories. The other modes work on every story with the label.

A story is yours in these cases:

- The issue has the label and **you are its assignee**. The reporter and the person who added the label do not count. The assignee of a sub-task does not count.
- **You added it by name**, with `railhand start <KEY>` or in the web page. The assignee can be another person or nobody. The module adds the label and keeps this choice in the issue, so it stays after a restart. To stop the story, use `railhand cancel <KEY>`.

A started story stays with the account that started it, because its spec, plans and agent results are in the work folder on that computer.

| What happens to a started story | Your orchestrator | The orchestrator of the new assignee |
|---|---|---|
| It is assigned to another person or to nobody (and you did not add it by name) | It takes no further step. An agent run that is active ends normally. The web page and `lead status` do not list the story. | It does not take the story over. It writes one warning to its log. |
| It is assigned to you again | It goes on from the saved state. | Nothing |

Some Jira workflows change the assignee when the status changes, for example to a tester. Then your orchestrator stops work on the story. Assign the story to yourself again, or run `railhand start <KEY>` to keep it whoever is the assignee.

To give a started story to another person for good, delete the issue property `railhand` of the story with the Jira REST API. Then the orchestrator of the new assignee starts it again from the beginning. The branches, pull requests and sub-tasks of the first run stay, so close or remove them first.

Any person who can comment on the issue can answer the questions.

### Issues and signals

These methods find stories and read what people change.

- Find new stories. The method `findStarts` searches with the JQL `labels = "railhand" AND issuetype not in subTaskIssueTypes() ORDER BY created DESC`, so a sub-task is never a start. An issue is a start when it has no property `railhand`, or when its property has no record yet. The owner is the person who added the label. When the change log has no such entry, the owner is the reporter, else `unknown`. In `local` mode the module gives only your stories, and you are the owner.
- Accept a story. The method `acceptStart` writes the property with the owner. From then on the issue is a tracked story. A story that a person added by name also gets the flag `added` and the label. A sub-task cannot be added by name: the start fails and names the issue.
- Poll for changes. The method `listChanged` runs one query for each poll. It uses the time of the last good poll minus 5 minutes, in the time zone of your Jira user. The first poll has no time filter, leaves out sub-tasks and reads the oldest stories first. In a later poll a changed sub-task gives the key of its story.
- Read an issue. The method `readIssue` reads the title, the text, the comments, the links, the attachments, the labels and the priority. It does not list the module's own file `state-history.json`. A type of `jira.bugIssueTypes` gives the kind `bug`. The priority is the position in the Jira priority list from 1 to 5, and a missing priority is 3.
- Read signals. The method `readSignals` compares the Jira status with the expected one. It reads the status in this order: `Needs Refinement` gives `needs-refinement`, the answered status gives `answered`, `BLOCKED` gives `pause` and a status of `jira.workflow.final` gives `final`. Any other change is only logged.
- Find a person. The method `findUserByEmail` takes only an active account of the type `atlassian`. The method `currentUser` gives the account of `atlassian.userEmail`, else the user of the credentials.
- Change the status. The method `setStatus` is explained in the next part.

### The status map and the fields

The status map says which Jira status belongs to a state. The module builds the map of a project in three layers. The first layer is the default map ([see the table](configuration.md#the-default-status-map)). The second layer is `jira.workflow`. The third layer is `jira.projects.<KEY>.workflow`, which only changes the keys that it names.

A value is a status name or a status ID. The name ignores case. An empty value `""` and a state without an entry both mean no change. The method `setStatus` works in these steps:

1. It reads the issue. The issue type tells a story from a sub-task, and the current status tells if a call is needed.
2. It looks up the target status for the state. When there is none, or the issue is there already, it stops.
3. It reads the transitions of the issue. It takes the one that leads straight to the target status.
4. It sends the transition once. It adds the fields of `jira.workflow.transitionFields` for the target status, for example `resolution`. The values of `resolution` and `priority` go as `{ name }`, and other values go as you wrote them.
5. When no transition leads straight to the target, it fails with a permanent error that starts with `BLOCKED:` and names both statuses. The engine then blocks the story or the part.

When `NEEDS_REFINEMENT` maps to `""` or to a status that the project does not have, the module adds the label `ai-needs-refinement` instead. A person who replaces it with `ai-refined` gives the signal `answered`. The label `ai-refined` also gives `answered` when the project has no answered status. Any later `setStatus` of the story to another state removes both labels.

### State in issue properties

The `StateStore` keeps the record of a story in the Jira issue property `railhand`, so no database is needed.

- Save. The method `save` writes the record with the last 20 history entries. It adds 1 to `revision`. With more than 20 entries it first uploads the full history as the attachment `state-history.json`.
- Load. The method `load` reads the property. When the history is longer than the entries in the property, it reads the attachment with the highest ID. A copy with content that does not fit the record is skipped, and the next older copy is read. A missing attachment gives a warning and the last entries only. A failed download, for example HTTP 503, fails the load, and the engine tries again later.
- List. The method `listActive` searches for the label, without sub-tasks, and reads the property of each issue. It skips stories in `DONE` or `CANCELLED`. In `local` mode it also skips the stories that are not yours.

### Finished stories

A story in `DONE` or `CANCELLED` loses the label `jira.label` and gets the label `<jira.label>-done`, by default `railhand-done`. The module changes both labels in one edit when it saves the final state. So the searches by the label see only open work, and the limit of 2000 issues does not count finished stories.

- A finished story does not start again. This is also true when you reopen it in Jira or add the label `railhand` again: the next poll moves the label back. Make a new issue for new work.
- Stories that finished with an earlier version still have the old label. The first poll after a start moves them. The same happens when the edit did not work, for example without the right to edit the issue.
- In `local` mode your orchestrator changes only the labels of stories that your account started. Stories of other people are moved by their own orchestrators.
- `railhand run-once --list-due` and `--dry-run` change no label.

### Question rounds as comments

- Post. The method `postQuestions` writes one comment for each round. Each question is `Q1`, `Q2` and so on, with a context text and options with the letters `A`, `B` and so on. The last letter is always "other". The comment mentions the people that the engine names.
- Find again. The module looks for the marker of the round before it posts, so a repeat never makes a second comment. A round has the marker `railhand:<key>:round-<n>`. The approval round of a repository profile has `railhand:<key>:approval-<n>`.
- Read. The method `readAnswers` reads the comments after the question comment. It takes lines that start with `Q<n>:`, also with `.`, `)` or ` -` after the number. A later answer to the same question wins. It skips comments of the module.
- Free messages. The method `postMessage` posts a comment with a marker that the engine gives. It also checks the marker first.

### Spec pages in Confluence

- Publish. The method `publishSpec` makes or updates one root page under `confluence.basePageId`. Under it come one page for each part and the page "Clarifications log". Then it sets the status `confluence.status.review` on the root page.
- Titles. The root page is `<key>: <first heading of the index>`. A part page is `<key> part NN: <title>`. The log page is `<key> Clarifications log`. A title has at most 255 characters.
- Read the review. The method `readReview` reads the status of the root page. The name `confluence.status.approved` gives `approved`. The name `confluence.status.changes` gives `changes-requested`. Anything else, also no status, gives `pending`.
- Comments. It reads the footer and inline comments of the root page and of each spec page. It leaves out resolved comments. The file of a comment is `NN-<slug>.md` for a part and `decisions.md` for the log page.
- New round. The method `startNewReview` sets the status of the root page back to `confluence.status.review`.

### Sub-tasks and links

- Sub-tasks. The method `upsertSubTask` finds the sub-task of a part by the story key and the part number. It reads the `subtasks` field of the story and the property of each one. When nothing is found, it creates the sub-task with the issue type `jira.subTask.issueType`, the label of the story and the property in the same call. A changed spec updates the title and the text.
- Close. The method `closeSubTask` moves the sub-task to the status of `CANCELLED` and saves the state in its property.
- Links. The method `setBlockedBy` makes links of the type `jira.subTask.linkType`. It keeps the keys of its own links in the property `railhand-links` and removes only these. A link that a person made stays.
- Attachments. The method `attach` uploads the new file first. Then it deletes the old files with the same name. A failed upload keeps the old file.

### Mentions

The notifier `jira-mention` posts one comment on the Jira issue of the story for each notification. The comment has a mention for each person and ends with the marker `railhand:<key>:notify-<kind>-<time in ms>`. A notification without a story is only logged. The module sends the post once. A failed post is logged and not repeated by the module.

### Commands

- `railhand atlassian check-workflow <project>` checks the status map and the rights of one project. The page [Troubleshooting](troubleshooting.md) shows its output. With `confluence.basePageId` it also checks the three Confluence status names.
- `railhand atlassian login` is for `oauth2-3lo`. It opens the browser, waits for the redirect on `127.0.0.1` and saves the tokens. It waits 5 minutes at most. On Linux it starts `xdg-open` in its own process group and never stops it, so a browser that `xdg-open` started stays open.

## Files and data

The module needs no database. It keeps data in Jira, in Confluence and in one local file.

| Where | Name | What it holds |
|---|---|---|
| Jira issue property of a story | `railhand` | `schemaVersion`, `kind: story`, the owner, `historyTotal` and the record with the last 20 history entries |
| Jira issue property of a sub-task | `railhand` | `schemaVersion`, `kind: part`, the story key, the part number, the part state and `specHash` |
| Jira issue property | `railhand-links` | The keys of the blockers whose link the module made |
| Jira attachment | `state-history.json` | The full history, only when it has more than 20 entries |
| Jira comments | the hidden marker | The last paragraph of a comment, in a light grey color. It is not really hidden. |
| Jira labels | `jira.label`, `<jira.label>-done`, `ai-needs-refinement`, `ai-refined` | The start label, the label of a finished story, and two labels for a project without the two statuses |
| Confluence pages | the page property `railhand-key` | `schemaVersion`, the key, the role (`root`, `part` or `clarifications`), the part number and slug, and `contentHash` |
| Local file | `<workDir>/modules/atlassian/oauth.json` | The tokens of `oauth2-3lo`. The mode is 600. On Windows the file is `.railhand/atlassian-oauth.json` in your user folder. |

The markers have these forms:

| Marker | Where it is used |
|---|---|
| `railhand:<key>:round-<n>` | The comment of a question round |
| `railhand:<key>:approval-<n>` | The comment of an approval round |
| `railhand-questions: <id>, <id>` | A paragraph before the marker, so `readAnswers` can map `Q1` and `Q2` to the question IDs |
| `railhand:<key>:notify-<kind>-<ms>` | The comment of the notifier `jira-mention` |

The module never writes a token or a secret to Jira, to Confluence, to a log or to YAML. The tokens of `oauth2-client-credentials` stay in memory only.

## Limits and safety

### Limits

| Area | Limit |
|---|---|
| HTTP | Each call has a time limit of 30 seconds. The core repeats a `transient` error at most 3 times, with waits of 1, 2 and 4 seconds or the time from `Retry-After`. A wait over 60 seconds is not waited for. |
| Rate limit | Jira Cloud answers HTTP 429 with `Retry-After`. The error is `transient`, so the call is repeated or the engine tries the action again later. |
| Search | 100 issues for each page, at most 20 pages (2000 issues). `findStarts` logs a warning. `listChanged` and `listActive` fail with a `transient` error, because a cut list would lose changes. |
| Issue property | At most 32768 bytes. A larger record fails with a `permanent` error that names the size. |
| History | The last 20 entries are in the property. The full history is in `state-history.json`. |
| Attachment | The limit of the site from `GET /rest/api/3/attachment/meta`. A larger file fails before anything changes. |
| Text size | A text for Jira over 30000 characters is cut with a short note, because Jira accepts at most 32767. |
| Comments | 100 for each call in Jira and in Confluence. A Confluence page list has 50 pages for each call. |
| Page title | At most 255 characters. |
| Statuses | The statuses of a project are read once for each module start. After a workflow change in Jira, restart `railhand serve`. |

### Idempotency

The engine can repeat an action, so each write must be safe to repeat.

- A comment has a marker. The module looks for it before it posts.
- A sub-task is found again by the story key and the part number. A new sub-task gets its property in the create call.
- A transition and a link are sent once. A repeat sees that the status or the link exists.
- A Confluence page is found again by the property `railhand-key`. A page with the same `contentHash` gets no write, so no new version. A page with the same title and no property is taken over.
- The module sends these writes once and without retries: the transition, the comment, the sub-task create, the upload, the link create, and the page create, update and property writes. HTTP 409 on a Confluence write is `transient`, so the engine lists the pages again and repeats the action.
- The `jira-mention` comment has no lookup, because a notification has no stable ID. A second attempt of the dispatcher can post a second comment.

### Safety rules

- The login values are read from the variables at each call. They go only to the host of `atlassian.siteUrl` or to the gateway `api.atlassian.com`.
- The module never sets the answered status and never deletes a Confluence page. A part that a later spec drops keeps its page.
- The module never removes a link that a person made.
- A property with a `schemaVersion` above 1, or with an unknown shape, is a `permanent` error. The module never treats such an issue as new and never overwrites it. The poll skips such an issue and writes a warning. `load` of that story still fails until a person fixes the property.
- A Confluence page of the story with a `railhand-key` property of a `schemaVersion` above 1 is a `permanent` error. The module never adopts or overwrites such a page.
- A part slug must match `^[a-z0-9][a-z0-9-]{0,62}$`, because it comes from an agent result.
- A link or an image in a Jira text keeps its link only for `http`, `https` and `mailto`. Other targets become plain text.
- The browser login uses a random `state` value and a server on `127.0.0.1` that stops after the login. The browser program gets only a short list of environment variables.
- The file `oauth.json` is written to a temp file and renamed. A file with another `schemaVersion` is never replaced.
- The settings section sends only `GET` requests.
- A local path below the home folder holds the account name of your computer. The module writes the home folder as `~` in everything that it sends to Jira and Confluence: comments, sub-tasks, pages, issue properties and text attachments. A URL stays as it is.

## Next steps

- [Troubleshooting](troubleshooting.md)
- [Configuration of the module](configuration.md)
- [The README of the module](../README.md)
