import assert from 'node:assert/strict';
import { test } from 'node:test';
import { testModuleContext } from '@railhand/core-testkit';
import { GithubClient } from '../src/client.ts';

test('statusOf reads the HTTP status of an error of ctx.http and is safe for any thrown value', async () => {
  const ctx = await testModuleContext({ moduleId: 'github' });
  const site = { apiUrl: 'https://api.github.example', graphqlUrl: 'https://api.github.example/graphql', webOrigin: 'https://github.example', webHost: 'github.example' };
  const client = new GithubClient(ctx, site, { token: () => Promise.resolve('t'), checkPath: '/user', checkToken: () => Promise.resolve('t') });
  assert.equal(client.statusOf(Object.assign(ctx.error('permanent', 'x'), { httpStatus: 422 })), 422);
  assert.equal(client.statusOf(ctx.error('permanent', 'x')), undefined);
  assert.equal(client.statusOf(new Error('x')), undefined);
  assert.equal(client.statusOf(null), undefined);
  assert.equal(client.statusOf(undefined), undefined);
  assert.equal(client.statusOf('a thrown string'), undefined);
});
