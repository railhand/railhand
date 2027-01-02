import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GateReport } from '../../src/engine/services.ts';
import { decide } from '../../src/workflow/decide.ts';
import { outsidePlanMarker } from '../../src/workflow/part-helpers.ts';
import { buildCfg } from '../builders.ts';
import { find, must, NOW } from './helpers.ts';
import { KEY, obsWith, part, partGates, report, storyWith } from './parts-helpers.ts';

const cfg = buildCfg();
const atLimit = { gateRounds: 3, ciRounds: 0, botRounds: 0, rebaseRounds: 0, replans: 0 };

function blockAfter(failed: GateReport): ReturnType<typeof decide> {
  const record = storyWith('IMPLEMENTING', [part(1, 'GATES', { counters: atLimit })]);
  return decide(record, obsWith({}, { outcomes: [partGates(1, 'fix', [report(2, 'PASSED'), failed], 4)] }), cfg, NOW);
}

test('TC-452 a block after failed gates names the files and the rule, and says how to fix files outside the plan (AC-408.10)', () => {
  const touches = 'build/out.txt is not in the touches of part 1';
  const actions = blockAfter(report(5, 'FAILED', { name: 'Safety', reason: `touches: ${touches}`, checks: [{ id: 'touches', status: 'FAILED', reason: touches }] }));
  const notification = must(actions, 'notify').notification;
  assert.equal(notification.action, 'Gate 5: files outside the plan. Read the report, then resume or cancel the story');
  const body = must(actions, 'post-message').message.body;
  assert.equal(body, notification.report, 'the tracker message and the notification have the same report');
  assert.match(body, /- Gate 5 \(Safety\) FAILED: touches: build\/out\.txt is not in the touches of part 1\n/);
  assert.match(body, /add a requirement to the story TASK-0001/);
  assert.match(body, /\.gitignore/);
  assert.match(body, /railhand resume TASK-0001/);
  assert.ok(must(actions, 'set-part-state').handle?.includes(outsidePlanMarker(KEY, 1)));
});

test('TC-452 a block after another failed gate names its reason and gives no advice about the plan (AC-408.10)', () => {
  const actions = blockAfter(report(3, 'FAILED', { name: 'Build and tests', reason: 'tests: npm test failed' }));
  const body = must(actions, 'post-message').message.body;
  assert.match(body, /- Gate 3 \(Build and tests\) FAILED: tests: npm test failed\n/);
  assert.doesNotMatch(body, /\.gitignore/);
  assert.equal(must(actions, 'notify').notification.action, 'Read the report, then resume or cancel the story');
  assert.equal(must(actions, 'set-part-state').handle?.includes(outsidePlanMarker(KEY, 1)), false);
  assert.equal(find(actions, 'run-unit'), undefined);
});
