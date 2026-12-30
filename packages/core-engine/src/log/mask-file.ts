import { randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, rm, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { renameWithRetry } from '../platform/files.ts';
import type { Masker } from './mask.ts';

/** The number of bytes that are read at once. */
const PART_BYTES = 1_048_576;

/**
 * A character that no token, header value or email address of the mask can hold, so a cut right after it divides none of them.
 * A half of a surrogate pair is not such a character, because a cut must not divide the pair.
 */
const BORDER = /[^A-Za-z0-9._~+/=%@ \uD800-\uDFFF-]/;

/** Where a secret starts that begins before `cut` and ends after it. */
function startOfDividedSecret(text: string, cut: number, secrets: readonly string[]): number | undefined {
  for (const secret of secrets) {
    const start = text.indexOf(secret, Math.max(0, cut - secret.length + 1));
    if (start !== -1 && start < cut) return start;
  }
  return undefined;
}

/** The length of the start of `text` that can be masked alone, because nothing that the mask hides goes over its end. */
function cutOf(text: string, secrets: readonly string[]): number {
  // A secret that starts before this place is fully in `text`, so `startOfDividedSecret` finds it.
  let cut = Math.max(0, text.length - Math.max(0, ...secrets.map((secret) => secret.length)));
  for (;;) {
    while (cut > 0 && !BORDER.test(text.charAt(cut - 1))) cut -= 1;
    const start = startOfDividedSecret(text, cut, secrets);
    if (start === undefined) return cut;
    cut = start;
  }
}

/** Writes the masked text of the first `size` bytes of `file` into the new file `target`. True when something was hidden. */
async function writeMasked(file: string, size: number, target: string, masker: Masker, partBytes: number): Promise<boolean> {
  // `wx` never writes through a link that somebody put at this name.
  const output = await open(target, 'wx');
  try {
    let changed = false;
    const write = async (text: string): Promise<void> => {
      const masked = masker.mask(text);
      changed ||= masked !== text;
      await output.writeFile(masked);
    };
    const secrets = masker.values;
    // The text that is not written yet. It grows while there is no safe place for a cut.
    let rest = '';
    // `end` stops the read at the size of the start, also when a process that did not stop writes on.
    const input = createReadStream(file, { encoding: 'utf8', highWaterMark: partBytes, end: size - 1 });
    for await (const part of input as AsyncIterable<string>) {
      rest += part;
      // A long run without a border is not searched again from its start for each new part.
      if (!BORDER.test(part)) continue;
      const cut = cutOf(rest, secrets);
      if (cut === 0) continue;
      await write(rest.slice(0, cut));
      rest = rest.slice(cut);
    }
    await write(rest);
    return changed;
  } finally {
    await output.close();
  }
}

/**
 * Hides secrets in a text file of any size (AC-804.3). The file is read in parts, so a large agent log needs little memory,
 * and no part of a secret stays at the border of two parts (AC-804.5). A new file replaces the old one, only when
 * something was hidden.
 */
export async function maskFile(file: string, masker: Masker, partBytes = PART_BYTES): Promise<void> {
  const { size } = await stat(file);
  if (size === 0) return;
  const temp = join(dirname(file), `.${basename(file)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    if (await writeMasked(file, size, temp, masker, partBytes)) await renameWithRetry(temp, file);
  } finally {
    // After the rename there is no temp file anymore.
    await rm(temp, { force: true });
  }
}
