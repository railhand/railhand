import type { ModuleContext } from '@railhand/core-api';

/**
 * The JSON text of `value` with the home folder written as `~` in every text value (AC-1805.30). Every JSON body goes
 * through it, so a comment, a page or a property never shows the account name of the computer. Keys stay as they are.
 */
export function jsonWithoutHome(ctx: ModuleContext, value: unknown, indent?: number): string {
  return JSON.stringify(value, (_key, entry: unknown) => (typeof entry === 'string' ? ctx.paths.hideHome(entry) : entry), indent);
}
