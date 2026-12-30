// A very small stand-in for a browser, so that the page scripts run in `node:vm` without a library.
// It has only what the scripts of `static/js/` use. It reads the elements from `static/index.html`.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import vm from 'node:vm';
import { defaultStaticDir } from '../src/static.ts';

type Listener = (event: { preventDefault(): void; stopPropagation(): void }) => void;

const VOID_TAGS = ['br', 'img', 'input', 'link', 'meta'];

/** One element or text node. */
export class FakeElement {
  readonly tag: string;
  readonly page: FakeDocument;
  readonly children: FakeElement[] = [];
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  readonly offsetWidth = 0;
  readonly offsetHeight = 0;
  parent: FakeElement | undefined;
  className = '';
  value = '';
  hidden = false;
  checked = false;
  selected = false;
  ownText = '';
  #disabled = false;
  readonly #listeners: [string, Listener][] = [];

  constructor(page: FakeDocument, tag: string) {
    this.page = page;
    this.tag = tag;
  }

  get textContent(): string {
    return this.ownText + this.children.map((child) => child.textContent).join('');
  }

  set textContent(text: string) {
    while (this.firstChild) this.removeChild(this.firstChild);
    this.ownText = text;
  }

  get firstChild(): FakeElement | null {
    return this.children[0] ?? null;
  }

  get isConnected(): boolean {
    return this === this.page.body || (this.parent?.isConnected ?? false);
  }

  get disabled(): boolean {
    return this.#disabled;
  }

  /** Like a browser: an element that is disabled loses the focus. */
  set disabled(value: boolean) {
    this.#disabled = value;
    if (value && this.page.activeElement === this) this.page.activeElement = this.page.body;
  }

  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
    if (name === 'class') this.className = value;
    if (name === 'hidden') this.hidden = true;
    if (name === 'checked') this.checked = true;
    if (name === 'value') this.value = value;
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  removeAttribute(name: string): void {
    this.attributes.delete(name);
  }

  appendChild(child: FakeElement): FakeElement {
    child.parent = this;
    this.children.push(child);
    return child;
  }

  removeChild(child: FakeElement): void {
    this.children.splice(this.children.indexOf(child), 1);
    child.parent = undefined;
    if (!this.page.activeElement.isConnected) this.page.activeElement = this.page.body;
  }

  addEventListener(type: string, listener: Listener): void {
    this.#listeners.push([type, listener]);
  }

  /** Runs the listeners, also on a disabled element. Use `click` for what a person can do. */
  dispatch(type: string): void {
    for (const [name, listener] of this.#listeners) {
      if (name === type) listener({ preventDefault: () => undefined, stopPropagation: () => undefined });
    }
  }

  click(): void {
    if (!this.disabled) this.dispatch('click');
  }

  focus(): void {
    if (!this.disabled) this.page.activeElement = this;
  }

  getBoundingClientRect(): { left: number; top: number; bottom: number } {
    return { left: 0, top: 0, bottom: 0 };
  }

  get classList(): { add(name: string): void; remove(name: string): void; toggle(name: string, on: boolean): void; contains(name: string): boolean } {
    const names = (): string[] => this.className.split(' ').filter((name) => name !== '');
    const set = (name: string, on: boolean): void => {
      this.className = [...names().filter((other) => other !== name), ...(on ? [name] : [])].join(' ');
    };
    return {
      add: (name) => {
        set(name, true);
      },
      remove: (name) => {
        set(name, false);
      },
      toggle: set,
      contains: (name) => names().includes(name),
    };
  }

  /** All elements below this one, in the order of the page. */
  descendants(): FakeElement[] {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }

  /** True for one part of a selector: a tag, `#id`, `.class` and `[name]` or `[name="value"]`. */
  matches(part: string): boolean {
    const tag = /^[a-z0-9]*/.exec(part)?.[0] ?? '';
    if (tag !== '' && tag !== this.tag) return false;
    return [...part.matchAll(/#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, id, className, name, value]) => {
      if (id !== undefined) return this.getAttribute('id') === id;
      if (className !== undefined) return this.classList.contains(className);
      return this.attributes.has(name ?? '') && (value === undefined || this.getAttribute(name ?? '') === value);
    });
  }

  querySelectorAll(selector: string): FakeElement[] {
    const parts = selector.split(' ');
    const last = parts.pop() ?? '';
    return this.descendants().filter((node) => {
      if (!node.matches(last)) return false;
      let above = node.parent;
      for (const part of [...parts].reverse()) {
        while (above && !above.matches(part)) above = above.parent;
        if (!above) return false;
        above = above.parent;
      }
      return true;
    });
  }

