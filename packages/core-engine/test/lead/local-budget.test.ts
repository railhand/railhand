import assert from 'node:assert/strict';
import { test } from 'node:test';
import { budgetCheck } from '../../src/lead/health.ts';
import { cfgOf, storyOf } from './helpers.ts';

test('TC-632 the cost check gives ok for a local model, also with a tiny limit and without a cost report', () => {
  const tiny = { limits: { maxStoryCostUsd: 0.01 }, agent: { maxCostUsd: 10 } };
  const story = storyOf({ costUsd: 0 });
  assert.equal(budgetCheck(story, { agent: true }, cfgOf(tiny, { costReport: true })).status, 'over');
  assert.equal(budgetCheck(story, { agent: true }, cfgOf(tiny, { costReport: true, localModel: true })).status, 'ok');
  assert.equal(budgetCheck(story, { agent: true }, cfgOf(tiny, { costReport: false, localModel: true })).status, 'ok');
  assert.equal(budgetCheck(story, { agent: true }, cfgOf(tiny, { costReport: false })).status, 'not-verified');
});

test('TC-640 in mixed mode a local unit skips the budget check while a cloud unit is still checked', () => {
  const tiny = { limits: { maxStoryCostUsd: 0.01 }, agent: { maxCostUsd: 10 } };
  const story = storyOf({ costUsd: 0 });
  const mixedCfg = cfgOf(tiny, { costReport: true });
  assert.equal(budgetCheck(story, { agent: true, local: true }, mixedCfg).status, 'ok');
  assert.equal(budgetCheck(story, { agent: true }, mixedCfg).status, 'over');
});
