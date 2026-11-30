/** Runs a step and gives its result as a promise. An error that the step throws becomes a rejected promise. */
export async function attempt<T>(step: () => T | Promise<T>): Promise<T> {
  return await step();
}
