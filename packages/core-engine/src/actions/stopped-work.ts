import type { ActionScope } from '../workflow/actions.ts';

/**
 * What the failed and waiting actions of one run of the executor stop (AC-702.6, AC-702.9 to AC-702.11). An action of a part stops
 * the later actions and the units of that part. An action of the story, without `partKey`, stops the whole story.
 */
export class StoppedWork {
  readonly #stories = new Set<string>();
  /** The stopped parts by story key. */
  readonly #parts = new Map<string, Set<number>>();

  /** Notes an action that failed or waits. */
  add(storyKey: string, action: ActionScope): void {
    if (action.partKey === undefined) {
      this.#stories.add(storyKey);
      return;
    }
    const parts = this.#parts.get(storyKey) ?? new Set<number>();
    for (const part of [action.partKey, ...(action.alsoStops ?? [])]) parts.add(part);
    this.#parts.set(storyKey, parts);
  }

  /** True when the action must not run in this run. */
  stopsAction(storyKey: string, action: ActionScope): boolean {
    if (action.afterParts === true && this.#parts.has(storyKey)) return true;
    return this.stopsPart(storyKey, action.partKey);
  }

  /** True when the work of the part is stopped. Without a part number it asks for the work of the story itself. */
  stopsPart(storyKey: string, partNumber?: number): boolean {
    return this.#stories.has(storyKey) || (partNumber !== undefined && this.#parts.get(storyKey)?.has(partNumber) === true);
  }
}
