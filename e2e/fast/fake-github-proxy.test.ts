import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fixedClock } from '@railhand/core-testkit';
import { withFaults } from '../plugins/fake-github/src/faults.ts';
import { FileCodeHost } from '../plugins/fake-github/src/host.ts';

test('withFaults binds parsePullRequestUrl and parseRepositoryUrl to FileCodeHost and consumes no fault', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'railhand-fake-gh-proxy-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const faultsFile = join(dir, 'faults.json');
  await writeFile(faultsFile, `${JSON.stringify({ failNext: 1 })}\n`);
  const host = withFaults(
    new FileCodeHost({
      hostId: 'fake',
      stateFile: join(dir, 'state.json'),
      remotes: { 'yourcompany/node-mini': join(dir, 'node-mini.git') },
      clock: fixedClock('2026-10-28T10:00:00Z'),
    }),
    faultsFile,
  );

  assert.deepEqual(host.parsePullRequestUrl('https://github.yourcompany.example/yourcompany/node-mini/pull/12'), {
    repo: { hostId: 'fake', owner: 'yourcompany', name: 'node-mini' },
    number: 12,
  });
  assert.equal(host.parsePullRequestUrl('https://other.example/yourcompany/node-mini/pull/12'), undefined);

  assert.deepEqual(host.parseRepositoryUrl('https://github.yourcompany.example/yourcompany/node-mini.git'), {
    hostId: 'fake',
    owner: 'yourcompany',
    name: 'node-mini',
  });
  assert.equal(host.parseRepositoryUrl('https://other.example/yourcompany/node-mini'), undefined);

  // The single queued fault must still fire on the next async call.
  await assert.rejects(() => host.repoInfo({ hostId: 'fake', owner: 'yourcompany', name: 'node-mini' }), /injected fault/);
});
