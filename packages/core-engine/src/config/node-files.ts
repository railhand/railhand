import { errorCode } from '@railhand/core-api';
import { readFileSync } from 'node:fs';
import type { FileReader } from './types.ts';

/** Reads real files. A missing file gives `undefined`. Other errors are thrown. */
export const nodeFileReader: FileReader = {
  read(path: string): string | undefined {
    try {
      return readFileSync(path, 'utf8');
    } catch (error) {
      if (errorCode(error) === 'ENOENT') return undefined;
      throw error;
    }
  },
};
