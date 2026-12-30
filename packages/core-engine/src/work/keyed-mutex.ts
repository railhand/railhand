/**
 * A lock per key inside one process (AC-802.6). The knowledge service uses it with the repository name,
 * so two refreshes of one repository run one after the other. Other keys run at the same time.
 */
export class KeyedMutex {
  private readonly tails = new Map<string, Promise<void>>();

  /** True while a task of the key runs or waits. */
  isBusy(key: string): boolean {
    return this.tails.has(key);
  }

  /** Runs `task` when all earlier tasks of the same key have ended. A failed task does not block the next one. */
  async run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(key) ?? Promise.resolve();
    const result = previous.then(task);
    const tail = result.then(
      () => undefined,
      () => undefined,
    );
    this.tails.set(key, tail);
    try {
      return await result;
    } finally {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    }
  }
}
