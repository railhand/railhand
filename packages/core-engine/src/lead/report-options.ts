import type { RunMode } from '@railhand/core-api';

/** Where the orchestrator runs and which tracker it uses. The options of a block report depend on both. */
export interface RunPlace {
  mode: RunMode;
  /** The module ID of the tracker (`modules.tracker`). */
  tracker?: string | undefined;
}

type Verb = 'resume' | 'cancel';

/** How a person gives the command in each mode. A label or a status of the tracker never resumes a story. */
function how(verb: Verb, key: string, mode: RunMode): string {
  const command = `\`railhand ${verb} ${key}\``;
  switch (mode) {
    case 'local':
      return `run ${command} on the computer where the orchestrator runs, or use the web page when it is on`;
    case 'service':
      return `run ${command} in the container that runs \`railhand serve\` (for example \`kubectl exec <pod> -- railhand ${verb} ${key}\` or \`docker exec <container> railhand ${verb} ${key}\`), or use the web page when it is on`;
    case 'github-actions':
      return `start the workflow of the orchestrator by hand (Actions, Run workflow) with the input issue ${key} and the action ${verb}, so that the job runs ${command}`;
    default:
      return assertNever(mode);
  }
}

function assertNever(value: never): never {
  throw new Error(`Unknown mode ${String(value)}`);
}

function markdownHint(verb: Verb, place: RunPlace): string {
  return place.tracker === 'markdown' ? ` With the tracker markdown you can also write \`request: ${verb}\` in the story file.` : '';
}

/** The numbered options of a block report, for the mode and the tracker of the run (AC-705.1). */
export function reportOptions(key: string, place: RunPlace): string[] {
  return [
    `1. Fix the cause, then resume the work: ${how('resume', key, place.mode)}.${markdownHint('resume', place)}`,
    '2. Change the story text or the spec so that the problem goes away, then resume.',
    `3. Stop the story: ${how('cancel', key, place.mode)}.${markdownHint('cancel', place)} Remote branches and pull requests stay as they are.`,
  ];
}
