import type { Attachment, ModuleContext } from '@railhand/core-api';
import { jsonWithoutHome } from '../home-path.ts';
import { readFields } from './read.ts';
import type { JiraSession } from './session.ts';

interface AttachmentMeta {
  enabled: boolean;
  uploadLimit: number;
}

/**
 * A text file without the home folder (AC-1805.30). A JSON file is read first, because the escapes of its text can hide
 * a path, for example after a line break.
 */
function textWithoutHome(ctx: ModuleContext, content: string, mimeType: string | undefined): string {
  if (mimeType === 'application/json') {
    try {
      return jsonWithoutHome(ctx, JSON.parse(content), 2);
    } catch {
      // Not valid JSON, so it is a plain text.
    }
  }
  return ctx.paths.hideHome(content);
}

/** The bytes that Jira gets. Content that is already bytes stays as it is. */
function bytesOf(ctx: ModuleContext, file: Attachment): Uint8Array {
  return typeof file.content === 'string' ? new TextEncoder().encode(textWithoutHome(ctx, file.content, file.mimeType)) : file.content;
}

/** Reads the limits of the site (`GET /rest/api/3/attachment/meta`). */
async function readMeta(session: JiraSession): Promise<AttachmentMeta> {
  return session.client.jira<AttachmentMeta>('GET', '/rest/api/3/attachment/meta');
}

/**
 * Deletes an old copy. The new file is already uploaded, so a refused delete (HTTP 403, for example the file of
 * another account) only leaves an old copy. It is logged and must not fail the action, because a repeat would
 * upload the file again. HTTP 404 means that the copy is gone already, for example when `ctx.http` repeated a
 * DELETE whose first answer was lost.
 */
async function deleteOld(session: JiraSession, key: string, old: { id: string; filename: string }): Promise<void> {
  try {
    await session.client.jsonOrUndefined('jira', 'DELETE', `/rest/api/3/attachment/${encodeURIComponent(old.id)}`);
  } catch (error) {
    if (!session.ctx.isOrchError(error) || error.httpStatus !== 403) throw error;
    session.ctx.logger.warn('An old attachment was not deleted because Jira refused it', { key, file: old.filename, id: old.id });
  }
}

/**
 * `IssueTracker.attach`: a file with the same name replaces the old one. The new file is uploaded first, then the
 * old attachments with the same name (read before the upload) are deleted (AC-1807.1). A failed upload so keeps the
 * old file. A file over the site limit fails with kind `permanent` before anything changes.
 */
export async function attach(session: JiraSession, key: string, files: Attachment[]): Promise<void> {
  if (files.length === 0) return;
  const meta = await readMeta(session);
  if (!meta.enabled) throw session.ctx.error('permanent', 'Attachments are turned off on this Jira site.', { key });
  const prepared = files.map((file) => ({ file, bytes: bytesOf(session.ctx, file) }));
  for (const { file, bytes } of prepared) {
    if (bytes.byteLength > meta.uploadLimit) {
      throw session.ctx.error('permanent', `The file ${file.name} has ${String(bytes.byteLength)} bytes. The site accepts at most ${String(meta.uploadLimit)} bytes per attachment.`, { key, file: file.name, bytes: bytes.byteLength, limit: meta.uploadLimit });
    }
  }
  const existing = (await readFields(session, key, 'attachment')).fields.attachment ?? [];
  for (const { file, bytes } of prepared) {
    const form = new FormData();
    form.append('file', new Blob([Uint8Array.from(bytes)], { type: file.mimeType ?? 'application/octet-stream' }), file.name);
    await session.client.json('jira', 'POST', `/rest/api/3/issue/${encodeURIComponent(key)}/attachments`, { form, headers: { 'x-atlassian-token': 'no-check' }, retries: 0 });
    for (const old of existing.filter((entry) => entry.filename === file.name)) await deleteOld(session, key, old);
  }
}
