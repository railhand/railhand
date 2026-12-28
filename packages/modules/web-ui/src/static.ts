import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** One file of the page. */
export interface StaticFile {
  type: string;
  body: Buffer;
}

const HTML = 'text/html; charset=utf-8';
const CSS = 'text/css; charset=utf-8';
const JS = 'text/javascript; charset=utf-8';
const SVG = 'image/svg+xml';
const ICO = 'image/x-icon';
const PNG = 'image/png';
const MANIFEST = 'application/manifest+json';

/** The fixed list of files (AC-1701.1). The URL path maps to a file in `static/`. No other file is ever served. */
export const STATIC_FILES: Readonly<Record<string, { file: string; type: string }>> = {
  '/': { file: 'index.html', type: HTML },
  '/static/css/app.css': { file: 'css/app.css', type: CSS },
  '/static/js/dom.js': { file: 'js/dom.js', type: JS },
  '/static/js/stories.js': { file: 'js/stories.js', type: JS },
  '/static/js/problems.js': { file: 'js/problems.js', type: JS },
  '/static/js/problem-count.js': { file: 'js/problem-count.js', type: JS },
  '/static/js/settings-model.js': { file: 'js/settings-model.js', type: JS },
  '/static/js/settings-fields.js': { file: 'js/settings-fields.js', type: JS },
  '/static/js/settings.js': { file: 'js/settings.js', type: JS },
  '/static/js/app.js': { file: 'js/app.js', type: JS },
  '/static/img/icon.svg': { file: 'img/icon.svg', type: SVG },
  '/favicon.ico': { file: 'img/favicon.ico', type: ICO },
  '/apple-touch-icon.png': { file: 'img/apple-touch-icon.png', type: PNG },
  '/static/img/icon-192.png': { file: 'img/icon-192.png', type: PNG },
  '/static/img/icon-512.png': { file: 'img/icon-512.png', type: PNG },
  '/manifest.webmanifest': { file: 'manifest.webmanifest', type: MANIFEST },
};

/** The folder `static/` of the package (next to `src/` and `dist/`). */
export function defaultStaticDir(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', 'static');
}

/** Reads the whole list once. A missing file stops the start. */
export async function loadStatic(dir = defaultStaticDir()): Promise<Map<string, StaticFile>> {
  const files = new Map<string, StaticFile>();
  for (const [path, entry] of Object.entries(STATIC_FILES)) {
    files.set(path, { type: entry.type, body: await readFile(join(dir, entry.file)) });
  }
  return files;
}
