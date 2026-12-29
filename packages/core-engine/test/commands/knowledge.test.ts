import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { knowledgeCommand } from '../../src/commands/knowledge.ts';
import type { KnowledgeCommandDeps } from '../../src/commands/knowledge.ts';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { approveAndPrepare, makeRig, REPO, STORY } from '../knowledge/service-helpers.ts';
import type { Rig } from '../knowledge/service-helpers.ts';
import { output } from './helpers.ts';

function depsOf(rig: Rig): KnowledgeCommandDeps {
  return {
    workDir: rig.root,
    config: { knowledge: { ttl: '7d', maxFileKb: 20 } },
    clock: rig.clock,
    service: rig.service,
    owner: STORY.owner,
    resolveRepo: (name) => Promise.resolve(name === REPO.name ? REPO : undefined),
  };
}

async function ready(t: Parameters<typeof makeRig>[0]): Promise<Rig> {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);
  return rig;
}

test('TC-520 knowledge show prints the freshness of each file for each repository', async (t) => {
  const rig = await ready(t);
  const other = knowledgeDirOf(rig.root, 'other-service');
  await mkdir(other, { recursive: true });
  await writeFile(join(other, 'overrides.md'), 'rules of people');
  const io = output();
  assert.equal(await knowledgeCommand(['show'], depsOf(rig), io), 0);
  const text = io.lines.join('\n');
  assert.match(text, /demo-service/);
  assert.match(text, /profile\.md .*updated 2026-10-28T10:00:00Z.*fresh until 2026-11-04T10:00:00Z/);
  assert.match(text, /best-practices\/spring-boot\.md/);
  assert.match(text, /other-service/);
  assert.match(text, /overrides\.md .*present/);
  rig.clock.advance(8 * 86_400_000);
  const later = output();
  await knowledgeCommand(['show', 'demo-service'], depsOf(rig), later);
  assert.match(later.lines.join('\n'), /profile\.md .*expired \(ttl\)/);
  assert.doesNotMatch(later.lines.join('\n'), /other-service/);
});

test('TC-520 knowledge show says when a repository has no knowledge', async (t) => {
  const rig = await makeRig(t);
  const io = output();
  assert.equal(await knowledgeCommand(['show', 'missing'], depsOf(rig), io), 2);
  assert.match(io.errors.join('\n'), /No knowledge for repository missing/);
  const all = output();
  assert.equal(await knowledgeCommand(['show'], depsOf(rig), all), 0);
  assert.match(all.lines.join('\n'), /No repository has knowledge/);
});

test('TC-510 knowledge clear moves all files to history and keeps overrides.md unchanged', async (t) => {
  const rig = await ready(t);
  const dir = knowledgeDirOf(rig.root, REPO.name);
  await writeFile(join(dir, 'overrides.md'), 'Facts of people.\n');
  const io = output();
  assert.equal(await knowledgeCommand(['clear', REPO.name], depsOf(rig), io), 0);
  assert.equal(await readFile(join(dir, 'overrides.md'), 'utf8'), 'Facts of people.\n');
  for (const name of ['profile.md', 'standards.md', 'limitations.md', 'glossary.md', 'inventory.json', 'best-practices/spring-boot.md']) {
    await assert.rejects(stat(join(dir, name)), name);
  }
  const history = await readdir(join(dir, 'history'));
  assert.ok(history.includes('profile-2026-10-28T10-00-00Z.md'));
  assert.ok(history.includes('best-practices-spring-boot-2026-10-28T10-00-00Z.md'));
  assert.ok(history.some((name) => name.startsWith('inventory-') && name.endsWith('.json')));
  assert.equal((await knowledgeCommand(['clear', 'nobody'], depsOf(rig), output())), 2);
});

test('TC-510 after clear the next story analyses the repository again', async (t) => {
  const rig = await ready(t);
  await knowledgeCommand(['clear', REPO.name], depsOf(rig), output());
  await rig.service.prepare(REPO, STORY);
  assert.equal(rig.units.count('analyze'), 2);
});

test('TC-510 knowledge refresh forces a refresh of all files and reports the result', async (t) => {
  const rig = await ready(t);
  const io = output();
  assert.equal(await knowledgeCommand(['refresh', REPO.name], depsOf(rig), io), 0);
  assert.equal(rig.units.count('refresh'), 4);
  assert.match(io.lines.join('\n'), /Knowledge of demo-service is ready/);
  assert.equal(await knowledgeCommand(['refresh', 'nobody'], depsOf(rig), output()), 2);
});

test('TC-524 knowledge refresh shows the approval question when the commands changed', async (t) => {
  const rig = await makeRig(t);
  const io = output();
  assert.equal(await knowledgeCommand(['refresh', REPO.name], depsOf(rig), io), 0);
  assert.match(io.lines.join('\n'), /needs the approval of the owner/);
  assert.match(io.lines.join('\n'), /fullCheck: mvn clean verify/);
});

test('TC-535 a blocked knowledge refresh says to run the command again, not to resume a story that does not exist', async (t) => {
  const rig = await ready(t);
  rig.commandResults.java = { exitCode: 1, output: 'java: not found', timedOut: false };
  const io = output();
  assert.equal(await knowledgeCommand(['refresh', REPO.name], depsOf(rig), io), 1);
  const text = io.errors.join('\n');
  assert.match(text, /The profile check for demo-service is blocked/);
  assert.match(text, /run again: railhand knowledge refresh demo-service/);
  assert.doesNotMatch(text, /railhand resume|resume the story/);
});

test('TC-510 an unknown sub-command or a missing argument exits with code 2', async (t) => {
  const rig = await makeRig(t);
  const io = output();
  assert.equal(await knowledgeCommand(['dance'], depsOf(rig), io), 2);
  assert.equal(await knowledgeCommand(['clear'], depsOf(rig), io), 2);
  assert.equal(await knowledgeCommand(['refresh'], depsOf(rig), io), 2);
  assert.equal(io.errors.length, 3);
});
