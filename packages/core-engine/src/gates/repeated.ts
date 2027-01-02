/**
 * The values that are in the list more than once, each of them one time. Part numbers and task IDs come from agent output
 * and are used as keys, so a value that repeats would make one entry overwrite another one.
 */
export function repeated<T>(values: readonly T[]): T[] {
  return [...new Set(values.filter((value, index) => values.indexOf(value) !== index))];
}
