// Copies the Markdown templates next to the built code, because tsc copies only .ts files.
import { cpSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
cpSync(join(root, 'src', 'templates'), join(root, 'dist', 'templates'), { recursive: true });
