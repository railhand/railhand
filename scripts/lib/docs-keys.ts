type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Follows a local reference such as `#/$defs/name`. */
function resolveRef(root: Json, ref: string): unknown {
  let current: unknown = root;
  for (const part of ref.replace(/^#\/?/, '').split('/')) {
    if (part === '') continue;
    current = isObject(current) ? current[part.replaceAll('~1', '/').replaceAll('~0', '~')] : undefined;
  }
  return current;
}

function walk(root: Json, node: unknown, prefix: string, stack: readonly string[], out: Set<string>): void {
  if (!isObject(node)) return;
  if (typeof node.$ref === 'string') {
    if (stack.includes(node.$ref)) return;
    walk(root, resolveRef(root, node.$ref), prefix, [...stack, node.$ref], out);
    return;
  }
  if (isObject(node.properties)) {
    for (const [key, child] of Object.entries(node.properties)) {
      const path = prefix === '' ? key : `${prefix}.${key}`;
      out.add(path);
      walk(root, child, path, stack, out);
    }
  }
  walk(root, node.items, prefix, stack, out);
  walk(root, node.additionalProperties, prefix, stack, out);
  for (const name of ['anyOf', 'oneOf', 'allOf']) {
    const branches = node[name];
    if (Array.isArray(branches)) for (const branch of branches) walk(root, branch, prefix, stack, out);
  }
}

/**
 * The key paths of a JSON Schema (made with `z.toJSONSchema`): every block and every key, joined with `.`.
 * An array or a record adds no segment, so the keys of its items follow the key of the array itself.
 * The list is sorted and has each path once.
 */
export function keyPaths(schema: unknown): string[] {
  const out = new Set<string>();
  if (isObject(schema)) walk(schema, schema, '', [], out);
  return [...out].sort();
}
