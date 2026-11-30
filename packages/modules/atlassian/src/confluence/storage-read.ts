const ENTITIES: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", '#39': "'", nbsp: ' ' };

function decode(value: string): string {
  return value.replace(/&(lt|gt|amp|quot|apos|#39|nbsp);/g, (entity, name: string) => ENTITIES[name] ?? entity);
}

/**
 * Turns a Confluence storage body (a comment) into plain text. Tags are removed, paragraphs and list items
 * get their own lines, and the text of a CDATA section is kept. It is for reading comments, not a full converter.
 */
export function storageToText(storage: string): string {
  const withCdata = storage.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_all, body: string) => `\n\n${body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}\n\n`);
  const lines = withCdata
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|ul|ol|h[1-6]|blockquote|table|tr)>/gi, '\n\n')
    .replace(/<[^>]*>/g, '');
  return decode(lines)
    .replace(/\n{3,}/g, '\n\n')
    .replace(/^\n+/, '')
    .replace(/\n+$/, '');
}
