import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { chmod, readFile, readdir, rename, stat, symlink, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import type { ConfigChange, SettingsChanges } from '@railhand/core-api';
import { createSettingsHost } from '../../src/settings/host.ts';
import { fakeProvider, harness, USER } from './helpers.ts';
import type { Harness } from './helpers.ts';

const PAY = ['jira', 'projects', 'PAY', 'workflow'];
const NEW_FLOW = { story: { HUMAN_REVIEW: 'Code Review' } };
const IS_ROOT = process.getuid?.() === 0;

function jiraSection(changes: ConfigChange[]) {
  const next: SettingsChanges = { changes, messages: [] };
  return fakeProvider('example.limits', { configPaths: ['jira.projects.*.workflow', 'jira.workflow'], changes: () => Promise.resolve(next) });
}

const MAIN = [
  '# The config of the team',
  'user: { name: jdoe }',
  'limits:',
  '  maxFixRounds: 4 # keep it low',
  'jira:',
  '  projects:',
  '    PAY:',
  '      workflow:',
  '        story:',
  '          HUMAN_REVIEW: Done',
  '          DONE: Closed',
  'codeHosts:',
  '  - id: gh',
  '    type: github',
  '    apiUrl: https://github.yourcompany.example/api/v3',
  '    auth:',
  '      tokenEnv: GH_TOKEN',
  '',
].join('\n');

const sha256 = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');

async function opened(h: Harness) {
  const result = await h.host.open('example.limits', USER);
  assert.ok(result.ok);
  assert.ok(result.target.fileHash !== undefined);
  return result.target;
}

async function saveFrom(h: Harness, hash?: string) {
  const save = h.host.save?.bind(h.host);
  assert.ok(save, 'the host has a save call');
  return save('example.limits', {}, hash ?? (await opened(h)).fileHash ?? '', USER);
}

test('TC-245 the mode service gives save-unavailable, the reason and an unchanged file', async (t) => {
  const h = await harness(t, { yaml: MAIN, mode: 'service', sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  const before = await readFile(h.file);
  const target = await opened(h);
  assert.deepEqual(target.save, { available: false, reason: 'Save works only in local mode. Copy the YAML into the config of your deployment' });
  const result = await saveFrom(h);
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'save-unavailable');
  assert.deepEqual(await readFile(h.file), before);
});

test('TC-245 a missing file gives save-unavailable and Save creates no file', async (t) => {
  const h = await harness(t, { yaml: null, sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  const result = await h.host.open('example.limits', USER);
  assert.ok(result.ok);
  assert.equal(result.target.exists, false);
  assert.equal(result.target.fileHash, undefined);
  assert.deepEqual(result.target.save, { available: false, reason: `The config file ${h.file} does not exist yet` });
  const saved = await h.host.save?.('example.limits', {}, 'a'.repeat(64), USER);
  assert.ok(saved && !saved.ok);
  assert.equal(saved.error.code, 'save-unavailable');
  assert.deepEqual(await readdir(h.dir), []);
});

test('TC-245 a link to a file gives save-unavailable and the target of the link is unchanged', { skip: process.platform === 'win32' && 'a link needs a privilege on Windows' }, async (t) => {
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  const real = h.at('real.yaml');
  await rename(h.file, real);
  await symlink(real, h.file);
  const before = await readFile(real);
  const target = await opened(h);
  assert.deepEqual(target.save, { available: false, reason: `The config file ${h.file} is a link` });
  const result = await saveFrom(h);
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'save-unavailable');
  assert.deepEqual(await readFile(real), before);
});

test('TC-245 a file that the process may not write gives save-unavailable', { skip: IS_ROOT && 'root may write every file' }, async (t) => {
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  await chmod(h.file, 0o444);
  const before = await readFile(h.file);
  const target = await opened(h);
  assert.deepEqual(target.save, { available: false, reason: `The process may not write ${h.file}` });
  const result = await saveFrom(h);
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'save-unavailable');
  assert.deepEqual(await readFile(h.file), before);
});

test('TC-245 a variable that sets the changed block gives save-unavailable for generate and save, but open stays available', async (t) => {
  const changes = [{ path: ['jira', 'workflow'], value: NEW_FLOW }];
  const h = await harness(t, {
    yaml: 'user: { name: jdoe }\n',
    env: { RAILHAND__JIRA__WORKFLOW__STORY: '{DONE: Closed}' },
    sections: [jiraSection(changes)],
  });
  const before = await readFile(h.file);
  const target = await opened(h);
  assert.deepEqual(target.save, { available: true });
  const generated = await h.host.generate('example.limits', {}, USER);
  assert.ok(generated.ok);
  assert.deepEqual(generated.target.save, { available: false, reason: 'The variable RAILHAND__JIRA__WORKFLOW__STORY sets a value in this block' });
  const result = await saveFrom(h);
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'save-unavailable');
  assert.match(result.error.message, /RAILHAND__JIRA__WORKFLOW__STORY/);
  assert.deepEqual(await readFile(h.file), before);
});

test('TC-245 an unknown section and a bad draft are refused and write nothing', async (t) => {
  const provider = jiraSection([{ path: PAY, value: NEW_FLOW }]);
  const h = await harness(t, { yaml: MAIN, sections: [provider] });
  const before = await readFile(h.file);
  const hash = sha256(before);
  const missing = await h.host.save?.('example.none', {}, hash, USER);
  assert.ok(missing && !missing.ok);
  assert.equal(missing.error.code, 'unknown-section');
  const bad = await h.host.save?.('example.limits', 'nope' as never, hash, USER);
  assert.ok(bad && !bad.ok);
  assert.equal(bad.error.code, 'invalid-draft');
  assert.equal(provider.calls.changes, 0);
  assert.deepEqual(await readFile(h.file), before);
});

test('TC-246 open gives the SHA-256 of the file and a changed byte gives conflict with the changed file kept', async (t) => {
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  const target = await opened(h);
  assert.equal(target.fileHash, sha256(await readFile(h.file)));
  const changed = MAIN.replace('jdoe', 'jdoF');
  await writeFile(h.file, changed);
  const result = await saveFrom(h, target.fileHash);
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'conflict');
  assert.equal(await readFile(h.file, 'utf8'), changed);
  assert.equal(h.audit.at(-1)?.result, 'failed');
});

