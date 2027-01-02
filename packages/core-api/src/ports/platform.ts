import type { ControlApi } from '../control.ts';
import type { OutputSchemaId } from '../schemas/index.ts';

/** The data of one request to a login route. */
export interface AuthRequest {
  /** The query parameters of the URL. */
  query: Record<string, string>;
  /** The fields of a submitted form. */
  form: Record<string, string>;
  /** The origin of the web server, for example `http://127.0.0.1:8787`. */
  origin: string;
  /** The address of the client, for rate limits. */
  remoteAddress?: string;
}

/** One field of a login form. */
export interface AuthFormField {
  name: string;
  label: string;
  type: 'text' | 'password';
}

/** The first step of a login. `saved` is kept by the web server and given back to `complete`. */
export type AuthStep =
  | { kind: 'redirect'; url: string; saved: Record<string, string> }
  | { kind: 'form'; fields: AuthFormField[]; saved: Record<string, string>; error?: string };

/** A logged-in person. */
export interface AuthUser {
  id: string;
  name: string;
  email?: string;
  groups: string[];
}

/** A login method for the web page: `none`, `oidc` or `ldap`. */
export interface AuthProvider {
  readonly id: string;
  readonly kind: 'none' | 'redirect' | 'form';
  begin(req: AuthRequest): Promise<AuthStep>;
  complete(req: AuthRequest, saved: Record<string, string>): Promise<AuthUser>;
}

/** The optional web page. It talks to the core only through `ControlApi`. */
export interface WebUi {
  start(control: ControlApi, auth: AuthProvider): Promise<{ url: string }>;
  stop(): Promise<void>;
}

/** A prompt file with its front matter (agent-runs section 3.3). */
export interface Prompt {
  id: string;
  version: number;
  description: string;
  role: string;
  skills: string[];
  outputSchema: OutputSchemaId;
  variables: string[];
  /** The Markdown after the front matter. */
  body: string;
  pack: string;
  packVersion: string;
  /** SHA-256 of the file content. */
  sha256: string;
}

/** A role: the setup of one run. */
export interface Role {
  id: string;
  title: string;
  description: string;
  skills: string[];
  /** An empty text means the default model of the agent module. */
  model: string;
  /** An empty text or no value means no effort of the role. The agent module then uses its own default. */
  effort?: string;
  /** The Markdown after the front matter. */
  charter: string;
}

/** A skill folder with a `SKILL.md` file. */
export interface Skill {
  name: string;
  description: string;
  /** The folder of the skill. */
  dir: string;
  /** SHA-256 of the skill content. */
  sha256: string;
  /** True when the skill has a `scripts/` folder. */
  hasScripts: boolean;
}

/** Finds prompts, roles and skills. The lookup order is override folder, replacing plugin, pack. */
export interface PromptStore {
  get(id: string): Prompt;
  role(id: string): Role;
  skill(name: string): Skill;
}

/** One file of the best-practices library. */
export interface LibraryFileRef {
  technology: string;
  /** The file name, for example `index.md`, `common.md` or `2.2.md`. */
  file: string;
  /** The `updated` date of the front matter. */
  updated?: string;
}

/** Lists, reads and writes best-practices files. It never merges. */
export interface BestPracticesProvider {
  readonly id: string;
  /**
   * `false` when the provider knows before a write that it cannot write, so `best-practices update` stops before the agent run
   * (AC-1402.4). Without the member the provider counts as writable.
   */
  readonly writable?: boolean;
  list(): Promise<LibraryFileRef[]>;
  /** The text as the agents must see it, with the local override rules of the provider. */
  read(ref: LibraryFileRef): Promise<string | undefined>;
  /**
   * The text as the library holds it, without local override rules. `best-practices update` writes the answer of the
   * agent back into the library, so it reads with this member (AC-1401.5). A provider whose `read` changes the stored
   * text must have it. Without the member `update` uses `read`.
   */
  readWithoutOverrides?(ref: LibraryFileRef): Promise<string | undefined>;
  /** Only when the provider is writable. */
  write(ref: LibraryFileRef, content: string): Promise<void>;
}
