import { KnowledgeStore } from './files.ts';

/** The rule files that the agents read, in this order. `overrides.md` is written by a person and has no version. */
const RULE_FILES = ['profile.md', 'standards.md', 'limitations.md', 'overrides.md'];
const GLOSSARY = 'glossary.md';

/** A knowledge file whose time differs from the story record. */
export interface ChangedFile {
  name: string;
  /** The recorded `updated` time. Missing when the file was not in the record. */
  from?: string;
  /** The `updated` time now. Missing when the file is gone or has no time. */
  to?: string;
}

/** The knowledge that a story reads, as two texts, and the files that differ from the record. */
export interface PinnedKnowledge {
  /** The rule files and the best practices, each after a `<!-- file: name -->` line. */
  repoKnowledge: string;
  glossary: string;
  /** Every file that was read, with its text. `glossary.md` is in the list. */
  files: { name: string; text: string }[];
  changed: ChangedFile[];
}

/** `pinned`: the recorded versions (modes `local` and `service`, AC-508.1). `current`: the files now (mode `github-actions`, AC-508.2). */
export type KnowledgeReadMode = 'pinned' | 'current';

function only<K extends string>(key: K, value: string | undefined): Partial<Record<K, string>> {
  return value === undefined ? {} : ({ [key]: value } as Record<K, string>);
}

/**
 * Reads the knowledge files of a repository for one step of a story (AC-501.2, FR-508). `recorded` is `knowledgeVersions` of the
 * story record (file name to `updated` time). With `pinned` each recorded file is read at its recorded version, from the current
 * file or its copy in `history/`, so a refresh during the story does not change the rules. A file that is not in the record is left out.
 * A recorded version that is not in `history/` falls back to the current file and is listed in `changed`.
 * Without a record (a story that did not run the knowledge step) and with `current` all files are read as they are now.
 */
export async function readPinnedKnowledge(dir: string, recorded: Readonly<Record<string, string>> | undefined, mode: KnowledgeReadMode): Promise<PinnedKnowledge> {
  const store = new KnowledgeStore(dir);
  const record = recorded !== undefined && Object.keys(recorded).length > 0 ? recorded : undefined;
  const practices = [...new Set([...(await store.listBestPractices()).map((tech) => `best-practices/${tech}.md`), ...Object.keys(record ?? {}).filter((name) => name.startsWith('best-practices/'))])].sort();
  const changed: ChangedFile[] = [];
  const texts = new Map<string, string>();
  for (const name of [...RULE_FILES, ...practices, GLOSSARY]) {
    const text = await readOne(store, name, record, mode === 'pinned', changed);
    if (text !== undefined && text !== '') texts.set(name, text);
  }
  const parts = [...texts].filter(([name]) => name !== GLOSSARY).map(([name, text]) => `<!-- file: ${name} -->\n${text}`);
  return { repoKnowledge: parts.join('\n\n'), glossary: texts.get(GLOSSARY) ?? '', files: [...texts].map(([name, text]) => ({ name, text })), changed };
}

/** The text of one file. A file that differs from the record is added to `changed`. `undefined` means: leave the file out. */
async function readOne(store: KnowledgeStore, name: string, record: Readonly<Record<string, string>> | undefined, pin: boolean, changed: ChangedFile[]): Promise<string | undefined> {
  const versioned = name !== 'overrides.md';
  const wanted = record?.[name];
  if (pin && record !== undefined && versioned) {
    if (wanted === undefined) return undefined;
    const old = await store.readVersion(name, wanted);
    if (old !== undefined) return old;
  }
  const current = await store.read(name);
  const now = current?.meta?.updated;
  if (versioned && record !== undefined && wanted !== now) changed.push({ name, ...only('from', wanted), ...only('to', now) });
  return current?.text;
}
