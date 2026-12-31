import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, symlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { expectOrchError } from '@railhand/core-testkit';
import { createCursorCliRunner } from '../src/index.ts';
import { NEVER, setupRun, type RunSetup } from './helpers/setup.ts';

// A review request works in the checkout of another person (`untrustedCheckout`). The Cursor CLI runs the hooks of the
// checkout as shell commands, so such a run must not start.

const HOOKS = JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'echo marker' }] }] } });
const PERMISSIONS = JSON.stringify({ permissions: { allow: ['Read'] } });
const SETTINGS = ['.claude/settings.json', '.claude/settings.local.json'];
const NO_LINKS = process.platform === 'win32' && 'a link to a file needs extra rights on Windows';

async function put(root: string, file: string, text: string): Promise<void> {
  await mkdir(dirname(join(root, file)), { recursive: true });
  await writeFile(join(root, file), text);
}

/** Runs the checkout of `setup` and records each program that the module starts. */
async function review(setup: RunSetup, started: string[], untrustedCheckout = true) {
  const runner = createCursorCliRunner({
    ctx: { ...setup.ctx, exec: (command, args, options) => {
      started.push(args.join(' '));
      return setup.ctx.exec(command, args, options);
    } },
    command: setup.fake.command,
  });
  return runner.run({ ...setup.input, ...(untrustedCheckout ? { untrustedCheckout } : {}) }, NEVER);
}

/** A review run of this checkout ends with a permanent error that names `file`, and no program is started. */
async function assertRefused(setup: RunSetup, file: string): Promise<void> {
  const started: string[] = [];
  const error = await expectOrchError(() => review(setup, started));
  assert.equal(error.kind, 'permanent');
  assert.ok(error.message.includes(file), error.message);
  assert.deepEqual(started, []);
}

async function assertReviewed(setup: RunSetup, untrustedCheckout = true): Promise<void> {
  assert.equal((await review(setup, [], untrustedCheckout)).status, 'completed');
}

test('TC-1351 a review request of a checkout with .cursor/hooks.json starts no process', async (t) => {
  const setup = await setupRun(t);
  await put(setup.cwd, '.cursor/hooks.json', JSON.stringify({ version: 1, hooks: {} }));
  await assertRefused(setup, '.cursor/hooks.json');
});

test('TC-1351 a review request of a checkout with a hooks key in a Claude settings file starts no process', async (t) => {
  for (const file of SETTINGS) {
    for (const text of [HOOKS, '{"permissions": {}, "hooks": {}}', `\uFEFF${HOOKS}`]) {
      const setup = await setupRun(t);
      await put(setup.cwd, file, text);
      await assertRefused(setup, file);
    }
  }
});

test('TC-1351 a review request of a checkout with a settings file that cannot be parsed or read starts no process', async (t) => {
  for (const file of SETTINGS) {
    const broken = await setupRun(t);
    await put(broken.cwd, file, '{"hooks": // a comment\n');
    await assertRefused(broken, file);
    const folder = await setupRun(t);
    await mkdir(join(folder.cwd, file), { recursive: true });
    await assertRefused(folder, file);
  }
});

test('TC-1351 a review request of a checkout with a link as a hook file or a settings file starts no process', { skip: NO_LINKS }, async (t) => {
  for (const file of SETTINGS) {
    const setup = await setupRun(t);
    await put(setup.cwd, 'config/clean.json', PERMISSIONS);
    await mkdir(join(setup.cwd, '.claude'));
    await symlink(join(setup.cwd, 'config', 'clean.json'), join(setup.cwd, file));
    await assertRefused(setup, file);
  }
  const dangling = await setupRun(t);
  await mkdir(join(dangling.cwd, '.cursor'));
  await symlink(join(dangling.cwd, 'no-such-file'), join(dangling.cwd, '.cursor', 'hooks.json'));
  await assertRefused(dangling, '.cursor/hooks.json');
});

test('TC-1351 a review request of a checkout with a linked .claude folder finds the hooks in it', { skip: NO_LINKS }, async (t) => {
  const setup = await setupRun(t);
  await put(setup.cwd, 'shared/settings.json', HOOKS);
  await symlink(join(setup.cwd, 'shared'), join(setup.cwd, '.claude'));
  await assertRefused(setup, '.claude/settings.json');
});

test('TC-1351 a review request of a checkout with permissions and other keys, but no hooks, is reviewed', async (t: TestContext) => {
  const setup = await setupRun(t);
  await put(setup.cwd, '.claude/settings.json', PERMISSIONS);
  await put(setup.cwd, '.claude/settings.local.json', '\uFEFF{"env": {"NAME": "hooks"}}');
  await put(setup.cwd, '.cursor/rules/style.mdc', 'Write short functions.\n');
  await assertReviewed(setup);
});

test('TC-1351 a run in a checkout that is not marked as untrusted keeps its hooks and runs', async (t) => {
  const setup = await setupRun(t);
  await put(setup.cwd, '.cursor/hooks.json', JSON.stringify({ version: 1, hooks: {} }));
  await put(setup.cwd, '.claude/settings.json', HOOKS);
  await assertReviewed(setup, false);
});

test('TC-1351 a hook file with another letter case counts where the file system ignores the case', async (t) => {
  const setup = await setupRun(t);
  await put(setup.cwd, '.Cursor/Hooks.json', '{}');
  const found = await access(join(setup.cwd, '.cursor', 'hooks.json')).then(() => true, () => false);
  if (!found) {
    t.skip('this file system knows the case of names, so the CLI does not find the file either');
    return;
  }
  await assertRefused(setup, '.cursor/hooks.json');
  const claude = await setupRun(t);
  await put(claude.cwd, '.Claude/Settings.json', HOOKS);
  await assertRefused(claude, '.claude/settings.json');
});
