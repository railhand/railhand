import { posix } from 'node:path';
import { checkLinks } from './docs-page.ts';
import type { MdDoc } from './markdown-scan.ts';
import { scanMarkdown, sectionLinks } from './markdown-scan.ts';

const SECTION = 'Documentation';
const LAST_OVERVIEW_SECTION = 'Check and build';
const GUIDE_PAGES_FOR_MODULES = ['replace-modules.md', 'write-a-custom-module.md'];

/** The normalized link targets of a section of a README or a page, relative to the file. */
function targetsOf(doc: MdDoc, title: string): Set<string> | undefined {
  const links = sectionLinks(doc, title);
  return links === undefined ? undefined : new Set(links.map((link) => posix.normalize(link.target)));
}

/**
 * Checks the section `## Documentation` of a package README (AC-2302.1 and AC-2302.3).
 * It must come after the six overview sections and have a link for each Markdown file of `docs/`.
 * `docFiles` are the paths of those files from the folder of the package, for example `docs/guide/concepts.md`.
 * Also checks that each relative link of the README points to an existing file.
 */
export async function checkPackageReadme(
  root: string,
  path: string,
  label: string,
  text: string,
  docFiles: readonly string[],
): Promise<string[]> {
  const doc = scanMarkdown(text);
  const findings = await checkLinks(root, path, doc);
  const targets = targetsOf(doc, SECTION);
  if (targets === undefined) return [...findings, `${path} (${label}): misses the section "${SECTION}"`];
  const section = doc.headings.find((heading) => heading.level === 2 && heading.text === SECTION);
  const last = doc.headings.find((heading) => heading.level === 2 && heading.text === LAST_OVERVIEW_SECTION);
  if (section !== undefined && last !== undefined && section.line < last.line) {
    findings.push(`${path} (${label}): the section "${SECTION}" must come after "${LAST_OVERVIEW_SECTION}"`);
  }
  for (const file of docFiles) {
    if (!targets.has(file)) findings.push(`${path} (${label}): the section "${SECTION}" has no row for ${file}`);
  }
  return findings;
}

/** Checks that the `Next steps` of a module `overview.md` link to the two guide pages (AC-2302.4, AC-2308.6). */
export function checkOverviewLinks(path: string, label: string, text: string): string[] {
  const doc = scanMarkdown(text);
  const links = sectionLinks(doc, 'Next steps', true) ?? [];
  return GUIDE_PAGES_FOR_MODULES.filter((name) => !links.some((link) => posix.basename(link.target) === name)).map(
    (name) => `${path} (${label}): "Next steps" has no link to ${name}`,
  );
}

/**
 * Checks the section `## Documentation` of the root README (AC-2302.2).
 * It must link each path in `wanted` (paths from the repository root).
 */
export async function checkRootReadme(root: string, text: string, wanted: readonly string[]): Promise<string[]> {
  const doc = scanMarkdown(text);
  const findings = await checkLinks(root, 'README.md', doc);
  const targets = targetsOf(doc, SECTION);
  if (targets === undefined) return [...findings, `README.md: misses the section "${SECTION}"`];
  for (const path of wanted) {
    if (!targets.has(path)) findings.push(`README.md: the section "${SECTION}" has no link to ${path}`);
  }
  return findings;
}

/**
 * Checks that a guide page links to each of the module pages in `wanted` (AC-2302.4).
 * `wanted` are paths from the repository root. The finding shows the path as the page writes it.
 */
export function checkGuideLinks(path: string, label: string, text: string, wanted: readonly string[]): string[] {
  const doc = scanMarkdown(text);
  const linked = new Set(doc.links.map((link) => posix.join(posix.dirname(path), link.target)));
  return wanted
    .filter((target) => !linked.has(target))
    .map((target) => `${path} (${label}): has no link to ${posix.relative(posix.dirname(path), target)}`);
}
