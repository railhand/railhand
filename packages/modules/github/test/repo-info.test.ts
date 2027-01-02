import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { TestContext } from 'node:test';
import { fixtureRoute, makeHost, REPO, REPO_PATH } from './helpers.ts';

const repoRoute = fixtureRoute('GET', REPO_PATH, 'repo.json');

test('TC-1205 required checks come from protection and rules and the branch must be up to date', async (t) => {
  const { host } = await makeHost(t, [
    repoRoute,
    fixtureRoute('GET', `${REPO_PATH}/branches/main/protection`, 'branch-protection.json'),
    fixtureRoute('GET', `${REPO_PATH}/rules/branches/main`, 'rules-branches.json'),
  ]);
  const info = await host.repoInfo(REPO);
  assert.equal(info.defaultBranch, 'main');
  assert.deepEqual(info.requiredChecks, ['build', 'lint']);
  assert.equal(info.requireUpToDate, true);
  assert.equal(info.cloneUrl, 'https://github.com/yourcompany-oss/demo-service.git');
});

test('TC-1205 an unprotected branch gives no required checks and no up to date rule', async (t) => {
  const { host } = await makeHost(t, [
    repoRoute,
    { method: 'GET', path: `${REPO_PATH}/branches/main/protection`, status: 404, json: { message: 'Branch not protected' } },
    { method: 'GET', path: `${REPO_PATH}/rules/branches/main`, json: [] },
  ]);
  const info = await host.repoInfo(REPO);
  assert.deepEqual(info.requiredChecks, []);
  assert.equal(info.requireUpToDate, false);
});

test('TC-1205 a protection read without admin rights is logged and does not stop the call', async (t) => {
  const { host, ctx } = await makeHost(t, [
    repoRoute,
    { method: 'GET', path: `${REPO_PATH}/branches/main/protection`, status: 403, json: { message: 'Resource not accessible by integration' } },
    fixtureRoute('GET', `${REPO_PATH}/rules/branches/main`, 'rules-branches.json'),
  ]);
  const info = await host.repoInfo(REPO);
  assert.deepEqual(info.requiredChecks, ['lint', 'build']);
  assert.ok(ctx.logs.some((entry) => entry.level === 'warn'));
});

test('TC-1205 a rules read that answers 403 is logged and does not stop the call', async (t) => {
  const { host, ctx } = await makeHost(t, [
    repoRoute,
    { method: 'GET', path: `${REPO_PATH}/branches/main/protection`, status: 404, json: { message: 'Branch not protected' } },
    { method: 'GET', path: `${REPO_PATH}/rules/branches/main`, status: 403, json: { message: 'Upgrade to GitHub Pro or make this repository public to enable this feature.' } },
  ]);
  const info = await host.repoInfo(REPO);
  assert.deepEqual(info.requiredChecks, []);
  assert.equal(info.requireUpToDate, false);
  assert.ok(ctx.logs.some((entry) => entry.level === 'warn' && /branch rules/i.test(entry.message)));
});

test('TC-1205 a rate limit on the protection read is not hidden', async (t) => {
  const { host } = await makeHost(t, [
    repoRoute,
    { method: 'GET', path: `${REPO_PATH}/branches/main/protection`, status: 403, headers: { 'retry-after': '30' }, json: { message: 'rate limit' } },
  ]);
  await assert.rejects(host.repoInfo(REPO), (error: Error & { kind?: string }) => error.kind === 'transient');
});

test('TC-1205 the clone URL never has credentials', async (t) => {
  const { host } = await makeHost(t, [
    { method: 'GET', path: REPO_PATH, json: { default_branch: 'dev', clone_url: 'https://user:secret@github.yourcompany.example/o/r.git' } },
    { method: 'GET', path: `${REPO_PATH}/branches/dev/protection`, status: 404, json: {} },
    { method: 'GET', path: `${REPO_PATH}/rules/branches/dev`, json: [] },
  ]);
  assert.equal((await host.repoInfo(REPO)).cloneUrl, 'https://github.yourcompany.example/o/r.git');
});

// GitHub does not always send `Retry-After` with a secondary rate limit, and requests are left. Only the text says it.
const SECONDARY = 'You have exceeded a secondary rate limit. Please wait a few minutes before you try again.';
const ABUSE = 'You have triggered an abuse detection mechanism. Please wait a few minutes before you try again.';

/** One of the two reads answers 403 with this text, and the other one finds nothing. */
async function assertTransient(t: TestContext, read: 'protection' | 'rules', message: string): Promise<void> {
  const limited = { status: 403, headers: { 'x-ratelimit-remaining': '4000' }, json: { message } };
  const open = { status: 404, json: { message: 'Branch not protected' } };
  const { host } = await makeHost(t, [
    repoRoute,
    { method: 'GET', path: `${REPO_PATH}/branches/main/protection`, ...(read === 'protection' ? limited : open) },
    { method: 'GET', path: `${REPO_PATH}/rules/branches/main`, ...(read === 'rules' ? limited : open) },
  ]);
  await assert.rejects(host.repoInfo(REPO), (error: Error & { kind?: string; retryAfterMs?: number }) => error.kind === 'transient' && error.retryAfterMs === 60_000);
}

test('TC-1228 a secondary rate limit on the protection read is transient and not an empty list', async (t) => {
  await assertTransient(t, 'protection', SECONDARY);
});

test('TC-1228 a secondary rate limit on the rules read is transient and not an empty list', async (t) => {
  await assertTransient(t, 'rules', SECONDARY);
});

test('TC-1228 an abuse detection answer is transient and not an empty list', async (t) => {
  await assertTransient(t, 'protection', ABUSE);
});