test('TC-246 a file that changes after the first read and before the write gives conflict', async (t) => {
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  const hash = (await opened(h)).fileHash ?? '';
  const changed = MAIN.replace('jdoe', 'jdoF');
  let reads = 0;
  const files = {
    ...h.deps.files,
    read: async (path: string) => {
      reads += 1;
      // The first read is the start of save, the second is the one right before the write.
      if (reads === 2) await writeFile(path, changed);
      return h.deps.files.read(path);
    },
  };
  const result = await createSettingsHost({ ...h.deps, files }).save?.('example.limits', {}, hash, USER);
  assert.ok(result && !result.ok);
  assert.equal(result.error.code, 'conflict');
  assert.equal(await readFile(h.file, 'utf8'), changed);
});

test('TC-246 of two Saves at the same time with the same hash one gives conflict and the other change stays', async (t) => {
  const changesOf = (id: string, key: string, value: number) =>
    fakeProvider(id, { configPaths: [`example.${key}`], changes: () => Promise.resolve({ changes: [{ path: ['example', key], value }], messages: [] }) });
  const h = await harness(t, { yaml: 'user: { name: jdoe }\nexample:\n  max: 1\n  min: 1\n', sections: [changesOf('example.max', 'max', 100), changesOf('example.min', 'min', 200)] });
  const hash = sha256(await readFile(h.file));
  const save = h.host.save?.bind(h.host);
  assert.ok(save, 'the host has a save call');
  const [first, second] = await Promise.all([save('example.max', {}, hash, USER), save('example.min', {}, hash, USER)]);
  assert.deepEqual([first.ok, second.ok].sort(), [false, true]);
  const refused = first.ok ? second : first;
  assert.ok(!refused.ok);
  assert.equal(refused.error.code, 'conflict');
  const text = await readFile(h.file, 'utf8');
  assert.match(text, first.ok ? /max: 100\n {2}min: 1\n/ : /max: 1\n {2}min: 200\n/);
});

test('TC-247 Save changes only the block, keeps the comments and the other blocks, and writes one audit event', async (t) => {
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  const hash = (await opened(h)).fileHash ?? '';
  const result = await saveFrom(h, hash);
  assert.ok(result.ok, result.ok ? '' : JSON.stringify(result));
  assert.equal(result.file, h.file);
  assert.equal(result.note, `Saved to ${h.file}. Restart railhand to use it.`);
  const text = await readFile(h.file, 'utf8');
  assert.equal(text, MAIN.replace('          HUMAN_REVIEW: Done\n          DONE: Closed\n', '          HUMAN_REVIEW: Code Review\n'));
  assert.ok(text.startsWith('# The config of the team\n'));
  assert.ok(text.includes('maxFixRounds: 4 # keep it low'));
  assert.ok(text.endsWith(MAIN.slice(MAIN.indexOf('codeHosts:'))));
  assert.ok(h.deps.recheck({ path: h.file, text }).ok);
  const saves = h.audit.filter((event) => event.action === 'save');
  assert.equal(saves.length, 1);
  assert.deepEqual(saves[0], { user: USER, section: 'example.limits', action: 'save', result: 'done', target: h.file, paths: ['jira.projects.PAY.workflow'] });
  assert.ok(!JSON.stringify(h.audit).includes('Code Review'));
  assert.notEqual((await opened(h)).fileHash, hash);
});

