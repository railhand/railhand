import type { CheckResult, ModuleContext, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { NoneAuthProvider } from './auth-none.ts';
import { configProblems, problemsMessage, WebConfigSchema, type WebBlock, type WebConfig } from './config.ts';
import { WebNotifier } from './notifier.ts';
import { loadStatic } from './static.ts';
import { secretProblems, WebUiServer } from './web-ui.ts';

const blocks = new WeakMap<ModuleInstance, WebBlock | undefined>();

/**
 * Makes the adapters. Without the `web` block it makes none, so no web server starts.
 * A config that the mode does not allow stops the start here (AC-1702.3, AC-1702.4).
 */
async function create(config: WebConfig, ctx: ModuleContext): Promise<ModuleInstance> {
  const { web } = config;
  const instance: ModuleInstance = { adapters: [] };
  blocks.set(instance, web);
  if (web === undefined) return instance;
  const secret = web.sessionSecretEnv === undefined ? undefined : await ctx.secrets.get(web.sessionSecretEnv);
  const problems = [...configProblems(web, ctx.mode), ...secretProblems(web, ctx.mode, secret)];
  if (problems.length > 0) throw ctx.error('permanent', problemsMessage(problems));
  const notifier = new WebNotifier(ctx.clock);
  const server = new WebUiServer({ web, mode: ctx.mode, clock: ctx.clock, logger: ctx.logger, mask: (text) => ctx.mask?.(text) ?? text, isOrchError: (value) => ctx.isOrchError(value), notifier, errorFactory: (message) => ctx.error('permanent', message), ...(secret === undefined ? {} : { secret }) });
  instance.adapters.push(
    { port: 'WebUi', id: 'web-ui', adapter: server },
    { port: 'Notifier', id: 'web-ui', adapter: notifier },
    { port: 'AuthProvider', id: 'none', adapter: new NoneAuthProvider() },
  );
  return instance;
}

/**
 * Checks that the page files can be read and says where the page will listen. It starts nothing and writes nothing.
 * It says nothing about the login plugin of `web.auth`, because a module cannot see the other modules.
 * `doctor` of the engine reports a login method that is missing.
 */
async function check(instance: ModuleInstance): Promise<CheckResult> {
  const web = blocks.get(instance);
  if (web === undefined) return { ok: true, message: 'The web block is not set, so no web page starts' };
  try {
    await loadStatic();
  } catch {
    return { ok: false, message: 'A file of the web page is missing in the package folder static/' };
  }
  return { ok: true, message: `The web page will listen on ${web.host}:${String(web.port)}` };
}

/** The module provider (core-api section 3.3). */
const provider: ModuleProvider<WebConfig> = { id: 'web-ui', configSchema: WebConfigSchema, create, check };

export default provider;
export { NoneAuthProvider } from './auth-none.ts';
export { WebNotifier } from './notifier.ts';
export { WebUiServer } from './web-ui.ts';
