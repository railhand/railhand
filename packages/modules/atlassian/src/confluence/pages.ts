import { createHash } from 'node:crypto';
import type { JiraSession } from '../jira/session.ts';

/** The name of the page property that marks a page of the orchestrator (AC-1808.1). */
export const PROPERTY_KEY = 'railhand-key';

/** The value of the page property. `contentHash` is the hash of the title and the body that were written last. */
export interface PageProp {
  schemaVersion: 1;
  key: string;
  role: 'root' | 'part' | 'clarifications';
  number?: number;
  slug?: string;
  contentHash: string;
}

/** What the module knows about a page. */
export interface PageRef {
  id: string;
  title: string;
  version: number;
  prop?: PageProp;
  propVersion?: number;
  /** Set when the property has a `schemaVersion` above 1. Such a page is not a page without a mark (D-20). */
  newer?: { schemaVersion: number; key?: unknown };
}

interface RawPage {
  id: string;
  title: string;
  version?: { number: number };
  metadata?: { properties?: Record<string, { value?: unknown; version?: { number: number } }> };
  space?: { key?: string; name?: string };
}

interface RawList {
  results: RawPage[];
  _links?: { next?: string };
}

const CONTENT = '/rest/api/content';

type RawProperty = NonNullable<NonNullable<RawPage['metadata']>['properties']>[string];

/** What the property `railhand-key` says: a mark of this version, a mark of a newer one, or nothing. */
function markOf(property: RawProperty | undefined): Pick<PageRef, 'prop' | 'propVersion' | 'newer'> {
  const value = property?.value as Partial<PageProp> | undefined;
  const schemaVersion: unknown = value?.schemaVersion;
  if (typeof schemaVersion === 'number' && schemaVersion > 1) return { newer: { schemaVersion, key: value?.key } };
  if (value?.schemaVersion !== 1 || typeof value.key !== 'string' || value.role === undefined) return {};
  return { prop: value as PageProp, propVersion: property?.version?.number ?? 1 };
}

function refOf(raw: RawPage): PageRef {
  return { id: raw.id, title: raw.title, version: raw.version?.number ?? 1, ...markOf(raw.metadata?.properties?.[PROPERTY_KEY]) };
}

/**
 * Stops with a `permanent` error when a page of this story was written by a newer version, so it is never adopted,
 * read as missing or overwritten (AC-1808.6). The page belongs to the story by the key of its property, or by the
 * title that would be adopted. A newer page of another story does not stop this one.
 */
export function requireKnownVersion(session: JiraSession, pages: readonly PageRef[], key: string, title?: string): void {
  const page = pages.find((entry) => entry.newer !== undefined && (entry.newer.key === key || entry.title === title));
  if (page?.newer === undefined) return;
  const { schemaVersion } = page.newer;
  throw session.ctx.error(
    'permanent',
    `The property ${PROPERTY_KEY} of the Confluence page ${page.id} ("${page.title}") has schemaVersion ${String(schemaVersion)}. This module reads version 1. Update railhand.`,
    { pageId: page.id, property: PROPERTY_KEY, schemaVersion },
  );
}

/** The pages under a parent page, with their `railhand-key` property. It follows the paging of Confluence. */
export async function listChildren(session: JiraSession, parentId: string): Promise<PageRef[]> {
  const limit = 50;
  const refs: PageRef[] = [];
  for (let start = 0; ; ) {
    const list = await session.client.json<RawList>('confluence', 'GET', `${CONTENT}/${encodeURIComponent(parentId)}/child/page`, {
      query: { expand: `version,metadata.properties.${PROPERTY_KEY}`, start, limit },
    });
    const results = session.client.list<RawPage>(list, 'results');
    refs.push(...results.map(refOf));
    start += results.length;
    if (list._links?.next === undefined || results.length === 0) return refs;
  }
}

/** The ID of the base page. A missing value is a `permanent` error that names the config key. */
export function basePageIdOf(session: JiraSession): string {
  const id = session.config.confluence.basePageId;
  if (id === undefined) throw session.ctx.error('permanent', 'confluence.basePageId is not set, so no spec page can be published or read.');
  return id;
}

