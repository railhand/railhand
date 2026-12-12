import { readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { runCheckCli } from './lib/cli.ts';
import type { DocsFacts } from './lib/docs-facts.ts';
import { loadDocsFacts } from './lib/docs-facts.ts';
import { checkExampleConfigs } from './lib/docs-example.ts';
import { checkCommandsShown, checkKeysShown, checkModuleLinks } from './lib/docs-facts-check.ts';
import { checkPage } from './lib/docs-page.ts';
import { checkGuideLinks, checkOverviewLinks, checkPackageReadme, checkRootReadme } from './lib/docs-readme.ts';
import type { PageRule } from './lib/docs-rules.ts';
import { rulesForPackage } from './lib/docs-rules.ts';
import { exists, listRepoFiles, readJson, readJsonObject, readWorkspaceDirs } from './lib/files.ts';
import type { Check } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';

/** The input of the check: the tasks of the plan that are done (`docs/tasks-done.json`). */
export interface DocsOptions {
  readonly tasksDone: readonly string[];
  /** What the code says (config keys, commands). Without it, the pages are not compared with the code. */
  readonly facts?: DocsFacts;
}

export type { DocsFacts } from './lib/docs-facts.ts';

const CORE = 'packages/core-engine';
const GUIDE = `${CORE}/docs/guide/`;

interface Scope {
  readonly root: string;
  readonly files: readonly string[];
  readonly done: ReadonlySet<string>;
  readonly facts: DocsFacts | undefined;
}

interface Pkg {
  readonly dir: string;
  readonly name: string;
  readonly rules: readonly PageRule[];
}

/** The Markdown files of `docs/` of a package, without the example modules, as paths from the root. */
function pagesOf(files: readonly string[], dir: string): string[] {
  const prefix = `${dir}/docs/`;
  return files.filter((file) => file.startsWith(prefix) && file.endsWith('.md') && !file.startsWith(`${prefix}examples/`));
}

async function checkManifest(scope: Scope, pkg: Pkg): Promise<string[]> {
  const manifest = await readJsonObject(join(scope.root, pkg.dir, 'package.json'));
  const files = manifest.files;
  const hasDocs = Array.isArray(files) && files.includes('docs');
  return hasDocs ? [] : [`${pkg.dir}/package.json (${pkg.name}): "files" does not contain "docs"`];
}

async function checkPages(scope: Scope, pkg: Pkg): Promise<string[]> {
  const findings: string[] = [];
  const present = new Set(scope.files);
  for (const rule of pkg.rules) {
    if (scope.done.has(rule.task) && !present.has(`${pkg.dir}/docs/${rule.file}`)) {
      findings.push(`${pkg.dir}/docs/${rule.file} (${pkg.name}): required page is missing`);
    }
  }
  for (const path of pagesOf(scope.files, pkg.dir)) {
    const rule = pkg.rules.find((candidate) => `${pkg.dir}/docs/${candidate.file}` === path && scope.done.has(candidate.task));
    const text = await readFile(join(scope.root, path), 'utf8');
    findings.push(...(await checkPage({ root: scope.root, path, label: pkg.name, text, rule })));
    if (scope.facts !== undefined) findings.push(...(await checkExampleConfigs(path, text, scope.facts)));
    if (pkg.dir.startsWith('packages/modules/') && path.endsWith('/docs/overview.md')) {
      findings.push(...checkOverviewLinks(path, pkg.name, text));
    }
  }
  return findings;
}

async function checkReadme(scope: Scope, pkg: Pkg): Promise<string[]> {
  const path = `${pkg.dir}/README.md`;
  if (!(await exists(join(scope.root, path)))) return [];
  const text = await readFile(join(scope.root, path), 'utf8');
  const docFiles = pagesOf(scope.files, pkg.dir).map((file) => file.slice(pkg.dir.length + 1));
  return checkPackageReadme(scope.root, path, pkg.name, text, docFiles);
}

async function readPackages(root: string, done: ReadonlySet<string>): Promise<Pkg[]> {
  const packages: Pkg[] = [];
  for (const dir of await readWorkspaceDirs(root)) {
    const rules = rulesForPackage(dir);
    if (!rules.some((rule) => done.has(rule.task))) continue;
    const manifest = await readJsonObject(join(root, dir, 'package.json'));
    packages.push({ dir, name: typeof manifest.name === 'string' ? manifest.name : dir, rules });
  }
  return packages;
}

/** Checks of the whole guide and the root README. They apply when `core-engine` has its pages (task T-39). */
async function checkGuide(scope: Scope, core: Pkg, modules: readonly string[]): Promise<string[]> {
  const guide = scope.files.filter((file) => file.startsWith(GUIDE) && file.endsWith('.md') && !file.slice(GUIDE.length).includes('/'));
  const overviews = modules.filter((file) => file.endsWith('/overview.md'));
  const configurations = modules.filter((file) => file.endsWith('/configuration.md'));
  const findings: string[] = [];
  if (await exists(join(scope.root, 'README.md'))) {
    const text = await readFile(join(scope.root, 'README.md'), 'utf8');
    findings.push(...(await checkRootReadme(scope.root, text, [...guide, ...overviews])));
  }
  for (const [name, wanted] of [['replace-modules.md', overviews], ['configuration.md', configurations]] as const) {
    const path = `${GUIDE}${name}`;
    if (guide.includes(path)) {
      findings.push(...checkGuideLinks(path, core.name, await readFile(join(scope.root, path), 'utf8'), wanted));
    }
  }
  return findings;
}

/** The key paths of a module must be in its `configuration.md` (AC-2308.3). */
async function checkModuleKeys(scope: Scope, pkg: Pkg, facts: DocsFacts): Promise<string[]> {
  const path = `${pkg.dir}/docs/configuration.md`;
  if (!pkg.dir.startsWith('packages/modules/') || !scope.files.includes(path)) return [];
  const text = await readFile(join(scope.root, path), 'utf8');
  return checkKeysShown(path, pkg.name, text, await facts.moduleKeys(basename(pkg.dir)));
}

/** The core keys, the commands and the module folders must be in the guide pages (AC-2308.3). */
async function checkGuideFacts(scope: Scope, core: Pkg, facts: DocsFacts): Promise<string[]> {
  const findings: string[] = [];
  const text = (name: string): Promise<string> => readFile(join(scope.root, GUIDE, name), 'utf8');
  const has = (name: string): boolean => scope.files.includes(`${GUIDE}${name}`);
  if (has('configuration.md')) {
    findings.push(...checkKeysShown(`${GUIDE}configuration.md`, core.name, await text('configuration.md'), await facts.coreKeys()));
  }
  if (has('cli-reference.md')) {
    findings.push(...checkCommandsShown(`${GUIDE}cli-reference.md`, core.name, await text('cli-reference.md'), await facts.commands()));
  }
  if (has('architecture.md')) {
    const modules = (await readWorkspaceDirs(scope.root)).filter((dir) => dir.startsWith('packages/modules/')).map((dir) => basename(dir));
    findings.push(...checkModuleLinks(`${GUIDE}architecture.md`, core.name, await text('architecture.md'), modules));
  }
  return findings;
}

/**
 * Checks the documentation pages (FR-2301 to FR-2307). A package is checked from the moment a task of its group
 * is in `options.tasksDone`. A page is required from the moment its own task is done.
 * Returns one finding for each problem, sorted, with the file and the line where that makes sense.
 */
export async function checkDocs(root: string, options: DocsOptions): Promise<string[]> {
  const done = new Set(options.tasksDone);
  const scope: Scope = { root, files: await listRepoFiles(root), done, facts: options.facts };
  const findings: string[] = [];
  const packages = await readPackages(root, done);
  for (const pkg of packages) {
    findings.push(...(await checkManifest(scope, pkg)), ...(await checkPages(scope, pkg)), ...(await checkReadme(scope, pkg)));
    if (options.facts !== undefined) findings.push(...(await checkModuleKeys(scope, pkg, options.facts)));
  }
  const core = packages.find((pkg) => pkg.dir === CORE);
  if (core !== undefined && done.has('T-39')) {
    const present = new Set(scope.files);
    const modules = packages
      .filter((pkg) => pkg.dir.startsWith('packages/modules/'))
      .flatMap((pkg) => ['overview', 'configuration'].map((page) => `${pkg.dir}/docs/${page}.md`))
      .filter((path) => present.has(path));
    findings.push(...(await checkGuide(scope, core, modules)));
    if (options.facts !== undefined) findings.push(...(await checkGuideFacts(scope, core, options.facts)));
  }
  return [...new Set(findings)].sort();
}

async function readTasksDone(root: string): Promise<string[]> {
  const path = join(root, 'docs', 'tasks-done.json');
  if (!(await exists(path))) return [];
  const value = await readJson(path);
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : [];
}

/** The check `docs` of gate G-04. It reads `docs/tasks-done.json`. */
export const checkDocsRepo: Check = async (root) => ({
  name: 'docs',
  findings: await checkDocs(root, { tasksDone: await readTasksDone(root), facts: loadDocsFacts(root) }),
});

if (import.meta.main) {
  process.exitCode = await runCheckCli(checkDocsRepo, process.argv.slice(2), process.env, consoleLog);
}
