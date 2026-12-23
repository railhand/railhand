import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';
import { defaultStaticDir, STATIC_FILES } from '../src/static.ts';

const STATIC_DIR = defaultStaticDir();
const FILES = ['settings-model.js', 'settings-fields.js', 'settings.js'];
const FORBIDDEN = ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', 'srcdoc'];

test('TC-1724 the settings scripts are in the fixed file list and in index.html, before app.js', async () => {
  const html = await readFile(join(STATIC_DIR, 'index.html'), 'utf8');
  const sources = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((match) => match[1]);
  for (const file of FILES) {
    const path = `/static/js/${file}`;
    const entry = STATIC_FILES[path];
    assert.ok(entry, `${file} is in STATIC_FILES`);
    assert.equal(entry.file, `js/${file}`);
    assert.equal(entry.type, 'text/javascript; charset=utf-8');
    assert.ok(sources.includes(path), `${file} is loaded by index.html`);
    assert.ok(sources.indexOf(path) < sources.indexOf('/static/js/app.js'), `${file} is loaded before app.js`);
  }
  const order = ['settings-model.js', 'settings-fields.js', 'settings.js'].map((file) => sources.indexOf(`/static/js/${file}`));
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'each script needs the one before it');
});

test('TC-1724 the settings scripts have no innerHTML and no http or https URL', async () => {
  for (const file of FILES) {
    const text = await readFile(join(STATIC_DIR, 'js', file), 'utf8');
    for (const word of FORBIDDEN) assert.equal(text.includes(word), false, `${file} has ${word}`);
    assert.doesNotMatch(text, /https?:\/\//, `${file} has an external URL`);
  }
});

test('TC-1724 the page has the view #settings, and its link is hidden until the role is known', async () => {
  const html = await readFile(join(STATIC_DIR, 'index.html'), 'utf8');
  assert.match(html, /<a id="tab-settings" href="#settings" hidden>/);
  assert.match(html, /<section id="view-settings"[^>]* hidden>/);
  assert.match(html, /id="setup-mode"[^>]* hidden>Setup mode: no story is handled</);
});

test('TC-1725 the empty settings state explains how to enable Jira workflow settings', async () => {
  const settings = await readFile(join(STATIC_DIR, 'js', 'settings.js'), 'utf8');
  assert.ok(settings.includes('Settings sections come from selected modules that provide settings.'));
  assert.ok(settings.includes('For Jira workflow settings, install and configure @railhand/atlassian, add this to your config, and restart railhand serve:'));
  assert.ok(settings.includes('modules:\\n  tracker: atlassian'));
});
