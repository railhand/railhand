import type {
  AuthUser,
  GenerateResult,
  SaveResult,
  SettingsControl,
  SettingsDraft,
  SettingsElement,
  SettingsOption,
  SettingsSectionInfo,
  SettingsTarget,
  SettingsValue,
  SettingsView,
  SettingsViewResult,
} from '@railhand/core-api';

const FILE = '/home/user/.railhand/config.yaml';
const TARGET: SettingsTarget = { file: FILE, exists: true, otherFiles: ['/home/user/.railhand/presets/team.yaml'], fileHash: 'a1b2c3d4', save: { available: true } };
const READS_JIRA = { kind: 'reads-external', label: 'Reads Jira' } as const;

const SECTIONS: SettingsSectionInfo[] = [
  {
    id: 'example.all-types',
    moduleId: 'example',
    title: 'All field types',
    description: 'One element of each type of format 1.',
    actions: [{ id: 'reset', label: 'Reset values', effect: { kind: 'none' }, discardsDraft: true }],
    changesEffect: { kind: 'none' },
  },
  {
    id: 'example.jira-like',
    moduleId: 'example',
    title: 'Jira-like workflow',
    description: 'A mapping, a select that reloads the form, and an action that reads an external system.',
    actions: [{ id: 'load-statuses', label: 'Load statuses', effect: READS_JIRA, discardsDraft: false }],
    changesEffect: READS_JIRA,
  },
];

const CHOICES: SettingsOption[] = [
  { value: 'one', label: 'One' },
  { value: 'two', label: 'Two' },
  { value: 'three', label: 'Three' },
];
const STATUSES: SettingsOption[] = [
  { value: '10001', label: 'To Do' },
  { value: '10002', label: 'In Progress' },
  { value: '10003', label: 'Code Review' },
  { value: '10004', label: 'Done' },
];
const TEXT_STATUSES: SettingsOption[] = STATUSES.map((status) => ({ value: `@text:${status.label}`, label: status.label }));

function pick<T extends SettingsValue>(draft: SettingsDraft | undefined, id: string, fallback: T): T {
  const value = draft?.[id];
  return value === undefined ? fallback : (value as T);
}

function allTypes(draft?: SettingsDraft): SettingsView {
  const elements: SettingsElement[] = [
    { type: 'info', id: 'intro', level: 'info', text: 'This section shows each element type. Nothing is saved to a real file in the demo.' },
    {
      type: 'group',
      id: 'basic',
      title: 'Basic fields',
      description: 'Text, number, toggle and a read-only value.',
      children: [
        { type: 'text', id: 'name', label: 'Name', help: 'At most 20 characters.', value: pick(draft, 'name', 'Team A'), maxLength: 20 },
        { type: 'number', id: 'limit', label: 'Limit', value: pick(draft, 'limit', 3), min: 1, max: 10, integer: true },
        { type: 'toggle', id: 'enabled', label: 'Enabled', value: pick(draft, 'enabled', true) },
        { type: 'text', id: 'fixed', label: 'Read-only value', value: 'cannot change', readOnly: true },
      ],
    },
    {
      type: 'group',
      id: 'choices',
      title: 'Choices',
      children: [
        { type: 'select', id: 'one', label: 'One choice', value: pick(draft, 'one', 'two'), options: CHOICES },
        { type: 'multiselect', id: 'many', label: 'Many choices', value: pick(draft, 'many', ['one', 'three']), options: CHOICES },
      ],
    },
    {
      type: 'mapping',
      id: 'map',
      label: 'Mapping',
      keyLabel: 'Step',
      valueLabel: 'Choice',
      options: CHOICES,
      rows: [
        { key: 'first', label: 'First step', effective: 'one', source: 'default' },
        { key: 'second', label: 'Second step', note: 'This row has no value yet.' },
      ],
      value: pick(draft, 'map', { first: 'one' }),
    },
    {
      type: 'rows',
      id: 'table',
      label: 'Rows',
      columns: [
        { id: 'name', label: 'Name', kind: 'text' },
        { id: 'size', label: 'Size', kind: 'number' },
        { id: 'active', label: 'Active', kind: 'toggle' },
        { id: 'kind', label: 'Kind', kind: 'select', options: CHOICES },
      ],
      value: pick(draft, 'table', [{ name: 'first', size: 1, active: true, kind: 'one' }]),
      maxRows: 4,
    },
    { type: 'action', id: 'reset-button', action: 'reset' },
  ];
  return { format: 1, sectionId: 'example.all-types', elements, messages: [{ level: 'warning', text: 'This is a message of the section.' }] };
}

