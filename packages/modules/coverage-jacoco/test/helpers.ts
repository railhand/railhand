import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tempDir } from '@railhand/core-testkit';
import type { TestContext } from 'node:test';

/** Writes an XML text to a temp file and returns the path. */
export async function writeReport(t: TestContext, xml: string, name = 'report.xml'): Promise<string> {
  const path = join(await tempDir(t), name);
  await writeFile(path, xml, 'utf8');
  return path;
}

/** One small package with one source file for edge case tests. */
export function smallReport(inner: string, header = ''): string {
  return `<?xml version="1.0" encoding="UTF-8"?>\n${header}<report name="t">\n${inner}\n</report>\n`;
}

const FILE_LINES = 60;

function buildFile(index: number): string {
  const lines: string[] = [];
  for (let nr = 1; nr <= FILE_LINES; nr += 1) {
    const covered = nr % 3 === 0 ? 0 : 2;
    lines.push(`<line nr="${String(nr)}" mi="${String(covered === 0 ? 2 : 0)}" ci="${String(covered)}" mb="0" cb="0"/>`);
  }
  const methods: string[] = [];
  for (let first = 1; first <= FILE_LINES; first += 5) {
    methods.push(
      `<method name="m${String(first)}" desc="()V" line="${String(first)}"><counter type="INSTRUCTION" missed="2" covered="6"/><counter type="LINE" missed="1" covered="4"/><counter type="COMPLEXITY" missed="1" covered="2"/><counter type="METHOD" missed="0" covered="1"/></method>`,
    );
  }
  const name = `File${String(index)}`;
  return `<class name="p/${name}" sourcefilename="${name}.java">${methods.join('')}<counter type="LINE" missed="1" covered="4"/></class><sourcefile name="${name}.java">${lines.join('')}<counter type="LINE" missed="20" covered="40"/></sourcefile>`;
}

/** Writes a JaCoCo report of about 20 MB to a temp file and returns the path. */
export async function writeBigReport(t: TestContext): Promise<string> {
  const oneFile = buildFile(0).length;
  const count = Math.ceil((20 * 1024 * 1024) / oneFile);
  const packages: string[] = [];
  for (let pkg = 0; pkg < 10; pkg += 1) {
    const files: string[] = [];
    for (let i = 0; i < Math.ceil(count / 10); i += 1) files.push(buildFile(pkg * 100000 + i));
    packages.push(`<package name="p${String(pkg)}">${files.join('')}</package>`);
  }
  return writeReport(t, smallReport(packages.join('\n')), 'big.xml');
}
