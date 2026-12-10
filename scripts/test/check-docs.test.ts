import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkDocs, checkDocsRepo } from '../check-docs.ts';
import { REPO_ROOT } from '../lib/cli.ts';
import { docsSection, figure, goodRepo, lineCount, lineOf, moduleFiles, modulePages, page, without } from './docs-helpers.ts';import { README_OUTLINE, makeTree } from './helpers.ts';

const DONE = { tasksDone: ['T-39', 'T-42'] };
const MD = 'packages/modules/markdown';
const GH = 'packages/modules/github';

test('TC-2301 a valid fake repository has no finding', async (t) => {
  const root = await makeTree(t, goodRepo());
  assert.deepEqual(await checkDocs(root, DONE), []);
});

test('TC-2301 a missing page, a page of 401 lines and a package.json without docs in files give three findings', async (t) => {
  const files = without(goodRepo(), `${MD}/docs/troubleshooting.md`);
  let long = modulePages()['how-it-works.md'] ?? '';
  while (lineCount(long) < 401) long += '<!-- filler -->\n';
  files[`${MD}/docs/how-it-works.md`] = long;
  files[`${GH}/package.json`] = JSON.stringify({ name: '@x/github', version: '0.1.0', files: ['dist'] });
  files[`${MD}/README.md`] = README_OUTLINE + docsSection(['overview.md', 'configuration.md', 'how-it-works.md']);
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, DONE), [
    `${GH}/package.json (@x/github): "files" does not contain "docs"`,
    `${MD}/docs/how-it-works.md: page has 401 lines (limit 400)`,
    `${MD}/docs/troubleshooting.md (@x/markdown): required page is missing`,
  ]);
});

test('TC-2301 a package whose task is not in tasksDone gets no finding', async (t) => {
  const files = without(goodRepo(), `${MD}/docs/troubleshooting.md`);
  files[`${GH}/package.json`] = JSON.stringify({ name: '@x/github', version: '0.1.0' });
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, { tasksDone: ['T-39'] }), []);
  assert.deepEqual(await checkDocs(root, { tasksDone: [] }), []);
});

test('TC-2301 a package that is not in the workspace is not checked', async (t) => {
  const root = await makeTree(t, { ...goodRepo([]), 'packages/modules/markdown/docs/overview.md': '# alone\n' });
  assert.deepEqual(await checkDocs(root, DONE), []);
});

test('TC-2302 a README without the section, a README without a row, and an overview without a guide link give one finding each', async (t) => {
  const files = goodRepo(['markdown', 'github', 'atlassian']);
  files[`${MD}/README.md`] = README_OUTLINE;
  files[`${GH}/README.md`] = README_OUTLINE + docsSection(['overview.md', 'configuration.md', 'troubleshooting.md']);
  files['packages/modules/atlassian/docs/overview.md'] = modulePages()['overview.md']?.replace(
    '- [Read more](../../../core-engine/docs/guide/write-a-custom-module.md)\n',
    '',
  ) ?? '';
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, DONE), [
    'packages/modules/atlassian/docs/overview.md (@x/atlassian): "Next steps" has no link to write-a-custom-module.md',
    `${GH}/README.md (@x/github): the section "Documentation" has no row for docs/how-it-works.md`,
    `${MD}/README.md (@x/markdown): misses the section "Documentation"`,
  ]);
});

test('TC-2302 the section Documentation must come after the six overview sections', async (t) => {
  const files = goodRepo();
  files[`${MD}/README.md`] = `# a\n${docsSection(['overview.md', 'configuration.md', 'how-it-works.md', 'troubleshooting.md'])}${README_OUTLINE}`;
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, DONE), [
    `${MD}/README.md (@x/markdown): the section "Documentation" must come after "Check and build"`,
  ]);
});

test('TC-2303 a link to a missing file gives one finding with file and line, other links pass', async (t) => {
  const files = goodRepo();
  const text = modulePages()['troubleshooting.md'] ?? '';
  const extra = 'Read [a](overview.md#top), [b](https://example.com/missing), [c](#here), [d](missing.md) and [e](mailto:a@b.c).';
  files[`${MD}/docs/troubleshooting.md`] = text.replace('## Next steps', `${extra}\n\n## Next steps`);
  const root = await makeTree(t, files);
  const line = lineOf(files[`${MD}/docs/troubleshooting.md`] ?? '', 'missing.md');
  assert.deepEqual(await checkDocs(root, DONE), [`${MD}/docs/troubleshooting.md:${String(line)}: broken link "missing.md"`]);
});

