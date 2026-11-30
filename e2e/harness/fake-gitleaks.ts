import { chmod, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const SCRIPT = `// A stand-in for gitleaks in the end-to-end tests. It finds no secret.
const args = process.argv.slice(2);
if (args[0] === 'version' || args[0] === '--version') {
  process.stdout.write('8.30.0\\n');
  process.exit(0);
}
process.stdin.on('data', () => undefined);
process.stdin.on('end', () => process.exit(0));
if (args[0] !== 'stdin') process.exit(0);
`;

/**
 * Writes a fake `gitleaks` program into `binDir` (the real one is not needed for the tests, and a person installs it
 * with `npm run install-gitleaks`). A shell script on macOS and Linux, a `.cmd` file on Windows. It always exits 0.
 */
export async function writeFakeGitleaks(binDir: string, platform: NodeJS.Platform = process.platform): Promise<void> {
  const script = join(binDir, 'gitleaks.mjs');
  await writeFile(script, SCRIPT);
  if (platform === 'win32') {
    await writeFile(join(binDir, 'gitleaks.cmd'), `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`);
    return;
  }
  const wrapper = join(binDir, 'gitleaks');
  await writeFile(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
  await chmod(wrapper, 0o755);
}
