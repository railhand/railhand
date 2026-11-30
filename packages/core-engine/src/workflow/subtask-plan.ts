import type { PartRecord, Spec } from '@railhand/core-api';
import type { SubTaskPlan } from './actions.ts';
import { specHashOf } from './spec-docs.ts';

/** What an approved spec changes in the sub-tasks. */
export interface SubTaskChanges {
  /** New parts and changed parts, to create or to update. Unchanged parts are not in the list. */
  upsert: SubTaskPlan[];
  /** Numbers of the parts that the spec no longer has. Their sub-tasks are closed (AC-307.3). */
  close: number[];
}

function planOf(part: Spec['parts'][number], changed: boolean): SubTaskPlan {
  return {
    number: part.number,
    title: `[AI] ${String(part.number).padStart(2, '0')} ${part.title}`,
    slug: part.slug,
    delivers: part.delivers,
    requirementIds: part.requirementIds,
    dependsOn: part.dependsOn,
    specHash: specHashOf(part),
    ...(changed ? { changed: true } : {}),
  };
}

/**
 * Compares an approved spec with the parts of the record (AC-317.2). A new part is created. A part whose SHA-256 differs from `specHash`
 * goes back to `PLANNING`, except a part that is `DONE`. A part that is not in the spec any more is closed, never deleted (AC-307.3).
 * A part that was removed before and comes back is a changed part.
 */
export function planSubTasks(spec: Spec, parts: readonly PartRecord[]): SubTaskChanges {
  const upsert: SubTaskPlan[] = [];
  for (const part of spec.parts) {
    const old = parts.find((entry) => entry.number === part.number);
    if (old === undefined) upsert.push(planOf(part, false));
    else if (old.removed === true) upsert.push(planOf(part, true));
    else if (old.state !== 'DONE' && old.state !== 'CANCELLED' && old.specHash !== specHashOf(part)) upsert.push(planOf(part, true));
  }
  const close = parts.filter((old) => old.removed !== true && old.state !== 'DONE' && old.state !== 'CANCELLED' && !spec.parts.some((part) => part.number === old.number)).map((old) => old.number);
  return { upsert, close };
}
