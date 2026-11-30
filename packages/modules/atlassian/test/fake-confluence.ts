import type { FakeHttpReply, FakeHttpRoute, RecordedRequest } from '@railhand/core-testkit';

export interface FakeProperty {
  id: string;
  key: string;
  value: unknown;
  version: number;
}

export interface FakeComment {
  id: string;
  location: 'footer' | 'inline';
  author: string;
  created: string;
  body: string;
  selection?: string;
  resolved?: boolean;
}

export interface FakePage {
  id: string;
  title: string;
  parent: string;
  version: number;
  body: string;
  properties: Map<string, FakeProperty>;
  state?: { id: string; name: string };
  comments: FakeComment[];
}

export const SPACE_STATES = [
  { id: '11', name: 'Ready for review', color: '#ff7452' },
  { id: '12', name: 'Approved', color: '#57d9a3' },
  { id: '13', name: 'Changes requested', color: '#2684ff' },
];

const ok = (json: unknown, status = 200): FakeHttpReply => ({ status, json });

/**
 * A small stateful fake of the Confluence Cloud v1 REST calls of the DocsStore. It is written by hand from the
 * public API documentation and keeps everything in memory. Paths start with `/wiki` like the real site.
 */
export class FakeConfluence {
  readonly pages = new Map<string, FakePage>();
  /** The states that the space offers. */
  spaceStates = [...SPACE_STATES];
  readonly space = { key: 'ENG', name: 'Engineering' };
  readonly baseId = '123456789';
  /** The number of children that one answer lists, to test paging. */
  pageSize = 50;
  counter = 1000;

  constructor() {
    this.pages.set(this.baseId, { id: this.baseId, title: 'AI specs', parent: '', version: 1, body: '', properties: new Map(), comments: [] });
  }

  /** The pages that the orchestrator made (all except the base page). */
  made(): FakePage[] {
    return [...this.pages.values()].filter((page) => page.id !== this.baseId);
  }

  byTitle(title: string): FakePage | undefined {
    return this.made().find((page) => page.title === title);
  }

  private pageJson(page: FakePage): object {
    const props: Record<string, object> = {};
    for (const [key, property] of page.properties) props[key] = { id: property.id, key, value: property.value, version: { number: property.version } };
    return { id: page.id, type: 'page', title: page.title, space: this.space, version: { number: page.version }, metadata: { properties: props } };
  }

  private children(request: RecordedRequest): FakeHttpReply {
    const all = [...this.pages.values()].filter((page) => page.parent === request.params.id);
    const start = Number(request.query.start ?? 0);
    const limit = Math.min(Number(request.query.limit ?? this.pageSize), this.pageSize);
    const results = all.slice(start, start + limit).map((page) => this.pageJson(page));
    const more = start + limit < all.length;
    return ok({ results, start, limit, size: results.length, _links: more ? { next: `/rest/api/content/${request.params.id ?? ''}/child/page?start=${String(start + limit)}` } : {} });
  }

  private create(request: RecordedRequest): FakeHttpReply {
    const body = request.json as { title: string; ancestors: { id: string }[]; body: { storage: { value: string } } };
    if (this.made().some((page) => page.title === body.title)) return ok({ message: `A page with this title already exists: ${body.title}` }, 400);
    const page: FakePage = { id: String(this.counter++), title: body.title, parent: body.ancestors[0]?.id ?? '', version: 1, body: body.body.storage.value, properties: new Map(), comments: [] };
    this.pages.set(page.id, page);
    return ok(this.pageJson(page));
  }

  private update(request: RecordedRequest): FakeHttpReply {
    const page = this.pages.get(request.params.id ?? '');
    const body = request.json as { title: string; version: { number: number }; body: { storage: { value: string } } };
    if (page === undefined) return ok({ message: 'No page' }, 404);
    if (body.version.number !== page.version + 1) return ok({ message: 'Version conflict' }, 409);
    page.title = body.title;
    page.version = body.version.number;
    page.body = body.body.storage.value;
    return ok(this.pageJson(page));
  }

  private writeProperty(request: RecordedRequest): FakeHttpReply {
    const page = this.pages.get(request.params.id ?? '');
    if (page === undefined) return ok({ message: 'No page' }, 404);
    const body = request.json as { key?: string; value: unknown; version?: { number: number } };
    const key = body.key ?? request.params.key ?? '';
    const old = page.properties.get(key);
    if (request.method === 'PUT' && body.version?.number !== (old?.version ?? 0) + 1) return ok({ message: 'Property version conflict' }, 409);
    page.properties.set(key, { id: old?.id ?? String(this.counter++), key, value: body.value, version: (old?.version ?? 0) + 1 });
    return ok({ key, value: body.value });
  }

  private getPage(request: RecordedRequest): FakeHttpReply {
    const page = this.pages.get(request.params.id ?? '');
    return page === undefined ? ok({ message: 'No page' }, 404) : ok(this.pageJson(page));
  }

  private setState(request: RecordedRequest): FakeHttpReply {
    const page = this.pages.get(request.params.id ?? '');
    const found = this.spaceStates.find((state) => state.id === String((request.json as { id?: unknown } | undefined)?.id));
    if (page === undefined || found === undefined) return ok({ message: 'No page or no state' }, page === undefined ? 404 : 400);
    page.state = { id: found.id, name: found.name };
    page.version += 1;
    return ok({ contentState: found, lastUpdated: '2026-10-28T10:00:00.000Z' });
  }

  private comments(request: RecordedRequest): FakeHttpReply {
    const page = this.pages.get(request.params.id ?? '');
    const results = (page?.comments ?? []).map((comment) => ({
      id: comment.id,
      type: 'comment',
      history: { createdBy: { displayName: comment.author }, createdDate: comment.created },
      body: { storage: { value: comment.body } },
      extensions: { location: comment.location, resolution: { status: comment.resolved === true ? 'resolved' : 'open' }, ...(comment.selection === undefined ? {} : { inlineProperties: { originalSelection: comment.selection } }) },
    }));
    return ok({ results, start: 0, limit: 100, size: results.length, _links: {} });
  }

  routes(): FakeHttpRoute[] {
    const content = '/wiki/rest/api/content';
    return [
      { method: 'GET', path: `${content}/:id/child/page`, reply: (request) => this.children(request) },
      { method: 'GET', path: `${content}/:id/child/comment`, reply: (request) => this.comments(request) },
      { method: 'GET', path: `${content}/:id/state`, reply: (request) => ok({ contentState: this.pages.get(request.params.id ?? '')?.state ?? null, lastUpdated: '2026-10-28T10:00:00.000Z' }) },
      { method: 'PUT', path: `${content}/:id/state`, reply: (request) => this.setState(request) },
      { method: 'POST', path: `${content}/:id/property`, reply: (request) => this.writeProperty(request) },
      { method: 'PUT', path: `${content}/:id/property/:key`, reply: (request) => this.writeProperty(request) },
      { method: 'GET', path: `${content}/:id`, reply: (request) => this.getPage(request) },
      { method: 'PUT', path: `${content}/:id`, reply: (request) => this.update(request) },
      { method: 'POST', path: content, reply: (request) => this.create(request) },
      { method: 'GET', path: '/wiki/rest/api/space/:key/state', reply: () => ok(this.spaceStates) },
    ];
  }
}
