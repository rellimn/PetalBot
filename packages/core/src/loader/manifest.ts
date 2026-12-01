import semver from 'semver';
import { z } from 'zod';

export const SUPPORTED_API_VERSIONS: readonly number[] = [3];
/** Ids that would collide with core names (`petalbot_*` tables, the `core` namespace). */
export const RESERVED_IDS: readonly string[] = ['core', 'petalbot', 'client'];

const idSchema = z
  .string()
  .regex(/^[a-z][a-z0-9-]*$/, 'must match ^[a-z][a-z0-9-]*$')
  .refine((id) => !RESERVED_IDS.includes(id), 'is reserved');

const rangeSchema = z
  .string()
  .refine((range) => semver.validRange(range) !== null, 'must be a semver range');

const dependencyMap = z.record(z.string(), rangeSchema).default({});

export const manifestSchema = z.object({
  id: idSchema,
  apiVersion: z
    .number()
    .int()
    .refine(
      (version) => SUPPORTED_API_VERSIONS.includes(version),
      `is not supported (supported: ${SUPPORTED_API_VERSIONS.join(', ')})`,
    ),
  // Moved to dist/build.json, which the build writes. Kept as a field to explain the change.
  entries: z
    .never({
      error: '"entries" is no longer used: the build writes them to dist/build.json. Remove it',
    })
    .optional(),
  /** Shown in the panel (sidebar, flow editor, permissions); default: the id, capitalized. */
  name: z.string().trim().min(1).max(40).optional(),
  dependencies: dependencyMap,
  optionalDependencies: dependencyMap,
  /** Loaded only when the config's `devOnlyPlugins` is on (default: in dev). Examples, test tools. */
  devOnly: z.boolean().default(false),
  /** Enabled when first discovered (no stored choice), also outside dev. Bundled plugins. */
  defaultEnabled: z.boolean().default(false),
  /** A platform plugin: its setup (credentials, accounts) shows on System > Accounts. */
  accounts: z.boolean().default(false),
});

/** The plugin's `package.json`; its `version` is the contract version. */
export const packageSchema = z.object({
  version: z
    .string()
    .refine((version) => semver.valid(version) !== null, 'must be a semver version'),
  petalbot: manifestSchema,
});

export type PluginManifest = z.output<typeof manifestSchema>;
