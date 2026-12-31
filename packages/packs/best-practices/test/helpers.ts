import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDocument } from '@railhand/core-engine';

/** The folder of the pack (the folder that has `package.json`). */
export const PACK_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The technologies of AC-2101.1 with the part of their rule IDs (`BP-<TECH>-NNN`) and their version model. */
export const TECHNOLOGIES: readonly { folder: string; tech: string; model: 'minor' | 'major' }[] = [
  { folder: 'kotlin', tech: 'KOTLIN', model: 'minor' },
  { folder: 'java', tech: 'JAVA', model: 'major' },
  { folder: 'spring-boot', tech: 'SPRINGBOOT', model: 'minor' },
  { folder: 'grpc', tech: 'GRPC', model: 'minor' },
  { folder: 'webflux', tech: 'WEBFLUX', model: 'minor' },
  { folder: 'python', tech: 'PYTHON', model: 'minor' },
  { folder: 'javascript', tech: 'JAVASCRIPT', model: 'major' },
  { folder: 'typescript', tech: 'TYPESCRIPT', model: 'minor' },
  { folder: 'junit', tech: 'JUNIT', model: 'major' },
  { folder: 'android', tech: 'ANDROID', model: 'major' },
  { folder: 'angular', tech: 'ANGULAR', model: 'major' },
  { folder: 'gradle', tech: 'GRADLE', model: 'major' },
  { folder: 'ktor', tech: 'KTOR', model: 'major' },
  { folder: 'maven', tech: 'MAVEN', model: 'major' },
  { folder: 'micronaut', tech: 'MICRONAUT', model: 'major' },
  { folder: 'nodejs', tech: 'NODEJS', model: 'major' },
  { folder: 'quarkus', tech: 'QUARKUS', model: 'major' },
  { folder: 'react', tech: 'REACT', model: 'major' },
  { folder: 'vue', tech: 'VUE', model: 'major' },
];

/** One Markdown file of the pack. */
export interface PackFile {
  folder: string;
  file: string;
  path: string;
  text: string;
}

/** Every `<technology>/<file>.md` of the pack, sorted. The folder `history` is not read. */
export function packFiles(): PackFile[] {
  const result: PackFile[] = [];
  for (const entry of readdirSync(PACK_ROOT).sort()) {
    const folder = join(PACK_ROOT, entry);
    if (entry === 'history' || !TECHNOLOGIES.some((item) => item.folder === entry) || !statSync(folder).isDirectory()) continue;
    for (const file of readdirSync(folder).filter((name) => name.endsWith('.md')).sort()) {
      const path = join(folder, file);
      result.push({ folder: entry, file, path, text: readFileSync(path, 'utf8') });
    }
  }
  return result;
}

/** The heading lines of level 2 (`##`) or 3 (`###`) of a file body, without headings inside code fences. */
export function headings(text: string, level: 2 | 3): string[] {
  const body = parseDocument(text)?.body ?? text;
  const start = `${'#'.repeat(level)} `;
  let fenced = false;
  return body.split('\n').filter((line) => {
    if (line.startsWith('```')) fenced = !fenced;
    return !fenced && line.startsWith(start);
  });
}

/** The rule headings of a file body, without headings inside code fences: `[id, line text]`. */
export function ruleHeadings(text: string): { id: string; block: string }[] {
  const body = parseDocument(text)?.body ?? text;
  const blocks: { id: string; block: string }[] = [];
  let fenced = false;
  let open = false;
  for (const line of body.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    if (!fenced && /^##\s/.test(line)) open = false;
    const match = fenced ? null : /^###\s+(BP-[A-Z0-9.-]+-\d{3,})\b/.exec(line);
    if (match?.[1] !== undefined) {
      blocks.push({ id: match[1], block: '' });
      open = true;
    }
    const last = blocks.at(-1);
    if (open && last !== undefined) last.block += `${line}\n`;
  }
  return blocks;
}
