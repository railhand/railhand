import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseDocument } from '../../src/knowledge/frontmatter.ts';
import { OPTIONAL_VARIABLES, usedVariables } from '../../src/prompts/variables.ts';

/** The prompts of the real pack. core-engine never imports a pack, so the files are read by path. */
const PROMPTS = fileURLToPath(new URL('../../../packs/prompts/prompts/', import.meta.url));

interface PackPrompt {
  /** The variables of the front matter. */
  declared: string[];
  /** The `{{name}}` placeholders of the body. */
  used: string[];
}

let catalog: Map<string, PackPrompt> | undefined;

function load(): Map<string, PackPrompt> {
  const found = new Map<string, PackPrompt>();
  for (const entry of readdirSync(PROMPTS, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    const doc = parseDocument(readFileSync(join(entry.parentPath, entry.name), 'utf8'));
    const id = doc?.data.id;
    if (doc === undefined || typeof id !== 'string') continue;
    const declared = Array.isArray(doc.data.variables) ? (doc.data.variables as unknown[]).map(String) : [];
    found.set(id, { declared, used: usedVariables(doc.body) });
  }
  return found;
}

/**
 * The variables that the engine gives to a prompt must cover what the real prompt of the pack lists and uses (TC-2003).
 * `leadHint` and `extraContext` may be missing. A prompt that the pack does not have (a test prompt) is not checked.
 * Returns the problems, or an empty list.
 */
export function packVariableProblems(promptId: string, given: Readonly<Record<string, string>>): string[] {
  catalog ??= load();
  const prompt = catalog.get(promptId);
  if (prompt === undefined) return [];
  const needed = [...new Set([...prompt.declared, ...prompt.used])].filter((name) => !OPTIONAL_VARIABLES.includes(name));
  return needed.filter((name) => !Object.hasOwn(given, name)).map((name) => `The prompt ${promptId} of the pack needs the variable ${name}, but the engine gave none`);
}
