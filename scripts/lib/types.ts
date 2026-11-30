/** Result of one repository check. */
export interface CheckResult {
  /** Short name of the check, for example `package-docs`. */
  readonly name: string;
  /** One line per problem. Empty when the check passes. */
  readonly findings: string[];
  /** Optional remark, for example why the check was skipped. */
  readonly note?: string;
}

/** A repository check: gets the repository root and the environment. */
export type Check = (root: string, env: NodeJS.ProcessEnv) => Promise<CheckResult>;

/** Prints one line of output. Tests pass their own function. */
export type Log = (line: string) => void;

/** Default logger of the command line entry points. */
export const consoleLog: Log = (line) => {
  process.stdout.write(`${line}\n`);
};
