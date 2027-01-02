import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDir } from '@railhand/core-testkit';
import { main } from '@railhand/core-engine';

const distributionDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const PACK = '@yourcompany/best-practices';
const CHANGE_LOG = '## Change log\n- first\n';

async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  }
}

/** Packs a company best-practices pack as `npm pack` does: all files are below `package/`. */
async function companyTarball(folder: string): Promise<string> {
  await writeTree(join(folder, 'package'), {
    'package.json': JSON.stringify({ name: PACK, version: '1.0.0', railhand: { kind: 'best-practices-pack', coreApi: 1 } }),
    'kotlin/index.md': `---\ntechnology: kotlin\nversionModel: minor\nlines: ["2.2"]\nupdated: 2027-01-01\n---\n${CHANGE_LOG}`,
    'kotlin/common.md': `---\nupdated: 2027-01-01\n---\n### BP-KOTLIN-001 Use our logger\nText.\n${CHANGE_LOG}`,
  });
  // `tar` gets relative names, because a GNU `tar` reads `C:` of a Windows path as a host name.
  const packed = spawnSync('tar', ['-czf', 'company.tgz', 'package'], { cwd: folder });
  assert.equal(packed.status, 0, String(packed.stderr));
  return join(folder, 'company.tgz');
}

test('TC-1416 a company best-practices pack that plugin add installed is read by best-practices-library', async (t) => {
  const home = await tempDir(t);
  const workDir = join(home, 'work');
  const pluginsDir = join(home, 'plugins');
  const config = join(home, 'config.json');
  await writeTree(home, {
    'config.json': JSON.stringify({ mode: 'local', user: { name: 'jdoe' }, workDir, plugins: { dir: pluginsDir }, markdown: { dir: join(home, 'stories') }, bestPracticesLibrary: { pack: PACK } }),
    // The knowledge of one repository, so that `best-practices status` has a technology to report.
    'work/repos/demo-service/knowledge/profile.md': `---\nkind: profile\nlanguages: [kotlin]\ntechnologies: [{ name: kotlin, version: "2.2.20" }]\ntools: []\nenv: {}\ncommands: { fullCheck: make check, fastTest: make test, lint: "" }\nautonomy: full\n---\n# Profile\n${CHANGE_LOG}`,
  });
  const out: string[] = [];
  const err: string[] = [];
  const io = { out: (text: string) => void out.push(text), err: (text: string) => void err.push(text) };
  const run = (args: string[], path: string): Promise<number> => main([...args, '--config', config], { io, env: { PATH: path }, home, distributionDir });

  // `plugin add` needs `tar`. The second command gets an empty PATH, so no agent program of this computer can start.
  assert.equal(await run(['plugin', 'add', await companyTarball(await tempDir(t))], process.env.PATH ?? ''), 0, err.join('\n'));
  assert.equal(await run(['best-practices', 'status'], await tempDir(t)), 0, err.join('\n'));
  const text = out.join('\n');
  assert.match(text, /kotlin 2\.2\.20: line 2\.2/);
  assert.match(text, /kotlin\/common\.md\s+updated 2027-01-01/);
});
