import assert from 'node:assert/strict';
import { basename, join } from 'node:path';
import { test } from 'node:test';
import { parse } from 'yaml';
import { CATALOG, PACK_ROOT, promptFiles, read } from './helpers.ts';

/** One required phrase: the prompt, the acceptance criterion that asks for it, and the text. */
interface Entry {
  prompt: string;
  ac: string;
  phrase: string;
}

const collapse = (text: string): string => text.replaceAll(/\s+/g, ' ').toLowerCase();

function loadEntries(): Entry[] {
  const data = parse(read(join(PACK_ROOT, 'test', 'required-phrases.yaml'))) as Entry[];
  assert.ok(Array.isArray(data) && data.length > 0, 'the list is empty');
  for (const entry of data) {
    assert.deepEqual(Object.keys(entry).sort(), ['ac', 'phrase', 'prompt']);
    assert.match(entry.ac, /^AC-2002\.[2-9]$/);
    assert.ok(entry.phrase.length >= 3);
  }
  return data;
}

test('TC-2004 required-phrases.yaml names only prompts of the pack and covers AC-2002.2 to AC-2002.9', () => {
  const entries = loadEntries();
  const ids = new Set(CATALOG.map((entry) => entry.id));
  for (const entry of entries) assert.ok(ids.has(entry.prompt), `unknown prompt ${entry.prompt}`);
  const covered = new Set(entries.map((entry) => entry.ac));
  for (const ac of ['AC-2002.2', 'AC-2002.3', 'AC-2002.4', 'AC-2002.5', 'AC-2002.6', 'AC-2002.7', 'AC-2002.8', 'AC-2002.9']) {
    assert.ok(covered.has(ac), `no phrase for ${ac}`);
  }
});

test('TC-2004 every required phrase is in its prompt', () => {
  const texts = new Map(promptFiles().map((file) => [basename(file, '.md'), collapse(read(file))]));
  const missing: string[] = [];
  for (const entry of loadEntries()) {
    if (!texts.get(entry.prompt)?.includes(collapse(entry.phrase))) missing.push(`${entry.prompt} (${entry.ac}): ${entry.phrase}`);
  }
  assert.deepEqual(missing, []);
});

test('TC-2004 the review prompts name the rule priority in order', () => {
  const order = '`overrides.md`, `limitations.md`, `standards.md`, `best-practices/`';
  for (const id of ['review-spec', 'review-plan', 'review-code-spec', 'review-code-standards']) {
    const text = promptFiles().find((file) => basename(file, '.md') === id);
    assert.ok(text && read(text).includes(order), `${id} has no rule priority`);
  }
});
