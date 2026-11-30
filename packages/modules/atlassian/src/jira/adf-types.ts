/** A mark of an ADF text node, for example `strong` or `link`. */
export interface AdfMark {
  type: string;
  attrs?: Record<string, unknown>;
}

/** A node of the Atlassian Document Format. Only the node types that this module writes or reads are used. */
export interface AdfNode {
  type: string;
  attrs?: Record<string, unknown>;
  content?: AdfNode[];
  text?: string;
  marks?: AdfMark[];
}

/** The root of an ADF document. */
export interface AdfDoc extends AdfNode {
  type: 'doc';
  version: 1;
  content: AdfNode[];
}

/** Makes a document from block nodes. */
export function doc(content: AdfNode[]): AdfDoc {
  return { type: 'doc', version: 1, content };
}

/** Makes a text node. ADF does not allow an empty text, so the caller must not pass one. */
export function text(value: string, marks: AdfMark[] = []): AdfNode {
  return marks.length === 0 ? { type: 'text', text: value } : { type: 'text', text: value, marks };
}

/** Makes a paragraph from inline nodes. */
export function paragraph(content: AdfNode[]): AdfNode {
  return content.length === 0 ? { type: 'paragraph' } : { type: 'paragraph', content };
}