  querySelector(selector: string): FakeElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }

  /** The buttons below this element with exactly this text. */
  buttons(text: string): FakeElement[] {
    return this.querySelectorAll('button').filter((button) => button.textContent === text);
  }
}

/** The `document` of the page. */
export class FakeDocument {
  readonly body: FakeElement = new FakeElement(this, 'body');
  activeElement: FakeElement = this.body;
  title = '';

  createElement(tag: string): FakeElement {
    return new FakeElement(this, tag);
  }

  createTextNode(text: string): FakeElement {
    const node = new FakeElement(this, '#text');
    node.ownText = text;
    return node;
  }

  getElementById(id: string): FakeElement | null {
    return this.body.querySelector(`#${id}`);
  }

  querySelector(selector: string): FakeElement | null {
    return this.body.querySelector(selector);
  }

  querySelectorAll(selector: string): FakeElement[] {
    return this.body.querySelectorAll(selector);
  }

  /** The element with this ID. The test fails when there is none. */
  byId(id: string): FakeElement {
    const node = this.getElementById(id);
    if (node === null) throw new Error(`The page has no element with the ID ${id}`);
    return node;
  }

  /** Builds the elements of the `<body>` of an HTML text. It reads only the simple form of `index.html`. */
  load(html: string): void {
    const stack = [this.body];
    const body = html.slice(html.indexOf('<body>') + '<body>'.length, html.indexOf('</body>'));
    for (const [, closing, tag = '', attributes = '', text = ''] of body.matchAll(/<(\/?)([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*>([^<]*)/g)) {
      if (closing) {
        stack.pop();
        continue;
      }
      const node = this.createElement(tag);
      for (const [, name = '', value = ''] of attributes.matchAll(/([a-z-]+)(?:="([^"]*)")?/g)) node.setAttribute(name, value);
      node.ownText = text.trim();
      stack.at(-1)?.appendChild(node);
      if (!VOID_TAGS.includes(tag)) stack.push(node);
    }
  }
}

/** One request of the page. */
export interface PageRequest {
  method: string;
  path: string;
  body: unknown;
  headers: Record<string, string>;
}

/** What the fake server answers. The default status is 200. */
export interface PageAnswer {
  status?: number;
  body: unknown;
}

export type PageServer = (request: PageRequest) => PageAnswer | Promise<PageAnswer>;

/** A page with its scripts. */
export interface FakePage {
  document: FakeDocument;
  requests: PageRequest[];
  /** Runs code in the page and gives its result. */
  run(code: string): unknown;
  /** Waits until the answers that are ready have been used. */
  settle(): Promise<void>;
}

/** Waits until all pending promise callbacks have run. */
async function settle(): Promise<void> {
  for (let round = 0; round < 3; round++) await new Promise((resolve) => setImmediate(resolve));
}

/** Loads `index.html` and the named files of `static/js/` in this order. */
export async function openPage(scripts: string[], server: PageServer, hash = ''): Promise<FakePage> {
  const document = new FakeDocument();
  document.load(await readFile(join(defaultStaticDir(), 'index.html'), 'utf8'));
  const requests: PageRequest[] = [];
  const fetch = async (path: string, init: { method: string; headers: Record<string, string>; body?: string }): Promise<unknown> => {
    const request = { method: init.method, path, headers: { ...init.headers }, body: init.body === undefined ? undefined : (JSON.parse(init.body) as unknown) };
    requests.push(request);
    const answer = await server(request);
    const status = answer.status ?? 200;
    return { ok: status < 400, status, json: () => Promise.resolve(answer.body) };
  };
  const storage = new Map<string, string>();
  const window = {
    location: { hash, reload: () => undefined, assign: () => undefined },
    sessionStorage: {
      getItem: (name: string) => storage.get(name) ?? null,
      setItem: (name: string, value: string) => storage.set(name, value),
      removeItem: (name: string) => storage.delete(name),
    },
    navigator: {},
    innerWidth: 1024,
    confirm: () => true,
    addEventListener: () => undefined,
  };
  const context = vm.createContext({
    window,
    document,
    fetch,
    URLSearchParams,
    localStorage: { getItem: () => null, setItem: () => undefined },
    setTimeout: () => 0,
    clearTimeout: () => undefined,
    setInterval: () => 0,
  });
  for (const script of scripts) {
    vm.runInContext(await readFile(join(defaultStaticDir(), 'js', script), 'utf8'), context, { filename: script });
  }
  return { document, requests, run: (code) => vm.runInContext(code, context) as unknown, settle };
}
