import { isAlias, isCollection, isSeq, parseDocument, stringify } from 'yaml';
import type { Document } from 'yaml';
import type { ConfigChange } from '@railhand/core-api';

/** The new text of a config file and its document. */
export interface ChangedText {
  text: string;
  document: Document;
}

/** Makes sure that every parent of `path` is a map. An empty parent key (`jira:`) is a null value and becomes a map. */
function prepareParents(document: Document, path: readonly string[]): void {
  for (let depth = 1; depth < path.length; depth += 1) {
    const parent = path.slice(0, depth);
    const node = document.getIn(parent, true);
    if (node === undefined) return;
    if (isSeq(node)) throw new Error(`The path ${path.join('.')} goes through the list ${parent.join('.')}`);
    // A new map in place of the alias would lose all other keys that the block gets from the alias.
    if (isAlias(node)) throw new Error(`The path ${path.join('.')} goes through the YAML alias ${parent.join('.')}. Change the config file by hand`);
    if (!isCollection(node)) document.setIn(parent, document.createNode({}));
  }
}

/**
 * Applies the changes to the text of a config file in memory (AC-215.3): `setIn` for a change with a value and `deleteIn` for
 * one without. An empty text works too. Comments and keys outside the changed blocks stay. It throws an `Error` with a plain message
 * when the text is not valid YAML or a path goes through a list or a YAML alias.
 */
export function applyChanges(text: string, changes: readonly ConfigChange[]): ChangedText {
  const document = parseDocument(text);
  const broken = document.errors[0];
  if (broken !== undefined) throw new Error(`The config file is not valid YAML: ${broken.message.split('\n')[0] ?? ''}`);
  for (const change of changes) {
    if (change.value === undefined) {
      // `deleteIn` throws when a parent is missing, and then there is nothing to delete.
      if (document.hasIn(change.path)) document.deleteIn(change.path);
    } else {
      prepareParents(document, change.path);
      document.setIn(change.path, change.value);
    }
  }
  return { text: document.toString({ lineWidth: 0 }), document };
}

/** The YAML of a value with the full nesting from the top-level key, indent 2 and no line width limit (AC-215.4). */
export function blockYaml(path: readonly string[], value: unknown): string {
  const nested = path.reduceRight<unknown>((inner, key) => new Map([[key, inner]]), value);
  return stringify(nested, { indent: 2, lineWidth: 0 });
}
