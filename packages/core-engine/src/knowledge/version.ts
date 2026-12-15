/**
 * A version of a technology in `profile.md` (AC-503.4): a number with dots, an optional `v` before it, a part that is `x` or `*`,
 * and an optional suffix after `-` or `+`. Examples: `21`, `v22`, `3.12`, `4.1.3`, `2.0.0-rc1`, `3.5.x`.
 */
const VERSION_LIKE = /^v?\d+(?:\.(?:\d+|x|\*))*(?:[-+][0-9A-Za-z][0-9A-Za-z.-]*)?$/i;

/** The first group of numbers with dots in a text, for example `24.12` in `Node.js 24.12 or newer` (AC-509.6). */
const NUMBER_GROUP = /\d+(?:\.\d+)*/;

const SHOWN_LENGTH = 60;

/** True when the text is a version (AC-503.4). An empty text is also true: it means that the version is unknown. */
export function isVersionLike(version: string): boolean {
  const text = version.trim();
  return text === '' || VERSION_LIKE.test(text);
}

/**
 * The version that the engine looks up (AC-509.6). A version stays as it is (without outer spaces).
 * A phrase gives its first number group. A phrase without a number and an empty text give `undefined`: the version is unknown.
 */
export function cleanVersion(version: string): string | undefined {
  const text = version.trim();
  if (text === '') return undefined;
  return VERSION_LIKE.test(text) ? text : NUMBER_GROUP.exec(text)?.[0];
}

function shown(version: string): string {
  const text = version.trim();
  return text.length > SHOWN_LENGTH ? `${text.slice(0, SHOWN_LENGTH)}...` : text;
}

/**
 * The problems of the `technologies` of a profile: one text for each technology whose version is not a version (AC-503.4).
 * The text tells the agent what to write.
 */
export function versionProblems(technologies: readonly { name: string; version: string }[]): string[] {
  return technologies
    .filter((tech) => !isVersionLike(tech.version))
    .map(
      (tech) =>
        `The version of the technology ${tech.name} is "${shown(tech.version)}", which is not a version number. ` +
        'Write only the version number in version, for example 21 or 4.1.3, or an empty text when the version is unknown. ' +
        'Put the source of the version in the body of the file.',
    );
}
