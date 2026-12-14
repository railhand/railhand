/* global process, setInterval */
// A fake `pi` binary for tests. It reads `config.json` next to itself and prints the events of a fixture or the given events
// as JSON lines, then exits with the configured code. `--help` and `--version` answer like the real program.
import fs from 'node:fs';
import path from 'node:path';

const config = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'config.json'), 'utf8'));
const args = process.argv.slice(2);

function agentDirFile(name) {
  const index = args.indexOf('--agent-dir');
  return index < 0 ? undefined : path.join(args[index + 1], name);
}

function dump(stdin) {
  const dir = agentDirFile('');
  const modelsFile = agentDirFile('models.json');
  const stat = dir && fs.existsSync(dir) ? fs.statSync(dir) : undefined;
  fs.writeFileSync(
    config.dumpTo,
    JSON.stringify({
      args,
      stdin,
      cwd: process.cwd(),
      env: process.env,
      models: modelsFile && fs.existsSync(modelsFile) ? fs.readFileSync(modelsFile, 'utf8') : undefined,
      agentDirMode: stat ? stat.mode & 0o777 : undefined,
    }),
  );
}

function main(stdin) {
  if (config.dumpTo) dump(stdin);
  if (config.fixture) process.stdout.write(fs.readFileSync(config.fixture, 'utf8'));
  for (const event of config.events ?? []) process.stdout.write(`${typeof event === 'string' ? event : JSON.stringify(event)}\n`);
  if (config.stderr) process.stderr.write(`${config.stderr}\n`);
  if (config.hang) {
    setInterval(() => undefined, 1000);
    return;
  }
  process.exitCode = config.exitCode === undefined ? 0 : config.exitCode;
}

/** The real `pi --help` lists these flags (1.10.0). A test removes some with `helpWithout`. */
const HELP_LINES = [
  '  --provider <name>              Provider to search for --model (requires --model)',
  '  --model <pattern>              Model pattern or ID',
  '  --mode <mode>                  Output mode: text (default), json, or rpc',
  '  --print, -p                    Non-interactive mode: process prompt and exit',
  '  --agent-dir <dir>              Config directory for settings, auth, and resources',
  '  --no-session                   Do not save session (ephemeral)',
  '  --tools, -t <tools>            Comma-separated allowlist of tool names',
  '  --thinking <level>             Set thinking level: off, minimal, low, medium, high, xhigh, max',
  '  --no-extensions, -ne           Disable extension discovery',
  '  --no-mcp                       Disable built-in MCP support',
  '  --skill <path>                 Load a skill file or directory',
  '  --no-skills, -ns               Disable skills discovery and loading',
  '  --no-prompt-templates, -np     Disable prompt template discovery and loading',
  '  --no-themes                    Disable theme discovery and loading',
  '  --no-context-files, -nc        Disable AGENTS.md and CLAUDE.md discovery and loading',
  '  --no-approve, -na              Ignore project-local files for this run',
  '  --offline                      Disable startup network operations',
];

if (args[0] === '--help') {
  const hidden = config.helpWithout ?? [];
  process.stdout.write('pi - AI coding assistant\n\nOptions:\n' + HELP_LINES.filter((line) => !hidden.some((flag) => line.includes(flag))).join('\n') + '\n');
  process.exit(config.helpExitCode === undefined ? 0 : config.helpExitCode);
} else if (args[0] === '--version') {
  process.stdout.write((config.version === undefined ? '1.10.0' : config.version) + '\n');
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
