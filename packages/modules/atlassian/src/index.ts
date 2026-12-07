import type { CheckResult, ModuleContext, ModuleInstance, ModuleProvider } from '@railhand/core-api';
import { createAuth } from './auth/index.ts';
import { checkSite } from './check.ts';
import { AtlassianClient } from './client.ts';
import { makeCheckWorkflowCommand } from './commands/check-workflow.ts';
import { makeLoginCommand } from './commands/login.ts';
import { AtlassianConfigSchema, type AtlassianConfig } from './config.ts';
import { ConfluenceDocsStore } from './confluence/docs-store.ts';
import { JiraSession } from './jira/session.ts';
import { JiraStateStore } from './jira/state-store.ts';
import { JiraTracker } from './jira/tracker.ts';
import { JiraMentionNotifier } from './mention.ts';
import { makeJiraWorkflowSection } from './settings/section.ts';

const sessions = new WeakMap<ModuleInstance, JiraSession>();

/**
 * Makes the Jira tracker and state store (adapter `jira`), the Confluence `DocsStore` (`confluence`), the notifier
 * `jira-mention`, the commands `check-workflow` and `login`, and the settings section `atlassian.jira-workflow`.
 */
function create(config: AtlassianConfig, ctx: ModuleContext): Promise<ModuleInstance> {
  const auth = createAuth(config.atlassian.auth, config.atlassian.siteUrl, ctx);
  const session = new JiraSession(new AtlassianClient(ctx, auth), ctx, config);
  const instance: ModuleInstance = {
    adapters: [
      { port: 'IssueTracker', id: 'jira', adapter: new JiraTracker(session) },
      { port: 'StateStore', id: 'jira', adapter: new JiraStateStore(session) },
      { port: 'DocsStore', id: 'confluence', adapter: new ConfluenceDocsStore(session) },
      { port: 'Notifier', id: 'jira-mention', adapter: new JiraMentionNotifier(session) },
    ],
    commands: [makeCheckWorkflowCommand(session), makeLoginCommand(config, ctx)],
    settings: [makeJiraWorkflowSection(session)],
  };
  sessions.set(instance, session);
  return Promise.resolve(instance);
}

/** Reads the current user and the Confluence space of the base page, and checks the workflow of the listed projects. */
async function check(instance: ModuleInstance): Promise<CheckResult> {
  const session = sessions.get(instance);
  if (session === undefined) return { ok: false, message: 'The atlassian module was not made by create()' };
  return checkSite(session);
}

/** The module provider (core-api section 3.3). The config schema has one entry for each key of `configKeys`. */
const provider: ModuleProvider<AtlassianConfig> = { id: 'atlassian', configSchema: AtlassianConfigSchema, create, check };

export default provider;
export { JiraTracker } from './jira/tracker.ts';
export { JiraStateStore } from './jira/state-store.ts';
export { markdownToAdf } from './jira/adf.ts';
export { ConfluenceDocsStore } from './confluence/docs-store.ts';
export { markdownToStorage } from './confluence/storage.ts';
export { JiraMentionNotifier } from './mention.ts';
