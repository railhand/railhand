import type { z } from 'zod';

interface Def {
  type: string;
  innerType?: z.ZodType;
  in?: z.ZodType;
}

function defOf(schema: z.ZodType): Def {
  return (schema as unknown as { def?: Def }).def ?? { type: 'unknown' };
}

const WRAPPERS = new Set(['optional', 'default', 'prefault', 'nullable', 'readonly', 'catch', 'nonoptional']);

/** Removes the wrappers `optional`, `default`, `prefault` and so on, and returns the schema inside. */
export function unwrap(schema: z.ZodType): z.ZodType {
  let current = schema;
  for (let depth = 0; depth < 10; depth++) {
    const def = defOf(current);
    if (WRAPPERS.has(def.type) && def.innerType !== undefined) current = def.innerType;
    else if (def.type === 'pipe' && def.in !== undefined) current = def.in;
    else break;
  }
  return current;
}

/** The shape of an object schema, or `undefined` for another kind. */
export function shapeOf(schema: z.ZodType): Record<string, z.ZodType> | undefined {
  const inner = unwrap(schema);
  if (defOf(inner).type !== 'object') return undefined;
  return (inner as unknown as { shape: Record<string, z.ZodType> }).shape;
}

/** The value schema of a record schema, or `undefined` for another kind. */
export function recordValueOf(schema: z.ZodType): z.ZodType | undefined {
  const inner = unwrap(schema);
  if (defOf(inner).type !== 'record') return undefined;
  return (inner as unknown as { valueType: z.ZodType }).valueType;
}

/** True when the schema is a string (also with `optional`, `default` and so on, or with checks such as a URL). */
export function isStringSchema(schema: z.ZodType): boolean {
  return defOf(unwrap(schema)).type === 'string';
}
