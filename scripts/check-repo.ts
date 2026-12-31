import { checkAllowedDeps } from './allowed-deps.ts';
import { checkBlockedWords } from './blocked-words.ts';
import { checkDocsRepo } from './check-docs.ts';
import { checkSpecRefs } from './check-spec-refs.ts';
import { checkTcIds } from './check-tc-ids.ts';
import { printResult, rootFromArgs } from './lib/cli.ts';
import type { Check, CheckResult, Log } from './lib/types.ts';
import { consoleLog } from './lib/types.ts';
import { checkLongStrings } from './long-strings.ts';
import { checkPackageDocs } from './package-docs.ts';

/** The checks of gate G-04, in the order of the plan. */
const CHECKS: readonly (readonly [string, Check])[] = [
  ['blocked-words', checkBlockedWords],
  ['package-docs', checkPackageDocs],
  ['allowed-deps', checkAllowedDeps],
  ['long-strings', checkLongStrings],
  ['check-tc-ids', checkTcIds],
  ['docs', checkDocsRepo],
  ['check-spec-refs', checkSpecRefs],
];

async function runSafely(name: string, check: Check, root: string, env: NodeJS.ProcessEnv): Promise<CheckResult> {
  try {
    return await check(root, env);
  } catch (error) {
    return { name, findings: [`failed to run: ${(error as Error).message}`] };
  }
}

/**
 * Gate G-04: runs `blocked-words`, `package-docs`, `allowed-deps`, `long-strings`, `check-tc-ids`, `docs` and `check-spec-refs`.
 * Options: `--root <folder>`. Exit code 0 when all checks have no finding, 1 otherwise.
 */
export async function main(argv: string[], env: NodeJS.ProcessEnv, log: Log): Promise<number> {
  const root = rootFromArgs(argv);
  let total = 0;
  for (const [name, check] of CHECKS) {
    total += printResult(await runSafely(name, check, root, env), log);
  }
  log(total === 0 ? 'check:repo passed' : `check:repo failed with ${String(total)} finding${total === 1 ? '' : 's'}`);
  return total === 0 ? 0 : 1;
}

if (import.meta.main) {
  process.exitCode = await main(process.argv.slice(2), process.env, consoleLog);
}
