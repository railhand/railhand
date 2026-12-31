import assert from 'node:assert/strict';
import { chmod, cp, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDir } from '@railhand/core-testkit';
import { ScriptedAgent } from '../runs/helpers.ts';
import { makeCli } from './helpers.ts';

/** The real prompt pack of the repository. It is read by file path, because core-engine never imports a pack. */
const PACK = fileURLToPath(new URL('../../../packs/prompts/', import.meta.url));

test('TC-879 a skill that does not exist stops the start with exit code 2, as other config errors do', async (t) => {
  const cli = await makeCli(t, { yaml: 'roles: { developer: { skills: [no-such-skill] } }' });
  for (const name of ['package.json', 'prompts', 'roles', 'skills']) await cp(join(PACK, name), join(cli.root, 'plugins', 'prompts', name), { recursive: true });
  // Without a given unit service the engine loads and checks the prompts and skills, as in a real start.
  delete cli.services.units;
  cli.adapters.push({ port: 'AgentRunner', id: 'markdown', adapter: new ScriptedAgent([]) });
  const bin = await tempDir(t);
  if (process.platform === 'win32') await writeFile(join(bin, 'gitleaks.cmd'), '@exit /b 0\r\n');
  else {
    await writeFile(join(bin, 'gitleaks'), '#!/bin/sh\nexit 0\n');
    await chmod(join(bin, 'gitleaks'), 0o755);
  }
  const { code, io } = await cli.run(['run-once'], { env: { PATH: `${bin}${delimiter}${process.env.PATH ?? ''}` } });
  assert.match(io.errors.join('\n'), /no-such-skill, which does not exist/);
  assert.equal(code, 2);
});