test('TC-247 a new block is added to a file that does not have it', async (t) => {
  const h = await harness(t, { yaml: 'user: { name: jdoe }\n', sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  const result = await saveFrom(h);
  assert.ok(result.ok);
  const text = await readFile(h.file, 'utf8');
  assert.match(text, /^user: \{ name: jdoe \}\njira:\n {2}projects:\n {4}PAY:\n {6}workflow:\n {8}story:\n {10}HUMAN_REVIEW: Code Review\n$/);
});

test('TC-247 a refused change or a failed config check writes nothing and the audit event says failed', async (t) => {
  const foreign = await harness(t, { yaml: MAIN, sections: [jiraSection([{ path: ['codeHosts'], value: [] }])] });
  const before = await readFile(foreign.file);
  const refused = await saveFrom(foreign);
  assert.ok(!refused.ok);
  assert.equal(refused.error.code, 'foreign-key');
  assert.deepEqual(await readFile(foreign.file), before);
  assert.deepEqual(foreign.audit.map((event) => [event.action, event.result]), [['save', 'failed']]);

  const invalid = await harness(t, { yaml: MAIN, sections: [jiraSection([{ path: PAY, value: { story: { HUMAN_REVIEW: 5 } } }])] });
  const invalidBefore = await readFile(invalid.file);
  const checked = await saveFrom(invalid);
  assert.ok(!checked.ok);
  assert.equal(checked.error.code, 'config-invalid');
  assert.ok(checked.messages.length > 0);
  assert.deepEqual(await readFile(invalid.file), invalidBefore);
});

test('TC-247 an error message of the provider stops Save', async (t) => {
  const next: SettingsChanges = { changes: [{ path: PAY, value: NEW_FLOW }], messages: [{ level: 'error', text: 'E1 the status is missing' }] };
  const provider = fakeProvider('example.limits', { configPaths: ['jira.projects.*.workflow'], changes: () => Promise.resolve(next) });
  const h = await harness(t, { yaml: MAIN, sections: [provider] });
  const before = await readFile(h.file);
  const result = await saveFrom(h);
  assert.ok(!result.ok);
  assert.deepEqual(result.messages, next.messages);
  assert.deepEqual(await readFile(h.file), before);
});

test('TC-248 Save keeps the file mode 600', { skip: process.platform === 'win32' && 'Windows has no POSIX file mode' }, async (t) => {
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  await chmod(h.file, 0o600);
  const result = await saveFrom(h);
  assert.ok(result.ok);
  assert.equal((await stat(h.file)).mode & 0o777, 0o600);
});

test('TC-248 Save keeps the file mode 664, also when the umask would remove a bit', { skip: process.platform === 'win32' && 'Windows has no POSIX file mode' }, async (t) => {
  const umask = process.umask(0o022);
  t.after(() => process.umask(umask));
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  await chmod(h.file, 0o664);
  const result = await saveFrom(h);
  assert.ok(result.ok, JSON.stringify(result));
  assert.equal((await stat(h.file)).mode & 0o777, 0o664);
});

test('TC-248 a writer that throws gives write-failed and the old bytes stay', async (t) => {
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  const before = await readFile(h.file);
  const hash = (await opened(h)).fileHash ?? '';
  const files = { ...h.deps.files, writeFileAtomic: () => Promise.reject(new Error('disk full')) };
  const result = await createSettingsHost({ ...h.deps, files }).save?.('example.limits', {}, hash, USER);
  assert.ok(result && !result.ok);
  assert.equal(result.error.code, 'write-failed');
  assert.match(result.error.message, /disk full/);
  assert.deepEqual(await readFile(h.file), before);
  assert.deepEqual(await readdir(h.dir), ['config.yaml']);
  assert.equal(h.audit.at(-1)?.result, 'failed');
});

test('TC-238 a secret that the 300 character cut of a write error divides is masked first', async (t) => {
  const h = await harness(t, { yaml: MAIN, sections: [jiraSection([{ path: PAY, value: NEW_FLOW }])] });
  const token = 'tok-3f9a1c7e5b2d8a4f';
  h.masker.register(token);
  const hash = (await opened(h)).fileHash ?? '';
  const files = { ...h.deps.files, writeFileAtomic: () => Promise.reject(new Error(`${'x '.repeat(145)}${token}`)) };
  const result = await createSettingsHost({ ...h.deps, files }).save?.('example.limits', {}, hash, USER);
  assert.ok(result && !result.ok);
  assert.ok(!result.error.message.includes(token.slice(0, 10)));
  assert.match(result.error.message, /x \*\*\*$/);
});
