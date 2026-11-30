import { open } from 'node:fs/promises';

const DEFAULT_LINES = 200;
const MAX_BYTES = 128 * 1024;

/**
 * The last lines of a log file, at most `maxLines`. Only the end of the file is read, so a large agent log is cheap.
 * A missing or unreadable file gives an empty text. The agent runner masks `agent.log` when the run ends (AC-804.3).
 */
export async function logTail(file: string, maxLines = DEFAULT_LINES): Promise<string> {
  try {
    const handle = await open(file, 'r');
    try {
      const { size } = await handle.stat();
      const length = Math.min(size, MAX_BYTES);
      const buffer = Buffer.alloc(length);
      await handle.read(buffer, 0, length, size - length);
      const lines = buffer.toString('utf8').trimEnd().split('\n');
      if (size > length) lines.shift();
      return lines.slice(-maxLines).join('\n').trim();
    } finally {
      await handle.close();
    }
  } catch {
    return '';
  }
}
