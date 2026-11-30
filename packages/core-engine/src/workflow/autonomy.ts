import type { GateProfile } from '../gates/types.ts';
import type { Autonomy } from './part-types.ts';

/** The values of `autonomy` in `profile.md`. An unknown value counts as `unverified`, the safest one. */
export function parseAutonomy(value: string | undefined): Autonomy {
  if (value === undefined || value === '' || value === 'full') return 'full';
  return value === 'build-only' ? 'build-only' : 'unverified';
}

/**
 * The gate profile for the autonomy of the repository (AC-312.7). With `build-only` Gate 3 runs `commands.build` instead of the test
 * commands. The adapter of the composition root calls this before `runGates`. The report lists the tests as "not run (build-only)".
 */
export function forAutonomy(profile: GateProfile, autonomy: Autonomy): GateProfile {
  if (autonomy !== 'build-only') return profile;
  const { build, ...rest } = profile.commands;
  const commands = { ...rest, ...(build === undefined ? {} : { build, fastTest: build, fullCheck: build }) };
  const withoutTests = { ...profile, commands };
  if (build === undefined) {
    delete withoutTests.commands.fastTest;
    delete withoutTests.commands.fullCheck;
  }
  return withoutTests;
}