test('TC-2303 a broken link in a README is found and a link inside a code block is not', async (t) => {
  const files = goodRepo();
  files[`${GH}/README.md`] = `${README_OUTLINE}${docsSection(Object.keys(modulePages()))}\n[x](docs/none.md)\n\n\`\`\`\n[y](docs/none2.md)\n\`\`\`\n`;
  const root = await makeTree(t, files);
  const findings = await checkDocs(root, DONE);
  assert.deepEqual(findings, [`${GH}/README.md:${String(lineOf(files[`${GH}/README.md`] ?? '', 'none.md'))}: broken link "docs/none.md"`]);
});

test('TC-2304 a page without the diagrams that it needs gives a finding', async (t) => {
  const files = goodRepo();
  files[`${MD}/docs/how-it-works.md`] = page({ h2: ['Main flow', 'Functions', 'Files and data', 'Limits and safety'] });
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, DONE), [`${MD}/docs/how-it-works.md (@x/markdown): has 0 diagrams, needs at least 1`]);
});

function withBlock(block: string): Record<string, string> {
  const files = goodRepo();
  const text = page({ h2: ['Main flow', 'Functions', 'Files and data', 'Limits and safety'] });
  files[`${MD}/docs/how-it-works.md`] = text.replace('## Functions', `${block}\n## Functions`);
  return files;
}

test('TC-2304 a block without classDef colors gives a finding', async (t) => {
  const block = 'Figure: a plain figure.\n\n```mermaid\nflowchart LR\n  A[one] --> B[two]\n```\n';
  const files = withBlock(block);
  const root = await makeTree(t, files);
  const line = lineOf(files[`${MD}/docs/how-it-works.md`] ?? '', '```mermaid');
  assert.deepEqual(await checkDocs(root, DONE), [
    `${MD}/docs/how-it-works.md:${String(line)}: diagram needs at least two classDef lines with fill, stroke and color`,
  ]);
});

test('TC-2304 a block without a Figure line gives a finding', async (t) => {
  const block = figure().replace('Figure: how the parts connect.', 'This is the diagram.');
  const files = withBlock(block);
  const root = await makeTree(t, files);
  const line = lineOf(files[`${MD}/docs/how-it-works.md`] ?? '', '```mermaid');
  assert.deepEqual(await checkDocs(root, DONE), [
    `${MD}/docs/how-it-works.md:${String(line)}: diagram needs a line that starts with "Figure:" before it`,
  ]);
});

test('TC-2304 a block with 16 nodes gives a finding and a block with 15 nodes passes', async (t) => {
  const make = (count: number): string => {
    const edges = Array.from({ length: count - 1 }, (_, i) => `  N${String(i)}[node]:::core --> N${String(i + 1)}[node]:::module`);
    const defs = ['  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A', '  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A'];
    return ['Figure: many nodes.', '', '```mermaid', 'flowchart LR', ...edges, ...defs, '```', ''].join('\n');
  };
  const big = withBlock(make(16));
  const root = await makeTree(t, big);
  const line = lineOf(big[`${MD}/docs/how-it-works.md`] ?? '', '```mermaid');
  assert.deepEqual(await checkDocs(root, DONE), [`${MD}/docs/how-it-works.md:${String(line)}: diagram has 16 nodes (limit 15)`]);
  const ok = await makeTree(t, withBlock(make(15)));
  assert.deepEqual(await checkDocs(ok, DONE), []);
});

test('TC-2304 a block that defines classes and applies none gives a finding', async (t) => {
  const block = [
    'Figure: no class is used.',
    '',
    '```mermaid',
    'flowchart LR',
    '  A[one] --> B[two]',
    '  classDef core fill:#DCE9FF,stroke:#3366CC,color:#1A1A1A',
    '  classDef module fill:#D9F2D9,stroke:#2E8B2E,color:#1A1A1A',
    '```',
    '',
  ].join('\n');
  const files = withBlock(block);
  const root = await makeTree(t, files);
  const line = lineOf(files[`${MD}/docs/how-it-works.md`] ?? '', '```mermaid');
  assert.deepEqual(await checkDocs(root, DONE), [`${MD}/docs/how-it-works.md:${String(line)}: diagram defines classes but applies none`]);
});

