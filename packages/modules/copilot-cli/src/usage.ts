import { lstat, readFile, rm } from 'node:fs/promises';

/** The file name of the usage statistics in the run folder. The CLI writes it at the end of a run (`--usage-output-file`). */
export const USAGE_FILE = 'copilot-usage.json';

/** The smallest value of `--max-ai-credits` that the CLI 1.0.125 accepts. */
export const MIN_AI_CREDITS = 30;

/** One AI credit is 0.01 USD (the billing documentation of GitHub), and the CLI counts in billionths of a credit. So 1 USD is 1e11 nano credits. */
const NANO_PER_USD = 1e11;

/** What the usage file says about the cost of one run. */
export interface Usage {
  /** The cost in USD. Not set when the file has no number. */
  costUsd?: number;
  /** A line for `agent.log` when the cost is missing or only a part of the real cost. */
  warning?: string;
}

/** The path of the usage file of a run. */
export function usagePath(runDir: string): string {
  return `${runDir.replace(/[\\/]+$/, '')}/${USAGE_FILE}`;
}

/** Removes the usage file of a run folder. A missing file is no problem, and a link is removed and not its target. */
export async function removeUsage(runDir: string): Promise<void> {
  await rm(usagePath(runDir), { recursive: true, force: true });
}

/** The value of `--max-ai-credits` for a cost limit in USD (AC-1304.7). */
export function creditLimit(maxCostUsd: number): number {
  return Math.max(MIN_AI_CREDITS, Math.ceil(Number((maxCostUsd * 100).toFixed(6))));
}

function unknownCost(reason: string): Usage {
  return { warning: `[railhand] AI credits are not reported (${reason}), so the cost of this run is unknown` };
}

/**
 * Reads the cost from the text of the usage file (AC-1304.6). A file with no `aiCreditsStatus` and a sum of 0 is a run without a model call,
 * so its cost is 0. A status other than `complete` gives the sum and a warning. Pure.
 */
export function parseUsage(text: string): Usage {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return unknownCost('the usage file is not valid JSON');
  }
  const record = typeof data === 'object' && data !== null ? (data as Record<string, unknown>) : {};
  const nano = record.totalNanoAiu;
  if (typeof nano !== 'number' || !Number.isFinite(nano) || nano < 0) return unknownCost('the usage file has no totalNanoAiu');
  const costUsd = nano / NANO_PER_USD;
  const status = record.aiCreditsStatus;
  if (status === 'complete' || (status === undefined && nano === 0)) return { costUsd };
  return { costUsd, warning: `[railhand] AI credits are partial (aiCreditsStatus: ${typeof status === 'string' ? status : 'missing'}), so the cost is a lower sum` };
}

/**
 * Reads the usage file of a run. A missing file or a file that is not a regular file gives an unknown cost and a warning.
 * The agent can write the run folder, so a link is not followed and a pipe is not opened, because a read of a pipe can wait forever (D-37).
 */
export async function readUsage(runDir: string): Promise<Usage> {
  const path = usagePath(runDir);
  try {
    if (!(await lstat(path)).isFile()) return unknownCost('the usage file is not a regular file');
    return parseUsage(await readFile(path, 'utf8'));
  } catch {
    return unknownCost('the usage file is missing');
  }
}
