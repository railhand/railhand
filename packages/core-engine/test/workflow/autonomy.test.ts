import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runGates } from '../../src/gates/runner.ts';
import { forAutonomy, parseAutonomy } from '../../src/workflow/autonomy.ts';
import { renderReport } from '../../src/actions/pr-body.ts';
import { FakeExec, gateDeps, gateInput, makeRepo } from '../gates/helpers.ts';

test('TC-343 with autonomy build-only Gate 3 runs commands.build and no test command', async (t) => {
  const repo = await makeRepo(t);
  const exec = new FakeExec();
  const profile = { commands: { build: 'mvn -q compile', fastTest: 'mvn test', fullCheck: 'mvn verify' } };
  const adapted = forAutonomy(profile, 'build-only');
  const results = await runGates(await gateInput(t, repo, { gates: [3], profile: adapted }), gateDeps({ exec: exec.fn }));
  assert.deepEqual(exec.lines(), ['mvn -q compile']);
  assert.equal(results[0]?.status, 'NOT_VERIFIED');
  const full = await runGates(await gateInput(t, repo, { gates: [3], profile: adapted, testMode: 'pre-pr' }), gateDeps({ exec: exec.fn }));
  assert.equal(exec.lines().at(-1), 'mvn -q compile');
  assert.equal(full[0]?.checks[0]?.status, 'PASSED');
});

test('TC-343 the report lists the tests as not run for build-only and the profile of other values is unchanged', () => {
  const text = renderReport({ autonomy: 'build-only', reports: [], warnings: [], openComments: [] });
  assert.match(text, /not run \(build-only\)/);
  const profile = { commands: { build: 'b', fastTest: 't' } };
  assert.equal(forAutonomy(profile, 'full'), profile);
  assert.equal(forAutonomy(profile, 'unverified'), profile);
  const noBuild = forAutonomy({ commands: { fastTest: 't', fullCheck: 'f' } }, 'build-only');
  assert.equal(noBuild.commands.fastTest, undefined);
  assert.equal(noBuild.commands.fullCheck, undefined);
});

test('TC-327 an unknown autonomy value counts as unverified', () => {
  assert.equal(parseAutonomy(undefined), 'full');
  assert.equal(parseAutonomy('full'), 'full');
  assert.equal(parseAutonomy('build-only'), 'build-only');
  assert.equal(parseAutonomy('something'), 'unverified');
});
