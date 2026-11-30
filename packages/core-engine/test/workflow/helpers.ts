import type { Action } from '../../src/workflow/actions.ts';

/** The first action of a kind. */
export function find<K extends Action['kind']>(actions: readonly Action[], kind: K): Extract<Action, { kind: K }> | undefined {
  return actions.find((action): action is Extract<Action, { kind: K }> => action.kind === kind);
}

/** All actions of a kind. */
export function findAll<K extends Action['kind']>(actions: readonly Action[], kind: K): Extract<Action, { kind: K }>[] {
  return actions.filter((action): action is Extract<Action, { kind: K }> => action.kind === kind);
}

/** The kinds in order. */
export function kinds(actions: readonly Action[]): string[] {
  return actions.map((action) => action.kind);
}

/** The time of the decisions in the tests: a Wednesday. */
export const NOW = new Date('2026-10-28T10:00:00.000Z');

/** The first action of a kind. The test fails when there is none. */
export function must<K extends Action['kind']>(actions: readonly Action[], kind: K): Extract<Action, { kind: K }> {
  const action = find(actions, kind);
  if (action === undefined) throw new Error(`No action of kind ${kind}. Got: ${kinds(actions).join(', ')}`);
  return action;
}
