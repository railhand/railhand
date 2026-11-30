import { resolve } from 'node:path';
import type { Check, CheckResult, Log } from './types.ts';

/** The repository root: two folders above `scripts/lib`. */
export const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

/** Reads the value after `--root` or returns the repository root. */
export function rootFromArgs(argv: string[]): string {
  const at = argv.indexOf('--root');
  const value = at >= 0 ? argv[at + 1] : undefined;
  return value === undefined ? REPO_ROOT : resolve(value);
}

/** Prints the findings of one result and returns the number of findings. */
export function printResult(result: CheckResult, log: Log): number {
  for (const finding of result.findings) log(finding);
  if (result.findings.length > 0) {
    log(`${result.name}: ${String(result.findings.length)} finding${result.findings.length === 1 ? '' : 's'}`);
  } else {
    log(`${result.name}: ${result.note ?? 'ok'}`);
  }
  return result.findings.length;
}

/**
 * Runs one check as a command line program.
 * Exit code 0 when there is no finding, 1 otherwise.
 */
export async function runCheckCli(check: Check, argv: string[], env: NodeJS.ProcessEnv, log: Log): Promise<number> {
  const result = await check(rootFromArgs(argv), env);
  return printResult(result, log) === 0 ? 0 : 1;
}
