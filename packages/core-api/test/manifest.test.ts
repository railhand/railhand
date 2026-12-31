import assert from 'node:assert/strict';
import { test } from 'node:test';
import { z } from 'zod';
import { ManifestSchema, ModuleProviderSchema } from '../src/index.ts';

const CONTENT_PACK = {
  kind: 'content-pack',
  id: 'yourcompany-rules',
  coreApi: 1,
  modes: ['local', 'service'],
  configKeys: [],
  provides: {
    adapters: [],
    prompts: [],
    roles: [],
    skills: [],
    reviewChecks: [
      {
        id: 'license-header',
        description: 'Checks the license header of new files',
        prompt: 'review-license-header',
        role: 'quality-engineer',
        appliesTo: ['src/**/*.ts'],
      },
    ],
    commands: [],
  },
  replaces: ['skill:code-smells', 'prompt:write-spec', 'role:quality-engineer'],
};

const MODULE = {
  kind: 'module',
  id: 'markdown',
  coreApi: 1,
  modes: ['local'],
  configKeys: ['markdown'],
  provides: {
    adapters: [{ port: 'IssueTracker', id: 'markdown' }],
    prompts: [],
    roles: [],
    skills: [],
    reviewChecks: [],
    commands: [],
  },
  replaces: [],
};

function issuePaths(result: z.ZodSafeParseResult<unknown>): string[] {
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
}

test('TC-102 a content-pack manifest passes and an extra key foo fails with the path foo', () => {
  assert.equal(ManifestSchema.safeParse(CONTENT_PACK).success, true);
  const second = ManifestSchema.safeParse({ ...CONTENT_PACK, foo: 1 });
  assert.equal(second.success, false);
  assert.deepEqual(issuePaths(second), ['foo']);
});

test('TC-102 unknown keys inside provides and reviewChecks have a full path', () => {
  const provides = { ...CONTENT_PACK.provides, bar: [] };
  assert.deepEqual(issuePaths(ManifestSchema.safeParse({ ...CONTENT_PACK, provides })), ['provides.bar']);
  const check = { ...CONTENT_PACK.provides.reviewChecks[0], baz: true };
  const nested = { ...CONTENT_PACK.provides, reviewChecks: [check] };
  assert.deepEqual(issuePaths(ManifestSchema.safeParse({ ...CONTENT_PACK, provides: nested })), ['provides.reviewChecks.0.baz']);
});

test('TC-102 an unknown kind and a coreApi that is not an integer fail with the key path', () => {
  assert.deepEqual(issuePaths(ManifestSchema.safeParse({ ...MODULE, kind: 'plugin' })), ['kind']);
  assert.deepEqual(issuePaths(ManifestSchema.safeParse({ ...MODULE, coreApi: 1.5 })), ['coreApi']);
  assert.deepEqual(issuePaths(ManifestSchema.safeParse({ ...MODULE, coreApi: '1' })), ['coreApi']);
  assert.deepEqual(issuePaths(ManifestSchema.safeParse({ ...MODULE, coreApi: 0 })), ['coreApi']);
});

test('TC-102 a manifest with only kind and coreApi gets defaults, a module also needs id and modes', () => {
  const pack = ManifestSchema.safeParse({ kind: 'prompt-pack', coreApi: 1 });
  assert.ok(pack.success);
  assert.deepEqual(pack.data.modes, []);
  assert.deepEqual(pack.data.provides.adapters, []);
  assert.deepEqual(pack.data.replaces, []);
  assert.deepEqual(issuePaths(ManifestSchema.safeParse({ kind: 'module', coreApi: 1 })).sort(), ['id', 'modes']);
});

test('TC-102 a review check gets the default appliesTo and a replaces value needs a type prefix', () => {
  const check = { id: 'a', description: 'd', prompt: 'p', role: 'r' };
  const parsed = ManifestSchema.safeParse({ ...CONTENT_PACK, provides: { ...CONTENT_PACK.provides, reviewChecks: [check] } });
  assert.ok(parsed.success);
  assert.deepEqual(parsed.data.provides.reviewChecks[0]?.appliesTo, ['**/*']);
  assert.deepEqual(issuePaths(ManifestSchema.safeParse({ ...MODULE, replaces: ['write-spec'] })), ['replaces.0']);
  assert.deepEqual(issuePaths(ManifestSchema.safeParse({ ...MODULE, modes: ['cloud'] })), ['modes.0']);
  assert.deepEqual(
    issuePaths(ManifestSchema.safeParse({ ...MODULE, provides: { ...MODULE.provides, adapters: [{ port: 'Nope', id: 'x' }] } })),
    ['provides.adapters.0.port'],
  );
  assert.deepEqual(issuePaths(ManifestSchema.safeParse('text')), ['']);
});

test('TC-103 a provider object without check fails with the path check', () => {
  const provider = { id: 'markdown', configSchema: z.object({}), create: () => Promise.resolve({ adapters: [] }) };
  const result = ModuleProviderSchema.safeParse(provider);
  assert.equal(result.success, false);
  assert.deepEqual(issuePaths(result), ['check']);
});

test('TC-103 a complete provider passes and wrong members fail with their path', () => {
  const good = {
    id: 'markdown',
    configSchema: z.object({}),
    create: () => Promise.resolve({ adapters: [] }),
    check: () => Promise.resolve({ ok: true, message: 'ok' }),
  };
  assert.equal(ModuleProviderSchema.safeParse(good).success, true);
  const bad = ModuleProviderSchema.safeParse({ id: '', configSchema: {}, create: 'no', check: 3 });
  assert.deepEqual(issuePaths(bad).sort(), ['check', 'configSchema', 'create', 'id']);
  assert.equal(ModuleProviderSchema.safeParse(null).success, false);
});

test('TC-102 a prompt, role or skill name in provides cannot be a path, because it becomes a file or folder name', () => {
  for (const name of ['..', '.', '../x', 'a/b', 'a\\b', '.hidden', '']) {
    for (const list of ['prompts', 'roles', 'skills']) {
      const provides = { ...CONTENT_PACK.provides, [list]: [name] };
      assert.deepEqual(issuePaths(ManifestSchema.safeParse({ ...CONTENT_PACK, provides })), [`provides.${list}.0`], `${list}: ${name}`);
    }
  }
  const provides = { ...CONTENT_PACK.provides, prompts: ['write-spec'], roles: ['quality_engineer'], skills: ['Java.21'] };
  assert.equal(ManifestSchema.safeParse({ ...CONTENT_PACK, provides }).success, true);
});
