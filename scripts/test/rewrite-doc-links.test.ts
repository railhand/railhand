import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, posix } from 'node:path';
import { test } from 'node:test';
import { checkDocs } from '../check-docs.ts';
import { REPO_ROOT } from '../lib/cli.ts';
import { listRepoFiles } from '../lib/files.ts';
import { scanMarkdown } from '../lib/markdown-scan.ts';
import type { RepoMapping } from '../rewrite-doc-links.ts';
import { defaultRepoMapping, isDocFile, main, rewriteDocLinks } from '../rewrite-doc-links.ts';
import { moduleFiles } from './docs-helpers.ts';
import { makeTree, pkg } from './helpers.ts';

test('TC-2311 rewriteDocLinks rewrites cross-repository links and leaves links inside the repository unchanged', () => {
  const mapping = defaultRepoMapping({ org: 'railhand', branch: 'main' });
  const overview = [
    '# GitHub module',
    '',
    'See [Configuration](configuration.md) and [Config example](../../../cli/examples/config/local-markdown.yaml).',
    'See [Spec](../../../docs/spec/packages/github.md) and [Root agents](../../../AGENTS.md).',
    'See [Replace modules](../../../core-engine/docs/guide/replace-modules.md#how-a-module-is-chosen "Guide").',
    'See [`core-api` ports](../../../core-api/docs/ports.md) and [Prompts](../../../packs/prompts/docs/overview.md).',
    'See [Examples dir](../../../core-engine/docs/examples/custom-notifier/).',
    'See [Section](#what-it-does) and [External](https://example.com/docs).',
    '',
  ].join('\n');

  const files = new Map<string, string>([['packages/modules/github/docs/overview.md', overview]]);
  const result = rewriteDocLinks(files, mapping);
  const out = result.get('packages/modules/github/docs/overview.md') ?? '';

  // Links inside railhand-modules and to shared files stay relative.
  assert.ok(out.includes('[Configuration](configuration.md)'));
  assert.ok(out.includes('[Config example](../../../cli/examples/config/local-markdown.yaml)'));
  assert.ok(out.includes('[Spec](../../../docs/spec/packages/github.md)'));
  assert.ok(out.includes('[Root agents](../../../AGENTS.md)'));
  assert.ok(out.includes('[Section](#what-it-does)'));
  assert.ok(out.includes('[External](https://example.com/docs)'));

  // Links leaving railhand-modules become absolute URLs with fragments, titles and code labels preserved.
  assert.ok(
    out.includes(
      '[Replace modules](https://github.com/railhand/railhand-core/blob/main/packages/core-engine/docs/guide/replace-modules.md#how-a-module-is-chosen "Guide")',
    ),
  );
  assert.ok(out.includes('[`core-api` ports](https://github.com/railhand/railhand-core/blob/main/packages/core-api/docs/ports.md)'));
  assert.ok(out.includes('[Prompts](https://github.com/railhand/railhand-prompts/blob/main/packages/packs/prompts/docs/overview.md)'));
  assert.ok(out.includes('[Examples dir](https://github.com/railhand/railhand-core/tree/main/packages/core-engine/docs/examples/custom-notifier)'));

  // Running rewriteDocLinks a second time changes nothing.
  assert.equal(rewriteDocLinks(result, mapping).get('packages/modules/github/docs/overview.md'), out);
});

test('TC-2311 rewriteDocLinks skips fenced code blocks, inline code spans, HTML comments and root-escaping targets', () => {
  const mapping = defaultRepoMapping();
  const text = [
    '# Page',
    '',
    'Inline `[fake](../../../core-engine/docs/guide/concepts.md)` and real [real](../../../core-engine/docs/guide/concepts.md).',
    '<!-- [comment](../../../core-engine/docs/guide/concepts.md) -->',
    '<!-- multi',
    '[comment2](../../../core-engine/docs/guide/concepts.md)',
    'end -->',
    '```markdown',
    '[fenced](../../../core-engine/docs/guide/concepts.md)',
    '```',
    '~~~md',
    '[tilde](../../../core-engine/docs/guide/concepts.md)',
    '~~~',
    'Escape [above](../../../../../../../outside.md) and image ![logo](../../../core-engine/docs/logo.svg).',
    '',
  ].join('\n');

  const out = rewriteDocLinks(new Map([['packages/modules/github/docs/overview.md', text]]), mapping).get(
    'packages/modules/github/docs/overview.md',
  );
  assert.ok(out !== undefined);
  assert.ok(out.includes('Inline `[fake](../../../core-engine/docs/guide/concepts.md)`'));
  assert.ok(out.includes('[real](https://github.com/railhand/railhand-core/blob/main/packages/core-engine/docs/guide/concepts.md)'));
  assert.ok(out.includes('<!-- [comment](../../../core-engine/docs/guide/concepts.md) -->'));
  assert.ok(out.includes('[comment2](../../../core-engine/docs/guide/concepts.md)'));
  assert.ok(out.includes('[fenced](../../../core-engine/docs/guide/concepts.md)'));
  assert.ok(out.includes('[tilde](../../../core-engine/docs/guide/concepts.md)'));
  assert.ok(out.includes('[above](../../../../../../../outside.md)'));
  assert.ok(out.includes('![logo](https://github.com/railhand/railhand-core/blob/main/packages/core-engine/docs/logo.svg)'));
});

