import { runMain } from '../../src/cli/main.ts';

// The same call as the `bin.js` of the distribution package (AC-1001.1). The test starts it as a real process.
await runMain(process.argv.slice(2), { distributionDir: process.env.RAILHAND_TEST_DIST ?? process.cwd() });
