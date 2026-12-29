import { join } from 'node:path';
import { safeSegment, workPaths } from '../work/layout.ts';
import type { CoreKind } from './types.ts';

/** The categories of input files that decide when a file expires (FR-506). A change in one of them expires the file. */
export const KIND_CATEGORIES: Readonly<Record<CoreKind, readonly string[]>> = {
  profile: ['build', 'dependency', 'wrapper', 'tool', 'ci'],
  standards: ['tool', 'ci', 'markdown', 'ai'],
  limitations: ['build', 'dependency', 'lock', 'wrapper', 'ai', 'markdown'],
  glossary: ['markdown', 'ai'],
};

/** `<workDir>/repos/<repository>/knowledge`. */
export function knowledgeDirOf(workDir: string, repository: string): string {
  return join(workPaths(workDir).repoDir(repository), 'knowledge');
}

/**
 * `<clone root>/.knowledge/<key>` (AC-501.3, AC-803.7). The key is the `cloneKey` of the repository: the clone root can be shared by
 * several work folders, and a folder name of `repos/` is unique only inside one of them.
 */
export function sourceDirOf(cloneRoot: string, key: string): string {
  return join(cloneRoot, '.knowledge', safeSegment(key));
}

/** UTC time without milliseconds, for example `2026-10-18T09:12:00Z`. */
export function isoSeconds(date: Date): string {
  return date.toISOString().replace(/\.\d{3}Z$/, 'Z');
}
