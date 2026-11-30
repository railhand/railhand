import type { ModuleCommand } from '@railhand/core-api';
import type { MarkdownTracker } from './tracker.ts';

function failure(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The commands `start <file>` and `review <pr-url>` of the module (AC-1102.4).
 * They only write one file into `inbox/`. The orchestrator takes the start at its next poll.
 */
export function makeCommands(tracker: MarkdownTracker): ModuleCommand[] {
  const run =
    (usage: string, action: (value: string) => Promise<string>) =>
    async (args: string[], io: { out(text: string): void; err(text: string): void }): Promise<number> => {
      const value = args[0];
      if (value === undefined || args.length !== 1) {
        io.err(`Usage: ${usage}\n`);
        return 2;
      }
      try {
        io.out(`Written: ${await action(value)}\n`);
        return 0;
      } catch (error) {
        io.err(`${failure(error)}\n`);
        return 2;
      }
    };
  return [
    { name: 'start', description: 'Copy a story file to the inbox with status ready', run: run('railhand markdown start <file>', (file) => tracker.startFromFile(file)) },
    { name: 'review', description: 'Make an inbox file that asks for a review of a pull request', run: run('railhand markdown review <pull-request-url>', (url) => tracker.startReview(url)) },
  ];
}
