import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { setTimeout as pause } from 'node:timers/promises';
import type { SettingsInput, SettingsView } from '@railhand/core-api';
import { createSettingsAudit, createSettingsHost } from '../../src/settings/host.ts';
import { RunLog, readRunLog } from '../../src/log/run-log.ts';
import { emptyView, fakeProvider, harness, USER } from './helpers.ts';

async function until(condition: () => boolean): Promise<void> {
  for (let turn = 0; turn < 400 && !condition(); turn += 1) await pause(5);
  assert.ok(condition(), 'the condition did not become true');
}

test('TC-233 list gives the sections sorted by ID with their data and calls no provider', async (t) => {
  const b = fakeProvider('example.b', { description: 'About b', changesEffect: { kind: 'reads-external', label: 'Reads Jira' } });
  const a = fakeProvider('example.a');
  const h = await harness(t, { sections: [b, a] });
  const list = await h.host.list(USER);
  assert.deepEqual(list.map((entry) => entry.id), ['example.a', 'example.b']);
  assert.deepEqual(list[0], { id: 'example.a', moduleId: 'example', title: 'Title of example.a', actions: a.actions, changesEffect: { kind: 'none' } });
  assert.equal(list[1]?.description, 'About b');
  assert.deepEqual(list[1].changesEffect, { kind: 'reads-external', label: 'Reads Jira' });
  assert.deepEqual([a.calls, b.calls], [{ open: 0, run: 0, changes: 0 }, { open: 0, run: 0, changes: 0 }]);
  assert.deepEqual(await (await harness(t, { sections: [] })).host.list(USER), []);
});

test('TC-234 a provider that never ends gives provider-timeout after 25 s and its signal is aborted', async (t) => {
  const slow = fakeProvider('example.slow', {
    open: (_input, signal) => {
      slow.signals.push(signal);
      return new Promise<SettingsView>(() => undefined);
    },
  });
  const h = await harness(t, { sections: [slow] });
  const answer = h.host.open('example.slow', USER);
  await until(() => h.clock.pendingSleeps() > 0);
  h.clock.advance(25_000);
  const result = await answer;
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'provider-timeout');
  assert.equal(slow.signals[0]?.aborted, true);
});

test('TC-234 a thrown error gives provider-failed with the message masked and cut to 300 characters, and other sections work', async (t) => {
  const token = 'ghp_abcdefghijklmnopqrstuvwxyz0123456789';
  const bad = fakeProvider('example.bad', { run: () => Promise.reject(new Error(`${token} ${'x'.repeat(400)}`)) });
  const good = fakeProvider('example.good');
  const h = await harness(t, { sections: [bad, good] });
  const failed = await h.host.run('example.bad', 'load', {}, USER);
  assert.ok(!failed.ok);
  assert.equal(failed.error.code, 'provider-failed');
  assert.equal(failed.error.message.length, 300);
  assert.ok(!failed.error.message.includes('ghp_'));
  assert.ok(failed.error.message.startsWith('*** '));
  const answer = await h.host.open('example.good', USER);
  assert.equal(answer.ok, true);
});

test('TC-234 the signal of a call is aborted when the process stops, and a stopped call gives provider-failed or provider-timeout', async (t) => {
  const stop = new AbortController();
  const waiting = fakeProvider('example.wait', {
    open: (_input, signal) => new Promise<SettingsView>((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('stopped')); }); }),
  });
  const h = await harness(t, { sections: [waiting] });
  const host = createSettingsHost({ ...h.deps, stopSignal: stop.signal });
  const answer = host.open('example.wait', USER);
  await until(() => h.clock.pendingSleeps() > 0);
  stop.abort();
  const result = await answer;
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'provider-failed');
  assert.match(result.error.message, /stopped/);
});

