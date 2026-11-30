import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RunMode } from '@railhand/core-api';
import { buildBlockReport } from '../../src/lead/report.ts';
import type { ReportFacts } from '../../src/lead/report.ts';

function facts(mode: RunMode, tracker = 'atlassian'): ReportFacts {
  return { storyKey: 'DEMO-1', step: 'analyze-requirements', state: 'ANALYZING', reason: 'The agent failed', parts: [], mode, tracker };
}

function optionsOf(text: string): string {
  return text.slice(text.indexOf('## What you can do'));
}

test('TC-733 the options of a block report name the CLI command and the place where it runs, for each mode', () => {
  const local = optionsOf(buildBlockReport(facts('local')));
  assert.match(local, /`railhand resume DEMO-1`/);
  assert.match(local, /`railhand cancel DEMO-1`/);
  assert.match(local, /computer where the orchestrator runs/);
  assert.doesNotMatch(local, /kubectl|Run workflow/);

  const service = optionsOf(buildBlockReport(facts('service')));
  assert.match(service, /`railhand resume DEMO-1`/);
  assert.match(service, /`railhand cancel DEMO-1`/);
  assert.match(service, /railhand serve/);
  assert.match(service, /kubectl exec/);
  assert.match(service, /docker exec/);
  assert.doesNotMatch(service, /Run workflow/);

  const actions = optionsOf(buildBlockReport(facts('github-actions')));
  assert.match(actions, /`railhand resume DEMO-1`/);
  assert.match(actions, /`railhand cancel DEMO-1`/);
  assert.match(actions, /Run workflow/);
  assert.match(actions, /input issue DEMO-1/);
  assert.match(actions, /action resume/);
  assert.match(actions, /action cancel/);
  assert.doesNotMatch(actions, /kubectl|computer where/);
});

test('TC-733 the story file option is only for the markdown tracker, and no report names a label', () => {
  for (const mode of ['local', 'service', 'github-actions'] as const) {
    const markdown = optionsOf(buildBlockReport(facts(mode, 'markdown')));
    assert.match(markdown, /`request: resume`/);
    assert.match(markdown, /`request: cancel`/);
    const jira = optionsOf(buildBlockReport(facts(mode)));
    assert.doesNotMatch(jira, /request:/);
    for (const text of [markdown, jira]) assert.doesNotMatch(text, /label/i);
  }
});
