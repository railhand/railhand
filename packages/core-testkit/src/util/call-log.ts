/** One recorded call of a fake. */
export interface FakeCall {
  method: string;
  args: unknown[];
}

/** The calls of a fake, in order. Fakes use it so a test can check what the engine did. */
export class CallLog {
  readonly calls: FakeCall[] = [];

  /** Records one call. */
  record(method: string, ...args: unknown[]): void {
    this.calls.push({ method, args });
  }

  /** The calls of one method, or all calls. */
  of(method?: string): FakeCall[] {
    return method === undefined ? [...this.calls] : this.calls.filter((call) => call.method === method);
  }

  /** The method names in order, for a short check. */
  get methods(): string[] {
    return this.calls.map((call) => call.method);
  }
}
