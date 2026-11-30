// Copies the data files next to the built code, because tsc copies only .ts files.
import { cpSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dirname, '..');
cpSync(join(root, 'src', 'gates', 'test-patterns.yaml'), join(root, 'dist', 'gates', 'test-patterns.yaml'));
cpSync(join(root, 'src', 'knowledge', 'known-files.yaml'), join(root, 'dist', 'knowledge', 'known-files.yaml'));
