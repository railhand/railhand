import assert from 'node:assert/strict';
import { test } from 'node:test';
import { matchConfigPath } from '../../src/settings/paths.ts';

test('TC-239 a pattern matches a path with the same number of segments, and * matches exactly one segment', () => {
  assert.equal(matchConfigPath('example.limits', ['example', 'limits']), true);
  assert.equal(matchConfigPath('jira.projects.*.workflow', ['jira', 'projects', 'PAY', 'workflow']), true);
  assert.equal(matchConfigPath('jira.projects.*.workflow', ['jira', 'projects', 'PAY']), false);
  assert.equal(matchConfigPath('jira.projects.*.workflow', ['jira', 'projects', 'PAY', 'workflow', 'story']), false);
  assert.equal(matchConfigPath('jira.projects.*.workflow', ['jira', 'projects', 'workflow']), false);
  assert.equal(matchConfigPath('example.limits', ['example', 'other']), false);
  assert.equal(matchConfigPath('example.limits', ['example']), false);
  assert.equal(matchConfigPath('example', []), false);
});

test('TC-239 a segment with a dot never matches two pattern segments, and a prefix is not a match', () => {
  assert.equal(matchConfigPath('a.b', ['a.b']), false);
  assert.equal(matchConfigPath('a.*', ['a', 'b.c']), true);
  assert.equal(matchConfigPath('a.b', ['a', 'bc']), false);
});
