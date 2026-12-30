import type { CheckResult } from '@railhand/core-api';
import type { JiraConfig } from './config.ts';
import { baseSpace } from './confluence/pages.ts';
import { checkStatusNames } from './confluence/states.ts';
import { checkWorkflow } from './jira/workflow-check.ts';
import type { JiraSession } from './jira/session.ts';
import { PART_STATES, STORY_STATES } from './settings/states.ts';

/** One warning for each key of a status map that is not a state, for example a typo. Such a key has no effect. */
function unknownStateWarnings(config: JiraConfig): string[] {
  const projects = Object.entries(config.projects).map(([key, project]) => ({ path: `jira.projects.${key}.workflow`, block: project.workflow }));
  return [{ path: 'jira.workflow', block: config.workflow }, ...projects].flatMap(({ path, block }) => {
    const maps: [string, Record<string, string>, readonly string[]][] = [
      ['story', block.story, STORY_STATES],
      ['subTask', block.subTask, PART_STATES],
    ];
    return maps.flatMap(([name, map, states]) =>
      Object.keys(map)
        .filter((key) => !states.includes(key))
        .map((key) => `${path}.${name} has the key "${key}", which is not a state, so it has no effect.`),
    );
  });
}

/**
 * The read-only check of the module (AC-1809.4, AC-1803.3): `GET /rest/api/3/myself`, the Confluence space of
 * `confluence.basePageId`, and the workflow of each project of `jira.projects`. A failed call throws an `OrchError`.
 * With a base page it also checks that the three Confluence status names exist in the space (AC-1808.4, D-23).
 */
export async function checkSite(session: JiraSession): Promise<CheckResult> {
  const me = await session.myself();
  const parts = [`Jira user ${me.displayName ?? me.accountId} on ${session.siteUrl}`];
  const errors: string[] = [];
  const basePageId = session.config.confluence.basePageId;
  if (basePageId !== undefined) {
    const space = await baseSpace(session);
    parts.push(`Confluence space ${space.key} (base page ${basePageId})`);
    errors.push(...(await checkStatusNames(session, space.key)));
  }
  const warnings = unknownStateWarnings(session.jira);
  const projects = Object.keys(session.jira.projects);
  for (const project of projects) {
    const report = await checkWorkflow(session, project);
    errors.push(...report.errors.map((error) => `${project}: ${error}`));
    warnings.push(...report.warnings.map((warning) => `${project}: ${warning}`));
  }
  if (projects.length === 0) warnings.push('No project is listed in jira.projects, so the workflow was not checked. Run "railhand atlassian check-workflow <project>".');
  if (errors.length > 0) return { ok: false, message: [...parts, ...errors].join('. '), ...(warnings.length > 0 ? { warnings } : {}) };
  return { ok: true, message: parts.join('. '), ...(warnings.length > 0 ? { warnings } : {}) };
}
