import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import type { MdDoc } from './markdown-scan.ts';

/** The marker on the line before a code block: `<!-- from: ../examples/custom-notifier/index.ts -->`. */
const FROM_MARKER = /^<!--\s*from:\s*(\S+)\s*-->$/;

/** Turns CRLF into LF and removes the line breaks at the end, so the line ending of the file does not matter. */
function normalize(text: string): string {
  return text.replaceAll('\r\n', '\n').replace(/\n+$/, '');
}

/** The text of a file, or `undefined` when it cannot be read. */
async function readSource(root: string, target: string): Promise<string | undefined> {
  try {
    return await readFile(join(root, target), 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * Checks the code blocks that a page copies from a file (AC-2308.5).
 * A block counts when the line before it is `<!-- from: <path> -->`. The path is relative to the page.
 * The block must equal the file. A path that leaves the repository is a finding and is never read.
 */
export async function checkFromBlocks(root: string, path: string, doc: MdDoc): Promise<string[]> {
  const findings: string[] = [];
  for (const fence of doc.fences) {
    const written = FROM_MARKER.exec(doc.previousLine(fence.line) ?? '')?.[1];
    if (written === undefined) continue;
    const where = `${path}:${String(fence.line)}`;
    const target = posix.normalize(posix.join(posix.dirname(path), written));
    if (target.startsWith('../') || posix.isAbsolute(target)) {
      findings.push(`${where}: the path ${written} of the marker "from" is outside the repository`);
      continue;
    }
    const source = await readSource(root, target);
    if (source === undefined) findings.push(`${where}: the file ${written} of the marker "from" does not exist`);
    else if (normalize(source) !== normalize(fence.body.join('\n'))) findings.push(`${where}: the code block differs from ${written}`);
  }
  return findings;
}
