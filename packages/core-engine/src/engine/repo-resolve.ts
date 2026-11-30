import { formatRepoRef, parseRepoRef } from '@railhand/core-api';
import type { CodeHost } from '@railhand/core-api';

/**
 * Makes the function that turns the `repository` value of a story into `host:owner/name` (AC-814.2).
 * A value that is already `host:owner/name` stays. A key of `repositories.catalog` becomes its value.
 * A web URL becomes the repository of the first code host that reads it (`parseRepositoryUrl`).
 * Any other text stays as it is, so the first step that needs the repository can name it in its error.
 */
export function repositoryResolver(catalog: Record<string, string>, hosts: readonly CodeHost[]): (value: string) => string {
  return (value) => {
    const text = value.trim();
    if (parseRepoRef(text) !== undefined) return text;
    const mapped = Object.hasOwn(catalog, text) ? catalog[text] : undefined;
    if (mapped !== undefined) return mapped;
    for (const host of hosts) {
      const repo = host.parseRepositoryUrl(text);
      if (repo !== undefined) return formatRepoRef(repo);
    }
    return value;
  };
}
