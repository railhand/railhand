import type { z } from 'zod';
import { EnvName } from './core-schema.ts';
import type { Sources } from './merge.ts';
import { lookupSource } from './merge.ts';
import type { ConfigError } from './types.ts';

/** Formats a key path: `codeHosts[0].auth.tokenEnv`. */
export function formatPath(path: readonly PropertyKey[]): string {
  let text = '';
  for (const part of path) {
    if (typeof part === 'number') text += `[${String(part)}]`;
    else text += text === '' ? String(part) : `.${String(part)}`;
  }
  return text;
}

/** Turns the issues of a failed zod parse into config errors, with the source of each key. */
export function issuesToErrors(issues: readonly z.core.$ZodIssue[], step: number, sources: Sources): ConfigError[] {
  const errors: ConfigError[] = [];
  for (const issue of issues) {
    if (issue.code === 'unrecognized_keys') {
      for (const key of issue.keys) {
        const path = [...issue.path, key];
        errors.push(withSource({ step, path: formatPath(path), message: `unknown key ${formatPath(path)}` }, sources, path));
      }
    } else {
      errors.push(withSource({ step, path: formatPath(issue.path), message: issue.message }, sources, issue.path));
    }
  }
  return errors;
}

function withSource(error: ConfigError, sources: Sources, path: readonly PropertyKey[]): ConfigError {
  const source = lookupSource(sources, path);
  return source === undefined ? error : { ...error, source };
}

/** AC-203.1: a key that ends with `Env` must hold the name of an environment variable. */
export function checkSecretNames(value: unknown, sources: Sources, path: PropertyKey[] = []): ConfigError[] {
  const errors: ConfigError[] = [];
  if (Array.isArray(value)) {
    value.forEach((item: unknown, index) => errors.push(...checkSecretNames(item, sources, [...path, index])));
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      const here = [...path, key];
      if (key.endsWith('Env') && typeof child === 'string' && !EnvName.safeParse(child).success) {
        errors.push(withSource({ step: 9, path: formatPath(here), message: 'value must be a variable name' }, sources, here));
      } else {
        errors.push(...checkSecretNames(child, sources, here));
      }
    }
  }
  return errors;
}
