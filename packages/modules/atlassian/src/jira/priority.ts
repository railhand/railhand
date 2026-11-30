/** A priority of `GET /rest/api/3/priority`. The list is ordered from the highest to the lowest. */
export interface JiraPriority {
  id: string;
  name: string;
}

/**
 * Maps a Jira priority to 1 to 5 by its position in the list: the first is 1, positions after the fifth are 5
 * (AC-1810.2). A missing or unknown priority gives 3.
 */
export function priorityRank(list: readonly JiraPriority[], priority: { id: string; name: string } | null | undefined): number {
  if (priority === null || priority === undefined) return 3;
  const index = list.findIndex((entry) => entry.id === priority.id || entry.name === priority.name);
  return index < 0 ? 3 : Math.min(index + 1, 5);
}
