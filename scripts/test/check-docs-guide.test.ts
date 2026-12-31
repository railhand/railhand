import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkDocs } from '../check-docs.ts';
import { GUIDE_PAGES } from '../lib/docs-rules.ts';
import { moduleFiles, page, without } from './docs-helpers.ts';
import { APACHE_TEXT, README_OUTLINE, makeTree, pkg } from './helpers.ts';

const CORE = 'packages/core-engine';
const GUIDE = `${CORE}/docs/guide`;
const DONE = { tasksDone: ['T-39'] };

interface GuideOptions {
  readonly omit?: readonly string[];
  readonly modules?: readonly string[];
  readonly pages?: Record<string, string>;
}

function row(target: string): string {
  return `| I want to read a page | [page](${target}) |`;
}

/** A valid core-engine package with the guide, `STYLE.md`, both READMEs and the given modules. */
function guideRepo(options: GuideOptions = {}): Record<string, string> {
  const omit = new Set(options.omit ?? []);
  const modules = options.modules ?? [];
  const names = GUIDE_PAGES.map((rule) => rule.file).filter((file) => !omit.has(file));
  const files: Record<string, string> = {
    'package.json': pkg({ name: 'root', workspaces: ['packages/*', 'packages/modules/*'] }),
    'README.md': ['# root', '', '## Documentation', '', '| I want to ... | Page |', '|---|---|', ...names.map((n) => row(`${GUIDE}/${n}`)), ...modules.map((id) => row(`packages/modules/${id}/docs/overview.md`)), ''].join('\n'),
    [`${CORE}/package.json`]: pkg({ name: '@x/core-engine', files: ['dist', 'docs'] }),
    [`${CORE}/AGENTS.md`]: '# core',
    [`${CORE}/LICENSE`]: APACHE_TEXT,
    [`${CORE}/docs/STYLE.md`]: page({ next: ['guide/README.md'] }),
  };
  const rows = ['STYLE.md', ...names.map((n) => `guide/${n}`)].map((n) => `| [${n}](docs/${n}) | One line. |`);
  files[`${CORE}/README.md`] = [README_OUTLINE, '## Documentation', '', '| Page | What it says |', '|---|---|', ...rows, ''].join('\n');
  for (const rule of GUIDE_PAGES) {
    if (omit.has(rule.file)) continue;
    const next = rule.index === true ? false : [`README.md`];
    const extra = linksFor(rule.file, modules);
    files[`${GUIDE}/${rule.file}`] = page({ h2: rule.headings, figures: rule.diagrams, next, ...(extra === '' ? {} : { extra }) });
  }
  for (const id of modules) Object.assign(files, moduleFiles(id));
  Object.assign(files, options.pages);
  return files;
}

function linksFor(file: string, modules: readonly string[]): string {
  if (file === 'replace-modules.md') return modules.map((id) => `See [${id}](../../../modules/${id}/docs/overview.md).`).join('\n\n');
  if (file === 'configuration.md') return modules.map((id) => `See [${id}](../../../modules/${id}/docs/configuration.md).`).join('\n\n');
  return '';
}

test('TC-2310 a complete guide of core-engine has no finding', async (t) => {
  const root = await makeTree(t, guideRepo());
  assert.deepEqual(await checkDocs(root, DONE), []);
});

test('TC-2306 the guide pages and their diagrams follow documentation section 3.2', () => {
  const architecture = GUIDE_PAGES.find((rule) => rule.file === 'architecture.md');
  assert.deepEqual(architecture?.headings, [
    'What railhand is made of',
    'The core',
    'Modules and packs',
    'How the parts work together',
    'How a module is connected',
    'Why a module can be replaced',
    'Example: from Markdown files to Jira and Confluence',
  ]);
  assert.equal(architecture.diagrams, 3);
  const workflow = GUIDE_PAGES.find((rule) => rule.file === 'processing-workflow.md');
  assert.equal(workflow?.diagrams, 5);
  assert.deepEqual(GUIDE_PAGES.map((rule) => rule.file), [
    'README.md',
    'architecture.md',
    'concepts.md',
    'getting-started-local.md',
    'configuration.md',
    'run-modes.md',
    'processing-workflow.md',
    'local-model.md',
    'replace-modules.md',
    'write-a-custom-module.md',
    'customize-workflow.md',
    'cli-reference.md',
    'troubleshooting.md',
  ]);
});

