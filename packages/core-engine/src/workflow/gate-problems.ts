import type { GateReport } from '../engine/services.ts';
import { GATE_NAMES } from '../gates/result.ts';

/** What a block report and its notification say about the gate runs that stopped a part (AC-408.10). */

/** True when Gate 5 failed because the part changed files that its plan does not list. */
export function changedOutsidePlan(reports: readonly GateReport[]): boolean {
  return reports.some((report) => report.gate === 5 && (report.checks ?? []).some((check) => check.id === 'touches' && check.status === 'FAILED'));
}

/** What the notification of a block asks the person to do. It is short, because a desktop or chat message has no report. */
export function blockAction(reports: readonly GateReport[]): string {
  const cause = changedOutsidePlan(reports) ? 'Gate 5: files outside the plan. ' : '';
  return `${cause}Read the report, then resume or cancel the story`;
}

/** The way out of a `touches` failure that a person has without a change of the code (AC-408.11). */
function outsidePlanHelp(storyKey: string): string[] {
  return [
    '',
    'How to fix files outside the plan: often a build or a test writes them and git does not ignore them.',
    `In that case add a requirement to the story ${storyKey}, in its text or in a comment. For example: "Add these files to .gitignore" or "The build removes these files at its end". Then resume.`,
    'After that resume the part may also change `.gitignore` files and build files such as `package.json`.',
  ];
}

/** One line for each gate that did not pass, with the rule and the files, and the help for files outside the plan. */
export function gateProblemLines(storyKey: string, reports: readonly GateReport[]): string[] {
  const failed = reports.filter((report) => report.status === 'FAILED' || report.status === 'ERROR');
  if (failed.length === 0) return [];
  const lines = failed.map((report) => `- Gate ${String(report.gate)} (${GATE_NAMES[report.gate]}) ${report.status}: ${report.reason}`);
  return ['', ...lines, ...(changedOutsidePlan(reports) ? outsidePlanHelp(storyKey) : [])];
}