function jiraLike(draft: SettingsDraft | undefined, loaded: boolean): SettingsView {
  const options = loaded ? STATUSES : TEXT_STATUSES;
  const toValue = (name: string): string => (loaded ? (STATUSES.find((status) => status.label === name)?.value ?? name) : `@text:${name}`);
  const fallback = { 'in-progress': toValue('In Progress'), review: toValue('Code Review') };
  const chosen = pick<Record<string, string>>(draft, 'workflow', fallback);
  const workflow = Object.fromEntries(Object.entries(chosen).map(([key, value]) => [key, value.startsWith('@text:') ? toValue(value.slice('@text:'.length)) : value]));
  const elements: SettingsElement[] = [
    {
      type: 'select',
      id: 'project',
      label: 'Jira project',
      value: pick(draft, 'project', 'DEMO'),
      options: [{ value: 'DEMO', label: 'DEMO' }, { value: 'PROJ', label: 'PROJ' }],
      refresh: 'load-statuses',
    },
    { type: 'info', id: 'state', level: loaded ? 'info' : 'warning', text: loaded ? 'Loaded 4 statuses from Jira (demo data).' : 'The statuses are not loaded yet. Choose "Load statuses".' },
    {
      type: 'mapping',
      id: 'workflow',
      label: 'Workflow',
      keyLabel: 'Step',
      valueLabel: 'Jira status',
      options,
      rows: [
        { key: 'in-progress', label: 'Work started', effective: 'In Progress', source: 'default' },
        { key: 'review', label: 'Pull request open', effective: 'Code Review', source: 'file: config.yaml', note: 'Taken from the config file.' },
        { key: 'done', label: 'Story done' },
      ],
      value: workflow,
    },
    {
      type: 'rows',
      id: 'fields',
      label: 'Transition fields',
      columns: [{ id: 'name', label: 'Field', kind: 'text' }, { id: 'required', label: 'Required', kind: 'toggle' }],
      value: pick(draft, 'fields', []),
      maxRows: 5,
    },
    { type: 'action', id: 'load-button', action: 'load-statuses' },
  ];
  const messages = draft !== undefined && workflow.done === undefined ? [{ level: 'warning' as const, text: 'No status is chosen for the step "Story done".', fieldId: 'workflow' }] : [];
  return { format: 1, sectionId: 'example.jira-like', elements, messages };
}

function yamlOf(draft: SettingsDraft): string {
  return Object.entries(draft).map(([key, value]) => `  ${key}: ${JSON.stringify(value)}`).join('\n');
}

/** A fake of the settings calls with two sections for `npm run demo` and the manual check list (TC-1725). It writes no file. */
export class DemoSettings implements SettingsControl {
  list(): Promise<SettingsSectionInfo[]> {
    return Promise.resolve(SECTIONS);
  }

  open(sectionId: string): Promise<SettingsViewResult> {
    if (sectionId === 'example.all-types') return Promise.resolve({ ok: true, view: allTypes(), target: TARGET });
    if (sectionId === 'example.jira-like') return Promise.resolve({ ok: true, view: jiraLike(undefined, false), target: TARGET });
    return Promise.resolve({ ok: false, error: { code: 'unknown-section', message: `Unknown section ${sectionId}` } });
  }

  run(sectionId: string, actionId: string, draft: SettingsDraft): Promise<SettingsViewResult> {
    if (sectionId === 'example.all-types' && actionId === 'reset') return Promise.resolve({ ok: true, view: allTypes(), target: TARGET });
    if (sectionId === 'example.jira-like' && actionId === 'load-statuses') {
      return Promise.resolve({ ok: true, view: jiraLike(draft, true), target: TARGET });
    }
    return Promise.resolve({ ok: false, error: { code: 'unknown-action', message: `Unknown action ${actionId}` } });
  }

  generate(sectionId: string, draft: SettingsDraft): Promise<GenerateResult> {
    const yaml = `example:\n${yamlOf(draft)}\n`;
    return Promise.resolve({
      ok: true,
      blocks: [
        {
          path: sectionId.replace('.', '-'),
          action: 'replace',
          yaml,
          placement: { kind: 'replace', firstLine: 12, lastLine: 18 },
          instruction: 'Replace the lines 12 to 18 of the file with this block.',
          warnings: ['Comments inside the replaced block are lost.'],
        },
      ],
      messages: [],
      target: TARGET,
      note: 'The demo gives the same block for any draft.',
    });
  }

  save(sectionId: string, _draft: SettingsDraft, _fileHash: string, user: AuthUser): Promise<SaveResult> {
    return Promise.resolve({ ok: true, file: FILE, note: `Demo only: nothing was written for ${sectionId}, asked by ${user.name}.` });
  }
}