test('TC-2306 a guide page without Next steps and pages with wrong headings give one finding each', async (t) => {
  const concepts = GUIDE_PAGES.find((rule) => rule.file === 'concepts.md');
  const configuration = GUIDE_PAGES.find((rule) => rule.file === 'configuration.md');
  const runModes = GUIDE_PAGES.find((rule) => rule.file === 'run-modes.md');
  assert.ok(concepts && configuration && runModes);
  const swapped = [...configuration.headings];
  [swapped[0], swapped[1]] = [swapped[1] ?? '', swapped[0] ?? ''];
  const pages = {
    [`${GUIDE}/concepts.md`]: page({ h2: concepts.headings, figures: concepts.diagrams, next: false }),
    [`${GUIDE}/configuration.md`]: page({ h2: swapped, figures: configuration.diagrams, next: ['README.md'] }),
    [`${GUIDE}/run-modes.md`]: page({ h2: runModes.headings.filter((h) => h !== 'Local'), figures: runModes.diagrams, next: ['README.md'] }),
  };
  const root = await makeTree(t, guideRepo({ pages }));
  assert.deepEqual(await checkDocs(root, DONE), [
    `${GUIDE}/concepts.md (@x/core-engine): misses the heading "Next steps"`,
    `${GUIDE}/configuration.md (@x/core-engine): has the heading "${configuration.headings[1] ?? ''}" out of order`,
    `${GUIDE}/run-modes.md (@x/core-engine): misses the heading "Local"`,
  ]);
});

test('TC-2301 a missing guide page and a missing STYLE.md are required once T-39 is done', async (t) => {
  const files = without(guideRepo({ omit: ['concepts.md'] }), `${CORE}/docs/STYLE.md`);
  files[`${CORE}/README.md`] = (files[`${CORE}/README.md`] ?? '').replace(/\| \[STYLE\.md\].*\n/, '');
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, DONE), [
    `${CORE}/docs/STYLE.md (@x/core-engine): required page is missing`,
    `${GUIDE}/concepts.md (@x/core-engine): required page is missing`,
  ]);
  assert.deepEqual(await checkDocs(root, { tasksDone: [] }), []);
});

test('TC-2302 the root README must link the guide pages and the module overviews', async (t) => {
  const files = guideRepo({ modules: ['markdown'] });
  files['README.md'] = '# root\n\n## Documentation\n\n[guide](packages/core-engine/docs/guide/README.md)\n';
  const root = await makeTree(t, files);
  const findings = await checkDocs(root, { tasksDone: ['T-39', 'T-42'] });
  assert.ok(findings.includes('README.md: the section "Documentation" has no link to packages/modules/markdown/docs/overview.md'));
  assert.ok(findings.includes('README.md: the section "Documentation" has no link to packages/core-engine/docs/guide/concepts.md'));
  assert.equal(findings.filter((f) => f.startsWith('README.md')).length, GUIDE_PAGES.length);
});

test('TC-2302 the root README without the section gives one finding', async (t) => {
  const files = guideRepo();
  files['README.md'] = '# root\n';
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, DONE), ['README.md: misses the section "Documentation"']);
});

test('TC-2302 replace-modules and configuration of the guide must link each module page', async (t) => {
  const files = guideRepo({ modules: ['markdown'] });
  files[`${GUIDE}/replace-modules.md`] = page({ h2: GUIDE_PAGES.find((r) => r.file === 'replace-modules.md')?.headings ?? [], figures: 2, next: ['README.md'] });
  files[`${GUIDE}/configuration.md`] = page({ h2: GUIDE_PAGES.find((r) => r.file === 'configuration.md')?.headings ?? [], figures: 2, next: ['README.md'] });
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, { tasksDone: ['T-39', 'T-42'] }), [
    `${GUIDE}/configuration.md (@x/core-engine): has no link to ../../../modules/markdown/docs/configuration.md`,
    `${GUIDE}/replace-modules.md (@x/core-engine): has no link to ../../../modules/markdown/docs/overview.md`,
  ]);
});