test('TC-235 a view for another section, with an unknown refresh or over 256 KB gives invalid-view', async (t) => {
  const views: Record<string, SettingsView> = {
    'example.other': { ...emptyView('other.x') },
    'example.refresh': { format: 1, sectionId: 'example.refresh', messages: [], elements: [{ type: 'toggle', id: 'a', label: 'A', value: true, refresh: 'nope' }] },
    'example.big': {
      format: 1,
      sectionId: 'example.big',
      messages: [],
      elements: Array.from({ length: 150 }, (_, index) => ({ type: 'info', id: `i${String(index)}`, level: 'info', text: 'x'.repeat(2000) })),
    },
  };
  const providers = Object.entries(views).map(([id, view]) => fakeProvider(id, { open: () => Promise.resolve(view) }));
  const h = await harness(t, { sections: providers });
  for (const id of Object.keys(views)) {
    const result = await h.host.open(id, USER);
    assert.ok(!result.ok, id);
    assert.equal(result.error.code, 'invalid-view', id);
  }
});

test('TC-235 the message of invalid-view has at most 5 issues', async (t) => {
  const elements = Array.from({ length: 8 }, (_, index) => ({ type: 'toggle', id: `t${String(index)}`, label: 'T', value: 'yes' }));
  const bad = fakeProvider('example.many', { open: () => Promise.resolve({ format: 1, sectionId: 'example.many', messages: [], elements } as unknown as SettingsView) });
  const h = await harness(t, { sections: [bad] });
  const result = await h.host.open('example.many', USER);
  assert.ok(!result.ok);
  assert.equal(result.error.code, 'invalid-view');
  assert.equal(result.error.message.match(/elements\.\d+/g)?.length, 5);
});

test('TC-236 an unknown section, an unknown action and a bad draft are refused without a call of the provider', async (t) => {
  const limits = fakeProvider('example.limits');
  const h = await harness(t, { sections: [limits] });
  const code = async (promise: ReturnType<typeof h.host.open>): Promise<string | undefined> => {
    const result = await promise;
    return result.ok ? undefined : result.error.code;
  };
  assert.equal(await code(h.host.open('example.none', USER)), 'unknown-section');
  assert.equal(await code(h.host.run('example.limits', 'drop', {}, USER)), 'unknown-action');
  assert.equal(await code(h.host.run('example.limits', 'load', { big: 'x'.repeat(65 * 1024) }, USER)), 'invalid-draft');
  const nested = { a: { b: { c: 1 } } } as unknown as Record<string, string>;
  assert.equal(await code(h.host.run('example.limits', 'load', nested, USER)), 'invalid-draft');
  assert.deepEqual(limits.calls, { open: 0, run: 0, changes: 0 });
  const generated = await h.host.generate('example.limits', nested, USER);
  assert.ok(!generated.ok);
  assert.equal(generated.error?.code, 'invalid-draft');
  const missing = await h.host.generate('example.none', {}, USER);
  assert.ok(!missing.ok);
  assert.equal(missing.error?.code, 'unknown-section');
  assert.equal(limits.calls.changes, 0);
});

test('TC-237 the input has the blocks of the module only and sourceOf names the source of each path', async (t) => {
  const provider = fakeProvider('example.limits');
  const h = await harness(t, {
    yaml: 'extends: ./preset.yaml\nuser: { name: jdoe }\nexample:\n  max: 5\n',
    files: { 'preset.yaml': 'example:\n  min: 1\n' },
    env: { 'RAILHAND__EXAMPLE__MAP': '{a: 1}' },
    args: ['--mode', 'local'],
    sections: [provider],
  });
  const deps = { ...h.deps, sections: [{ moduleId: 'example', provider, configKeys: ['example'] }] };
  await createSettingsHost(deps).open('example.limits', USER);
  const input: SettingsInput | undefined = provider.inputs[0];
  assert.ok(input);
  assert.deepEqual(Object.keys(input.config), ['example']);
  assert.deepEqual(input.config.example, { max: 5, min: 1, map: { a: 1 } });
  assert.equal(input.draft, undefined);
  assert.deepEqual(input.sourceOf(['example', 'max']), { kind: 'file', name: h.file });
  assert.deepEqual(input.sourceOf(['example', 'min']), { kind: 'preset', name: h.at('preset.yaml') });
  assert.deepEqual(input.sourceOf(['example', 'map']), { kind: 'env', name: 'RAILHAND__EXAMPLE__MAP' });
  assert.deepEqual(input.sourceOf(['example', 'map', 'a']), { kind: 'env', name: 'RAILHAND__EXAMPLE__MAP' });
  assert.deepEqual(input.sourceOf(['mode']), { kind: 'argument' });
  assert.deepEqual(input.sourceOf(['example', 'limits']), { kind: 'default' });
});

