import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import type { SettingsDraft, SettingsElement, SettingsInput, SettingsProvider, SettingsSource, SettingsView } from '@railhand/core-api';
import type { FakeHttpRoute, FakeHttpServer } from '@railhand/core-testkit';
import { JiraBlockSchema, type JiraConfig } from '../src/config.ts';
import { makeModule } from './helpers.ts';

export const CONFIG_FILE = '/home/jdoe/.railhand/config.yaml';

/** A status of a fake issue type: a name, or a name with an own ID. */
export type StatusSpec = string | { name: string; id: string };

export interface TypeSpec {
  name: string;
  subtask?: boolean;
  statuses: StatusSpec[];
}

/** The types of a project that most tests use: `Story`, `Bug` and `Sub-task`. */
export function standardTypes(extra: StatusSpec[] = []): TypeSpec[] {
  return [
    { name: 'Story', statuses: ['To Do', 'In Progress', 'Code Review', 'Ready for Review', 'BLOCKED', 'Refined', 'Done', 'Closed', ...extra] },
    { name: 'Bug', statuses: ['To Do', 'In Progress', 'Ready for Review', 'BLOCKED', 'Refined', 'Done', 'Closed'] },
    { name: 'Sub-task', subtask: true, statuses: ['To Do', 'In Progress', 'Ready for Review', 'Ready for Development', 'Ready for Testing', 'BLOCKED', 'Done', 'Closed'] },
  ];
}

/** A fake of the Jira calls that the settings section makes. It answers only `GET` requests. */
export class SettingsJira {
  projects: string[] = ['OPS', 'PAY'];
  pageSize = 50;
  readonly types = new Map<string, TypeSpec[]>();
  /** The permissions that `mypermissions` denies, by project. */
  readonly denied = new Map<string, Set<string>>();
  statusDelayMs = 0;
  failing = false;
  private readonly ids = new Map<string, string>();

  constructor() {
    this.types.set('PAY', standardTypes());
    this.types.set('OPS', standardTypes());
  }

  /** The ID of a status name. The same name has the same ID in each project. */
  idOf(name: string): string {
    let id = this.ids.get(name);
    if (id === undefined) {
      id = String(10000 + this.ids.size);
      this.ids.set(name, id);
    }
    return id;
  }

  routes(): FakeHttpRoute[] {
    return [
      { method: 'GET', path: '/rest/api/3/project/search', reply: (request) => this.searchReply(request.query) },
      {
        method: 'GET',
        path: '/rest/api/3/project/:key/statuses',
        reply: (request) => {
          if (this.failing) return { status: 503, json: { errorMessages: ['Service unavailable'] } };
          const types = this.types.get(request.params.key ?? '');
          if (types === undefined) return { status: 404, json: { errorMessages: ['No project could be found.'] } };
          const json = types.map((type) => ({
            id: this.idOf(`type:${type.name}`),
            name: type.name,
            subtask: type.subtask === true,
            statuses: type.statuses.map((status) => (typeof status === 'string' ? { id: this.idOf(status), name: status } : status)),
          }));
          return { json, ...(this.statusDelayMs > 0 ? { delayMs: this.statusDelayMs } : {}) };
        },
      },
      {
        method: 'GET',
        path: '/rest/api/3/mypermissions',
        reply: (request) => {
          if (this.failing) return { status: 503, json: { errorMessages: ['Service unavailable'] } };
          const denied = this.denied.get(request.query.projectKey ?? '') ?? new Set<string>();
          const names = (request.query.permissions ?? '').split(',').filter((name) => name !== '');
          return { json: { permissions: Object.fromEntries(names.map((name) => [name, { havePermission: !denied.has(name) }])) } };
        },
      },
    ];
  }

  private searchReply(query: Record<string, string>): { json: unknown } {
    const start = Number(query.startAt ?? '0');
    const size = Number(query.maxResults ?? '50');
    const sorted = [...this.projects].sort();
    const values = sorted.slice(start, start + size).map((key) => ({ key, id: key, name: key }));
    return { json: { values, startAt: start, maxResults: size, total: sorted.length, isLast: start + size >= sorted.length } };
  }
}

export interface SectionRig {
  section: SettingsProvider;
  server: FakeHttpServer;
  config: { jira: JiraConfig };
  signal: AbortSignal;
  /** The input of a call. `sources` sets the source of dotted paths, all other paths in the config come from the file. */
  input(draft?: SettingsDraft, sources?: Record<string, SettingsSource>): SettingsInput;
}

function inConfig(config: unknown, path: readonly string[]): boolean {
  let node = config as Record<string, unknown> | undefined;
  for (const key of path) {
    if (node === undefined || typeof node !== 'object' || !(key in node)) return false;
    node = node[key] as Record<string, unknown> | undefined;
  }
  return true;
}

/** Makes the module on the fake Jira and returns its settings section. */
export async function makeSection(
  t: TestContext,
  jira: SettingsJira,
  rawJira: unknown,
  options: { secrets?: Record<string, string> } = {},
): Promise<SectionRig> {
  const made = await makeModule(t, jira.routes(), { config: { jira: rawJira }, ...(options.secrets === undefined ? {} : { secrets: options.secrets }) });
  const section = made.instance.settings?.[0];
  assert.ok(section, 'The module gave no settings section');
  const config = { jira: JiraBlockSchema.parse(rawJira) };
  return {
    section,
    server: made.server,
    config,
    signal: new AbortController().signal,
    input: (draft, sources = {}) => ({
      config,
      ...(draft === undefined ? {} : { draft }),
      sourceOf: (path) => sources[path.join('.')] ?? (inConfig(config, path) ? { kind: 'file', name: CONFIG_FILE } : { kind: 'default' }),
    }),
  };
}

/** The element with this ID, also inside groups. */
export function findElement(view: SettingsView, id: string): SettingsElement {
  const walk = (list: SettingsElement[]): SettingsElement | undefined => {
    for (const item of list) {
      if (item.id === id) return item;
      if (item.type === 'group') {
        const inner = walk(item.children);
        if (inner !== undefined) return inner;
      }
    }
    return undefined;
  };
  const found = walk(view.elements);
  assert.ok(found, `The view has no element ${id}`);
  return found;
}

export function mappingOf(view: SettingsView, id: string): Extract<SettingsElement, { type: 'mapping' }> {
  const element = findElement(view, id);
  assert.equal(element.type, 'mapping');
  return element;
}

export function selectOf(view: SettingsView, id: string): Extract<SettingsElement, { type: 'select' }> {
  const element = findElement(view, id);
  assert.equal(element.type, 'select');
  return element;
}

/** The values of a view as a draft: element ID to value (the view of D-77). */
export function draftOfView(view: SettingsView): SettingsDraft {
  const draft: SettingsDraft = {};
  const walk = (list: SettingsElement[]): void => {
    for (const item of list) {
      if (item.type === 'group') walk(item.children);
      else if ('value' in item) draft[item.id] = item.value;
    }
  };
  walk(view.elements);
  return draft;
}

/** The IDs of the top level elements. */
export function topIds(view: SettingsView): string[] {
  return view.elements.map((element) => element.id);
}
