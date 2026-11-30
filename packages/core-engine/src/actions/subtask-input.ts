import type { PartRecord, SpecPart, SubTaskInput } from '@railhand/core-api';
import type { SubTaskPlan } from '../workflow/actions.ts';

/** The input of `upsertSubTask` for one part: the title, the description with goal, requirement IDs and spec link (AC-307.1). */
export function subTaskInput(plan: SubTaskPlan, link: string | undefined, extra: Partial<Pick<SubTaskInput, 'state' | 'branch' | 'pr'>> = {}): SubTaskInput {
  const description = [`Goal: ${plan.delivers}`, `Requirements: ${plan.requirementIds.join(', ')}`, ...(link === undefined ? [] : [`Spec: ${link}`])].join('\n');
  return { number: plan.number, title: plan.title, description, state: 'PLANNING', specHash: plan.specHash, requirementIds: plan.requirementIds, dependsOn: plan.dependsOn, ...extra };
}

/** The sub-task plan of a part from its record. The spec part gives the goal and the requirement IDs, when it is known. */
export function planSubTaskOf(part: PartRecord, specPart?: SpecPart): SubTaskPlan {
  return {
    number: part.number,
    title: part.title,
    slug: part.slug,
    delivers: specPart?.delivers ?? part.title,
    requirementIds: specPart?.requirementIds ?? [],
    dependsOn: part.dependsOn,
    specHash: part.specHash,
  };
}
