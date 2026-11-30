import type { ModuleProvider } from '@railhand/core-api';
import { z } from 'zod';
import { JacocoReader } from './reader.ts';

/** The module has no config block. The strict empty object refuses unknown keys. */
export const ConfigSchema = z.strictObject({});
export type CoverageJacocoConfig = z.infer<typeof ConfigSchema>;

/** The module provider of `coverage-jacoco` (FR-1501). */
const provider: ModuleProvider<CoverageJacocoConfig> = {
  id: 'coverage-jacoco',
  configSchema: ConfigSchema,
  create(_config, ctx) {
    return Promise.resolve({ adapters: [{ port: 'CoverageReader', id: 'jacoco', adapter: new JacocoReader(ctx) }] });
  },
  check() {
    return Promise.resolve({ ok: true, message: 'The JaCoCo XML reader needs no setup' });
  },
};

export default provider;
export { JacocoReader } from './reader.ts';
