import assert from 'node:assert/strict';
import { readdir, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { knowledgeCommand } from '../../src/commands/knowledge.ts';
import type { KnowledgeCommandDeps } from '../../src/commands/knowledge.ts';
import { knowledgeDirOf } from '../../src/knowledge/kinds.ts';
import { approveAndPrepare, makeRig, REPO, STORY } from '../knowledge/service-helpers.ts';
import type { Rig } from '../knowledge/service-helpers.ts';
import { output } from './helpers.ts';

function depsOf(rig: Rig): KnowledgeCommandDeps {
  return { workDir: rig.root, config: { knowledge: { ttl: '7d', maxFileKb: 20 } }, clock: rig.clock, service: rig.service, owner: STORY.owner };
}

test('TC-510 AC-510.1 knowledge clear also moves the approval and the profile check state to history, and the next story asks again', async (t) => {
  const rig = await makeRig(t);
  await rig.service.prepare(REPO, STORY);
  await approveAndPrepare(rig);
  const dir = knowledgeDirOf(rig.root, REPO.name);
  await stat(join(dir, 'approvals.json'));
  await writeFile(join(dir, 'profile-check.json'), '{"schemaVersion":1,"fixRounds":1}\n');
  assert.equal(await knowledgeCommand(['clear', REPO.name], depsOf(rig), output()), 0);
  await assert.rejects(stat(join(dir, 'approvals.json')));
  await assert.rejects(stat(join(dir, 'profile-check.json')));
  const history = await readdir(join(dir, 'history'));
  assert.ok(history.some((name) => name.startsWith('approvals-') && name.endsWith('.json')), history.join(','));
  assert.ok(history.some((name) => name.startsWith('profile-check-') && name.endsWith('.json')), history.join(','));
  const next = await rig.service.prepare(REPO, STORY);
  assert.equal(next.status, 'needs-approval');
});
