import { join } from 'node:path';
import { safeSegment } from '../work/layout.ts';

/** The parts of a unit ID. */
export interface UnitIdParts {
  storyKey: string;
  partNumber?: number;
  promptId: string;
  round: number;
}

/** The unit ID: `<story key>[-<part NN>]:<prompt id>:<round>` (core-api section 3.2). */
export function formatUnitId(parts: UnitIdParts): string {
  const part = parts.partNumber === undefined ? '' : `-${String(parts.partNumber).padStart(2, '0')}`;
  return `${parts.storyKey}${part}:${parts.promptId}:${String(parts.round)}`;
}

/** The folder name of a run: the unit ID with `:` replaced by `-`. */
export function runFolderName(unitId: string): string {
  return unitId.replaceAll(':', '-');
}

/**
 * The run directory `<base>/logs/agents/<unit id>/`. The base is the story folder or the sub-task folder.
 * `suffix` is added to the folder name, for example `after-review-spec` for the repair run of that prompt (AC-601.3).
 */
export function runDirOf(baseDir: string, unitId: string, suffix?: string): string {
  return join(baseDir, 'logs', 'agents', safeSegment(`${runFolderName(unitId)}${suffix === undefined ? '' : `-${suffix}`}`));
}
