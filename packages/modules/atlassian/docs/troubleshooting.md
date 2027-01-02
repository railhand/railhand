# atlassian: troubleshooting

Use this page to check that the module `atlassian` can reach Jira and Confluence, to read what the checks print and to fix the most common problems.

## Check the module

The module has one check. `railhand doctor` and the start of `railhand serve` run it. The command `railhand run-once` does not run it. The check only reads. It makes these calls:

1. It reads your Jira user with `GET /rest/api/3/myself`.
2. When `confluence.basePageId` is set, it reads that page, prints the key of its space and checks that the three names of `confluence.status` exist in the space.
3. For each key of `jira.projects`, it runs the workflow check of `check-workflow`. It reads the statuses and the rights of the project.

The checks need your credentials. Set the variables of your login method first, as in [Configuration](configuration.md).

1. Run the doctor:

   ```bash
   railhand doctor
   ```

2. Find the module line in the section `Module checks`. A good result looks like this:

   ```text
   Module checks:
     atlassian: ok (Jira user Jane Doe on https://yourcompany.atlassian.net. Confluence space ENG (base page 123456789))
   ```

3. Read the lines that start with `warning:` below the module line. Each warning names the project and the problem. When `jira.projects` is empty, you get this warning:

   ```text
       warning: No project is listed in jira.projects, so the workflow was not checked. Run "railhand atlassian check-workflow <project>".
   ```

4. A failed check prints `FAILED` and one line. The line has the Jira user and the space, then the problems. The problems about the Confluence status names come first. Then come the problems of each project, with the project key in front. A failed call, for example HTTP 401, gives only the error text. A failed check stops `railhand serve` with the start problem `Module atlassian: ...`.

The command `check-workflow` checks one project and the Confluence statuses. It changes nothing, so you can repeat it. Warnings go to the normal output and errors go to the error output.

```bash
railhand atlassian check-workflow PAY
```

A good result is one line and the exit code 0:

```text
The workflow of the project PAY is ready.
```

A bad result lists each problem on its own line:

```text
WARNING: The user may not delete its own attachments in the project PAY, so old copies of state-history.json stay on the issue.
ERROR: The status "Code Review" (state HUMAN_REVIEW) does not exist for the issue type Story.
ERROR: The user has no permission "Link issues" in the project PAY.
```

| Exit code | Meaning |
|---|---|
| 0 | The project is ready. Warnings can still print. |
| 1 | At least one `ERROR:` line. A status or a right is missing, or a Confluence status is missing. |
| 2 | Wrong call. Give exactly one project key. |

A warning does not stop the start. A missing `Needs Refinement` or answered status is a warning, because the labels `ai-needs-refinement` and `ai-refined` replace them.

A status of `jira.workflow.final` or `jira.workflow.transitionFields` that no story issue type and no sub-task of the project has also gives a warning, for example:

```text
WARNING: The status "Closed" (final) is not in the workflow of the project PAY, so it never shows that a person closed the issue.
```

Correct the name of the status. The default list of `final` is `[Closed, Done]`. When your project has no `Closed` status, set `final: [Done]` for the project under `jira.projects`.

## Common problems

Find the text that you see in the first column. The messages come from the module, except the `HTTP` lines that come from the core.

