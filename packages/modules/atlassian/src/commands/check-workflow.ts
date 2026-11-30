import type { CommandIo, ModuleCommand } from '@railhand/core-api';
import { baseSpace } from '../confluence/pages.ts';
import { checkStatusNames } from '../confluence/states.ts';
import { checkWorkflow } from '../jira/workflow-check.ts';
import type { JiraSession } from '../jira/session.ts';

/**
 * `railhand atlassian check-workflow <project>` (AC-1803.3). Exit 0 when every check passes,
 * 1 when a status is missing or a right is missing, 2 for a wrong call. With `confluence.basePageId` it also checks
 * the three Confluence status names in the space of the base page (AC-1808.4, D-23).
 */
export function makeCheckWorkflowCommand(session: JiraSession): ModuleCommand {
  return {
    name: 'check-workflow',
    description: 'Check the status map and the rights of a Jira project',
    async run(args: string[], io: CommandIo): Promise<number> {
      const project = args[0];
      if (project === undefined || args.length !== 1) {
        io.err('Usage: railhand atlassian check-workflow <project key>\n');
        return 2;
      }
      const report = await checkWorkflow(session, project.toUpperCase());
      const errors = [...report.errors];
      if (session.config.confluence.basePageId !== undefined) errors.push(...(await checkStatusNames(session, (await baseSpace(session)).key)));
      for (const warning of report.warnings) io.out(`WARNING: ${warning}\n`);
      for (const error of errors) io.err(`ERROR: ${error}\n`);
      if (errors.length > 0) return 1;
      io.out(`The workflow of the project ${project.toUpperCase()} is ready.\n`);
      return 0;
    },
  };
}
