import type { Fence, MdDoc } from './markdown-scan.ts';

const MAX_NODES = 15;
const SKIPPED = /^(subgraph|end|classDef|class|style|linkStyle|direction|click|%%|flowchart|graph)\b/;
const ARROW = /\s*(?:<?-+\.?-*>|<?={2,}>|-{3,}|-\.+-?>?|--[ox])\s*/;

/** Names the line of a diagram problem, for example `diagram has 16 nodes (limit 15)`. */
function problem(path: string, fence: Fence, text: string): string {
  return `${path}:${String(fence.line)}: ${text}`;
}

function flowNodes(lines: readonly string[]): number {
  const ids = new Set<string>();
  for (const raw of lines) {
    const line = raw.trim().replace(/\|[^|]*\|/g, ' ');
    if (line === '' || SKIPPED.test(line)) continue;
    for (const part of line.split(ARROW)) {
      for (const node of part.split('&')) {
        const id = /^\s*([A-Za-z0-9_]+)/.exec(node)?.[1];
        if (id !== undefined) ids.add(id);
      }
    }
  }
  return ids.size;
}

function sequenceNodes(lines: readonly string[]): number {
  const names = new Set<string>();
  for (const raw of lines) {
    const line = raw.trim();
    const declared = /^(?:participant|actor)\s+(\S+)/.exec(line)?.[1];
    if (declared !== undefined) names.add(declared);
    const message = /^(\S+?)\s*(?:-->>|->>|-->|->|--x|-x)\+?-?\s*(\S+?)\s*:/.exec(line);
    if (message !== null) names.add(message[1] ?? '').add(message[2] ?? '');
  }
  return names.size;
}

function stateNodes(lines: readonly string[]): number {
  const names = new Set<string>();
  for (const raw of lines) {
    const edge = /^\s*(\S+)\s*-->\s*(\S+)/.exec(raw);
    if (edge === null) continue;
    for (const name of [edge[1] ?? '', edge[2] ?? '']) if (name !== '[*]') names.add(name);
  }
  return names.size;
}

/** Counts the nodes of a Mermaid diagram. Flowcharts, sequence diagrams and state diagrams are known. Other types count 0. */
export function countNodes(body: readonly string[]): number {
  const kind = body.find((line) => line.trim() !== '')?.trim() ?? '';
  const rest = body.slice(body.findIndex((line) => line.trim() !== '') + 1);
  if (/^(flowchart|graph)\b/.test(kind)) return flowNodes(rest);
  if (kind.startsWith('sequenceDiagram')) return sequenceNodes(rest);
  if (kind.startsWith('stateDiagram')) return stateNodes(rest);
  return 0;
}

function classDefs(body: readonly string[]): string[] {
  return body
    .map((line) => line.trim())
    .filter((line) => line.startsWith('classDef '))
    .filter((line) => ['fill:', 'stroke:', 'color:'].every((property) => line.includes(property)));
}

function usesClass(body: readonly string[]): boolean {
  return body.some((line) => /:::\w/.test(line) || /^\s*class\s+\S+\s+\w+/.test(line));
}

/**
 * Checks the Mermaid blocks of one page (AC-2306.2 and AC-2306.3).
 * A block needs a `Figure:` line before it, two `classDef` lines with `fill`, `stroke` and `color`,
 * at least one use of a class, and at most 15 nodes. Returns the findings and the number of blocks.
 */
export function checkDiagrams(path: string, doc: MdDoc): { findings: string[]; count: number } {
  const findings: string[] = [];
  const blocks = doc.fences.filter((fence) => fence.lang === 'mermaid');
  for (const fence of blocks) {
    if (doc.previousLine(fence.line)?.startsWith('Figure:') !== true) {
      findings.push(problem(path, fence, 'diagram needs a line that starts with "Figure:" before it'));
    }
    const defs = classDefs(fence.body);
    if (defs.length < 2) {
      findings.push(problem(path, fence, 'diagram needs at least two classDef lines with fill, stroke and color'));
    } else if (!usesClass(fence.body)) {
      findings.push(problem(path, fence, 'diagram defines classes but applies none'));
    }
    const nodes = countNodes(fence.body);
    if (nodes > MAX_NODES) findings.push(problem(path, fence, `diagram has ${String(nodes)} nodes (limit ${String(MAX_NODES)})`));
  }
  return { findings, count: blocks.length };
}
