import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { ManifestSchema, outputSchemas } from '@railhand/core-api';
import { checkPrompts, CORE_API_MAJOR, CORE_PROMPT_IDS, FilePromptStore, render, UNTRUSTED_NOTICE, usedVariables } from '@railhand/core-engine';
import { CATALOG, contentFiles, lineCount, PACK_ROOT, packSources, prose, promptFiles, read } from './helpers.ts';

const collapse = (text: string): string => text.replaceAll(/\s+/g, ' ');

test('TC-2001 every prompt has the untrusted-input sentence and the result.json sentence', () => {
  const files = promptFiles();
  assert.equal(files.length, 21);
  for (const file of files) {
    const text = collapse(read(file));
    assert.ok(text.includes(UNTRUSTED_NOTICE), `${basename(file)} has no untrusted-input sentence`);
    assert.ok(text.includes('The only output is the file `result.json` in the run directory.'), `${basename(file)}: no result.json sentence`);
    assert.ok(text.includes('valid against `output-schema.json`'), `${basename(file)}: no schema sentence`);
    assert.ok(text.includes('Stdout is not read.'), `${basename(file)}: no stdout sentence`);
  }
});

test('TC-2002 every prompt has at most 150 lines and THIRD_PARTY_LICENSES.md says none', () => {
  for (const file of promptFiles()) {
    const lines = lineCount(read(file));
    assert.ok(lines <= 150, `${basename(file)} has ${String(lines)} lines`);
  }
  const licenses = join(PACK_ROOT, 'THIRD_PARTY_LICENSES.md');
  assert.ok(existsSync(licenses), 'THIRD_PARTY_LICENSES.md is missing');
  assert.match(read(licenses), /\bnone\b/i);
});

test('TC-2002 prose follows the writing rules: no long dash, no semicolon in prose, no web link', () => {
  for (const file of contentFiles()) {
    const text = read(file);
    assert.ok(!text.includes('—'), `${file} has a long dash`);
    assert.ok(!prose(text).includes(';'), `${file} has a semicolon in prose`);
    assert.doesNotMatch(text, /https?:\/\//, `${file} has a link`);
  }
});

test('TC-2003 the pack passes checkPrompts of core-engine with 21 prompts', async () => {
  const store = await FilePromptStore.load(packSources());
  assert.deepEqual(store.problems, []);
  assert.deepEqual(store.promptIds(), [...CORE_PROMPT_IDS].sort());
  const errors = checkPrompts(store, { promptIds: CORE_PROMPT_IDS, coreApi: CORE_API_MAJOR, packs: [{ name: '@railhand/prompts', coreApi: 1 }] }, outputSchemas);
  assert.deepEqual(errors, []);
});

test('TC-2003 each prompt has the role, output schema and variables of the catalog', async () => {
  const store = await FilePromptStore.load(packSources());
  for (const entry of CATALOG) {
    const raw = store.raw(entry.id);
    assert.ok(raw, `${entry.id} is missing`);
    assert.equal(basename(dirname(raw.file)), entry.group, `${entry.id} is in the wrong group folder`);
    assert.equal(raw.role, entry.role, `${entry.id} role`);
    assert.equal(raw.outputSchema, entry.schema, `${entry.id} output schema`);
    assert.deepEqual([...raw.variables].sort(), [...entry.variables].sort(), `${entry.id} variables`);
    assert.deepEqual(usedVariables(raw.body).sort(), [...entry.variables].sort(), `${entry.id} uses every listed variable and no other`);
    assert.ok(raw.description.length > 0 && raw.version >= 1);
  }
});

test('TC-2003 each prompt renders with a value for every variable', async () => {
  const store = await FilePromptStore.load(packSources());
  for (const entry of CATALOG) {
    const vars = Object.fromEntries(entry.variables.map((name) => [name, `VALUE-${name}`]));
    const text = render(store.get(entry.id).body, vars);
    assert.ok(!text.includes('{{'), `${entry.id} has an unresolved placeholder`);
    for (const name of entry.variables) assert.ok(text.includes(`VALUE-${name}`));
  }
});

test('TC-2003 the manifest declares the prompt-pack kind and the supported core-api major', () => {
  const manifest = JSON.parse(read(join(PACK_ROOT, 'package.json'))) as { railhand: unknown };
  const parsed = ManifestSchema.parse(manifest.railhand);
  assert.equal(parsed.kind, 'prompt-pack');
  assert.equal(parsed.coreApi, CORE_API_MAJOR);
  assert.deepEqual(parsed.replaces, []);
});

test('TC-539 the knowledge prompts ask for compact files and keep the refresh change log for the orchestrator', () => {
  const analyze = collapse(read(join(PACK_ROOT, 'prompts', 'knowledge', 'analyze-repository.md')));
  const refresh = collapse(read(join(PACK_ROOT, 'prompts', 'knowledge', 'refresh-knowledge.md')));
  assert.ok(analyze.includes('Keep the file compact.'));
  assert.ok(analyze.includes('Do not copy long text or code.'));
  assert.ok(refresh.includes('Keep the file compact:'));
  assert.ok(refresh.includes('Keep the `## Change log` section exactly as it is in the current file and do not add a line to it.'));
  assert.ok(refresh.includes('adds your `changeLogLine` with its date.'));
});

test('TC-362 write-pr-description v2 forbids local paths and local links', async () => {
  const store = await FilePromptStore.load(packSources());
  const raw = store.raw('write-pr-description');
  assert.ok(raw !== undefined && raw.version > 1, 'the prompt version is above 1');
  const text = collapse(read(join(PACK_ROOT, 'prompts', 'pr', 'write-pr-description.md')));
  assert.ok(text.includes('Never write an absolute path for Windows, macOS or Linux, a `file:` URL, a link to a local file, or the local location of a story or a spec as a link.'));
  assert.ok(text.includes('Write only relative repository file paths and ordinary `http` or `https` links.'));
  assert.ok(text.includes('Do not add a link of your own unless the text needs an ordinary `http` or `https` link.'));
});
