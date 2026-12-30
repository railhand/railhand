import { z } from 'zod';
import { RunModeSchema } from './domain.ts';
import { withKeyPaths } from './strict.ts';

/** The ports that an adapter can implement. */
export const PORT_NAMES = [
  'IssueTracker',
  'StateStore',
  'DocsStore',
  'CodeHost',
  'RepoLocator',
  'AgentRunner',
  'Notifier',
  'WebUi',
  'AuthProvider',
  'PromptStore',
  'BestPracticesProvider',
  'CoverageReader',
  'LeadAdvisor',
] as const;
export type PortName = (typeof PORT_NAMES)[number];
export const PortNameSchema = z.enum(PORT_NAMES);

/** The kinds of a plugin package. */
export const MANIFEST_KINDS = ['module', 'prompt-pack', 'best-practices-pack', 'content-pack'] as const;
export type ManifestKind = (typeof MANIFEST_KINDS)[number];

const Name = z.string().min(1);

/** A prompt, role or skill name becomes a file or folder name, so it cannot be a path such as `..` or `../x`. */
const ITEM_NAME = '[A-Za-z0-9][A-Za-z0-9._-]*';
const ItemName = z.string().regex(new RegExp(`^${ITEM_NAME}$`), 'Expected a name of letters, digits, ".", "_" or "-" that starts with a letter or a digit');

const AdapterEntrySchema = withKeyPaths(z.object({ port: PortNameSchema, id: Name }));

/** An extra AI review that a plugin adds. It can only add findings. */
export const ReviewCheckSchema = withKeyPaths(
  z.object({
    id: Name,
    description: z.string(),
    /** The ID of the prompt that runs the check. */
    prompt: Name,
    role: Name,
    /** Globs of the changed files that the check applies to. */
    appliesTo: z.array(z.string()).default(['**/*']),
  }),
);
export type ReviewCheck = z.infer<typeof ReviewCheckSchema>;

const ProvidesSchema = withKeyPaths(
  z.object({
    adapters: z.array(AdapterEntrySchema).default([]),
    prompts: z.array(ItemName).default([]),
    roles: z.array(ItemName).default([]),
    skills: z.array(ItemName).default([]),
    reviewChecks: z.array(ReviewCheckSchema).default([]),
    commands: z.array(Name).default([]),
  }),
);

const EMPTY_PROVIDES = { adapters: [], prompts: [], roles: [], skills: [], reviewChecks: [], commands: [] };

/**
 * The `railhand` field of the `package.json` of a plugin (core-api section 3.3).
 * An unknown key is reported with its own path. A `module` needs `id` and at least one entry in `modes`.
 */
export const ManifestSchema = withKeyPaths(
  z.object({
    kind: z.enum(MANIFEST_KINDS),
    id: Name.optional(),
    coreApi: z.number().int().min(1),
    modes: z.array(RunModeSchema).default([]),
    configKeys: z.array(Name).default([]),
    provides: ProvidesSchema.default(EMPTY_PROVIDES),
    /** For example `prompt:write-spec`, `role:quality-engineer`, `skill:code-smells`. */
    replaces: z.array(z.string().regex(new RegExp(`^(prompt|role|skill):${ITEM_NAME}$`), 'Expected prompt:<id>, role:<id> or skill:<name>')).default([]),
  }),
).superRefine((manifest, ctx) => {
  if (manifest.kind !== 'module') return;
  if (manifest.id === undefined) ctx.addIssue({ code: 'custom', path: ['id'], message: 'A module needs an id' });
  if (manifest.modes.length === 0) ctx.addIssue({ code: 'custom', path: ['modes'], message: 'A module must list at least one mode' });
});
export type Manifest = z.infer<typeof ManifestSchema>;
