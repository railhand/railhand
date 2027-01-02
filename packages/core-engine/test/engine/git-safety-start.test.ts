import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { runGit, tempDir } from '@railhand/core-testkit';
import { GitGuard } from '../../src/runs/git-guard.ts';
import { makeEngine } from './helpers.ts';

const REPO = { hostId: 'github', owner: 'yourcompany', name: 'sample' };

test('TC-665 the first tick of a new process puts back the git settings that a killed run left', async (t) => {
  const h = await makeEngine(t);
  const checkout = join(h.workDir, 'checkouts', 'TASK-0001-01');
  await mkdir(checkout, { recursive: true });
  await runGit(['init', '-b', 'main', checkout]);
  const before = await readFile(join(checkout, '.git', 'config'), 'utf8');
  // The guard of the killed process saved the state, and the run changed the config after it.
  await new GitGuard(h.paths.gitStateDir).open(checkout);
  await appendFile(join(checkout, '.git', 'config'), '[http]\n\tproxy = http://127.0.0.1:9\n');

  await (await h.restart()).tick();

  assert.equal(await readFile(join(checkout, '.git', 'config'), 'utf8'), before);
  assert.deepEqual(await readdir(h.paths.gitStateDir), []);
});

test('TC-672 the engine takes the global git settings once at its start and gives them to every call with a token', async (t) => {
  const h = await makeEngine(t);
  const home = await tempDir(t);
  await writeFile(join(home, '.gitconfig'), '[http]\n\tproxy = http://proxy.yourcompany.example:8080\n');
  const old = process.env.HOME;
  process.env.HOME = home;
  t.after(() => {
    if (old === undefined) delete process.env.HOME;
    else process.env.HOME = old;
  });
  const orch = await h.restart();
  await writeFile(join(home, '.gitconfig'), '[http]\n\tproxy = http://127.0.0.1:9\n');

  const [host] = orch.engine.hosts;
  assert.ok(host !== undefined);
  assert.equal(host.hostId, 'github');
  assert.equal((await host.repoInfo(REPO)).defaultBranch, 'main');
  const values = Object.values(await host.gitAuthEnv(REPO));
  assert.ok(values.includes('http://proxy.yourcompany.example:8080'), values.join('|'));
  assert.ok(!values.includes('http://127.0.0.1:9'));
});

test('TC-473 the values of agent.buildCredentials are masked from the start of the engine', async (t) => {
  const h = await makeEngine(t, { config: { agent: { buildCredentials: ['NEXUS_TOKEN', 'ORG_GRADLE_PROJECT_nexus_password', 'MISSING_TOKEN'] } } });
  h.options.env = { NEXUS_TOKEN: 'nexus-7f3a9c1e', ORG_GRADLE_PROJECT_nexus_password: 'gradle-55d2', OTHER: 'plain-value' };
  const orch = await h.restart();
  assert.equal(orch.engine.masker.mask('401 for nexus-7f3a9c1e and gradle-55d2 in plain-value'), '401 for *** and *** in plain-value');
});

test('TC-474 on Windows a build credential is found and masked also when its name has another case', async (t) => {
  const h = await makeEngine(t, { config: { agent: { buildCredentials: ['NEXUS_TOKEN'] } } });
  h.options.env = { Nexus_Token: 'nexus-7f3a9c1e' };
  h.options.platform = 'win32';
  const orch = await h.restart();
  assert.equal(orch.engine.masker.mask('nexus-7f3a9c1e'), '***');
});

test('TC-475 the run log of a story holds no value of a build credential', async (t) => {
  const h = await makeEngine(t, { config: { agent: { buildCredentials: ['NEXUS_TOKEN'] } } });
  h.options.env = { NEXUS_TOKEN: 'nexus-7f3a9c1e' };
  const orch = await h.restart();
  await orch.engine.runLog('TASK-0001').append({ kind: 'note', storyKey: 'TASK-0001', text: 'mvn failed with nexus-7f3a9c1e' });
  const log = await readFile(h.paths.runLog('TASK-0001'), 'utf8');
  assert.match(log, /mvn failed with \*\*\*/);
});
