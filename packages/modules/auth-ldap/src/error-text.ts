function codeOf(error: Error): string {
  const { code } = error as { code?: unknown };
  return typeof code === 'string' ? code : '';
}

/** The text of one error. An error with an empty message gives its `code`, for example `ECONNREFUSED`. */
function oneText(error: Error): string {
  return error.message === '' ? codeOf(error) : error.message;
}

/**
 * A text for a failed connection. A host with an IPv4 and an IPv6 address gives an `AggregateError` with an empty message,
 * so the text comes from the inner errors. The result is never empty.
 */
export function failureText(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  const parts = error instanceof AggregateError ? error.errors.filter((inner): inner is Error => inner instanceof Error).map(oneText) : [];
  const text = [oneText(error), ...parts].filter((part) => part !== '').join(', ');
  return text === '' ? error.name : text;
}
