import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CoreConfigSchema } from '../../src/config/core-schema.ts';
import { gitUserOf } from '../../src/engine/git-user.ts';

test('TC-228 the git author is user.name and user.email, and nothing else', () => {
  const both = CoreConfigSchema.parse({ user: { name: 'jdoe', email: 'git@yourcompany.example' } });
  assert.deepEqual(gitUserOf(both), { name: 'jdoe', email: 'git@yourcompany.example' });
});

test('TC-228 one missing key leaves the identity to git, and an option wins over the config', () => {
  assert.equal(gitUserOf(CoreConfigSchema.parse({ user: { name: 'jdoe' } })), undefined);
  assert.equal(gitUserOf(CoreConfigSchema.parse({ user: { email: 'git@yourcompany.example' } })), undefined);
  const config = CoreConfigSchema.parse({ user: { name: 'jdoe', email: 'git@yourcompany.example' } });
  assert.deepEqual(gitUserOf(config, { name: 'bot', email: 'bot@yourcompany.example' }), { name: 'bot', email: 'bot@yourcompany.example' });
});
