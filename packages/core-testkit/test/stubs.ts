import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import type {
  AuthProvider,
  AuthStep,
  AuthUser,
  BestPracticesProvider,
  CoverageModel,
  CoverageReader,
  LibraryFileRef,
  ModuleProvider,
  Prompt,
  PromptStore,
  RepoLocator,
  Role,
  Skill,
} from '@railhand/core-api';
import { OrchError } from '@railhand/core-api';
import { tempDir } from '../src/index.ts';

/** A repository locator that knows one name and the files of that repository. */
export function stubLocator(known: string, files: Record<string, string> = {}): RepoLocator {
  return {
    async locate(name) {
      // A real temp folder, because the contract writes a file next to the repository.
      return name === known ? { name, path: join(await tempDir(), name), origin: 'local' as const } : undefined;
    },
    readFile(_located, path) {
      const text = path.startsWith('/') || path.split('/').includes('..') ? undefined : files[path];
      return text === undefined ? Promise.reject(new OrchError('permanent', `No file ${path}`, { system: 'stub' })) : Promise.resolve(text);
    },
  };
}

const PROMPT: Prompt = {
  id: 'analyze-requirements',
  version: 1,
  description: 'Test prompt',
  role: 'analyst',
  skills: [],
  outputSchema: 'requirements-review',
  variables: [],
  body: 'Body',
  pack: 'test',
  packVersion: '1.0.0',
  sha256: 'a'.repeat(64),
};

const ROLE: Role = { id: 'analyst', title: 'Analyst', description: 'Reads', skills: [], model: '', charter: 'Charter' };
const SKILL: Skill = { name: 'code-smells', description: 'Smells', dir: '/skills/code-smells', sha256: 'b'.repeat(64), hasScripts: false };

/** A prompt store with one prompt, one role and one skill. */
export function stubPromptStore(): PromptStore {
  return {
    get(id) {
      if (id !== PROMPT.id) throw new OrchError('permanent', `No prompt ${id}`, { system: 'stub' });
      return PROMPT;
    },
    role(id) {
      if (id !== ROLE.id) throw new OrchError('permanent', `No role ${id}`, { system: 'stub' });
      return ROLE;
    },
    skill(name) {
      if (name !== SKILL.name) throw new OrchError('permanent', `No skill ${name}`, { system: 'stub' });
      return SKILL;
    },
  };
}

/** An in-memory best-practices provider. A read-only one throws on `write`. */
export function stubBestPractices(writable: boolean): BestPracticesProvider {
  const files = new Map<string, string>();
  const key = (ref: LibraryFileRef): string => `${ref.technology}/${ref.file}`;
  return {
    id: 'stub',
    list: () => Promise.resolve([...files.keys()].map((entry) => ({ technology: entry.split('/')[0] ?? '', file: entry.split('/')[1] ?? '' }))),
    read: (ref) => Promise.resolve(files.get(key(ref))),
    // The stub has no override rules, so both reads give the same text.
    readWithoutOverrides: (ref) => Promise.resolve(files.get(key(ref))),
    write(ref, content) {
      if (!writable) return Promise.reject(new OrchError('permanent', 'Read only', { system: 'stub' }));
      files.set(key(ref), content);
      return Promise.resolve();
    },
  };
}

const MODEL: CoverageModel = {
  files: [{ path: 'com/example/Foo.kt', coveredLines: [1, 2], missedLines: [3], methods: [{ name: 'bar', firstLine: 1, lastLine: 3, lineCoverage: 0.66, complexity: 2 }] }],
};

/** A coverage reader that reads a JSON file. Returns the report path too. */
export async function stubCoverage(): Promise<{ reader: CoverageReader; reportPath: string }> {
  const dir = await tempDir();
  const reportPath = join(dir, 'report.json');
  await writeFile(reportPath, JSON.stringify(MODEL));
  const reader: CoverageReader = {
    format: 'stub-json',
    async read(path) {
      try {
        return JSON.parse(await readFile(path, 'utf8')) as CoverageModel;
      } catch (error) {
        throw new OrchError('permanent', `Cannot read ${path}`, { system: 'stub', cause: error });
      }
    },
  };
  return { reader, reportPath };
}

/** A login provider of kind `redirect`. */
export function stubRedirectAuth(): AuthProvider {
  const user: AuthUser = { id: 'u1', name: 'Jane', groups: ['dev'] };
  return {
    id: 'stub-oidc',
    kind: 'redirect',
    begin: (): Promise<AuthStep> => Promise.resolve({ kind: 'redirect', url: 'https://login.yourcompany.example/start', saved: { state: 's1' } }),
    complete(req, saved) {
      if (saved.state === undefined || req.query.state !== saved.state) return Promise.reject(new OrchError('permanent', 'Wrong state', { system: 'stub' }));
      return Promise.resolve(user);
    },
  };
}

/** A provider with a strict config schema, and a package folder with a valid manifest. */
export async function stubModule(options: { strict: boolean; zodRange?: string; manifest?: unknown }): Promise<{ provider: ModuleProvider<unknown>; packageDir: string }> {
  const packageDir = await tempDir();
  await mkdir(packageDir, { recursive: true });
  const manifest = options.manifest ?? {
    kind: 'module',
    id: 'stub',
    coreApi: 1,
    modes: ['local'],
    configKeys: ['stub'],
    provides: { adapters: [{ port: 'Notifier', id: 'stub' }] },
  };
  const manifestJson: Record<string, unknown> = { name: '@railhand/stub', version: '0.1.0', railhand: manifest };
  if (options.zodRange !== undefined) manifestJson.peerDependencies = { zod: options.zodRange };
  await writeFile(join(packageDir, 'package.json'), JSON.stringify(manifestJson));
  const configSchema = options.strict ? z.strictObject({ path: z.string().optional() }) : z.looseObject({ path: z.string().optional() });
  const provider: ModuleProvider<unknown> = {
    id: 'stub',
    configSchema,
    create: () => Promise.resolve({ adapters: [] }),
    check: () => Promise.resolve({ ok: true, message: 'ok' }),
  };
  return { provider, packageDir };
}
