import { access, constants } from 'node:fs/promises';
import type { CheckResult, ModuleContext, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { makeCommands } from './commands.ts';
import { MarkdownConfigSchema, type MarkdownConfig } from './config.ts';
import { listNames } from './files.ts';
import { parseKey } from './layout.ts';
import { brokenFiles } from './person-files.ts';
import { createRuntime, type Runtime } from './runtime.ts';

const runtimes = new WeakMap<ModuleInstance, Runtime>();

async function create(config: MarkdownConfig, ctx: ModuleContext): Promise<ModuleInstance> {
  const runtime = await createRuntime(config, ctx);
  await runtime.overview.refresh();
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

/** Checks the folder without a write: it must be readable and writable (`railhand doctor`). */
async function check(instance: ModuleInstance): Promise<CheckResult> {
  const runtime = runtimes.get(instance);
  if (runtime === undefined) return { ok: false, message: 'The markdown module was not made by create()' };
  const { layout } = runtime.env;
  try {
    await access(layout.root, constants.R_OK | constants.W_OK);
  } catch {
    return { ok: false, message: `The folder ${layout.root} is not readable and writable` };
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
