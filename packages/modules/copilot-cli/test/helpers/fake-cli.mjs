/* global process, setInterval */
// A fake `copilot` binary for tests. It reads `config.json` next to itself, prints the lines of a fixture,
// writes `result.json` into the `--add-dir` folder and exits with the configured code.
import fs from 'node:fs';
import path from 'node:path';

const config = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'config.json'), 'utf8'));
const args = process.argv.slice(2);

function main(stdin) {
  const addDir = args[args.indexOf('--add-dir') + 1];
  if (config.dumpTo) {
    fs.writeFileSync(config.dumpTo, JSON.stringify({ args, stdin, cwd: process.cwd(), env: process.env }));
  }
  if (config.resultJson !== undefined && addDir) {
    fs.writeFileSync(path.join(addDir, 'result.json'), JSON.stringify(config.resultJson));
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
  process.stdout.write((config.version === undefined ? "GitHub Copilot CLI 1.1.3.\nRun 'copilot update' to check for updates." : config.version) + '\n');
  process.exit(0);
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
