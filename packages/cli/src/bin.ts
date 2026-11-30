#!/usr/bin/env node
import { runMain } from '@railhand/core-engine';
import { distributionDirOf } from './dist-dir.ts';

// The only job of this file (AC-1001.1): run the CLI of core-engine with the folder of this package.
await runMain(process.argv.slice(2), { distributionDir: distributionDirOf(import.meta.url) });
