import { stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BestPracticesProvider, CheckResult, LibraryFileRef, ModuleContext } from '@railhand/core-api';
import type { LibraryBlock } from './config.ts';
import { isSafeRef, listLibrary, readTextOrUndefined, refPath } from './files.ts';
import { applyOverride } from './rules.ts';

/**
 * Finds the folder of an installed pack package that is not a loaded plugin. It uses `import.meta.resolve`, so it works
 * in any `node_modules` layout. It does not look into `plugins.dir`: the engine does that (`ctx.bestPracticesPackDir`).
 */
export function defaultResolvePack(pack: string): string {
  return dirname(fileURLToPath(import.meta.resolve(`${pack}/package.json`)));
}

/** What the provider needs. `resolvePack` is for tests. */
export interface LibraryOptions {
  ctx: ModuleContext;
  config: LibraryBlock;
  resolvePack?: (pack: string) => string;
}

/** Lists, reads and writes best-practices library files (FR-1401, FR-1402). It never merges and never runs an agent. */
export class LibraryProvider implements BestPracticesProvider {
  readonly id = 'library';
  private readonly ctx: ModuleContext;
  private readonly config: LibraryBlock;
  private readonly resolvePack: (pack: string) => string;

  constructor(options: LibraryOptions) {
    this.ctx = options.ctx;
    this.config = options.config;
    this.resolvePack = options.resolvePack ?? defaultResolvePack;
  }

  /** True when `dir` is set and the mode is `local`. Then the folder is read and written instead of the pack. */
  get writable(): boolean {
    return this.ctx.mode === 'local' && this.config.dir !== undefined;
  }

  /** Checks that the library folder or the pack exists (AC-1402.3), and looks at the override folder. It does not throw. */
  async checkSource(): Promise<CheckResult> {
    let root: string;
    try {
      root = this.root();
      if (!(await stat(root)).isDirectory()) throw this.ctx.error('permanent', `The best-practices folder is not a folder: ${root}`);
    } catch (error) {
      return { ok: false, message: (error as Error).message };
    }
    return this.withOverrideFolder({ ok: true, message: `Best practices are read from ${root}` });
  }

  /**
   * Adds the override folder to a good check result. When it is not a folder, the check gives a warning,
   * because `read` treats each missing override file as "no override" and says nothing.
   */
  private async withOverrideFolder(result: CheckResult): Promise<CheckResult> {
    if (this.config.overrideDir === undefined) return result;
    const folder = this.ctx.paths.expand(this.config.overrideDir);
    const isFolder = await stat(folder).then((entry) => entry.isDirectory(), () => false);
    return isFolder
      ? { ...result, message: `${result.message}. Override rules are read from ${folder}` }
      : { ...result, warnings: [`The override folder ${folder} is not a folder, so no rule is replaced`] };
  }

  async list(): Promise<LibraryFileRef[]> {
    const root = this.root();
    try {
      return await listLibrary(root);
    } catch (error) {
      throw this.ctx.error('permanent', `Cannot list the best-practices folder ${root}: ${(error as Error).message}`, { path: root });
    }
  }

  async read(ref: LibraryFileRef): Promise<string | undefined> {
    const text = await this.readWithoutOverrides(ref);
    const overrideDir = this.config.overrideDir;
    if (text === undefined || overrideDir === undefined) return text;
    const override = await this.readText(refPath(this.ctx.paths.expand(overrideDir), ref));
    return override === undefined ? text : applyOverride(text, override);
  }

  /** The file of the used source as it is stored. The override folder is not looked at (AC-1401.4). */
  async readWithoutOverrides(ref: LibraryFileRef): Promise<string | undefined> {
    this.assertSafe(ref);
    return this.readText(refPath(this.root(), ref));
  }

  async write(ref: LibraryFileRef, content: string): Promise<void> {
    if (!this.writable) throw this.ctx.error('permanent', 'best-practices source is read only');
    this.assertSafe(ref);
    await this.ctx.fs.writeFileAtomic(refPath(this.root(), ref), content);
  }

  private async readText(path: string): Promise<string | undefined> {
    try {
      return await readTextOrUndefined(path);
    } catch (error) {
      throw this.ctx.error('permanent', `Cannot read the best-practices file ${path}: ${(error as Error).message}`, { path });
    }
  }

  private root(): string {
    const dir = this.config.dir;
    if (this.writable && dir !== undefined) return this.ctx.paths.expand(dir);
    try {
      // A pack that the engine loaded as a plugin wins over a package that only Node.js finds (AC-1401.7, AC-1401.9).
      return this.ctx.bestPracticesPackDir?.(this.config.pack) ?? this.resolvePack(this.config.pack);
    } catch (error) {
      throw this.ctx.error('permanent', `Cannot resolve the best-practices pack "${this.config.pack}": ${(error as Error).message}`, { pack: this.config.pack });
    }
  }

  private assertSafe(ref: LibraryFileRef): void {
    if (!isSafeRef(ref)) throw this.ctx.error('permanent', `Not a valid best-practices file: ${join(ref.technology, ref.file)}`);
  }
}
