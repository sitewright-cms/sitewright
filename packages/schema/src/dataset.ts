import { z } from 'zod';
import { IdSchema, KeyNameSchema, DatasetSlugSchema, EntryIdSchema, OrderSchema, safeRecord } from './primitives.js';
import { ScheduleFields, checkScheduleOrder } from './schedule.js';

/** Supported CMS field types. `list` (an ordered, repeatable group of sub-fields) and `object`
 *  (a named sub-group) are the NESTED types: they carry their own child `fields`, so a single
 *  entry can model a config object with settings + a repeatable array (e.g. a hero Widget:
 *  `{ show_navigation, autoplay, slides: [{ image, caption }, …] }`).
 *
 *  The asset-valued leaves store a STRING: `image`/`file` hold a media URL or path (an `<img src>` /
 *  download link), `folder` holds a media-library folder PATH (e.g. `gallery/team`, '' = root) — handy
 *  for templates that enumerate a folder's contents. `icon` holds an icon NAME from the platform
 *  library (a Phosphor name with optional `:weight`, `brand:<slug>`, or a `flag:<code>`) — the value a
 *  {{sw-icon}} takes, chosen from a picker so a row cannot carry a typo that renders nothing.
 *  `json` holds an arbitrary parsed value.
 *
 *  `page` stores a PAGE ID and is the one field type whose stored value is not what a template reads:
 *  the render projection swaps the id for the page's ATTRIBUTES, so a loop reads `{{link.path}}` /
 *  `{{link.title}}` rather than an opaque id it could do nothing with. Storing the id (not the path)
 *  is what makes the reference survive the page being renamed, moved under a new parent, or
 *  re-slugged — the link follows it. An id that no longer resolves reads as empty, so a deleted page
 *  leaves a blank, never a link to a 404. */
export const FieldTypeSchema = z.enum([
  'text',
  'richtext',
  'number',
  'boolean',
  'date',
  'time',
  'datetime',
  'image',
  'icon',
  'file',
  'folder',
  'reference',
  'page',
  /** A shop product's price PER MARKET — `{ <market id>: number }`, read by `{{sw-add-to-cart prices=…}}`. */
  'prices',
  'select',
  'json',
  'list',
  'object',
]);
export type FieldType = z.infer<typeof FieldTypeSchema>;

/** The nesting types — fields of these types carry child `fields`; all others must not. */
const NESTED_TYPES: ReadonlySet<FieldType> = new Set<FieldType>(['list', 'object']);

/** Caps on a dataset's field TREE — bound editor/render cost on attacker-adjacent authored schema.
 *  Depth is enforced STRUCTURALLY (the schema is built to exactly this many levels — see below — so
 *  parsing NEVER recurses deeper than this, even on a pathologically deep input; no z.lazy, no
 *  stack-overflow risk). Children-per-level and total-node count are additional semantic caps; the
 *  HTTP body-size limit is the real backstop on total parse cost. */
export const MAX_FIELD_DEPTH = 4;
export const MAX_FIELD_NODES = 1000;
const MAX_FIELD_CHILDREN = 100;

/** A single field in a dataset's schema. `list`/`object` fields hold child `fields` (≤ MAX_FIELD_DEPTH). */
export type Field = {
  name: string;
  type: FieldType;
  required: boolean;
  localized: boolean;
  /** Type-specific config: `select` options, `reference` target dataset, etc. */
  config?: Record<string, unknown>;
  /** Child fields — REQUIRED (non-empty) for `list`/`object`, forbidden otherwise. */
  fields?: Field[];
};
/** The raw (pre-parse) shape of a dataset field — exported so composite schemas
 * that embed {@link DatasetSchema} can name it in their emitted declarations. */
export type FieldInput = {
  name: string;
  type: FieldType;
  required?: boolean;
  localized?: boolean;
  config?: Record<string, unknown>;
  fields?: FieldInput[];
};

