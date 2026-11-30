import type { AdapterInstance, CheckResult, ModuleContext, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { createTokenSource } from './auth.ts';
import { GithubClient } from './client.ts';
import { GithubCodeHost } from './code-host.ts';
import { GithubConfigSchema, type GithubConfig } from './config.ts';
import { deriveSite } from './site.ts';

/** Makes one `CodeHost` for each `codeHosts[]` entry of type `github` (AC-1201.1). Other types are ignored. */
function makeAdapters(config: GithubConfig, ctx: ModuleContext): AdapterInstance[] {
  const adapters: AdapterInstance[] = [];
  for (const entry of config.codeHosts) {
    if (entry.type !== 'github') continue;
    const site = deriveSite(entry.apiUrl);
    if (site === undefined) throw ctx.error('permanent', `codeHosts ${entry.id}: apiUrl ${entry.apiUrl} is not a GitHub API URL.`);
    const client = new GithubClient(ctx, site, createTokenSource(entry.auth, ctx, { site, orgs: entry.orgs }));
    adapters.push({ port: 'CodeHost', id: entry.id, adapter: new GithubCodeHost(client, entry) });
  }
  return adapters;
}

function create(config: GithubConfig, ctx: ModuleContext): Promise<ModuleInstance> {
  return new Promise((resolve) => {
    resolve({ adapters: makeAdapters(config, ctx) });
  });
}

/** Reads the current user of each host. No write. A failure throws an `OrchError` (AC-1202.4). */
async function check(instance: ModuleInstance): Promise<CheckResult> {
  const messages: string[] = [];
  for (const { adapter } of instance.adapters) {
    if (adapter instanceof GithubCodeHost) messages.push(await adapter.check());
  }
  return { ok: true, message: messages.length === 0 ? 'No GitHub code host is configured.' : messages.join('. ') };
}

const provider: ModuleProvider<GithubConfig> = { id: 'github', configSchema: GithubConfigSchema, create, check };

export default provider;
export { GithubCodeHost } from './code-host.ts';
export { gitAuthEnv } from './auth.ts';
export { deriveSite } from './site.ts';
