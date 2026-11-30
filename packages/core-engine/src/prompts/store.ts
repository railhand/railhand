import { OUTPUT_SCHEMA_IDS, OrchError, errorMessage } from '@railhand/core-api';
import type { OutputSchemaId, Prompt, PromptStore, Role, Skill } from '@railhand/core-api';
import type { ItemKind, ItemSource } from '../plugins/items.ts';
import type { Parsed, RawPrompt } from './files.ts';
import { parsePromptFile, parseRoleFile, parseSkillFile } from './files.ts';

/** The name and version of the package that gives an item. */
export interface PackInfo {
  name: string;
  version: string;
}

/** Two or more files with the same ID in one folder tree. */
export interface DuplicateItem {
  id: string;
  files: string[];
}

/** Where the store finds items. The `Registry` of the plugin loader fits this (see `registrySources`). */
export interface PromptSources {
  /** The winning file of an item: override folder, replacing plugin, then pack (AC-210.2). */
  lookup(kind: ItemKind, id: string): ItemSource | undefined;
  ids(kind: ItemKind): string[];
  /** Items whose ID is used by more than one file in the same root folder (AC-603.1). */
  duplicates(kind: ItemKind): DuplicateItem[];
  packOf(source: ItemSource): PackInfo;
}

/** A file that could not be read as the item it should be. */
export interface ItemProblem {
  kind: ItemKind;
  id: string;
  file: string;
  errors: string[];
}

function failure(kind: string, id: string, detail: string): OrchError {
  return new OrchError('permanent', `The ${kind} "${id}" ${detail}`, { system: 'prompts' });
}

/**
 * The `PromptStore` of the engine. `load` reads every prompt, role and skill once,
 * so `get`, `role` and `skill` are synchronous as the port needs, and a problem file is kept for the start check.
 */
export class FilePromptStore implements PromptStore {
  readonly problems: ItemProblem[] = [];
  readonly #sources: PromptSources;
  readonly #schemaIds: ReadonlySet<string>;
  readonly #prompts = new Map<string, { raw: RawPrompt; source: ItemSource }>();
  readonly #roles = new Map<string, Role>();
  readonly #skills = new Map<string, Skill>();

  private constructor(sources: PromptSources, schemaIds: ReadonlySet<string>) {
    this.#sources = sources;
    this.#schemaIds = schemaIds;
  }

  /** Reads all items of the sources. A bad file is not an error here, `problems` lists it. */
  static async load(sources: PromptSources, schemaIds: readonly string[] = OUTPUT_SCHEMA_IDS): Promise<FilePromptStore> {
    const store = new FilePromptStore(sources, new Set(schemaIds));
    await store.#readAll('prompt', parsePromptFile, (id, value, source) => store.#prompts.set(id, { raw: value, source }));
    await store.#readAll('role', parseRoleFile, (id, value) => store.#roles.set(id, value));
    await store.#readAll('skill', parseSkillFile, (id, value) => store.#skills.set(id, value));
    return store;
  }

  async #readAll<T>(kind: ItemKind, parse: (file: string) => Promise<Parsed<T>>, keep: (id: string, value: T, source: ItemSource) => void): Promise<void> {
    for (const id of this.#sources.ids(kind)) {
      const source = this.#sources.lookup(kind, id);
      if (source === undefined) continue;
      const parsed = await parse(source.file).catch((error: unknown): Parsed<T> => ({ errors: [`cannot read the file: ${errorMessage(error)}`] }));
      if (parsed.value === undefined) this.problems.push({ kind, id, file: source.file, errors: parsed.errors });
      else keep(id, parsed.value, source);
    }
  }

  /** The prompt IDs that were read without a problem. */
  promptIds(): string[] {
    return [...this.#prompts.keys()].sort();
  }

  roleIds(): string[] {
    return [...this.#roles.keys()].sort();
  }

  skillNames(): string[] {
    return [...this.#skills.keys()].sort();
  }

  /** True when the sources know the item, also when its file has a problem. */
  has(kind: ItemKind, id: string): boolean {
    return this.#sources.lookup(kind, id) !== undefined;
  }

  /** The prompt as it is in the file, with no check of `outputSchema`. For the start checks. */
  raw(id: string): RawPrompt | undefined {
    return this.#prompts.get(id)?.raw;
  }

  duplicates(kind: ItemKind): DuplicateItem[] {
    return this.#sources.duplicates(kind);
  }

  /** The pack or plugin that gives an item, or `undefined` when the item does not exist. */
  packOf(kind: ItemKind, id: string): PackInfo | undefined {
    const source = this.#sources.lookup(kind, id);
    return source === undefined ? undefined : this.#sources.packOf(source);
  }

  /** The file of an item, or `undefined`. */
  fileOf(kind: ItemKind, id: string): string | undefined {
    return this.#sources.lookup(kind, id)?.file;
  }

  get(id: string): Prompt {
    const entry = this.#prompts.get(id);
    if (entry === undefined) throw failure('prompt', id, this.#reason('prompt', id));
    const { raw, source } = entry;
    if (!this.#schemaIds.has(raw.outputSchema)) throw failure('prompt', id, `uses the unknown output schema "${raw.outputSchema}"`);
    const pack = this.#sources.packOf(source);
    return {
      id: raw.id,
      version: raw.version,
      description: raw.description,
      role: raw.role,
      skills: raw.skills,
      outputSchema: raw.outputSchema as OutputSchemaId,
      variables: raw.variables,
      body: raw.body,
      pack: pack.name,
      packVersion: pack.version,
      sha256: raw.sha256,
    };
  }

  role(id: string): Role {
    const role = this.#roles.get(id);
    if (role === undefined) throw failure('role', id, this.#reason('role', id));
    return role;
  }

  skill(name: string): Skill {
    const skill = this.#skills.get(name);
    if (skill === undefined) throw failure('skill', name, this.#reason('skill', name));
    return skill;
  }

  #reason(kind: ItemKind, id: string): string {
    const problem = this.problems.find((entry) => entry.kind === kind && entry.id === id);
    return problem === undefined ? 'does not exist' : `is not valid (${problem.errors.join(', ')})`;
  }
}
