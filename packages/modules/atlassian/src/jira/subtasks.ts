import type { SubTaskInput, SubTaskRef } from '@railhand/core-api';
import { markdownToAdf } from './adf.ts';
import { PROPERTY, readTracked, writeProperty, type PartProperty } from './properties.ts';
import { readFields } from './read.ts';
import type { JiraSession } from './session.ts';
import { setStatus } from './status.ts';
import { issuePath } from './types.ts';
import { projectOf } from './workflow.ts';

function propertyOf(storyKey: string, part: SubTaskInput): PartProperty {
  return { schemaVersion: 1, kind: 'part', storyKey, number: part.number, state: part.state, specHash: part.specHash };
}

/**
 * Finds the sub-task of a part by the story key and the part number in its property (AC-1802.3).
 * A sub-task that this instance made or saw before is read directly. The property is always read again,
 * so a sub-task that is gone or changed is not used. Then the `subtasks` field of the story is read. This is a
 * read of the issue itself and not of the search index, which can miss a sub-task that was created a moment ago (D-47).
 */
async function findSubTask(session: JiraSession, storyKey: string, number: number): Promise<{ key: string; property: PartProperty } | undefined> {
  const known = [...session.tracked].find(([, entry]) => entry.kind === 'part' && entry.storyKey === storyKey && entry.number === number)?.[0];
  const direct = known === undefined ? undefined : await readTracked(session, known);
  if (direct?.kind === 'part' && direct.storyKey === storyKey && direct.number === number && known !== undefined) return { key: known, property: direct };
  const story = await readFields(session, storyKey, 'subtasks');
  for (const issue of story.fields.subtasks ?? []) {
    const property = await readTracked(session, issue.key);
    if (property?.kind === 'part' && property.storyKey === storyKey && property.number === number) return { key: issue.key, property };
  }
  return undefined;
}

/**
 * `IssueTracker.upsertSubTask`: an existing sub-task is found by story key and part number before
 * anything is created. A new one gets its property in the create call, so a retry never makes a second one.
 */
export async function upsertSubTask(session: JiraSession, storyKey: string, part: SubTaskInput): Promise<SubTaskRef> {
  const wanted = propertyOf(storyKey, part);
  const found = await findSubTask(session, storyKey, part.number);
  if (found !== undefined) {
    const changed = found.property.specHash !== part.specHash;
    if (changed) {
      await session.client.json('jira', 'PUT', issuePath(found.key), { body: { fields: { summary: part.title, description: markdownToAdf(part.description) } } });
    }
    if (changed || found.property.state !== part.state) await writeProperty(session, found.key, PROPERTY, wanted);
    return { key: found.key, url: `${session.siteUrl}/browse/${found.key}`, created: false };
  }
  const created = await session.client.jira<{ key: string }>('POST', '/rest/api/3/issue', {
    body: {
      fields: {
        project: { key: projectOf(storyKey) },
        parent: { key: storyKey },
        issuetype: { name: session.jira.subTask.issueType },
        summary: part.title,
        description: markdownToAdf(part.description),
        labels: [session.jira.label],
      },
      properties: [{ key: PROPERTY, value: wanted }],
    },
    retries: 0,
  });
  session.tracked.set(created.key, { kind: 'part', storyKey, number: part.number });
  return { key: created.key, url: `${session.siteUrl}/browse/${created.key}`, created: true };
}

/** `IssueTracker.closeSubTask`: moves the sub-task to the status of `CANCELLED` (default `Closed`). */
export async function closeSubTask(session: JiraSession, key: string): Promise<void> {
  await setStatus(session, key, 'CANCELLED');
  const property = await readTracked(session, key);
  if (property?.kind === 'part' && property.state !== 'CANCELLED') await writeProperty(session, key, PROPERTY, { ...property, state: 'CANCELLED' });
}
