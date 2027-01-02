/** Events of `pi --mode json` for the tests. Each helper gives one event. */
export const session = (id = 's-1'): unknown => ({ type: 'session', version: 3, id, timestamp: '2026-12-13T22:00:00.000Z', cwd: '/work/checkout' });
export const turnStart = (): unknown => ({ type: 'turn_start' });
export const turnEnd = (): unknown => ({ type: 'turn_end', toolResults: [] });
/** `willRetry` is true when `pi` retries the request by itself, so the run goes on. */
export const agentEnd = (willRetry = false): unknown => ({ type: 'agent_end', messages: [], willRetry });
export const settled = (aborted = false): unknown => ({ type: 'agent_settled', aborted });

/** The end of an assistant message with a cost, a stop reason and an optional error text. */
export function assistant(cost: number, stopReason = 'stop', errorMessage?: string): unknown {
  return {
    type: 'message_end',
    message: { role: 'assistant', content: [], stopReason, ...(errorMessage === undefined ? {} : { errorMessage }), usage: { cost: { total: cost } } },
  };
}

/** A whole turn that ends well. */
export function goodTurn(cost = 0): unknown[] {
  return [turnStart(), assistant(cost), turnEnd()];
}
