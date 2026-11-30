/**
 * True for an `OrchError`, checked by its shape (name, kind and system), so this module needs no
 * run time import of `core-api`. Only the text of such an error is meant for people.
 */
export function isOrchErrorShape(error: unknown): error is Error {
  if (!(error instanceof Error) || error.name !== 'OrchError') return false;
  const { kind, system } = error as Error & { kind?: unknown; system?: unknown };
  return typeof kind === 'string' && typeof system === 'string';
}
