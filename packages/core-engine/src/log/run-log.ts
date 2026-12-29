import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { Clock } from '@railhand/core-api';
import { errorCode } from '@railhand/core-api';
import type { Masker } from './mask.ts';
import { maskValue } from './mask.ts';

/** One event of the run log. Every event has `time` and `kind`. */
export type RunLogEvent = Record<string, unknown>;

/** Options of `RunLog`. */
export interface RunLogOptions {
  clock: Clock;
  masker: Masker;
}

/**
 * The run log of a story (`run-log.jsonl`) or the process log. It is an append only file with one JSON line per event.
 * Lines are written in call order. Every string is masked before it is written (AC-804.3).
 */
export class RunLog {
  private readonly file: string;
  private readonly options: RunLogOptions;
  private queue: Promise<void> = Promise.resolve();

  constructor(file: string, options: RunLogOptions) {
    this.file = file;
    this.options = options;
  }

  /** Masks a text. A caller that cuts a text before `append` uses it first, so the cut cannot divide a secret. */
  mask(text: string): string {
    return this.options.masker.mask(text);
  }

  /** Adds an event. `time` is set from the clock. */
  append(event: RunLogEvent): Promise<void> {
    const time = this.options.clock.now().toISOString();
    const line = JSON.stringify(maskValue({ time, ...event }, this.options.masker)) + '\n';
    const next = this.queue.then(async () => {
      await mkdir(dirname(this.file), { recursive: true });
      await appendFile(this.file, line);
    });
    this.queue = next.catch(() => undefined);
    return next;
  }
}

/** Reads the events of a run log. A missing file gives an empty list. Lines that are not JSON objects are skipped. */
export async function readRunLog(file: string): Promise<RunLogEvent[]> {
  let text: string;
  try {
    text = await readFile(file, 'utf8');
  } catch (error) {
    if (errorCode(error) === 'ENOENT') return [];
    throw error;
  }
  const events: RunLogEvent[] = [];
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const parsed = JSON.parse(line) as unknown;
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) events.push(parsed as RunLogEvent);
    } catch {
      // A broken line (for example a half written last line after a crash) is skipped.
    }
  }
  return events;
}
