import { formatRepoRef, parseRepoRef } from '@railhand/core-api';
import type { CodeHost } from '@railhand/core-api';

interface CatalogRepository {
  readonly canonical: string;
  readonly owner: string;
  readonly name: string;
}

function catalogRepositories(catalog: Record<string, string>): CatalogRepository[] {
  const repositories: CatalogRepository[] = [];
  for (const value of Object.values(catalog)) {
    const ref = parseRepoRef(value);
    if (ref !== undefined) repositories.push({ canonical: formatRepoRef(ref), owner: ref.owner, name: ref.name });
  }
  return repositories;
}

/** The canonical repository of an `owner/name` text when exactly one catalog entry has that owner and name. */
function shortRepository(repositories: readonly CatalogRepository[], text: string): string | undefined {
  const matches = repositories.filter((repository) => `${repository.owner}/${repository.name}` === text);
  return matches.length === 1 ? matches[0]?.canonical : undefined;
}

/** True for the short form `owner/name`, which only the catalog may resolve. */
function isShortRepository(text: string): boolean {
  return /^[^:/\s]+\/[^:/\s]+$/.test(text);
}

/**
 * Makes the pure function that turns a repository value into `host:owner/name` (AC-814.2, AC-814.4).
 * A value that is already `host:owner/name` stays. A key of `repositories.catalog` becomes its value.
 * A web URL becomes the repository of the first code host that reads it (`parseRepositoryUrl`).
 * A catalog value must itself be a valid `host:owner/name`. The short form `owner/name` is accepted only when
 * exactly one catalog entry has that owner and name. Any other text gives `undefined`.
 */
export function repositoryNormalizer(catalog: Record<string, string>, hosts: readonly CodeHost[]): (value: string) => string | undefined {
  const repositories = catalogRepositories(catalog);
  return (value) => {
    const text = value.trim();
    if (text === '') return undefined;
    if (parseRepoRef(text) !== undefined) return text;
    if (Object.hasOwn(catalog, text)) {
      const mapped = catalog[text];
      return mapped !== undefined && parseRepoRef(mapped) !== undefined ? mapped : undefined;
    }
    if (isShortRepository(text)) return shortRepository(repositories, text);
    for (const host of hosts) {
      const repo = host.parseRepositoryUrl(text);
      if (repo === undefined) continue;
      const canonical = formatRepoRef(repo);
      if (parseRepoRef(canonical) !== undefined) return canonical;
    }
    return undefined;
  };
}

/**
 * Turns the `repository` value of a story into `host:owner/name` (AC-814.2).
 * A value that no form fits stays as it is, so the first step that needs the repository can name it in its error (AC-814.3).
 */
export function repositoryResolver(catalog: Record<string, string>, hosts: readonly CodeHost[]): (value: string) => string {
  const normalize = repositoryNormalizer(catalog, hosts);
  return (value) => normalize(value) ?? value;
}