test('TC-237 a copy of the config is given, so a provider cannot change the loaded config', async (t) => {
  const provider = fakeProvider('example.limits', {
    open: (input) => {
      (input.config.example as { max: number }).max = 99;
      return Promise.resolve(emptyView('example.limits'));
    },
  });
  const h = await harness(t, { yaml: 'user: { name: jdoe }\nexample: { max: 5 }\n', sections: [provider] });
  await h.host.open('example.limits', USER);
  assert.deepEqual(h.loaded.config.example, { max: 5 });
});

test('TC-238 every text is masked and run and generate write one audit event each, with no value of the draft', async (t) => {
  const secret = 'secret-value-123';
  const provider = fakeProvider('example.limits', {
    open: () => Promise.resolve({ ...emptyView('example.limits'), messages: [{ level: 'info', text: `The value is ${secret}` }] }),
    run: () => Promise.resolve({ ...emptyView('example.limits'), elements: [{ type: 'info', id: 'n', level: 'info', text: `Label ${secret}` }] }),
    changes: () => Promise.resolve({ changes: [{ path: ['example', 'limits'], value: 3 }], messages: [{ level: 'info', text: `Note ${secret}` }] }),
  });
  const h = await harness(t, { sections: [provider] });
  h.masker.register(secret);
  const log = new RunLog(h.at('process.jsonl'), { clock: h.clock, masker: h.masker });
  const audit = createSettingsAudit({ log, onError: () => undefined });
  const host = createSettingsHost({ ...h.deps, audit });
  const opened = await host.open('example.limits', USER);
  assert.ok(opened.ok);
  assert.equal(opened.view.messages[0]?.text, 'The value is ***');
  const ran = await host.run('example.limits', 'load', { text: secret }, USER);
  assert.ok(ran.ok);
  assert.equal(ran.view.elements[0]?.type === 'info' ? ran.view.elements[0].text : '', 'Label ***');
  const generated = await host.generate('example.limits', { text: secret }, USER);
  assert.ok(generated.ok);
  assert.equal(generated.messages[0]?.text, 'Note ***');
  const events = await readRunLog(h.at('process.jsonl'));
  assert.equal(events.length, 2);
  assert.deepEqual(events.map((event) => [event.kind, event.tool, event.section, event.action, event.result]), [
    ['audit', 'settings', 'example.limits', 'load', 'done'],
    ['audit', 'settings', 'example.limits', 'generate', 'done'],
  ]);
  assert.equal(events[0]?.user, USER.id);
  assert.equal(events[1]?.target, h.file);
  assert.deepEqual(events[1].paths, ['example.limits']);
  assert.ok(!(await readFile(h.at('process.jsonl'), 'utf8')).includes(secret));
});

test('TC-238 a failed audit write is reported and does not hide the result', async (t) => {
  const provider = fakeProvider('example.limits');
  const h = await harness(t, { sections: [provider] });
  const problems: string[] = [];
  const audit = createSettingsAudit({ log: { append: () => Promise.reject(new Error('disk full')) }, onError: (message) => problems.push(message) });
  const result = await createSettingsHost({ ...h.deps, audit }).run('example.limits', 'load', {}, USER);
  assert.equal(result.ok, true);
  assert.match(problems.join(), /disk full/);
});

test('TC-238 a failed call is audited with the result failed', async (t) => {
  const bad = fakeProvider('example.bad', { run: () => Promise.reject(new Error('nope')) });
  const h = await harness(t, { sections: [bad] });
  await h.host.run('example.bad', 'load', {}, USER);
  assert.equal(h.audit.length, 1);
  assert.equal(h.audit[0]?.result, 'failed');
  assert.equal(h.audit[0].action, 'load');
  assert.equal(h.audit[0].user.id, USER.id);
});