/** The space of the base page (`GET /rest/api/content/{id}?expand=space`). */
export async function baseSpace(session: JiraSession): Promise<{ key: string; name?: string }> {
  const page = await session.client.json<RawPage>('confluence', 'GET', `${CONTENT}/${encodeURIComponent(basePageIdOf(session))}`, { query: { expand: 'space' } });
  if (page.space?.key === undefined) throw session.ctx.error('permanent', `Confluence gave no space for the base page ${basePageIdOf(session)}.`);
  return page.space.name === undefined ? { key: page.space.key } : { key: page.space.key, name: page.space.name };
}

/** What `upsertPage` needs. `siblings` are the children of the parent, read once by the caller. */
export interface UpsertInput {
  parentId: string;
  spaceKey: string;
  title: string;
  body: string;
  mark: Omit<PageProp, 'schemaVersion' | 'contentHash'>;
  siblings: PageRef[];
}

function hashOf(title: string, body: string): string {
  return createHash('sha256').update(`${title}\n${body}`).digest('hex');
}

function findExisting(input: UpsertInput): PageRef | undefined {
  const { mark } = input;
  const marked = input.siblings.find((page) => page.prop?.key === mark.key && page.prop.role === mark.role && page.prop.number === mark.number);
  // A page without the property can be left by a crash between the create call and the property call.
  return marked ?? input.siblings.find((page) => page.prop === undefined && page.title === input.title);
}

/**
 * A write is sent once (`retries: 0`, D-47). The engine repeats the whole action, and the adoption by title and the
 * hash property make a repeat safe. A 409 means the version or the property is old. Then the pages are listed again,
 * so the error is `transient` and the engine repeats the action.
 */
async function writeOnce<T>(session: JiraSession, method: string, path: string, body: unknown): Promise<T> {
  try {
    return await session.client.json<T>('confluence', method, path, { body, retries: 0 });
  } catch (error) {
    if (session.ctx.isOrchError(error) && error.httpStatus === 409) {
      throw session.ctx.error('transient', `Confluence refused ${method} ${path} because the page or its property changed (HTTP 409). The pages are listed again at the next try.`);
    }
    throw error;
  }
}

async function writeProperty(session: JiraSession, id: string, value: PageProp, existing: PageRef | undefined): Promise<void> {
  const base = `${CONTENT}/${encodeURIComponent(id)}/property`;
  if (existing?.prop === undefined) await writeOnce(session, 'POST', base, { key: PROPERTY_KEY, value });
  else await writeOnce(session, 'PUT', `${base}/${PROPERTY_KEY}`, { key: PROPERTY_KEY, value, version: { number: (existing.propVersion ?? 1) + 1 } });
}

/**
 * Creates the page, or updates it when the title or the body changed (found by the property `railhand-key`).
 * A page with the same content gets no new version. Returns the page ID.
 */
export async function upsertPage(session: JiraSession, input: UpsertInput): Promise<string> {
  requireKnownVersion(session, input.siblings, input.mark.key, input.title);
  const existing = findExisting(input);
  const value: PageProp = { schemaVersion: 1, ...input.mark, contentHash: hashOf(input.title, input.body) };
  const storage = { storage: { value: input.body, representation: 'storage' } };
  if (existing === undefined) {
    const created = await writeOnce<RawPage>(session, 'POST', CONTENT, { type: 'page', title: input.title, space: { key: input.spaceKey }, ancestors: [{ id: input.parentId }], body: storage });
    await writeProperty(session, created.id, value, undefined);
    return created.id;
  }
  if (existing.prop?.contentHash === value.contentHash) return existing.id;
  await writeOnce(session, 'PUT', `${CONTENT}/${encodeURIComponent(existing.id)}`, { id: existing.id, type: 'page', title: input.title, version: { number: existing.version + 1 }, body: storage });
  await writeProperty(session, existing.id, value, existing);
  return existing.id;
}

/** The link of a page. The `pageId` form works on every site and does not depend on the title. */
export function pageLink(session: JiraSession, id: string): string {
  return `${session.siteUrl}/wiki/pages/viewpage.action?pageId=${encodeURIComponent(id)}`;
}
