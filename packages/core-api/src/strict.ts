import { z } from 'zod';

/**
 * Makes an object schema that reports each unknown key with the path of that key.
 * (`z.strictObject` reports unknown keys at the path of the parent object.)
 * Known keys are checked by `schema`, which strips nothing because the check runs first.
 */
export function withKeyPaths<S extends z.ZodObject>(schema: S) {
  const known = new Set(Object.keys(schema.shape));
  const keyCheck = z.unknown().superRefine((value, ctx) => {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return;
    for (const key of Object.keys(value)) {
      if (!known.has(key)) ctx.addIssue({ code: 'custom', path: [key], message: `Unknown key "${key}"` });
    }
  });
  return keyCheck.pipe(schema);
}
