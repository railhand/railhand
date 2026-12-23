import { readdirSync, readFileSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ItemKind, ItemSource, PromptSources } from '@railhand/core-engine';

/** The folder of the pack (the folder that has `package.json`). */
export const PACK_ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The 21 prompts of the catalog (prompt-pack section 3.1): ID, group folder, role, output schema, variables. */
export const CATALOG: readonly { id: string; group: string; role: string; schema: string; variables: string[] }[] = [
  { id: 'analyze-repository', group: 'knowledge', role: 'architect', schema: 'repo-knowledge', variables: ['repoKnowledge', 'maxFileKb'] },
  { id: 'refresh-knowledge', group: 'knowledge', role: 'architect', schema: 'knowledge-refresh', variables: ['currentFile', 'gitLog', 'diff', 'maxFileKb'] },
  { id: 'fix-profile', group: 'knowledge', role: 'architect', schema: 'knowledge-refresh', variables: ['currentFile', 'failedCommand', 'logExcerpt'] },
  { id: 'update-best-practices', group: 'knowledge', role: 'architect', schema: 'best-practices-update', variables: ['technology', 'versionLine', 'currentFile'] },
  { id: 'analyze-requirements', group: 'requirements', role: 'architect', schema: 'requirements-review', variables: ['issueKey', 'issueText', 'comments', 'repoKnowledge', 'glossary'] },
  { id: 'write-spec', group: 'spec', role: 'architect', schema: 'spec', variables: ['issueKey', 'issueText', 'repoKnowledge', 'glossary'] },
  { id: 'review-spec', group: 'spec', role: 'quality-engineer', schema: 'findings', variables: ['spec', 'repoKnowledge'] },
  { id: 'fix-spec', group: 'spec', role: 'architect', schema: 'spec', variables: ['spec', 'findings'] },
  { id: 'write-plan', group: 'plan', role: 'architect', schema: 'plan', variables: ['specPart', 'repoKnowledge'] },
  { id: 'review-plan', group: 'plan', role: 'quality-engineer', schema: 'findings', variables: ['specPart', 'plan', 'tasks'] },
  { id: 'fix-plan', group: 'plan', role: 'architect', schema: 'plan', variables: ['plan', 'tasks', 'findings'] },
  { id: 'implement-part', group: 'code', role: 'developer', schema: 'agent-result', variables: ['specPart', 'plan', 'tasks', 'repoKnowledge', 'leadHint'] },
  { id: 'fix-gate', group: 'code', role: 'developer', schema: 'agent-result', variables: ['failedCommand', 'logExcerpt', 'tasks', 'leadHint'] },
  { id: 'fix-findings', group: 'code', role: 'developer', schema: 'agent-result', variables: ['findings', 'specPart', 'leadHint'] },
  { id: 'resolve-conflicts', group: 'code', role: 'developer', schema: 'agent-result', variables: ['conflictedFiles', 'specPart', 'plan', 'newCommits'] },
  { id: 'review-code-spec', group: 'review', role: 'quality-engineer', schema: 'findings', variables: ['specPart', 'diff', 'gateResults', 'reviewTarget'] },
  { id: 'review-code-standards', group: 'review', role: 'quality-engineer', schema: 'findings', variables: ['diff', 'repoKnowledge', 'gateResults', 'reviewTarget'] },
  { id: 'write-pr-description', group: 'pr', role: 'developer', schema: 'pr-description', variables: ['specPart', 'diff', 'gateResults'] },
  { id: 'handle-pr-comment', group: 'pr', role: 'developer', schema: 'pr-comment', variables: ['pullRequest', 'diff', 'specPart'] },
  { id: 'lead-triage', group: 'team-lead', role: 'team-lead', schema: 'lead-decision', variables: ['incident'] },
  { id: 'repair-result', group: 'common', role: 'inherit', schema: 'agent-result', variables: ['result', 'validationErrors'] },
];

/** The four roles and the six skills of the pack (sections 3.2 and 3.3). */
export const ROLE_IDS = ['architect', 'developer', 'quality-engineer', 'team-lead'] as const;
export const SKILL_NAMES = ['bug-fix-test-first', 'code-smells', 'ears-criteria', 'test-review', 'test-seams', 'vertical-slices'] as const;

/** Every file below a folder, as absolute paths, sorted. A missing folder gives an empty list. */
export function filesBelow(dir: string): string[] {
  try {
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort();
  } catch {
    return [];
  }
}

/** The prompt files `prompts/<group>/<id>.md`. */
export function promptFiles(): string[] {
  return filesBelow(join(PACK_ROOT, 'prompts')).filter((file) => file.endsWith('.md'));
}

/** The role files `roles/<id>.md`. */
export function roleFiles(): string[] {
  return filesBelow(join(PACK_ROOT, 'roles')).filter((file) => file.endsWith('.md'));
}

/** The `SKILL.md` files `skills/<name>/SKILL.md`. */
export function skillFiles(): string[] {
  return filesBelow(join(PACK_ROOT, 'skills')).filter((file) => basename(file) === 'SKILL.md');
}

/** Text of a file with `\n` line ends. */
export function read(file: string): string {
  return readFileSync(file, 'utf8').replaceAll('\r\n', '\n');
}

/** The number of lines of a text. A last line break does not start a new line. */
export function lineCount(text: string): number {
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

/** All Markdown and YAML files of the pack that are content (prompts, roles, skills). */
export function contentFiles(): string[] {
  return ['prompts', 'roles', 'skills'].flatMap((folder) => filesBelow(join(PACK_ROOT, folder)));
}

/** The text without fenced code blocks and inline code, for the style checks of prose. */
export function prose(text: string): string {
  return text.replaceAll(/```[\s\S]*?```/g, '').replaceAll(/`[^`\n]*`/g, '');
}

function itemsOf(kind: ItemKind): ItemSource[] {
  const files = kind === 'prompt' ? promptFiles() : kind === 'role' ? roleFiles() : skillFiles();
  return files.map((file) => ({
    kind,
    id: kind === 'skill' ? basename(dirname(file)) : basename(file, '.md'),
    file,
    origin: 'pack',
    packageName: '@railhand/prompts',
  }));
}

/** The sources of the prompt store, made from the pack folder only. This is what the registry gives for a selected pack. */
export function packSources(): PromptSources {
  const manifest = JSON.parse(readFileSync(join(PACK_ROOT, 'package.json'), 'utf8')) as { name: string; version: string };
  return {
    lookup: (kind, id) => itemsOf(kind).find((item) => item.id === id),
    ids: (kind) => itemsOf(kind).map((item) => item.id),
    duplicates(kind) {
      const byId = new Map<string, string[]>();
      for (const item of itemsOf(kind)) byId.set(item.id, [...(byId.get(item.id) ?? []), relative(PACK_ROOT, item.file)]);
      return [...byId].filter(([, files]) => files.length > 1).map(([id, files]) => ({ id, files }));
    },
    packOf: () => ({ name: manifest.name, version: manifest.version }),
  };
}
