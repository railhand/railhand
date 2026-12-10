import { APACHE_TEXT, README_OUTLINE, pkg } from './helpers.ts';

const CLASS_DEFS = [
  '  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A',
  '  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A',
];

/** A small valid Mermaid figure with its `Figure:` line and its legend. */
export function figure(label = 'how the parts connect'): string {
  return [
    `Figure: ${label}.`,
    '',
    '```mermaid',
    'flowchart LR',
    '  A[engine]:::core --> B[module]:::module',
    ...CLASS_DEFS,
    '```',
    '',
    'Legend: blue is the core and green is a module.',
    '',
  ].join('\n');
}

export interface PageOptions {
  /** H2 headings in order. The first one gets the diagrams. */
  readonly h2?: readonly string[];
  /** Number of valid figures. */
  readonly figures?: number;
  /** Targets of the links in `## Next steps`. `false` leaves the section out. */
  readonly next?: readonly string[] | false;
  /** Text added before `## Next steps`. */
  readonly extra?: string;
}

/** A valid page: H1, a short intro, H2 sections, figures, and `## Next steps`. */
export function page(options: PageOptions = {}): string {
  const h2 = options.h2 ?? ['What it does'];
  const parts = ['# A page', '', 'You can read this page to learn one thing.', ''];
  h2.forEach((title, index) => {
    parts.push(`## ${title}`, '', 'This section has one short sentence.', '');
    if (index === 0) {
      for (let i = 0; i < (options.figures ?? 0); i += 1) parts.push(figure(`figure ${String(i + 1)}`));
    }
  });
  if (options.extra !== undefined) parts.push(options.extra, '');
  if (options.next !== false) {
    const links = (options.next ?? ['overview.md']).map((target) => `- [Read more](${target})`);
    parts.push('## Next steps', '', ...links, '');
  }
  return parts.join('\n');
}

const GUIDE = '../../../core-engine/docs/guide';

/** The four pages of a module (documentation section 3.4), valid. */
export function modulePages(): Record<string, string> {
  const next = [`${GUIDE}/replace-modules.md`, `${GUIDE}/write-a-custom-module.md`];
  return {
    'overview.md': page({ h2: ['What it does', 'Ports and modes', 'Where it fits', 'What you need'], figures: 1, next }),
    'configuration.md': page({ h2: ['Minimal example', 'All keys', 'Environment variables and secrets', 'Full example'] }),
    'how-it-works.md': page({ h2: ['Main flow', 'Functions', 'Files and data', 'Limits and safety'], figures: 1 }),
    'troubleshooting.md': page({ h2: ['Check the module', 'Common problems'] }),
  };
}

/** The section `## Documentation` of a README with one row for each name. */
export function docsSection(names: readonly string[]): string {
  const rows = names.map((name) => `| [${name}](docs/${name}) | One line. |`);
  return ['', '## Documentation', '', '| Page | What it says |', '|---|---|', ...rows, ''].join('\n');
}

/** All files of a valid module with the given id: manifest, README, LICENSE, AGENTS and the four pages. */
export function moduleFiles(id: string, base = 'packages/modules'): Record<string, string> {
  const pages = modulePages();
  const dir = `${base}/${id}`;
  const files: Record<string, string> = {
    [`${dir}/package.json`]: pkg({ name: `@x/${id}`, files: ['dist', 'docs'] }),
    [`${dir}/README.md`]: README_OUTLINE + docsSection(Object.keys(pages)),
    [`${dir}/AGENTS.md`]: `# ${id}`,
    [`${dir}/LICENSE`]: APACHE_TEXT,
  };
  for (const [name, text] of Object.entries(pages)) files[`${dir}/docs/${name}`] = text;
  return files;
}

/** Plain stand-ins for the guide pages that the module pages link to. They are not in a workspace package. */
export function guideStubs(): Record<string, string> {
  const dir = 'packages/core-engine/docs/guide';
  return {
    [`${dir}/replace-modules.md`]: page({ next: ['write-a-custom-module.md'] }),
    [`${dir}/write-a-custom-module.md`]: page({ next: ['replace-modules.md'] }),
  };
}

/** A valid fake repository with the modules `markdown` and `github`. */
export function goodRepo(ids: readonly string[] = ['markdown', 'github']): Record<string, string> {
  const files: Record<string, string> = {
    'package.json': pkg({ name: 'root', workspaces: ['packages/*', 'packages/modules/*'] }),
    ...guideStubs(),
  };
  for (const id of ids) Object.assign(files, moduleFiles(id));
  return files;
}

/** The number of lines of a text, not counting the end of the last line. */
export function lineCount(text: string): number {
  return text.endsWith('\n') ? text.split('\n').length - 1 : text.split('\n').length;
}

/** The 1-based line of the first line that contains `needle`. */
export function lineOf(text: string, needle: string): number {
  return text.split('\n').findIndex((line) => line.includes(needle)) + 1;
}

/** A copy of the files without the given paths. */
export function without(files: Record<string, string>, ...paths: readonly string[]): Record<string, string> {
  return Object.fromEntries(Object.entries(files).filter(([path]) => !paths.includes(path)));
}
