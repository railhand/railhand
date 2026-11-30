import type { KnowledgeMeta } from '../../src/knowledge/types.ts';
import { renderDocument } from '../../src/knowledge/frontmatter.ts';

/** Front matter of a knowledge file with fixed times. */
export const META: KnowledgeMeta = {
  type: 'repo-knowledge',
  kind: 'standards',
  repository: 'demo-service',
  created: '2026-10-20T00:00:00Z',
  updated: '2026-10-20T00:00:00Z',
  validated: '2026-10-20T00:00:00Z',
  sourceCommit: 'c0ffee',
  inputsHash: 'hash-1',
};

/** A valid `standards.md`. */
export function standardsFile(): string {
  return renderDocument({ ...META }, '# Standards\n\n## Rules\n\n### STD-001 Use ktlint\nRun ktlint before each commit.\n\n## Change log\n\n- 2026-10-20: first version\n');
}
