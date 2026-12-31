import assert from 'node:assert/strict';
import { chmod, cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { BestPracticesProvider } from '@railhand/core-api';
import { tempDir } from '@railhand/core-testkit';
import { ScriptedAgent, writes } from '../runs/helpers.ts';
import { makeCli } from './helpers.ts';

/** The real prompt pack of the repository. It is read by file path, because core-engine never imports a pack. */
const PACK = fileURLToPath(new URL('../../../packs/prompts/', import.meta.url));

/** An environment whose `PATH` has a fake `gitleaks` that finds nothing. */
async function fakeGitleaksEnv(t: TestContext): Promise<Record<string, string>> {
  const bin = await tempDir(t);
  if (process.platform === 'win32') await writeFile(join(bin, 'gitleaks.cmd'), '@exit /b 0\r\n');
  else {
    await writeFile(join(bin, 'gitleaks'), '#!/bin/sh\nexit 0\n');
    await chmod(join(bin, 'gitleaks'), 0o755);
  }
  return { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` };
}

test('a command that only reads does not replace the skills of the work folder (AC-802.4, AC-809.4)', async (t) => {
  const cli = await makeCli(t);
  for (const name of ['package.json', 'prompts', 'roles', 'skills']) await cp(join(PACK, name), join(cli.root, 'plugins', 'prompts', name), { recursive: true });
  // Without a given unit service the engine loads the prompts and copies the skills, as in a real start.
  delete cli.services.units;
  cli.adapters.push({ port: 'AgentRunner', id: 'markdown', adapter: new ScriptedAgent([]) });
  const env = await fakeGitleaksEnv(t);
  const skills = join(cli.workDir, 'skills');
  const skill = join(skills, 'code-smells', 'SKILL.md');
  // A running `serve` gives this copy to its agents.
  await mkdir(join(skills, 'code-smells'), { recursive: true });
  await writeFile(skill, 'the copy of serve');
  for (const args of [['lead', 'status'], ['best-practices', 'status'], ['run-once', '--list-due'], ['run-once', '--dry-run']]) {
    const { code, io } = await cli.run(args, { env });
    assert.equal(code, 0, io.errors.join('\n'));
    assert.deepEqual(await readdir(skills), ['code-smells'], args.join(' '));
    assert.equal(await readFile(skill, 'utf8'), 'the copy of serve', args.join(' '));
  }
  const real = await cli.run(['run-once'], { env });
  assert.equal(real.code, 0, real.io.errors.join('\n'));
  assert.notEqual(await readFile(skill, 'utf8'), 'the copy of serve');
});

test('TC-545 best-practices update writes no skill copy, wrapper or run log into the work folder', async (t) => {
  const cli = await makeCli(t);
  for (const name of ['package.json', 'prompts', 'roles', 'skills']) await cp(join(PACK, name), join(cli.root, 'plugins', 'prompts', name), { recursive: true });
  // Without a given unit service the engine loads the prompts and runs the agent, as in a real update.
  delete cli.services.units;
  const agent = new ScriptedAgent([writes(JSON.stringify({ changed: false, files: [] }))], { webSearch: true });
  const provider: BestPracticesProvider = {
    id: 'none',
    list: () => Promise.resolve([{ technology: 'java', file: 'index.md' }]),
    read: () => Promise.resolve('---\ntechnology: java\nversionModel: major\nlines: ["21"]\nupdated: 2026-10-01\n---\n'),
    write: () => Promise.resolve(),
  };
  cli.adapters.push({ port: 'AgentRunner', id: 'markdown', adapter: agent }, { port: 'BestPracticesProvider', id: 'none', adapter: provider });
  const env = await fakeGitleaksEnv(t);
  const { code, io } = await cli.run(['best-practices', 'update', 'java'], { env });
  assert.equal(code, 0, io.errors.join('\n'));
  assert.equal(agent.inputs.length, 1);
  // The start makes the empty folders of the work folder. An update puts nothing into the ones that a `serve` uses.
  const made = (await readdir(cli.workDir, { recursive: true })).map((name) => name.replaceAll('\\', '/'));
  assert.deepEqual(made.filter((name) => /^(skills\/|stories\/|sandbox-bin|\.lock)/.test(name)), []);
});
