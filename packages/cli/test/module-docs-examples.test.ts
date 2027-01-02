import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { prepareStart, startChecks } from '@railhand/core-engine';

// The docs check only runs `config show` on the example configs. It does not run the start checks.

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const modulesDir = join(packageDir, '..', 'modules');
const home = mkdtempSync(join(tmpdir(), 'railhand-cli-module-docs-'));

after(() => {
  rmSync(home, { recursive: true, force: true });
});

/** The `# example-config` blocks of a module page that set `mode`. Such a block is a complete config, not a snippet. */
function completeConfigs(module: string): string[] {
  const page = join(modulesDir, module, 'docs', 'configuration.md');
  if (!existsSync(page)) return [];
  const blocks = readFileSync(page, 'utf8').matchAll(/```yaml\n(# example-config\n[\s\S]*?)```/g);
  return [...blocks].map((match) => match[1] ?? '').filter((yaml) => /^mode:/m.test(yaml));
}

/** The messages that stop the start of `railhand` with this config, with all bundled modules and packs. */
async function startProblems(yaml: string): Promise<string[]> {
  const file = join(home, 'config.yaml');
  writeFileSync(file, yaml);
  // The start needs each override folder, so the empty home folder gets the ones that the example names (AC-2308.4).
  for (const match of yaml.matchAll(/\boverrideDir:\s*~\/(\S+)/g)) mkdirSync(join(home, match[1] ?? ''), { recursive: true });
  const start = await prepareStart({ args: ['--config', file], env: {}, platform: process.platform, home, distributionDir: packageDir });
  if (!start.ok) return start.error;
  const { loaded, registry } = start.value;
  return startChecks(loaded.config, registry, loaded.config.mode).map((error) => error.message);
}

test('TC-2308 every complete example config of a module page passes the start checks', async () => {
  const problems: string[] = [];
  let checked = 0;
  for (const module of readdirSync(modulesDir)) {
    for (const yaml of completeConfigs(module)) {
      checked += 1;
      problems.push(...(await startProblems(yaml)).map((problem) => `${module}: ${problem}`));
    }
  }

  assert.ok(checked > 0, 'the module pages have complete example configs');
  assert.deepEqual(problems, []);
});
