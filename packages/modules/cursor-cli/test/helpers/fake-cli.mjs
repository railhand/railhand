/* global process, setInterval */
// A fake Cursor CLI binary (`agent` or `cursor-agent`) for tests. It reads `config.json` next to itself,
// prints the lines of a fixture, writes `result.json` into `resultDir` and exits with the configured code.
import fs from 'node:fs';
import path from 'node:path';

const config = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'config.json'), 'utf8'));
const args = process.argv.slice(2);

function main(stdin) {
  if (config.dumpTo) {
    fs.writeFileSync(config.dumpTo, JSON.stringify({ args, stdin, cwd: process.cwd(), env: process.env }));
  }
  if (config.resultJson !== undefined && config.resultDir) {
    fs.writeFileSync(path.join(config.resultDir, 'result.json'), JSON.stringify(config.resultJson));
  }
  if (config.fixture) process.stdout.write(fs.readFileSync(config.fixture, 'utf8'));
  if (config.stderr) process.stderr.write(config.stderr + '\n');
  if (config.hang) {
    setInterval(() => undefined, 1000);
    return;
  }
  process.exitCode = config.exitCode === undefined ? 0 : config.exitCode;
}

if (args[0] === '--version') {
  process.stdout.write((config.version === undefined ? '2025.10.02-handwritten' : config.version) + '\n');
  process.exit(config.versionExitCode === undefined ? 0 : config.versionExitCode);
} else {
  let stdin = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    stdin += chunk;
  });
  process.stdin.on('end', () => {
    main(stdin);
  });
}
