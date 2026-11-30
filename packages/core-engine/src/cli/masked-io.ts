import type { CommandIo } from '@railhand/core-api';
import type { Masker } from '../log/mask.ts';

/** An output that masks each text before it writes it (FR-804). */
export function maskedIo(io: CommandIo, masker: Masker): CommandIo {
  return {
    out: (text) => { io.out(masker.mask(text)); },
    err: (text) => { io.err(masker.mask(text)); },
  };
}
