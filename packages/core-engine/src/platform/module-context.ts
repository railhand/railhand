import { mkdir } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { hideHome, isOrchError, OrchError, parseStoryRecord } from '@railhand/core-api';
import type { Clock, LocalModelRef, ModuleContext, RunMode } from '@railhand/core-api';
import type { Logger } from '../log/logger.ts';
import type { Masker } from '../log/mask.ts';
import { FIXED_ENV_NAMES } from '../runs/sandbox.ts';
import { safeSegment, workPaths } from '../work/layout.ts';
import { exec } from './exec.ts';
import { envValue } from './exec-resolve.ts';
import { atomicWrite } from './files.ts';
import { createHttp } from './http.ts';
import { expandPath } from './paths.ts';
import { createSecrets } from './secrets.ts';
import type { RunCommand } from './secrets.ts';

/** What `createModuleContext` needs. The composition root builds one set and gives it to every module. */
export interface ModuleContextDeps {
  mode: RunMode;
  workDir: string;
  clock: Clock;
  /** The core logger. Each module gets a child with the field `module`. */
  logger: Logger;
  /** Shared by all modules, so a secret that one module reads is masked everywhere (AC-804.2). */
  masker: Masker;
  /** The environment for `secrets.get`. Default: the environment of this process. */
  env?: Record<string, string | undefined>;
  platform?: NodeJS.Platform;
  /** Runs the keychain program. Default: `exec` with an allowlist environment. */
  runCommand?: RunCommand;
  /** The local model server, for the context of the agent module only (FR-608). */
  localModel?: LocalModelRef;
}

function defaultRunCommand(): RunCommand {
  const env: Record<string, string> = {};
  for (const name of ['PATH', 'Path', 'HOME', 'USER', 'DBUS_SESSION_BUS_ADDRESS', 'XDG_RUNTIME_DIR']) {
    const value = process.env[name];
    if (value !== undefined) env[name] = value;
  }
  return (command, args) => exec(command, args, { env, timeoutMs: 15_000 });
}

/**
 * The `exec` of a module (AC-812.4). WHEN the module gives no `env`, the program gets only the names of the sandbox allowlist
 * (`PATH`, `HOME` and so on) from `source`. A program that starts with `#!/usr/bin/env node` needs `PATH`, and no secret reaches it.
 */
function moduleExec(source: Record<string, string | undefined>, platform: NodeJS.Platform): ModuleContext['exec'] {
  const base: Record<string, string> = {};
  for (const name of FIXED_ENV_NAMES) {
    const value = envValue(source, name, platform);
    if (value !== undefined) base[name] = value;
  }
  return (command, args, options) => exec(command, args, options?.env === undefined ? { ...options, env: base } : options);
}

/**
 * Makes the `ModuleContext` of one module (AC-812.1): a masking logger, HTTP with retries, secrets,
 * the clock, `error()` with the module ID as system, `isOrchError`, `fs.writeFileAtomic`, `records.parseStoryRecord`, `exec`, paths
 * and the private data folder `<workDir>/modules/<id>/`, which is made here.
 */
export async function createModuleContext(moduleId: string, deps: ModuleContextDeps): Promise<ModuleContext> {
  safeSegment(moduleId);
  const dataDir = workPaths(deps.workDir).moduleDir(moduleId);
  await mkdir(dataDir, { recursive: true });
  const platform = deps.platform ?? process.platform;
  const home = homedir();
  return {
    mode: deps.mode,
    logger: deps.logger.child({ module: moduleId }),
    http: createHttp({ moduleId, clock: deps.clock, masker: deps.masker }),
    secrets: createSecrets({
      env: deps.env ?? process.env,
      platform,
      masker: deps.masker,
      runCommand: deps.runCommand ?? defaultRunCommand(),
    }),
    clock: deps.clock,
    mask: (text) => deps.masker.mask(text),
    error: (kind, message, details) => new OrchError(kind, message, { system: moduleId, ...(details === undefined ? {} : { details }) }),
    isOrchError,
    fs: { writeFileAtomic: (path, data, options) => atomicWrite(path, data, options ?? {}) },
    records: { parseStoryRecord },
    exec: moduleExec(deps.env ?? process.env, platform),
    paths: { home, tmp: tmpdir(), expand: (path) => expandPath(path, { platform, home }), hideHome: (text) => hideHome(text, home) },
    dataDir,
    ...(deps.localModel === undefined ? {} : { localModel: deps.localModel }),
  };
}
