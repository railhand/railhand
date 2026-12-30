import { join } from 'node:path';
import { readTextOr } from '../actions/json-file.ts';
import { parseDocument } from '../knowledge/frontmatter.ts';
import { knowledgeDirOf } from '../knowledge/kinds.ts';

const HEADING = /^#{1,6}\s+(.*?)\s*#*\s*$/;
const BULLET = /^\s*[-*+]\s+(.*?)\s*$/;
const SECTION_TITLES = new Set(['paths', 'protected paths']);

function clean(entry: string): string {
  const quoted = /^`([^`]+)`/.exec(entry) ?? /^"([^"]+)"/.exec(entry);
  return (quoted?.[1] ?? entry.split(/\s+/)[0] ?? '').replace(/^\.\//, '').trim();
}

function frontMatterPaths(data: Record<string, unknown>): string[] {
  const value = data.paths;
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

function sectionPaths(body: string): string[] {
  const found: string[] = [];
  let inSection = false;
  for (const line of body.split('\n')) {
    const heading = HEADING.exec(line);
    if (heading !== null) inSection = SECTION_TITLES.has((heading[1] ?? '').toLowerCase());
    else if (inSection) {
      const bullet = BULLET.exec(line);
      if (bullet?.[1] !== undefined) found.push(bullet[1]);
    }
  }
  return found;
}

/**
 * The paths that people protect in `overrides.md` (AC-408.2). The file has no fixed format, so the engine reads two places only:
 * the front matter key `paths` (a list), and the bullet list below a heading `Paths` or `Protected paths`. A path may be a folder (ends with `/`) or a glob.
 */
export function parseOverridePaths(text: string): string[] {
  const doc = parseDocument(text);
  const entries = doc === undefined ? sectionPaths(text) : [...frontMatterPaths(doc.data), ...sectionPaths(doc.body)];
  return [...new Set(entries.map(clean).filter((entry) => entry !== ''))];
}

/**
 * Reads `overrides.md` of a repository folder. A missing file gives no paths. Any other read error is thrown, because without the
 * paths the gates would let a change of a protected path through.
 */
export async function readOverridePaths(workDir: string, folder: string): Promise<string[]> {
  return parseOverridePaths(await readTextOr(join(knowledgeDirOf(workDir, folder), 'overrides.md'), ''));
}
