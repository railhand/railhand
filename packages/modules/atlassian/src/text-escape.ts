const ENTITIES: Record<string, string> = { '&lt;': '<', '&gt;': '>', '&amp;': '&', '&quot;': '"', '&#39;': "'" };

/** The lexer of `marked` escapes some characters in code spans and escapes. This undoes it. */
export function unescapeMarkdown(value: string): string {
  return value.replace(/&(lt|gt|amp|quot|#39);/g, (entity) => ENTITIES[entity] ?? entity);
}