test('TC-2311 rewriteDocLinks uses currentRepo for shared files such as root README.md and handles custom mappings', () => {
  const readme = [
    '# Railhand',
    '',
    '- [Guide](packages/core-engine/docs/guide/README.md)',
    '- [GitHub](packages/modules/github/docs/overview.md)',
    '- [Spec](docs/spec/README.md)',
    '',
  ].join('\n');

  // Without currentRepo, a shared file is untouched.
  const withoutRepo = rewriteDocLinks(new Map([['README.md', readme]]), defaultRepoMapping()).get('README.md');
  assert.equal(withoutRepo, readme);

  // With currentRepo = railhand-core, core stays relative and modules becomes absolute.
  const forCore = rewriteDocLinks(new Map([['README.md', readme]]), defaultRepoMapping({ currentRepo: 'railhand-core' })).get('README.md') ?? '';
  assert.ok(forCore.includes('[Guide](packages/core-engine/docs/guide/README.md)'));
  assert.ok(forCore.includes('[GitHub](https://github.com/railhand/railhand-modules/blob/main/packages/modules/github/docs/overview.md)'));
  assert.ok(forCore.includes('[Spec](docs/spec/README.md)'));

  // Custom mapping with trailing slash in url, custom branch and longest-prefix matching.
  const custom: RepoMapping = {
    repos: [
      { name: 'all', url: 'https://example.com/org/all/', branch: 'dev', folders: ['packages'] },
      { name: 'special', url: 'https://example.com/org/special', folders: ['packages/special'] },
    ],
  };
  const customOut = rewriteDocLinks(
    new Map([['packages/other/README.md', 'See [S](../special/docs/a%20b.md?x=1#top) and [U](../unknown/x.md).']]),
    custom,
  ).get('packages/other/README.md');
  assert.equal(customOut, 'See [S](https://example.com/org/special/blob/main/packages/special/docs/a%20b.md?x=1#top) and [U](../unknown/x.md).');
});

test('TC-2311 split repository passes checkDocs after rewriteDocLinks and CLI rewrites in place (AC-2308.6, AC-2310.1)', async (t) => {
  const root = await makeTree(t, {
    'package.json': pkg({ name: 'railhand-modules', workspaces: ['packages/modules/*'] }),
    ...moduleFiles('github'),
  });

  // Before rewriting, checkDocs fails because core-engine is not in this split repository.
  const beforeFindings = await checkDocs(root, { tasksDone: ['T-39', 'T-42'] });
  assert.ok(beforeFindings.some((line) => line.includes('broken link')));

  // CLI --check reports dirty files and exits with 1 without changing disk.
  const checkLogs: string[] = [];
  assert.equal(await main(['--root', root, '--repo', 'railhand-modules', '--check'], (line) => checkLogs.push(line)), 1);
  assert.ok(checkLogs.some((line) => line.includes('needs rewrite') && line.includes('overview.md')));

  // CLI without --check rewrites files and exits with 0.
  const runLogs: string[] = [];
  assert.equal(await main(['--root', root, '--repo', 'railhand-modules'], (line) => runLogs.push(line)), 0);
  assert.ok(runLogs.some((line) => line.includes('rewrote') && line.includes('overview.md')));

  // CLI --check is now clean (exit 0).
  assert.equal(await main(['--root', root, '--repo', 'railhand-modules', '--check'], () => undefined), 0);

  // checkDocs passes with 0 findings on the split repository (AC-2308.6).
  assert.deepEqual(await checkDocs(root, { tasksDone: ['T-39', 'T-42'] }), []);

  // Invalid --repo or unknown option exits with 2.
  const errLogs: string[] = [];
  assert.equal(await main(['--root', root, '--repo', 'no-such-repo'], (line) => errLogs.push(line)), 2);
  assert.ok(errLogs.some((line) => line.includes('Unknown repository')));
  assert.equal(await main(['--bogus'], () => undefined), 2);
});

test('TC-2311 real repository documentation has no broken cross-repository relative links after simulated split', async () => {
  const repoFiles = (await listRepoFiles(REPO_ROOT)).filter(isDocFile);
  const allDocs = new Map<string, string>();
  for (const path of repoFiles) allDocs.set(path, await readFile(join(REPO_ROOT, path), 'utf8'));

  const base = defaultRepoMapping();
  for (const entry of base.repos) {
    const mapping = defaultRepoMapping({ currentRepo: entry.name });
    const repoDocs = new Map<string, string>();
    for (const [path, text] of allDocs) {
      if (path === 'README.md' || entry.folders.some((folder) => path === folder || path.startsWith(`${folder}/`))) {
        repoDocs.set(path, text);
      }
    }
    const rewritten = rewriteDocLinks(repoDocs, mapping);
    const allowed = [...entry.folders, ...(mapping.shared ?? [])];
    for (const [path, text] of rewritten) {
      for (const link of scanMarkdown(text).links) {
        const resolved = posix.normalize(posix.join(posix.dirname(path), decodeURI(link.target)));
        const inside = allowed.some((prefix) => resolved === prefix || resolved.startsWith(`${prefix}/`));
        assert.ok(inside, `${entry.name}: ${path}:${String(link.line)} still has relative link "${link.target}" -> "${resolved}" outside repo`);
      }
    }
  }
});
