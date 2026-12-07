import assert from 'node:assert/strict';
import { cp, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { tempDir } from '@railhand/core-testkit';
import { loginFormPage } from '../src/login-page.ts';
import { defaultStaticDir, loadStatic, STATIC_FILES } from '../src/static.ts';

const STATIC_DIR = defaultStaticDir();
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const XML_NAMESPACES = ['http://www.w3.org/2000/svg', 'http://www.w3.org/1999/xlink'];

async function filesOf(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true });
  return entries.filter((entry) => entry.isFile()).map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/')).sort();
}

/** Finds `http://` and `https://` addresses in the files, except XML namespace URIs (AC-1703.2). */
async function externalUrls(dir: string): Promise<string[]> {
  const found: string[] = [];
  for (const file of await filesOf(dir)) {
    const text = await readFile(join(dir, file), 'utf8');
    for (const match of text.matchAll(/https?:\/\/[^\s"'<>)]*/g)) {
      if (!XML_NAMESPACES.includes(match[0])) found.push(`${file}: ${match[0]}`);
    }
  }
  return found;
}

test('TC-1707 the static files have no external URL and the check finds a planted one', async (t) => {
  assert.deepEqual(await externalUrls(STATIC_DIR), []);
  const copy = await tempDir(t);
  await cp(STATIC_DIR, copy, { recursive: true });
  await writeFile(join(copy, 'css', 'app.css'), '@import url("https://cdn.example/font.css");\n', { flag: 'a' });
  assert.deepEqual(await externalUrls(copy), ['css/app.css: https://cdn.example/font.css']);
});

test('TC-1707 the page has no inline script, no inline style and no event attribute', async () => {
  const html = await readFile(join(STATIC_DIR, 'index.html'), 'utf8');
  assert.doesNotMatch(html, /<style/i);
  assert.doesNotMatch(html, /\sstyle\s*=/i);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i);
  assert.doesNotMatch(html, /javascript:/i);
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  assert.ok(scripts.length >= 1);
  for (const script of scripts) {
    assert.match(script[1] ?? '', /\ssrc="\/static\/js\/[a-z-]+\.js"/);
    assert.equal((script[2] ?? '').trim(), '', 'a script tag has no inline code');
  }
  assert.match(html, /href="\/static\/css\/app\.css"/);
  assert.deepEqual(iconLinks(html), ICON_LINKS, 'the four icon links of AC-1704.5');
});

test('TC-1707 the fixed file list equals the files in static/, and the list gives only text files', async () => {
  const listed = Object.values(STATIC_FILES).map((entry) => entry.file).sort();
  assert.deepEqual(await filesOf(STATIC_DIR), listed);
  const loaded = await loadStatic();
  assert.equal(loaded.size, Object.keys(STATIC_FILES).length);
  assert.equal(loaded.has('/static/../package.json'), false);
  await assert.rejects(() => loadStatic(join(STATIC_DIR, 'missing')));
});

test('TC-1708 the JavaScript never puts data into the page with innerHTML or similar', async () => {
  const files = (await filesOf(join(STATIC_DIR, 'js'))).filter((file) => file.endsWith('.js'));
  assert.ok(files.length >= 4);
  for (const file of files) {
    const text = await readFile(join(STATIC_DIR, 'js', file), 'utf8');
    for (const word of ['innerHTML', 'outerHTML', 'insertAdjacentHTML', 'document.write', 'eval(', 'new Function', 'srcdoc']) {
      assert.equal(text.includes(word), false, `${file} has ${word}`);
    }
  }
});

const ICON_LINKS = [
  '<link rel="icon" href="/favicon.ico" sizes="32x32">',
  '<link rel="icon" href="/static/img/icon.svg" type="image/svg+xml">',
  '<link rel="apple-touch-icon" href="/apple-touch-icon.png">',
  '<link rel="manifest" href="/manifest.webmanifest">',
];

/** The `<link>` lines of a page that point to icons or to the manifest, in the order of the page. */
function iconLinks(html: string): string[] {
  return [...html.matchAll(/<link\b[^>]*>/g)].map((match) => match[0]).filter((link) => /rel="(icon|apple-touch-icon|manifest)"/.test(link));
}

function channel(value: number): number {
  const s = value / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  const n = Number.parseInt(hex.slice(1), 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}

/** The WCAG contrast ratio of two colors. */
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

/** Reads the color tokens of a part of the CSS. */
function colorTokens(css: string, base = new Map<string, string>()): Map<string, string> {
  const tokens = new Map(base);
  for (const match of css.matchAll(/--([a-z-]+):\s*(#[0-9a-fA-F]{6})\s*;/g)) tokens.set(match[1] ?? '', match[2] ?? '');
  return tokens;
}

test('TC-1710 contrast of text on its background is at least 4.5 to 1 in the light and in the dark theme', async () => {
  const css = await readFile(join(STATIC_DIR, 'css', 'app.css'), 'utf8');
  const darkAt = css.indexOf('@media (prefers-color-scheme: dark)');
  assert.ok(darkAt > 0, 'the dark theme exists');
  const light = colorTokens(css.slice(0, darkAt));
  const dark = colorTokens(css.slice(darkAt), light);
  const pairs: [string, string][] = [
    ['text', 'bg'], ['text', 'surface'], ['muted', 'surface'], ['muted', 'bg'], ['link', 'surface'], ['link', 'bg'],
    ['primary-text', 'primary'], ['danger-text', 'danger'],
    ['ok-text', 'ok-bg'], ['warn-text', 'warn-bg'], ['bad-text', 'bad-bg'], ['info-text', 'info-bg'], ['neutral-text', 'neutral-bg'],
    ['bad-text', 'surface'], ['text', 'info-bg'],
    ['header-text', 'header-bg'], ['header-muted', 'header-bg'], ['header-muted', 'bg'], ['header-text', 'bg'], ['tab-active-text', 'tab-active-bg'],
  ];
  for (const [theme, tokens] of [['light', light], ['dark', dark]] as const) {
    for (const [text, background] of pairs) {
      const fore = tokens.get(text);
      const back = tokens.get(background);
      assert.ok(fore !== undefined && back !== undefined, `token missing for ${text} on ${background} in the ${theme} theme`);
      const ratio = contrast(fore, back);
      assert.ok(ratio >= 4.5, `${text} on ${background} has ${ratio.toFixed(2)} in the ${theme} theme`);
    }
    const border = tokens.get('control-border');
    const surface = tokens.get('surface');
    assert.ok(border !== undefined && surface !== undefined && contrast(border, surface) >= 3, `the border of a control needs 3 to 1 on the card in the ${theme} theme (WCAG 1.4.11)`);
  }
  assert.notEqual(light.get('bg'), dark.get('bg'), 'the two themes differ');
  assert.ok(contrast('#000000', '#ffffff') > 20, 'the helper computes the known maximum');
  assert.ok(contrast('#777777', '#ffffff') < 4.5, 'the helper finds a weak pair');
});

const TEXT_FILE = /\.(html|css|js|svg|webmanifest)$|^img\/(favicon\.ico|apple-touch-icon\.png|icon-(192|512)\.png)$/;
const ICON_FILES = ['img/icon.svg', 'img/favicon.ico', 'img/apple-touch-icon.png', 'img/icon-192.png', 'img/icon-512.png'];

test('TC-1710 there is no font file and no other icon file, and each icon not drawn here is in the license file', async () => {
  const files = await filesOf(STATIC_DIR);
  for (const file of files) assert.match(file, TEXT_FILE, `${file} is not a file of the page`);
  const css = await readFile(join(STATIC_DIR, 'css', 'app.css'), 'utf8');
  assert.doesNotMatch(css, /@font-face|url\(/);
  assert.match(css, /--font:\s*system-ui/);
  const licenses = await readFile(join(ROOT, 'THIRD_PARTY_LICENSES.md'), 'utf8');
  for (const file of files.filter((name) => name.startsWith('img/') && !ICON_FILES.includes(name))) {
    assert.ok(licenses.includes(file), `${file} must be in THIRD_PARTY_LICENSES.md`);
  }
  assert.deepEqual(files.filter((name) => name.startsWith('img/')), [...ICON_FILES].sort(), 'the six files of AC-1704.4 and no other icon file');
});

/** The sizes in the directory of an ICO file. A width or height byte of 0 means 256. */
function icoSizes(ico: Buffer): string[] {
  assert.equal(ico.readUInt16LE(0), 0, 'reserved field');
  assert.equal(ico.readUInt16LE(2), 1, 'type icon');
  const count = ico.readUInt16LE(4);
  return Array.from({ length: count }, (_unused, index) => {
    const at = 6 + index * 16;
    const side = (offset: number): string => String(ico.readUInt8(offset) === 0 ? 256 : ico.readUInt8(offset));
    return `${side(at)}x${side(at + 1)}`;
  });
}

/** Width, height and color type of a PNG file, and whether it has a transparency chunk. */
function pngInfo(png: Buffer): { size: string; colorType: number; hasTransparencyChunk: boolean } {
  assert.equal(png.subarray(1, 4).toString('latin1'), 'PNG');
  assert.equal(png.subarray(12, 16).toString('latin1'), 'IHDR');
  return {
    size: `${String(png.readUInt32BE(16))}x${String(png.readUInt32BE(20))}`,
    colorType: png.readUInt8(25),
    hasTransparencyChunk: png.includes('tRNS', 8, 'latin1'),
  };
}

test('TC-1710 the icon files have the sizes and the form of AC-1704.4', async () => {
  const read = (name: string): Promise<Buffer> => readFile(join(STATIC_DIR, name));
  assert.deepEqual(icoSizes(await read('img/favicon.ico')).sort(), ['16x16', '32x32', '48x48']);
  for (const [name, size] of [['apple-touch-icon.png', '180x180'], ['icon-192.png', '192x192'], ['icon-512.png', '512x512']] as const) {
    assert.equal(pngInfo(await read(`img/${name}`)).size, size, name);
  }
  const apple = pngInfo(await read('img/apple-touch-icon.png'));
  assert.ok(apple.colorType === 0 || apple.colorType === 2, 'the 180 px file has no alpha channel');
  assert.equal(apple.hasTransparencyChunk, false, 'the 180 px file has no transparency chunk');
  const svg = await readFile(join(STATIC_DIR, 'img', 'icon.svg'), 'utf8');
  const box = /<svg\b[^>]*\sviewBox="[\d.]+ [\d.]+ ([\d.]+) ([\d.]+)"/.exec(svg);
  assert.ok(box !== null, 'the SVG has a viewBox');
  assert.equal(box[1], box[2], 'the viewBox is square');
});

test('TC-1710 the manifest lists both PNG files and the two pages link the four icons', async () => {
  const manifest = JSON.parse(await readFile(join(STATIC_DIR, 'manifest.webmanifest'), 'utf8')) as {
    name?: string;
    short_name?: string;
    icons?: { src: string; type: string; sizes: string }[];
  };
  assert.ok(manifest.name !== undefined && manifest.short_name !== undefined);
  assert.deepEqual(manifest.icons, [
    { src: '/static/img/icon-192.png', type: 'image/png', sizes: '192x192' },
    { src: '/static/img/icon-512.png', type: 'image/png', sizes: '512x512' },
  ]);
  assert.deepEqual(iconLinks(loginFormPage([])), ICON_LINKS);
  assert.deepEqual(iconLinks(await readFile(join(STATIC_DIR, 'index.html'), 'utf8')), ICON_LINKS);
});
