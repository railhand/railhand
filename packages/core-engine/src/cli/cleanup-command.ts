import { safeSegment, workPaths } from '../work/layout.ts';
import { refused, unpackStory } from '../work/story-unpack.ts';
import type { Handler } from './context.ts';
import { queuedHandler } from './queue-commands.ts';
import { prepareOrReport } from './runtime.ts';

const queued = queuedHandler('cleanup');

function checkedKey(key: string): string {
  try {
    return safeSegment(key);
  } catch {
    throw refused(`"${key}" is not allowed as a story key`);
  }
}

/** `railhand cleanup [<key>]` (AC-816.10). The arguments are checked before a request file is saved. */
export const cleanupHandler: Handler = async (ctx, args) => {
  if (args.length > 1) {
    ctx.io.err('Usage: railhand cleanup [<key>]');
    return 2;
  }
  const [key] = args;
  if (key !== undefined) checkedKey(key);
  return queued(ctx, args);
};

/** `railhand cleanup unpack <key>` (AC-816.11). It reads the archives of the story and takes no lock. */
export const cleanupUnpackHandler: Handler = async (ctx, args) => {
  const prepared = await prepareOrReport(ctx);
  if (prepared === undefined) return 2;
  const [first = ''] = args;
  const key = checkedKey(first);
  const paths = workPaths(prepared.loaded.config.workDir);
  const target = paths.unpackedStory(key);
  const count = await unpackStory(paths.storyDir(key), target);
  ctx.io.out(`Wrote ${String(count)} file(s) to ${target}`);
  return 0;
};
