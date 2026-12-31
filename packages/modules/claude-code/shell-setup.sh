# Claude Code puts these lines before each command of its Bash tool (AC-1301.10). The shell of the tool has the functions
# and aliases of ~/.zshrc or ~/.bashrc, so a `git` or `gh` of these files would replace the wrapper of railhand.
\builtin unalias -a 2>/dev/null || true
\builtin unset -f git gh 2>/dev/null || true
