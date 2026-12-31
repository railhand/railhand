import type { CheckResult, ModuleContext, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { makeCommands } from './commands.ts';
import { MarkdownConfigSchema, type MarkdownConfig } from './config.ts';
import { listNames, statOrUndefined } from './files.ts';
import { folderProblem } from './first-start.ts';
import { parseKey } from './layout.ts';
import { brokenFiles } from './person-files.ts';
import { createRuntime, type Runtime } from './runtime.ts';

const runtimes = new WeakMap<ModuleInstance, Runtime>();

/** Writes nothing, because `doctor` and other commands that only read call it too (AC-1101.2). */
async function create(config: MarkdownConfig, ctx: ModuleContext): Promise<ModuleInstance> {
  const runtime = createRuntime(config, ctx);
  const problem = await folderProblem(runtime.env.layout.root);
  if (problem !== undefined) throw ctx.error('permanent', problem);
  const instance: ModuleInstance = {
    adapters: [
      { port: 'IssueTracker', id: 'markdown', adapter: runtime.tracker },
      { port: 'StateStore', id: 'markdown', adapter: runtime.state },
      { port: 'DocsStore', id: 'markdown', adapter: runtime.docs },
      { port: 'Notifier', id: 'markdown-attention', adapter: runtime.notifier },
    ],
    commands: makeCommands(runtime.tracker),
  };
  runtimes.set(instance, runtime);
  return instance;
}

/** Checks the folder without a write: it must be readable and writable, or it can be made (`railhand doctor`). */
async function check(instance: ModuleInstance): Promise<CheckResult> {
  const runtime = runtimes.get(instance);
  if (runtime === undefined) return { ok: false, message: 'The markdown module was not made by create()' };
  const { layout } = runtime.env;
  const problem = await folderProblem(layout.root);
  if (problem !== undefined) return { ok: false, message: problem };
  if ((await statOrUndefined(layout.root)) === undefined) {
    return { ok: true, message: `Folder ${layout.root} does not exist yet. The first railhand serve, run-once or start makes it` };
  }
  // Only a story key names a story, so a file such as `.DS_Store` does not count.
  const stories = (await listNames(layout.stories)).filter((name) => parseKey(name) !== undefined);
  const inbox = (await listNames(layout.inbox)).filter((name) => name.toLowerCase().endsWith('.md'));
  const warnings = await brokenFiles(runtime.env, inbox, stories);
  const message = `Folder ${layout.root} is ready: ${String(stories.length)} stories, ${String(inbox.length)} inbox files`;
  return { ok: true, message, ...(warnings.length > 0 ? { warnings } : {}) };
}

/** The module provider (core-api section 3.3). The config schema has one entry for each key of `configKeys`. */
const provider: ModuleProvider<MarkdownConfig> = { id: 'markdown', configSchema: MarkdownConfigSchema, create, check };

export default provider;
