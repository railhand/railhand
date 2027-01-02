/**
 * `text` with the home folder `home` written as `~`. A local path below it holds the account name of the computer, which
 * must not go to another system. Both separators count, also repeated ones as in the text of a JSON file, and the letter
 * case does not matter, because Windows and macOS write one folder in any case. A URL stays as it is, because there the
 * same text follows a host name.
 */
export function hideHome(text: string, home: string): string {
  const folder = home.replace(/[\\/]+$/, '');
  // The home folder `/` would turn every slash into `~`.
  if (folder === '') return text;
  const names = folder.split(/[\\/]+/).map((name) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  // A macOS or Linux path starts with one separator. More of them belong to the text before it, as in `file:///`.
  const path = names.join('[\\\\/]+').replace(/^\[\\\\\/\]\+/, '[\\\\/]');
  // `jdoe-old` and `jdoe.bak` are other folders.
  return text.replace(new RegExp(`(?<![\\w.-])${path}(?![\\w-]|\\.\\w)`, 'gi'), '~');
}
