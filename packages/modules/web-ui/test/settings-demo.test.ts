import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSettingsView, type SettingsViewResult } from '@railhand/core-api';
import { DemoControl } from './demo-control.ts';
import { startHarness } from './helpers.ts';
import { DemoSettings } from './settings-demo.ts';

function viewOf(result: SettingsViewResult): unknown {
  assert.ok(result.ok, 'the demo answers with a view');
  return result.view;
}

test('TC-1725 the two demo sections give views that the strict schema of format 1 accepts', async () => {
  const demo = new DemoSettings();
  const user = { id: 'local', name: 'Local user', groups: [] };
  const sections = await demo.list();
  assert.deepEqual(sections.map((section) => section.id), ['example.all-types', 'example.jira-like']);
  const reads = sections[1]?.actions[0]?.effect;
  assert.deepEqual(reads, { kind: 'reads-external', label: 'Reads Jira' });

  for (const section of sections) {
    const actionIds = section.actions.map((action) => action.id);
    const opened = viewOf(await demo.open(section.id));
    assert.deepEqual(parseSettingsView(opened, actionIds).ok, true, section.id);
    for (const actionId of actionIds) {
      const draft = { name: 'x' };
      assert.deepEqual(parseSettingsView(viewOf(await demo.run(section.id, actionId, draft)), actionIds).ok, true, `${section.id} ${actionId}`);
    }
  }
  const generated = await demo.generate('example.jira-like', { project: 'PROJ' });
  assert.ok(generated.ok && generated.blocks[0]?.yaml.includes('"PROJ"'));
  const saved = await demo.save('example.jira-like', {}, 'a1b2c3d4', user);
  assert.ok(saved.ok);
  assert.equal((await demo.open('nothing')).ok, false);
  assert.equal((await demo.run('example.all-types', 'nothing', {})).ok, false);
});

test('TC-1725 the demo control works through the settings routes, and a demo status can show the setup mode', async (t) => {
  const h = await startHarness(t, { control: new DemoControl() });
  await h.login();
  const list = h.api('GET', '/api/settings');
  assert.equal((await list).status, 200);
  const loaded = await h.api('POST', '/api/settings/example.jira-like/actions/load-statuses', { draft: { project: 'PROJ' } });
  assert.equal(loaded.status, 200);
  assert.equal(((loaded.json().view as { elements: { value?: string }[] }).elements[0])?.value, 'PROJ', 'the values of the draft come back in the view');
  assert.equal((await h.api('POST', '/api/settings/example.jira-like/actions/nothing', { draft: {} })).status, 404);

  assert.equal((await h.api('GET', '/api/status')).json().setupMode, undefined);
  t.after(() => {
    delete process.env.DEMO_SETUP;
  });
  process.env.DEMO_SETUP = '1';
  assert.equal((await h.api('GET', '/api/status')).json().setupMode, true);
});