const fieldConstraint = (f: { type: FieldType; name: string; fields?: unknown[] }, ctx: z.RefinementCtx): void => {
  const nests = NESTED_TYPES.has(f.type);
  if (nests && (!f.fields || f.fields.length === 0)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${f.type} field "${f.name}" needs at least one child field`, path: ['fields'] });
  }
  if (!nests && f.fields !== undefined) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `field "${f.name}" of type "${f.type}" cannot have child fields`, path: ['fields'] });
  }
};

/** One level of the field schema. `child` is the schema for nested `fields` (null at the deepest
 *  level → children are `z.never()`, so a `list`/`object` is impossible there and any input nested
 *  past MAX_FIELD_DEPTH fails to parse WITHOUT recursing further). */
function fieldLevel(child: z.ZodTypeAny | null): z.ZodTypeAny {
  return z
    .object({
      name: KeyNameSchema,
      type: FieldTypeSchema,
      required: z.boolean().default(false),
      localized: z.boolean().default(false),
      config: safeRecord(z.unknown()).optional(),
      fields: z.array(child ?? z.never()).max(MAX_FIELD_CHILDREN).optional(),
    })
    .superRefine(fieldConstraint);
}

let built: z.ZodTypeAny = fieldLevel(null); // deepest level (no children)
for (let d = 1; d < MAX_FIELD_DEPTH; d += 1) built = fieldLevel(built);
/** Field schema, depth-bounded to MAX_FIELD_DEPTH at parse time. */
// zod 4 changed this generic: `ZodType<Output, Def, Input>` became `ZodType<Output, Input, …>` and
// `ZodTypeDef` no longer exists. The cast goes through `unknown` because the built-up recursive
// schema is `ZodTypeAny`, which does not structurally overlap the narrowed type.
export const FieldSchema = built as unknown as z.ZodType<Field, FieldInput>;

/** Total field count across the tree (depth is already structurally bounded). */
function fieldNodeCount(fields: readonly Field[]): number {
  let n = 0;
  for (const f of fields) n += 1 + (f.fields ? fieldNodeCount(f.fields) : 0);
  return n;
}

/** A dataset definition — the CMS schema for a collection. */
export const DatasetSchema = z
  .object({
    id: IdSchema,
    name: z.string().min(1).max(200),
    slug: DatasetSlugSchema,
    fields: z.array(FieldSchema).max(500).default([]),
  })
  .superRefine((ds, ctx) => {
    const nodes = fieldNodeCount(ds.fields);
    if (nodes > MAX_FIELD_NODES) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: `dataset has ${nodes} fields (max ${MAX_FIELD_NODES} across the whole tree)`, path: ['fields'] });
    }
  });
export type Dataset = z.infer<typeof DatasetSchema>;

/** A translation key is a locale code — the same shape as `LocaleSchema` (en, de, pt-BR). */
const ENTRY_LOCALE_KEY = /^[A-Za-z0-9-]+$/;

/** A single entry (row) in a dataset. `values` is a permissive record so NESTED values (a `list`
 *  field's array of objects, an `object` field's sub-record) store as-is — the field tree drives the
 *  editor, not entry-storage validation. */
export const EntrySchema = z.object({
  id: EntryIdSchema,
  dataset: DatasetSlugSchema,
  locale: z.string().max(35).optional(),
  status: z.enum(['draft', 'published']).default('draft'),
  /** Scheduled moments, as on a page: goes live at `publishAt`, comes down at `unpublishAt` (see `ScheduleFields`). */
  ...ScheduleFields,
  /**
   * Sort order within the dataset (ascending; ties broken by id). Set by drag-reordering the
   * entries list. Absent → sorts AFTER ordered entries (treated as +Infinity), so legacy entries
   * keep a deterministic id order until first reordered. Mirrors `page.order`.
   */
  order: OrderSchema.optional(),
  values: safeRecord(z.unknown()).default({}),
  /**
   * This entry in the site's OTHER languages: locale → the fields whose value differs there. ANY field can
   * differ (a photo, a price, a list — a list/object field is one unit, replaced whole). A field left out
   * FOLLOWS the main language, so changing it in `values` changes it everywhere it was not translated; a
   * locale present with no fields is a version that was reviewed and needs nothing changed. On a page in
   * that language the entry renders as `values` overlaid with these. A `<slug>_<locale>` dataset, where
   * one exists, still replaces the whole dataset for that language. One status covers every language.
   */
  translations: safeRecord(safeRecord(z.unknown()), z.string().min(1).max(35).regex(ENTRY_LOCALE_KEY)).optional(),
}).superRefine(checkScheduleOrder);
export type Entry = z.infer<typeof EntrySchema>;
