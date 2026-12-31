/**
 * The variables that keep the startup files of the user's shell away from the commands of the agent (AC-1303.6). The run has
 * the real `HOME`. Read in the code of the CLI 2026.12.14: it starts the shell of the user once as `-ilc` and gives its
 * exports, functions and aliases to each command.
 */
export const SHELL_ENV = {
  // zsh looks for all its startup files in this folder. No file can be below `/dev/null`.
  ZDOTDIR: '/dev/null',
  // The CLI then leaves out `-l`. A login shell of macOS or Debian changes `PATH`, so the real `git` comes before the wrapper.
  CURSOR_LOGIN_SHELL: '0',
};
