import assert from 'node:assert/strict';
import { rm, writeFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fakeProvider, harness, USER } from './helpers.ts';

const START = 'user: { name: jdoe }\nexample: { max: 5 }\n';
const LATER = 'user: { name: jdoe }\nexample: { max: 7 }\n';

function recording(): ReturnType<typeof fakeProvider> {
  const provider: ReturnType<typeof fakeProvider> = fakeProvider('example.limits', {
    changes: (input) => {
      provider.inputs.push(input);
      return Promise.resolve({ changes: [{ path: ['example', 'limits'], value: 3 }], messages: [] });
    },
  });
  return provider;
}

function maxOf(provider: ReturnType<typeof fakeProvider>, index: number): unknown {
  const config = provider.inputs[index]?.config.example as { max?: number } | undefined;
  return config?.max;
}

test('TC-249 open, run and generate give the provider the file as it is now, not as it was at the start', async (t) => {
  const provider = recording();
  const h = await harness(t, { yaml: START, sections: [provider] });
  await h.host.open('example.limits', USER);
  await writeFile(h.file, LATER);
  await h.host.open('example.limits', USER);
  await h.host.run('example.limits', 'load', {}, USER);
  await h.host.generate('example.limits', {}, USER);
  assert.deepEqual([0, 1, 2, 3].map((index) => maxOf(provider, index)), [5, 7, 7, 7]);
  assert.deepEqual(provider.inputs[1]?.sourceOf(['example', 'max']), { kind: 'file', name: h.file });
  assert.equal(h.loaded.config.example && (h.loaded.config.example as { max: number }).max, 5);
});

test('TC-249 save gives the provider the file as it is now and writes on top of it', async (t) => {
  const provider = recording();
  const h = await harness(t, { yaml: START, sections: [provider] });
  const opened = await h.host.open('example.limits', USER);
  assert.ok(opened.ok);
  await writeFile(h.file, LATER);
  const reopened = await h.host.open('example.limits', USER);
  assert.ok(reopened.ok && reopened.target.fileHash !== undefined);
  const save = h.host.save?.bind(h.host);
  assert.ok(save);
  const saved = await save('example.limits', {}, reopened.target.fileHash, USER);
  assert.ok(saved.ok);
  assert.equal(maxOf(provider, provider.inputs.length - 1), 7);
});

test('TC-249 a missing file after the start leaves the config of the start', async (t) => {
  const provider = fakeProvider('example.limits');
  const h = await harness(t, { yaml: START, sections: [provider] });
  await rm(h.file);
  const result = await h.host.open('example.limits', USER);
  assert.ok(result.ok);
  assert.equal(maxOf(provider, 0), 5);
});

test('TC-250 a file that is not valid now gives config-invalid with its first line, and the provider is not called', async (t) => {
  const provider = fakeProvider('example.limits');
  const h = await harness(t, { yaml: START, sections: [provider] });
  await writeFile(h.file, 'user: { name: jdoe }\nexample: { nope: 1 }\n');
  const opened = await h.host.open('example.limits', USER);
  assert.ok(!opened.ok);
  assert.equal(opened.error.code, 'config-invalid');
  assert.match(opened.error.message, /example/);
  const run = await h.host.run('example.limits', 'load', {}, USER);
  assert.ok(!run.ok);
  const generated = await h.host.generate('example.limits', {}, USER);
  assert.ok(!generated.ok);
  assert.equal(generated.error?.code, 'config-invalid');
  const save = h.host.save?.bind(h.host);
  assert.ok(save);
  const saved = await save('example.limits', {}, 'abc', USER);
  assert.ok(!saved.ok);
  assert.equal(saved.error.code, 'config-invalid');
  assert.equal(provider.calls.open + provider.calls.run + provider.calls.changes, 0);
});
