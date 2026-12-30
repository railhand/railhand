const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'" };

/**
 * Decodes the entities that Markdown decodes in normal text and in escapes. Do not use it for code, because code is
 * shown as written.
 */
export function unescapeMarkdown(value: string): string {
  return value.replace(/&(lt|gt|amp|quot|#39);/g, (entity) => ENTITIES[entity] ?? entity);
}
