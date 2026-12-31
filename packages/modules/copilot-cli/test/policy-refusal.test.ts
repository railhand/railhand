import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expectOrchError } from '@railhand/core-testkit';
import { NEVER, setupRun } from './helpers/setup.ts';

// The texts of the CLI 1.0.129 for an account that may not use Copilot: no license, a rule of the organization, or a proxy
// that answers in place of GitHub. The first line names the problem, and more lines than the module keeps follow it.
const REFUSAL = [
  'Error: Access denied by policy settings',
  '',
  'Your Copilot CLI policy setting may be preventing access. This can happen when:',
  '  - Your organization has restricted Copilot access',
  '  - Your Copilot subscription does not include this feature',
  '  - Required policies have not been enabled by your administrator',
  '',
  'To resolve this, visit your Copilot settings: https://github.com/settings/copilot',
].join('\n');

test('TC-1350 a refusal by policy on stderr is a login error that is not tried again', async (t) => {
  const setup = await setupRun(t);
  await setup.fake.configure({ exitCode: 1, stderr: REFUSAL });
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /Copilot login problem: Error: Access denied by policy settings/);
  assert.match(error.message, /license/);
  assert.match(error.message, /proxy/);
});

test('TC-1350 a refusal in a session.error event is a login error too', async (t) => {
  const setup = await setupRun(t);
  const fixture = join(setup.root, 'refused.jsonl');
  const data = { errorType: 'policy', message: 'Failed to load models: access denied by Copilot policy. (Request ID: 1)' };
  await writeFile(fixture, `${JSON.stringify({ type: 'session.error', data })}\n`);
  await setup.fake.configure({ fixture, exitCode: 1 });
  const error = await expectOrchError(() => setup.runner.run(setup.input, NEVER));
  assert.equal(error.kind, 'permanent');
  assert.match(error.message, /access denied by Copilot policy/);
});

test('TC-1350 a completed run stays completed when stderr has the text', async (t) => {
  const setup = await setupRun(t);
  await setup.fake.configure({ fixture: 'success.jsonl', stderr: REFUSAL, resultJson: { summary: 'ok' } });
  assert.equal((await setup.runner.run(setup.input, NEVER)).status, 'completed');
});
