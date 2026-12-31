/* global process, setInterval */
// A fake `copilot` binary for tests. It reads `config.json` next to itself, prints the lines of a fixture,
// writes `result.json` into the `--add-dir` folder and exits with the configured code.
import fs from 'node:fs';
import path from 'node:path';

const config = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'config.json'), 'utf8'));
const args = process.argv.slice(2);

/** A flag probe of `check()`: `<flag> --help`. Like the real CLI, it never runs a model. */
function probe(flag) {
  if (config.probesTo) fs.appendFileSync(config.probesTo, flag + '\n');
  if ((config.unknownFlags ?? []).includes(flag)) {
    process.stderr.write(`error: unexpected argument '${flag}' found\n`);
    process.exitCode = 2;
  } else {
    process.stdout.write('Usage: copilot [OPTIONS] [COMMAND]\n');
  }
}

/** The mode bits of a path, as text in octal. */
function mode(target) {
  return (fs.statSync(target).mode & 0o777).toString(8);
}

/** What a run sees of its config folder and its working folder. Both can be gone when the test reads the dump. */
function folders() {
  const home = process.env.COPILOT_HOME;
  const files = home === undefined || !fs.existsSync(home) ? [] : fs.readdirSync(home);
  return {
    home: Object.fromEntries(files.map((name) => [name, fs.readFileSync(path.join(home, name), 'utf8')])),
    modes: files.length === 0 ? {} : { '.': mode(home), ...Object.fromEntries(files.map((name) => [name, mode(path.join(home, name))])) },
    cwdEntries: fs.readdirSync(process.cwd()),
    gitRepository: fs.existsSync(path.join(process.cwd(), '.git', 'HEAD')),
  };
}

function main(stdin) {
  if (args.length === 2 && args[1] === '--help') {
    probe(args[0]);
    return;
  }
  const addDir = args[args.indexOf('--add-dir') + 1];
  if (config.dumpTo) {
    fs.writeFileSync(config.dumpTo, JSON.stringify({ args, stdin, cwd: process.cwd(), env: process.env, ...folders() }));
  }
  if (config.resultJson !== undefined && addDir) {
    fs.writeFileSync(path.join(addDir, 'result.json'), JSON.stringify(config.resultJson));
  }
  const usagePath = args[args.indexOf('--usage-output-file') + 1];
  if (usagePath && config.usageFile) fs.copyFileSync(config.usageFile, usagePath);
  if (usagePath && config.usageText !== undefined) fs.writeFileSync(usagePath, config.usageText);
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