| What you see | Cause | Fix |
|---|---|---|
| `The environment variable RAILHAND_ATLASSIAN_TOKEN is not set or empty.` | The variable that `atlassian.auth.tokenEnv` or `atlassian.auth.emailEnv` names has no value in the shell that starts `railhand` | Export the variable and start again |
| `Must be the name of an environment variable` in the config check | A key that ends with `Env` holds a value, or a name with a small letter or a space | Write the name of the variable, for example `RAILHAND_ATLASSIAN_TOKEN` |
| `HTTP 401 from https://...` | The e-mail or the token is wrong, or the token has expired. A scoped token also fails without `atlassian.auth.cloudId`. | Make a new token. For a scoped token set `atlassian.auth.cloudId`. |
| `HTTP 403 from https://...` | The account lacks a right in the project or in the space, or it has no access to the product | Give the account the rights from the page [overview](overview.md). Run `check-workflow` again. |
| `HTTP 404 from https://...` | `atlassian.siteUrl`, a project key or `confluence.basePageId` is wrong, or the account cannot see it | Check the three values in the browser |
| `HTTP 429 from https://...` | Jira or Confluence limits the rate of calls | Wait. The core repeats the call, and the engine tries the action again later. |
| `The status "X" (state S) does not exist for the issue type T.` | The status map names a status that the workflow of the project does not have for this issue type | Add the status in Jira, or map the state to another status in `jira.workflow`, or use `""` for no change |
| `warning: jira.workflow.story has the key "X", which is not a state, so it has no effect.` | A typo or the wrong map. The keys of `story` are story states and the keys of `subTask` are part states, in capital letters. | Fix or remove the key. See [the default status map](configuration.md#the-default-status-map). |
| `The user has no permission "Create attachments" in the project PAY.` and the same for `"Link issues"` | The account lacks the right in this project | Ask the project administrator for the right |
| `The user has no permission "Edit issues" in the project PAY, so finished stories keep the label jira.label.` (a warning) | The account may not edit issues in this project | Ask the project administrator for the right |
| `The project PAY has no sub-task issue type named "Sub-task" (jira.subTask.issueType).` | The issue type name differs in your project | Set `jira.subTask.issueType` to the real name |
| `The project PAY has no story issue type.` | The project has only sub-tasks and epics | Use a project with a story type such as `Story` |
| `BLOCKED: the story PAY-12 has no direct transition from "A" to "B". Add the transition to the Jira workflow or change jira.workflow.` | The Jira workflow has no transition from the current status straight to the target | Add the transition, or map the state to a status that you can reach |
| `The Confluence status "Approved" (confluence.status.approved) does not exist in the space ENG. Add it in the space settings or change the name.` | The space has no page status with this name | In the space settings, open the content statuses and add it, or change the name in `confluence.status`. The API cannot add it. |
| `confluence.basePageId is not set, so no spec page can be published or read.` | The key is missing | Set `confluence.basePageId` to the ID of the base page |
| `The spec of PAY-12 was not published to Confluence, so it has no review yet.` | The engine asked for a review before the spec pages exist, or someone moved or deleted the root page | Wait for the next publish, or check that the root page is still a child of the base page |
| `The part slug "X" is not allowed.` | A part slug has capital letters or other characters | The slug comes from an agent result. Start the step again. Report it when it repeats. |
| `No Jira user has the email X (atlassian.userEmail).` | The e-mail is wrong, or the profile hides it | Set `atlassian.userEmail` to the e-mail of your Jira account, or remove the key |
| `No Atlassian login was found in <path>. Run "railhand atlassian login".` | The method is `oauth2-3lo` and `oauth.json` is missing | Run `railhand atlassian login` |
| `The Atlassian login could not be refreshed (...). Run "railhand atlassian login".` | The refresh token expired, because the login was not used for about 90 days, or someone removed the app access | Run `railhand atlassian login` again |
| `The Atlassian token request was refused (...)` | The method is `oauth2-client-credentials` and the client ID or the secret is wrong, or the credential was removed | Check the two variables that the message names |
| `The account has no access to https://yourcompany.atlassian.net. Sites of this account: ...` | You chose another site in the browser, or the account is not on this site | Check `atlassian.siteUrl`. For `oauth2-3lo` run the login again and choose the right site. |
| `The token file ... has schemaVersion N` | Another version of `railhand` wrote `oauth.json` | Use the newer `railhand`, or delete the file and run the login on purpose |
| `The port 8977 is busy. ...` | Another program uses the callback port | Stop it, or change `atlassian.auth.callbackPort` and the callback URL of the OAuth app to the same free port |
| `The login is only for atlassian.auth.method oauth2-3lo. This config uses api-token.` | You ran `railhand atlassian login` with another method | Run the login only with `oauth2-3lo` |
| `The property railhand of PAY-12 has schemaVersion 2 ...` or `... has a shape that this module does not know` | Someone changed the property of the issue, or a newer `railhand` wrote it | Use the newer `railhand`, or fix or remove the property by hand. The poll skips the issue and writes a warning until you do. `run-once` exits with code 1 and names the story until you do. |
| `The property railhand-key of the Confluence page 12345 ("PAY-12: ...") has schemaVersion 2.` | A newer `railhand` wrote the spec pages of this story | Use the newer `railhand` |
| `The property railhand of PAY-12 has N bytes. Jira accepts at most 32768.` | The record is too large, also after the history is cut to 20 entries | Report it. The record of this story cannot be saved. |
| `The file X has N bytes. The site accepts at most M bytes per attachment.` or `Attachments are turned off on this Jira site.` | The Jira site limits or forbids attachments | Ask the site administrator, or make the file smaller |
| `The Jira search has more than 2000 issues. Reading stopped at the page limit ...` | More than 2000 stories (sub-tasks do not count) carry the label | The poll moves the finished stories that it could read to `<label>-done` and tries again. When most stories are still open, or belong to other people in `local` mode, remove the label from old issues. The error is `transient`, so the engine tries again. |
| `The label of a finished story cannot be changed ...` | The account may not edit the issue. Some Jira workflows also lock issues in a closed status | Give the account the right "Edit issues", or change the label of the story to `<label>-done` by hand. The next start of the orchestrator tries again. |
| `The answer of the server is not a list: the field "issues" is missing.` | Atlassian sent an answer in another shape, for example a proxy page | Check the network and the proxy. Report it when it repeats. |
| `The answer of the server to /rest/api/3/... is not valid JSON.` | The answer is not from Jira or Confluence, for example a login page of a proxy | Check `atlassian.siteUrl`, the network and the proxy |
| `The answer of the server to /rest/api/3/... did not arrive in full` | The connection dropped while the answer arrived | Nothing. The error is `transient`, so the engine tries again. |

Some problems give no message. Use this table for them.

| What you see | Cause | Fix |
|---|---|---|
| Nothing happens after you add the label | The label is not `jira.label`. Or in `local` mode you are not the assignee of the issue. Or the issue already has a property `railhand` with a record. | Check the label. Assign the issue to yourself, or run `railhand start <KEY>`. Check that the issue is not a tracked story. |
| A started story stops and is no longer in the list | In `local` mode the story is assigned to another person or to nobody | Assign it to yourself again, or run `railhand start <KEY>`. See [Which stories are yours](how-it-works.md#which-stories-are-yours). |
| `The story is assigned to you, but another account started it, so this orchestrator does not work on it` | Another person started the story on their own computer, and the work files are there | The other person goes on with it, or delete the issue property `railhand` to start again from the beginning. |
| The questions do not move after your answer | The status is not the answered status, or the answers do not start with `Q1:` on their own lines, or the answer comment came before the question comment | Write `Q1: B` on a new line for each question in a comment after the questions. Set the status `Refined`. |
| A status change by a person has no effect | Only four signals count: `Needs Refinement`, the answered status, `BLOCKED` and the statuses of `jira.workflow.final`. Other changes are only logged. | Use one of the four statuses, or check the status map |
| The spec review stays `pending` | The status name differs from `confluence.status`, or you set it on a child page, or you only wrote comments | Set the status on the root page. Use the names of `confluence.status`. The names ignore case. |
| No comment with a mention appears | The notification has no story, so the notifier only logs it. Or the post failed, and the dispatcher logged it. | Look in the logs. See [Troubleshooting of the engine](../../../core-engine/docs/guide/troubleshooting.md). |
| The module still uses an old status name | The module reads the statuses of a project once for each start | Restart `railhand serve` after you change the Jira workflow |
| A light gray line `railhand:...` at the end of a comment | This is the marker of the module. Jira cannot hide text, so it shows as a small gray paragraph. | Do not delete it. The module uses it to find its own comments and to avoid a second comment. |
| `No config key matches this variable (none)` for `RAILHAND__ATLASSIAN__AUTH__METHOD` or `RAILHAND__JIRA__PROJECTS__PAY` | Only the whole block or the whole map has a variable. A key inside `atlassian.auth` or inside a map with free keys has none. | Set the whole block or map as YAML text, for example `RAILHAND__JIRA__PROJECTS='{PAY: {}}'`. See [Configuration](configuration.md#environment-variables-and-secrets). |

## Next steps

- [Configuration of the module](configuration.md)
- [How the module works](how-it-works.md)
- [Troubleshooting of the engine](../../../core-engine/docs/guide/troubleshooting.md)
