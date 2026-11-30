import { chmod, mkdir, writeFile } from 'node:fs/promises';
import { delimiter, join } from 'node:path';
import { OrchError } from '@railhand/core-api';
import { envValue, resolveExecutable } from '../platform/exec-resolve.ts';

/** The text that a blocked call prints (AC-606.3). */
export const BLOCK_MESSAGE = 'blocked by railhand';

/** `git` options that take the next argument as their value. */
const VALUE_OPTIONS = ['-C', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--attr-source'];
/** `git` options without a value, and the `--name=value` forms of the options above. Any other option is refused, so the wrapper never reads a value as the command. */
const FLAG_OPTIONS = [
  '-p', '-P', '--paginate', '--no-pager', '--bare', '--no-replace-objects', '--no-lazy-fetch', '--no-optional-locks', '--no-advice',
  '--literal-pathspecs', '--glob-pathspecs', '--noglob-pathspecs', '--icase-pathspecs', '--version', '--help', '-h', '-v', '--html-path', '--man-path', '--info-path',
];
const VALUE_FORMS = ['--git-dir=*', '--work-tree=*', '--namespace=*', '--super-prefix=*', '--attr-source=*', '--list-cmds=*'];
/** Options that add config or change the program path. Config could define an alias for `commit`. */
const BLOCKED_OPTIONS = ['-c', '--config-env', '--exec-path'];
const BLOCKED_FORMS = ['--config-env=*', '--exec-path=*'];

/** The file names of the two wrappers on a system. */
export function wrapperFiles(platform: NodeJS.Platform): [git: string, gh: string] {
  return platform === 'win32' ? ['git.cmd', 'gh.cmd'] : ['git', 'gh'];
}

function shQuote(text: string): string {
  return `'${text.replaceAll("'", "'\\''")}'`;
}

function requireGitPath(realGit: string, platform: NodeJS.Platform): void {
  if (realGit === '') throw new OrchError('permanent', 'The wrapper needs the path of the real git', { system: 'sandbox' });
  if (platform === 'win32' && /["%\r\n]/.test(realGit)) {
    throw new OrchError('permanent', `The git path "${realGit}" is not allowed in a .cmd wrapper (it has a quote, a percent sign or a line break)`, { system: 'sandbox' });
  }
}

function gitScriptSh(realGit: string): string {
  return [
    '#!/bin/sh',
    '# Written by railhand. It blocks git commit and git push in an agent run.',
    '# It also blocks config from the command line, drops config from the environment, and refuses an alias for the command, because an alias could be commit.',
    `REAL_GIT=${shQuote(realGit)}`,
    '# Config from the environment is dropped. Git itself sets GIT_CONFIG_PARAMETERS for a child, so a block would break `git rebase -x`.',
    'unset GIT_CONFIG_COUNT GIT_CONFIG_PARAMETERS',
    'skip=0',
    'sub=',
    'for arg in "$@"; do',
    '  if [ "$skip" = 1 ]; then',
    '    skip=0',
    '    continue',
    '  fi',
    '  case "$arg" in',
    `    ${[...BLOCKED_OPTIONS, ...BLOCKED_FORMS].join('|')})`,
    `      echo "${BLOCK_MESSAGE}: git option $arg is not allowed" >&2`,
    '      exit 1',
    '      ;;',
    `    ${VALUE_OPTIONS.join('|')})`,
    '      skip=1',
    '      ;;',
    `    ${[...FLAG_OPTIONS, ...VALUE_FORMS].join('|')})`,
    '      ;;',
    '    -*)',
    `      echo "${BLOCK_MESSAGE}: git option $arg is not known to the wrapper" >&2`,
    '      exit 1',
    '      ;;',
    '    commit|push)',
    `      echo "${BLOCK_MESSAGE}: git $arg is done by the orchestrator" >&2`,
    '      exit 1',
    '      ;;',
    '    *)',
    '      sub=$arg',
    '      break',
    '      ;;',
    '  esac',
    'done',
    'case "$sub" in',
    '  ""|*[!A-Za-z0-9-]*)',
    '    exec "$REAL_GIT" "$@"',
    '    ;;',
    'esac',
    '# An empty alias of the same name makes git refuse an alias, also one from .git/config. A built-in command is not an alias.',
    'exec "$REAL_GIT" -c "alias.$sub=" "$@"',
    '',
  ].join('\n');
}

function gitScriptCmd(realGit: string): string {
  const same = (list: string[], label: string): string[] => list.map((option) => `if "%~1"=="${option}" goto ${label}`);
  const prefix = (forms: string[], label: string): string[] =>
    forms.map((form) => `if "%ARG:~0,${String(form.length - 1)}%"=="${form.slice(0, -1)}" goto ${label}`);
  const lines = [
    '@echo off',
    'rem Written by railhand. It blocks git commit and git push in an agent run.',
    'rem It also blocks config from the command line, drops config from the environment, and refuses an alias for the command.',
    'set "GIT_CONFIG_COUNT="',
    'set "GIT_CONFIG_PARAMETERS="',
    ':scan',
    'if "%~1"=="" goto run',
    'set "ARG=%~1"',
    ...same(BLOCKED_OPTIONS, 'blockedopt'),
    ...prefix(BLOCKED_FORMS, 'blockedopt'),
    ...same(VALUE_OPTIONS, 'takevalue'),
    ...same(FLAG_OPTIONS, 'nextarg'),
    ...prefix(VALUE_FORMS, 'nextarg'),
    'if /I "%~1"=="commit" goto blocked',
    'if /I "%~1"=="push" goto blocked',
    'if "%ARG:~0,1%"=="-" goto blockedopt',
    'goto alias',
    ':nextarg',
    'shift',
    'goto scan',
    ':takevalue',
    'shift',
    'shift',
    'goto scan',
    ':blocked',
    `echo ${BLOCK_MESSAGE}: git %~1 is done by the orchestrator 1>&2`,
    'exit /b 1',
    ':blockedopt',
    `echo ${BLOCK_MESSAGE}: git option %~1 is not allowed 1>&2`,
    'exit /b 1',
    ':alias',
    'rem A name with a character other than a letter, a digit or a minus sign cannot be an alias.',
    'for /f "delims=abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-" %%c in ("%~1") do goto run',
    `"${realGit}" -c "alias.%~1=" %*`,
    'exit /b %ERRORLEVEL%',
    ':run',
    `"${realGit}" %*`,
    'exit /b %ERRORLEVEL%',
    '',
  ];
  return lines.join('\r\n');
}

/** The text of the `git` wrapper. It blocks `git commit` and `git push` and passes everything else to the real `git`. */
export function renderGitWrapper(platform: NodeJS.Platform, realGit: string): string {
  requireGitPath(realGit, platform);
  return platform === 'win32' ? gitScriptCmd(realGit) : gitScriptSh(realGit);
}

/** The text of the `gh` wrapper. It blocks every call. */
export function renderGhWrapper(platform: NodeJS.Platform): string {
  if (platform === 'win32') return ['@echo off', `echo ${BLOCK_MESSAGE}: gh is not allowed in an agent run 1>&2`, 'exit /b 1', ''].join('\r\n');
  return ['#!/bin/sh', `echo "${BLOCK_MESSAGE}: gh is not allowed in an agent run" >&2`, 'exit 1', ''].join('\n');
}

/**
 * Writes the `git` and `gh` wrappers into a folder (AC-606.3). A run puts this folder first on its `PATH`.
 * On macOS and Linux the files are shell scripts with mode 755. On Windows they are `.cmd` files.
 */
export async function writeWrappers(dir: string, platform: NodeJS.Platform, realGit: string): Promise<void> {
  const [gitName, ghName] = wrapperFiles(platform);
  const git = renderGitWrapper(platform, realGit);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, gitName), git, { mode: 0o755 });
  await writeFile(join(dir, ghName), renderGhWrapper(platform), { mode: 0o755 });
  if (platform !== 'win32') {
    await chmod(join(dir, gitName), 0o755);
    await chmod(join(dir, ghName), 0o755);
  }
}

/**
 * Finds the real `git` on the `PATH` of an env. The folder `exclude` (the wrapper folder) is skipped,
 * so a wrapper never calls itself. Returns `undefined` when there is no `git`.
 */
export async function findRealGit(env: Record<string, string>, exclude?: string, platform: NodeJS.Platform = process.platform): Promise<string | undefined> {
  const windows = platform === 'win32';
  const separator = windows ? ';' : delimiter;
  const pathText = envValue(env, 'PATH', platform) ?? '';
  const folders = pathText.split(separator).filter((folder) => folder !== '' && folder !== exclude);
  return resolveExecutable('git', { ...env, PATH: folders.join(separator), Path: folders.join(separator) });
}
