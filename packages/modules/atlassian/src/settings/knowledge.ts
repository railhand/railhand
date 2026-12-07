import type { AtlassianClient } from '../client.ts';
import type { JiraConfig } from '../config.ts';
import { listProjects, readPermissions, readStatuses } from '../jira/projects.ts';
import type { ProjectIssueType } from '../jira/session.ts';
import type { JiraStatus } from '../jira/workflow.ts';
import { WORKFLOW_PERMISSION_IDS } from '../jira/workflow-check.ts';
import { statusLists, NOT_LOADED, type StatusLists } from './choices.ts';
import { ALL, type WorkflowDraft } from './draft.ts';
import type { JiraFacts, ProjectFacts } from './validate.ts';

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The project whose statuses fill the lists: the scope project, or the reference project in the scope `@all`. */
export function statusProjectOf(model: WorkflowDraft): string {
  return model.scope === ALL ? model.referenceProject : model.scope;
}

/** The projects that the check reads: the reference project and each key of `jira.projects`, or the project of the scope (AC-1811.10). */
export function checkTargets(model: WorkflowDraft, config: JiraConfig): string[] {
  if (model.scope !== ALL) return [model.scope];
  return [...new Set([model.referenceProject, ...Object.keys(config.projects)])].filter((key) => key !== '');
}

/**
 * What the section read from Jira, kept for the life of the module instance (D-76): the project keys, the statuses of each
 * project, and the names of the status IDs.
 */
export class Knowledge {
  /** True after `load-from-jira` read Jira. */
  loaded = false;
  projects: string[] = [];
  private readonly types = new Map<string, ProjectIssueType[]>();
  /** The name of a status ID, from every project that was read. */
  readonly names = new Map<string, string>();

  has(project: string): boolean {
    return this.types.has(project);
  }

  /** Reads the statuses of a project from Jira (not from the cache) and keeps them. */
  async fetch(client: AtlassianClient, project: string, signal: AbortSignal): Promise<ProjectIssueType[]> {
    const types = await readStatuses(client, project, signal);
    this.types.set(project, types);
    for (const status of types.flatMap((type) => type.statuses)) this.names.set(status.id, status.name);
    return types;
  }

  /** Reads all project keys of the site and keeps them. */
  async fetchProjects(client: AtlassianClient, signal: AbortSignal): Promise<void> {
    this.projects = await listProjects(client, signal);
  }

  /** The status lists of a project. Before the first load they are empty, so the view shows the texts of the config. */
  listsOf(project: string, subTaskType: string): StatusLists {
    return this.loaded ? statusLists(this.types.get(project), subTaskType) : NOT_LOADED;
  }

  /** Every status that was read for a project, to turn an ID into a name. */
  statusesOf(project: string): JiraStatus[] {
    const seen = new Map<string, JiraStatus>();
    for (const status of (this.types.get(project) ?? []).flatMap((type) => type.statuses)) seen.set(status.id, status);
    return [...seen.values()];
  }

  /**
   * Reads the statuses and the rights of the projects of the check (AC-1811.10). Jira that does not answer gives a `failure` and no
   * project facts (AC-1811.11). A call that the signal aborted throws.
   */
  async facts(client: AtlassianClient, config: JiraConfig, model: WorkflowDraft, signal: AbortSignal): Promise<JiraFacts> {
    const targets = checkTargets(model, config);
    const projects: ProjectFacts[] = [];
    let failure: string | undefined;
    for (const project of targets) {
      try {
        const types = await this.fetch(client, project, signal);
        projects.push({ project, types, permissions: await readPermissions(client, project, WORKFLOW_PERMISSION_IDS, signal) });
      } catch (error) {
        if (signal.aborted) throw error;
        failure = messageOf(error);
        break;
      }
    }
    const statuses = this.statusesOf(statusProjectOf(model));
    return failure === undefined ? { config, statuses, targets, projects } : { config, statuses, targets, projects: [], failure };
  }
}
