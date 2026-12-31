import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import type { DriveResult } from './flow.ts';
import { describeRun } from './run-cli.ts';
import type { LogEvent } from './story.ts';
import { readTextOrUndefined } from './story.ts';

/** Minimal view of the environment that `describeStuck` needs. */
export interface WorkDirRef {
  readonly workDir: string;
}

async function readJsonl(file: string): Promise<LogEvent[]> {
  const text = (await readTextOrUndefined(file)) ?? '';
  return text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .flatMap((line) => {
      try {
        return [JSON.parse(line) as LogEvent];
      } catch {
        return [];
      }
    });
}

function textField(event: LogEvent, key: string): string | undefined {
  const value = event[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

function summarizeEvent(event: LogEvent): string {
  const kind = textField(event, 'kind') ?? 'event';
  const bits = ['unit', 'promptId', 'part', 'to', 'status', 'rule', 'reason', 'message']
    .map((key) => {
      const raw = event[key];
      if (typeof raw === 'string' && raw !== '') return `${key}=${raw.slice(0, 200)}`;
      if (typeof raw === 'number' || typeof raw === 'boolean') return `${key}=${String(raw)}`;
      return undefined;
    })
    .filter((item): item is string => item !== undefined);
  return `  ${kind}${bits.length === 0 ? '' : ` ${bits.join(' ')}`}`;
}

function isDiagnosticEvent(event: LogEvent): boolean {
  const kind = textField(event, 'kind');
  if (kind === 'blocked' || kind === 'failure-record' || kind === 'lead-decision') return true;
  if (kind === 'part-state' && textField(event, 'to') === 'BLOCKED') return true;
  if (kind === 'gates' && textField(event, 'status') !== 'PASSED') return true;
  return false;
}

function recordLines(result: DriveResult): string[] {
  const record = result.record;
  const parts = record?.parts.map((part) => `part ${String(part.number).padStart(2, '0')}: ${part.state}`) ?? [];
  const lastHistory = record?.history.at(-1);
  const lines = [
    `key=${result.key ?? 'none'} state=${record?.state ?? 'none'} runs=${String(result.runs.length)}`,
    ...(parts.length === 0 ? [] : [`parts: ${parts.join(', ')}`]),
  ];
  if (lastHistory !== undefined) {
    lines.push(`last history: ${lastHistory.from ?? 'start'} -> ${lastHistory.to}: ${lastHistory.reason}`);
  }
  return lines;
}

/** One line for each call of the drive: how it ended, what it wrote and where the kill hook was set. */
function callLines(result: DriveResult): string[] {
  return result.runs.map((run) => {
    const kill = run.killAfter === undefined ? '' : `, kill after write ${String(run.killAfter)}`;
    return `  #${String(run.index)} ${run.args.join(' ')}: exit ${String(run.result.code)}, ${String(run.writes)} writes${kill}${run.result.timedOut ? ', timed out' : ''}`;
  });
}

/** What the system says about a process, as the words after `process <pid>`. */
function processState(pid: number): string {
  const [program, args] = process.platform === 'win32' ? ['tasklist', ['/FI', `PID eq ${String(pid)}`, '/FO', 'CSV', '/NH']] as const : ['ps', ['-o', 'lstart=,command=', '-p', String(pid)]] as const;
  const run = spawnSync(program, args, { encoding: 'utf8' });
  // A program that cannot start, for example in a slim container, gives no output. The diagnostics must not fail then.
  if (run.error !== undefined) return `cannot be checked: ${run.error.message}`;
  const out = run.stdout.trim();
  // `tasklist` answers with a text that starts with `INFO:` when no process matches.
  return out === '' || out.startsWith('INFO:') ? 'is not running' : `is running: ${out.slice(0, 300)}`;
}

/**
 * The work folder lock and the process that has its ID. A restart that finds a held lock after a kill is then explained: either
 * the killed process is still there, or another process got its ID.
 */
export async function describeLock(workDir: string): Promise<string> {
  const text = await readTextOrUndefined(join(workDir, '.lock'));
  if (text === undefined) return 'work folder lock: none';
  const pid = Number(/"pid":(\d+)/.exec(text)?.[1]);
  if (!Number.isInteger(pid)) return `work folder lock: ${text}`;
  return `work folder lock: ${text}\nprocess ${String(pid)} ${processState(pid)}`;
}

/** Cuts the middle out of a long text. The end of a failed call has the error text, so it must stay. */
export function shorten(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max / 4);
  return `${text.slice(0, head)}\n... ${String(text.length - max)} characters left out ...\n${text.slice(head - max)}`;
}

/** The keys whose values differ, one line each, or an empty text. */
export function snapshotDifferences(base: object, actual: object): string {
  const got = new Map<string, unknown>(Object.entries(actual));
  return Object.entries(base)
    .filter(([key, value]) => !isDeepStrictEqual(value, got.get(key)))
    .map(([key, value]) => `${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(got.get(key))}`)
    .join('\n');
}

/** Builds a short diagnostic summary when `drive` ends stuck: story and part states, block reasons, failure records, recent log events and the last CLI output. */
export async function describeStuck(env: WorkDirRef, result: DriveResult): Promise<string> {
  const lines = recordLines(result);
  const storyEvents = result.key === undefined ? [] : await readJsonl(join(env.workDir, 'stories', result.key, 'logs', 'run-log.jsonl'));
  const diagnostics = storyEvents.filter(isDiagnosticEvent).slice(-10);
  if (diagnostics.length > 0) {
    lines.push('block and failure events:', ...diagnostics.map(summarizeEvent));
  }
  const recent = storyEvents.slice(-8);
  if (recent.length > 0) {
    lines.push('last run-log events:', ...recent.map(summarizeEvent));
  }
  const processEvents = (await readJsonl(join(env.workDir, 'logs', 'process.jsonl'))).slice(-8);
  if (processEvents.length > 0) {
    lines.push('last process-log events:', ...processEvents.map(summarizeEvent));
  }
  lines.push('calls:', ...callLines(result), await describeLock(env.workDir));
  const lastRun = result.runs.at(-1);
  if (lastRun !== undefined) {
    lines.push(`last CLI call #${String(lastRun.index)} (${lastRun.args.join(' ')}):`, describeRun(lastRun.result));
  }
  return lines.join('\n');
}

/** Asserts that `drive` did not get stuck, and prints the state and block reasons when it did. */
export async function assertNotStuck(env: WorkDirRef, result: DriveResult, message: string): Promise<void> {
  if (!result.stuck) return;
  const detail = await describeStuck(env, result);
  assert.equal(result.stuck, false, `${message}\n${detail}`);
}
