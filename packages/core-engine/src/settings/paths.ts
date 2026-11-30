/**
 * True when a config path matches a pattern of `configPaths` (AC-215.1). The pattern has dotted segments, `*` is exactly one
 * segment, and the other segments must be equal. The number of segments must be the same, so a prefix is not a match.
 */
export function matchConfigPath(pattern: string, path: readonly string[]): boolean {
  const parts = pattern.split('.');
  return parts.length === path.length && parts.every((part, index) => part === '*' || part === path[index]);
}
