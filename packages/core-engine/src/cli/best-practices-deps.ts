import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import type { BestPracticesCommandDeps } from '../commands/best-practices.ts';
import type { Config } from '../config/types.ts';
import { createKnowledgeUnits } from '../knowledge/units.ts';
import { isLocalRole } from '../local-model/config.ts';
import { gitleaksScan } from '../prompts/skills.ts';
import type { CliContext } from './context.ts';
import type { Runtime } from './runtime.ts';

/**
 * The folder of the best-practices library for `git diff` (AC-510.4): the `dir` of the block `bestPracticesLibrary`.
 * A pack in `node_modules` has no `dir`, so it is read only and has no folder to show.
 */
export function libraryDirOf(config: Config): string | undefined {
  const block = config.bestPracticesLibrary;
  const dir = typeof block === 'object' && block !== null ? (block as { dir?: unknown }).dir : undefined;
  return typeof dir === 'string' && dir !== '' ? dir : undefined;
}

/** The dependencies of the `best-practices` commands. The run folders of the agent runs are below `baseDir`, never in the work folder (AC-510.4). */
export function bestPracticesDeps(ctx: CliContext, runtime: Runtime, baseDir: string, signal?: AbortSignal): BestPracticesCommandDeps {
  const { engine } = runtime.orch;
  const libraryDir = libraryDirOf(runtime.config);
  return {
    workDir: engine.core.workDir,
    mode: engine.core.mode,
    config: engine.core,
    clock: ctx.clock,
    provider: engine.adapters.bestPractices,
    webSearch: engine.adapters.agent?.capabilities.webSearch === true,
    ...(isLocalRole(engine.core.localModel, 'architect') ? { localModel: true } : {}),
    units: createKnowledgeUnits(engine.services.units, { baseDirOf: (key) => join(baseDir, key) }),
    scan: gitleaksScan(engine.baseEnv),
    ...(libraryDir === undefined ? {} : { libraryDir }),
    ...(signal === undefined ? {} : { signal }),
  };
}

/** Runs `action` with a new temporary base folder and removes the folder afterwards. */
export async function withTempBase<T>(tmpDir: string, action: (baseDir: string) => Promise<T>): Promise<T> {
  const baseDir = await mkdtemp(join(tmpDir, 'railhand-bp-'));
  try {
    return await action(baseDir);
  } finally {
    await rm(baseDir, { recursive: true, force: true });
  }
}