test('TC-2305 a long sentence, a long dash and a semicolon in prose give findings, the same marks in code and tables do not', async (t) => {
  const long = `${Array.from({ length: 31 }, () => 'word').join(' ')}.`;
  const extra = [
    long,
    '',
    'This text has a long dash \u2014 in it.',
    '',
    'This text has a semicolon; in it.',
    '',
    'Inline `code; with \u2014 marks` and an entity &amp; are fine.',
    '',
    '| Key | Meaning |',
    '|---|---|',
    '| a \u2014 b | c; d |',
    '',
    '```text',
    'a very long line \u2014 with; marks in a code block',
    '```',
  ].join('\n');
  const files = goodRepo();
  files[`${MD}/docs/troubleshooting.md`] = page({ h2: ['Check the module', 'Common problems'], extra });
  const root = await makeTree(t, files);
  const text = files[`${MD}/docs/troubleshooting.md`] ?? '';
  const at = (needle: string): string => String(lineOf(text, needle));
  assert.deepEqual(await checkDocs(root, DONE), [
    `${MD}/docs/troubleshooting.md:${at('word word')}: sentence has 31 words (limit 30)`,
    `${MD}/docs/troubleshooting.md:${at('long dash')}: long dash in prose`,
    `${MD}/docs/troubleshooting.md:${at('semicolon')}: semicolon in prose`,
  ]);
});

test('TC-2305 a page with an average of more than 20 words per sentence gives a finding', async (t) => {
  const sentence = `${Array.from({ length: 30 }, () => 'word').join(' ')}.`;
  const files = goodRepo();
  files[`${MD}/docs/troubleshooting.md`] = page({
    h2: ['Check the module', 'Common problems'],
    extra: Array.from({ length: 10 }, () => sentence).join('\n\n'),
  });
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, DONE), [
    `${MD}/docs/troubleshooting.md (@x/markdown): average sentence length is 23.1 words (limit 20)`,
  ]);
});

test('TC-2306 a module page that misses a heading, has headings in the wrong order or has no Next steps gives one finding each', async (t) => {
  const files = goodRepo();
  files[`${MD}/docs/configuration.md`] = page({ h2: ['Minimal example', 'All keys', 'Full example'] });
  files[`${MD}/docs/troubleshooting.md`] = page({ h2: ['Common problems', 'Check the module'] });
  files[`${GH}/docs/troubleshooting.md`] = page({ h2: ['Check the module', 'Common problems'], next: false });
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, DONE), [
    `${GH}/docs/troubleshooting.md (@x/github): misses the heading "Next steps"`,
    `${MD}/docs/configuration.md (@x/markdown): misses the heading "Environment variables and secrets"`,
    `${MD}/docs/troubleshooting.md (@x/markdown): has the heading "Common problems" out of order`,
  ]);
});

test('TC-2306 the pages of a module in the group T-43 are required only when T-43 is done', async (t) => {
  const files = without({ ...goodRepo(), ...moduleFiles('claude-code') }, 'packages/modules/claude-code/docs/troubleshooting.md');
  files['packages/modules/claude-code/README.md'] = README_OUTLINE + docsSection(['overview.md', 'configuration.md', 'how-it-works.md']);
  const root = await makeTree(t, files);
  assert.deepEqual(await checkDocs(root, DONE), []);
  assert.deepEqual(await checkDocs(root, { tasksDone: ['T-43'] }), [
    'packages/modules/claude-code/docs/troubleshooting.md (@x/claude-code): required page is missing',
  ]);
});

test('TC-2310 the check reads docs/tasks-done.json and ignores a missing or wrong file', async (t) => {
  const files = without(goodRepo(), `${MD}/docs/troubleshooting.md`);
  files[`${MD}/README.md`] = README_OUTLINE + docsSection(['overview.md', 'configuration.md', 'how-it-works.md']);
  const withTasks = await makeTree(t, { ...files, 'docs/tasks-done.json': '["T-42"]' });
  const result = await checkDocsRepo(withTasks, {});
  assert.equal(result.name, 'docs');
  assert.deepEqual(result.findings, [`${MD}/docs/troubleshooting.md (@x/markdown): required page is missing`]);
  const noFile = await makeTree(t, files);
  assert.deepEqual((await checkDocsRepo(noFile, {})).findings, []);
  const wrong = await makeTree(t, { ...files, 'docs/tasks-done.json': '{"a":1}' });
  assert.deepEqual((await checkDocsRepo(wrong, {})).findings, []);
  const mixed = await makeTree(t, { ...files, 'docs/tasks-done.json': '["T-42", 7]' });
  assert.equal((await checkDocsRepo(mixed, {})).findings.length, 1);
});

test('TC-2310 docs/STYLE.md of core-engine follows the rules that it teaches', async () => {
  const findings = await checkDocs(REPO_ROOT, { tasksDone: ['T-39'] });
  assert.deepEqual(findings.filter((finding) => finding.startsWith('packages/core-engine/docs/STYLE.md')), []);
});
