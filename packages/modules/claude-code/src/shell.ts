import { fileURLToPath } from 'node:url';

/** The commands that Claude Code puts before each command of its Bash tool. The file is in the package folder. */
const SETUP_FILE = fileURLToPath(new URL('../shell-setup.sh', import.meta.url));

/**
 * The variables that keep the startup files of the user's shell away from the Bash tool (AC-1301.10). The run has the real
 * `HOME`, so without them the shell of the tool gets the exports, functions and aliases of these files.
 */
export function shellEnv(): Record<string, string> {
  return {
    // zsh looks for its startup files in this folder, and each `zsh -c` reads `.zshenv`. No file can be below `/dev/null`.
    ZDOTDIR: '/dev/null',
    // Without `SHLVL`, `bash -c` reads `~/.bashrc` when stdin is a socket, and it is one for a child of this CLI.
    SHLVL: '1',
    // The CLI itself reads `~/.zshrc` or `~/.bashrc` and copies the functions and aliases. This file takes them away again.
    CLAUDE_ENV_FILE: SETUP_FILE,
  };
}
