import { z } from 'zod';
import type { ModuleContext } from './context.ts';
import type { CoverageReader } from './coverage.ts';
import type { AgentRunner, LeadAdvisor, Notifier } from './ports/agent.ts';
import type { CodeHost, RepoLocator } from './ports/code-host.ts';
import type { AuthProvider, BestPracticesProvider, PromptStore, WebUi } from './ports/platform.ts';
import type { DocsStore, StateStore } from './ports/state.ts';
import type { IssueTracker } from './ports/tracker.ts';
import type { SettingsProvider } from './settings.ts';

/** One adapter that a module made. `id` is the adapter ID of the manifest (for GitHub, the code host ID). */
export type AdapterInstance =
  | { port: 'IssueTracker'; id: string; adapter: IssueTracker }
  | { port: 'StateStore'; id: string; adapter: StateStore }
  | { port: 'DocsStore'; id: string; adapter: DocsStore }
  | { port: 'CodeHost'; id: string; adapter: CodeHost }
  | { port: 'RepoLocator'; id: string; adapter: RepoLocator }
  | { port: 'AgentRunner'; id: string; adapter: AgentRunner }
  | { port: 'Notifier'; id: string; adapter: Notifier }
  | { port: 'WebUi'; id: string; adapter: WebUi }
  | { port: 'AuthProvider'; id: string; adapter: AuthProvider }
  | { port: 'PromptStore'; id: string; adapter: PromptStore }
  | { port: 'BestPracticesProvider'; id: string; adapter: BestPracticesProvider }
  | { port: 'CoverageReader'; id: string; adapter: CoverageReader }
  | { port: 'LeadAdvisor'; id: string; adapter: LeadAdvisor };

/** The output stream of a command of a module. */
export interface CommandIo {
  out(text: string): void;
  err(text: string): void;
}

/** A CLI command that a module adds, for example `railhand atlassian check-workflow`. */
export interface ModuleCommand {
  /** The name from `provides.commands` of the manifest. */
  name: string;
  description: string;
  /** Returns the exit code. */
  run(args: string[], io: CommandIo): Promise<number>;
}

/** What `create` returns: the adapters by port, and the commands. */
export interface ModuleInstance {
  adapters: AdapterInstance[];
  commands?: ModuleCommand[];
  /** Sections of the page "Settings" (section 3.11, FR-110). */
  settings?: SettingsProvider[];
}

/** The result of `check`. A failed check can also throw an `OrchError`. */
export interface CheckResult {
  ok: boolean;
  message: string;
  /** Problems that do not stop the start. */
  warnings?: string[];
}

/** The default export of a module package. */
export interface ModuleProvider<C> {
  id: string;
  /** The blocks of `configKeys`, strict. */
  configSchema: z.ZodType<C>;
  create(config: C, ctx: ModuleContext): Promise<ModuleInstance>;
  /** No writes, for example read the current user. */
  check(instance: ModuleInstance): Promise<CheckResult>;
}

function isFunction(value: unknown): boolean {
  return typeof value === 'function';
}

function isZodLike(value: unknown): boolean {
  return typeof value === 'object' && value !== null && isFunction((value as { safeParse?: unknown }).safeParse);
}

/**
 * Checks at runtime that a default export has `id`, `configSchema`, `create` and `check` (AC-103.3).
 * It checks the shape only. The `zod` major version is checked by the plugin loader (FR-208).
 */
export const ModuleProviderSchema = z.looseObject({
  id: z.string().min(1),
  configSchema: z.custom<z.ZodType>(isZodLike, 'Must be a zod schema'),
  create: z.custom<ModuleProvider<unknown>['create']>(isFunction, 'Must be a function'),
  check: z.custom<ModuleProvider<unknown>['check']>(isFunction, 'Must be a function'),
});
