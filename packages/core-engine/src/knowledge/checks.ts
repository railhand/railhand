import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SkillScan } from '../prompts/skills.ts';
import { parseDocument } from './frontmatter.ts';
import type { CheckKind } from './types.ts';

/** One problem that stops a save (AC-505.2). */
export interface KnowledgeFinding {
  code: 'front-matter' | 'property' | 'section' | 'rule-ids' | 'size' | 'link' | 'secret';
  message: string;
}

const BASE_KEYS = ['type', 'kind', 'repository', 'created', 'updated', 'validated', 'sourceCommit', 'inputsHash'];
const BP_KEYS = ['technology', 'technologyVersion', 'provider', 'libraryFiles'];
const RULE_PREFIX: Partial<Record<CheckKind, string>> = { standards: 'STD', limitations: 'LIM', 'best-practices': 'BP', library: 'BP' };

function requiredKeys(kind: CheckKind): string[] {
  if (kind === 'library') return ['updated'];
  if (kind === 'library-index') return ['updated', 'technology'];
  return kind === 'best-practices' ? [...BASE_KEYS, ...BP_KEYS] : BASE_KEYS;
}

function hasHeading(body: string, title: string): boolean {
  return body.split('\n').some((line) => line.trim().toLowerCase() === `## ${title}`.toLowerCase());
}

function hasRuleIds(body: string, prefix: string): boolean {
  const id = `${prefix}(?:-[A-Za-z0-9.]+)*-\\d{3,}\\b`;
  // Headings `### STD-001 Title` (preferred) or list items `- STD-001: …` both count.
  return new RegExp(`^#{3,4}\\s+${id}`, 'm').test(body) || new RegExp(`^[-*]\\s+${id}`, 'm').test(body);
}

function checkFront(data: Record<string, unknown>, kind: CheckKind, findings: KnowledgeFinding[]): void {
  for (const key of requiredKeys(kind)) {
    if (data[key] === undefined || data[key] === '') findings.push({ code: 'property', message: `The front matter has no ${key}` });
  }
  const knowledge = !kind.startsWith('library');
  if (knowledge && data.type !== undefined && data.type !== 'repo-knowledge') {
    findings.push({ code: 'property', message: 'The front matter value of type must be repo-knowledge' });
  }
  if (knowledge && data.kind !== undefined && data.kind !== kind) {
    findings.push({ code: 'property', message: `The front matter value of kind must be ${kind}` });
  }
}

/**
 * Checks a knowledge file before it is saved (AC-505.2, without the secret scan): front matter keys, sections,
 * rule IDs, size and links. `maxKb` is the limit of the file. Best practices may be twice as large.
 */
export function checkKnowledgeFile(content: string, kind: CheckKind, maxKb: number): KnowledgeFinding[] {
  const findings: KnowledgeFinding[] = [];
  const doc = parseDocument(content);
  if (doc === undefined) findings.push({ code: 'front-matter', message: 'The file has no valid YAML front matter' });
  else checkFront(doc.data, kind, findings);
  const body = doc?.body ?? content;
  const prefix = RULE_PREFIX[kind];
  if (prefix !== undefined && !hasRuleIds(body, prefix)) findings.push({ code: 'rule-ids', message: `The file has no rule with an ID like ${prefix}-001` });
  if (prefix !== undefined && kind !== 'library' && !hasHeading(body, 'Rules')) findings.push({ code: 'section', message: 'The file has no section "## Rules"' });
  if (!hasHeading(body, 'Change log')) findings.push({ code: 'section', message: 'The file has no section "## Change log"' });
  const limit = (kind === 'best-practices' ? 2 : 1) * maxKb * 1024;
  const size = Buffer.byteLength(content);
  if (size > limit) findings.push({ code: 'size', message: `The file has ${String(size)} bytes, the limit is ${String(limit)} bytes` });
  if (/https?:\/\//i.test(content)) findings.push({ code: 'link', message: 'The file has an http or https link' });
  return findings;
}

/** The checks of `checkKnowledgeFile` plus a `gitleaks dir` scan of the text in a temp folder. */
export async function checkBeforeSave(content: string, kind: CheckKind, maxKb: number, scan: SkillScan): Promise<KnowledgeFinding[]> {
  const findings = checkKnowledgeFile(content, kind, maxKb);
  const dir = await mkdtemp(join(tmpdir(), 'railhand-knowledge-'));
  try {
    await writeFile(join(dir, 'knowledge-check.md'), content);
    const result = await scan(dir);
    if (!result.clean) findings.push({ code: 'secret', message: result.message ?? 'The secret scan found a problem' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  return findings;
}

/** One line of text for a list of findings. */
export function describeFindings(findings: readonly KnowledgeFinding[]): string {
  return findings.map((finding) => finding.message).join('. ');
}
