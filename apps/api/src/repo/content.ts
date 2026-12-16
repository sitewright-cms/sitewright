import { createHash } from 'node:crypto';
import { newId } from '../id.js';
import { sanitizeImageMapConfig } from '@sitewright/blocks';
import { and, count, desc, eq, gt, inArray, isNull, isNotNull, notInArray, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  CaptchaStoredSchema,
  CorporateIdentitySchema,
  mergeLegacyIdentity,
  mergeLegacyTranslations,
  DatasetSchema,
  DeployTargetSchema,
  AiConfigSchema,
  EntrySchema,
  FormSchema,
  ImageMapSchema,
  isLinkPage,
  SmtpStoredSchema,
  MediaAssetSchema,
  MediaFolderRecordSchema,
  PageSchema,
  SnippetSchema,
  PageTranslationSchema,
  TemplateSchema,
  ProjectSettingsSchema,
  WebsiteSettingsSchema,
  PROJECT_FORMAT_VERSION,
  EXPORT_BUNDLE_CAPS,
  type CorporateIdentity,
  type Dataset,
  type WebsiteSettings,
  type Entry,
  type Form,
  type ImageMap,
  type MediaAsset,
  type MediaFolderRecord,
  type Page,
  type PageTranslation,
  type ProjectExportBundle,
  type ProjectSettings,
  type Snippet,
  type Template,
  PaymentGatewayStoredSchema,
  PaymentBindingStoredSchema,
  AGENT_NOTES_ID,
  AgentNotesSchema,
  BookingConfigSchema,
  type AgentNotes,
  type BookingConfig,
} from '@sitewright/schema';
import {
  GLOBAL_TEMPLATE_PREFIX,
  isGlobalTemplate,
  keepEntryLanguages,
  normalizeEntryTranslations,
  pageRemovalRefusal,
  planPageRemoval,
  validateProject,
  withoutEntryTranslation,
  withResolvedParent,
  type PageRemovalPlan,
  type ProjectBundle,
} from '@sitewright/core';
import type { Database } from '../db/client.js';
import { BOOKING_ENTITY_ID, content, projects, type ContentKind } from '../db/schema.js';
import { ConflictError, ForbiddenError, NotFoundError, type ProjectContext } from './context.js';
import { SOCIAL_CHANNEL_DATASETS, isSocialFeedDataset } from '@sitewright/schema';

/** Why a feed's dataset refuses a write that did not come from the feed. */
const SOCIAL_DATASET_MANAGED =
  'this dataset belongs to a social feed: its posts can be edited, but the dataset itself is created, changed and deleted only in the feed set-up (Website settings → Social feeds)';
import type { ProjectEventBus } from '../events/bus.js';
import type { RevisionsRepository, RevisionOp } from './revisions.js';
import { GLOBAL_SCOPE_ID } from './global-library.js';
import { libraryRowsInUse } from './library-use.js';
import { escapeLike } from './sql-like.js';

/**
 * The optimistic-concurrency token for one stored entity: a short hash of its persisted JSON.
 *
 * Read it with {@link ContentRepository.getWithVersion}, send it back as `If-Match`, and
 * {@link ContentRepository.put} refuses the write if the entity moved in between. Stable for
 * unchanged content and independent of the clock, so a same-millisecond pair of writes is still
 * ordered correctly and rewriting identical bytes is never a false conflict.
 */
export function contentVersion(data: unknown): string {
  return createHash('sha256').update(JSON.stringify(data ?? null)).digest('hex').slice(0, 32);
}

/** The refusal for a page removal whose moves would put two pages on one address (publish refuses that). */
function clashMessage(clashes: PageRemovalPlan['clashes']): string {
  const describe = clashes
    .slice(0, 3)
    .map((c) => `${c.route} (${c.pageIds.join(', ')})`)
    .join('; ');
  return `deleting would move pages onto an address another page already has: ${describe} — rename or move one of them first`;
}

/** Thrown when an `If-Match` write loses a race. Carries both versions so a client can explain itself. */
export class VersionConflictError extends ConflictError {
  constructor(
    readonly kind: string,
    readonly entityId: string,
    readonly expected: string,
    readonly actual: string | null,
  ) {
    super(
      actual === null
        ? `${kind} "${entityId}" was DELETED since you loaded it — your copy is based on a version that no longer exists. Re-read it before writing.`
        : `${kind} "${entityId}" changed since you loaded it (you based this write on ${expected}, current is ${actual}). ` +
            'Re-read it, re-apply your change on top, and write again — saving as-is would silently discard the other write.',
    );
  }
}
import { defaultLocaleOf, planDatasetRename, plannedSlugChanges, type SettingsRow } from './dataset-rename-plan.js';

/** What {@link ContentRepository.renameDataset} did, per kind. */
export interface DatasetRenameResult {
  oldSlug: string;
  newSlug: string;
  cascaded: boolean;
  entriesUpdated: number;
  pagesUpdated: number;
  templatesUpdated: number;
  snippetsUpdated: number;
  /** True when the website settings (a chrome slot, a data file, a picked value) named the dataset. */
  settingsUpdated: boolean;
  /** Datasets OTHER than the renamed ones whose `reference` fields were repointed. */
  referencesUpdated: number;
  /** The dataset's per-language copies (`<slug>_<locale>`) renamed along with it. */
  localeCopiesRenamed: Array<{ oldSlug: string; newSlug: string }>;
  /** Datasets named like a language copy of the OLD slug that kept their name — a language the site does not
   *  have, or every copy when cascade is off. Pages no longer pair them with the renamed dataset. */
  localeCopiesNotRenamed: string[];
}

/** A rename result with nothing touched — the shape every count starts from. */
function renameResult(oldSlug: string, newSlug: string, cascaded: boolean): DatasetRenameResult {
  return {
    oldSlug,
    newSlug,
    cascaded,
    entriesUpdated: 0,
    pagesUpdated: 0,
    templatesUpdated: 0,
    snippetsUpdated: 0,
    settingsUpdated: false,
    referencesUpdated: 0,
    localeCopiesRenamed: [],
    localeCopiesNotRenamed: [],
  };
}

/**
 * The project's settings singleton (Corporate Identity + website settings + locale).
 * `mergeLegacyIdentity` runs first so a row written in the old `{brand,company}`
 * shape upgrades to `{identity}` transparently on read (it re-persists on next put).
 * `mergeLegacyTranslations` then lifts a catalog still holding the FLAT reserved keys
 * onto their scoped names — the reserved rename is hard, with no read-time alias, so
 * without this a stored override silently reverts to the built-in English default.
 */
export const SettingsSchema = z.preprocess(
  (raw) => mergeLegacyTranslations(mergeLegacyIdentity(raw)),
  z.object({
    identity: CorporateIdentitySchema,
    website: WebsiteSettingsSchema.optional(),
    settings: ProjectSettingsSchema,
  }),
);
export type Settings = z.infer<typeof SettingsSchema>;

/** Per-kind validation schema. Map (not object index) to avoid dynamic-key access. */
// A REVOCABLE preview SHARE handle. The token itself is HMAC-derived (preview-token.ts) — not stored;
// this row is just the id + label the link is bound to, so deleting it revokes the share. Managed via
// the dedicated /preview-shares routes; excluded from export/import (it's a per-instance access grant).
const PreviewShareSchema = z.object({
  id: z.string().max(40),
  label: z.string().max(120).default(''),
  createdAt: z.number().int(),
  createdBy: z.string().max(200).optional(),
  /**
   * When the link stops working (epoch ms). ABSENT = never expires.
   *
   * ★ Enforced where the token is checked, not by a sweep: an expired row keeps existing (so the editor
   * can show WHICH link lapsed and when, rather than it vanishing) while the serving route refuses it.
   * A link that silently disappeared would leave the owner unable to tell a revoked link from a lapsed
   * one, and unable to explain to a client why their URL stopped working.
   */
  expiresAt: z.number().int().optional(),
});

const SCHEMAS = new Map<ContentKind, z.ZodTypeAny>([
  ['settings', SettingsSchema],
  ['preview_share', PreviewShareSchema],
  ['page', PageSchema],
  ['template', TemplateSchema],
  // Code-first reusable Handlebars fragment (the templating pivot's partial), included
  // via {{> name}}; source validated at render time.
  ['snippet', SnippetSchema],
  // A per-locale override of a page's content (multilingual); tree-bearing.
  ['translation', PageTranslationSchema],
  ['dataset', DatasetSchema],
  ['entry', EntrySchema],
  // Web form definitions (fields + inline messages + server-side recipient/mode).
  // The recipient is never rendered into exported HTML (see the Form renderer).
  ['form', FormSchema],
  // Interactive hotspot maps (artboards + hotspots + tooltip content). The three config values
  // that are authored MARKUP are sanitized at the RENDER sink (image-map-embed.ts), matching the
  // data-sw-html posture noted in put().
  ['imagemap', ImageMapSchema],
  // Per-project SMTP for the `userSmtp` form mode (encrypted password). Singleton
  // per project; managed via dedicated routes (excluded from generic content).
  ['project_smtp', SmtpStoredSchema],
  // Per-project captcha provider + credentials (encrypted secret). Singleton per project; managed
  // via dedicated routes. Replaced the instance-wide hCaptcha config — a site key is bound to a
  // domain allowlist, and a domain belongs to a SITE.
  ['project_captcha', CaptchaStoredSchema],
  // Media metadata is tenant-scoped CRUD like other content; the binaries live on
  // disk (see apps/api/src/media). Not yet part of export/import bundles.
  ['media', MediaAssetSchema],
  // Persisted (incl. EMPTY) media folders — makes folders first-class so they survive
  // a reload and can be renamed/moved/deleted. Managed via the dedicated /media/folders
  // routes; excluded from export/import bundles (folders are implied by asset paths there).
  ['mediafolder', MediaFolderRecordSchema],
  // Saved deploy targets (encrypted credentials). Managed via dedicated endpoints,
  // excluded from export/import bundles (never export secrets).
  ['deploy_target', DeployTargetSchema],
  // Per-project "bring your own agent" AI config (encrypted API key). Singleton per project,
  // managed via dedicated /ai-config routes; excluded from export/import bundles (never export secrets).
  ['ai_config', AiConfigSchema],
  // LEVEL 1 of the payments model: a payment GATEWAY definition. Instance-wide, stored under the
  // reserved `__global__` scope, and admin-only — `resolveProject` 404s on that scope, so these are
  // unreachable through any per-project route. A DEDICATED_KIND, so the generic content API cannot
  // reach them either.
  ['payment_gateway', PaymentGatewayStoredSchema],
  // LEVEL 2: one project's credentials for a gateway (encrypted, per mode). Singleton per project,
  // managed via dedicated routes; a DEDICATED_KIND and excluded from export/import bundles for the
  // same reason as deploy_target and project_smtp — never export secrets.
  ['project_payment', PaymentBindingStoredSchema],
  // The project's booking set-up (resources and offerings). A singleton, id `booking`, with no `id` field of its
  // own; no secrets (calendar credentials will live apart), so it is exported and revisioned like settings.
  ['booking', BookingConfigSchema],
  // What this project's people want every agent to know. A singleton like `booking`, exported and revisioned, but
  // not part of the site (see NON_PUBLISHABLE_KINDS).
  ['agent_notes', AgentNotesSchema],
]);

/** The content kinds, derived from the schema map (single source of truth). */
export const CONTENT_KINDS = [...SCHEMAS.keys()];

const SETTINGS_ENTITY_ID = 'settings';

/** Upper bound on pages touched by one {@link ContentRepository.applyLocaleChange} (DoS guard). */
const MAX_LOCALE_BATCH = 5000;
// Per-bundle caps (defense-in-depth alongside the route body limit).
const MAX_BUNDLE = { pages: 2000, templates: 500, datasets: 500, entries: 50_000 } as const;

export function schemaFor(kind: ContentKind): z.ZodTypeAny {
  const schema = SCHEMAS.get(kind);
  if (!schema) throw new NotFoundError(`unknown content kind: ${kind}`);
  return schema;
}

/** Minimal project identity needed to assemble an export bundle. */
export interface ProjectIdentity {
  id: string;
  name: string;
  slug: string;
}

export interface ExportBundle {
  formatVersion: typeof PROJECT_FORMAT_VERSION;
  project: {
    id: string;
    name: string;
    slug: string;
    identity: CorporateIdentity;
    website?: WebsiteSettings;
    settings: ProjectSettings;
  };
  pages: Page[];
  templates: Template[];
  datasets: Dataset[];
  entries: Entry[];
}

export interface ImportBundleOptions {
  /**
   * `website` settings the import must leave AS STORED, whatever the bundle says (absent where nothing is stored).
   * For a setting the caller may not change by a content write, so an import is not a way around that rule —
   * the built-in statistics for a non-staff caller.
   */
  keepStoredWebsite?: readonly (keyof WebsiteSettings)[];
  /**
   * The data feed channels the bundle brings a feed for (an export or a duplicate): their datasets, reserved to a
   * feed, come in with it. Every other `social_*` dataset (a bundle without its feed) stays out.
   */
  dataFeedChannels?: ReadonlySet<string>;
  /**
   * Called once the import has committed. An import announces only its settings (see the end of importBundle), so
   * what must follow every imported page — the index of scheduled element times — is told here.
   */
  onCommitted?: (projectId: string) => void;
}

/**
 * `next` with the `keys` of its `website` taken from `stored`'s (each one dropped where `stored` has none).
 * A `next` with no `website` gets one only when a kept value needs it.
 */
function withStoredWebsite<T extends { website?: WebsiteSettings }>(next: T, stored: unknown, keys: readonly (keyof WebsiteSettings)[]): T {
  const from = ((stored as { website?: unknown } | null | undefined)?.website ?? {}) as Record<string, unknown>;
  const website: Record<string, unknown> = { ...(next.website ?? {}) };
  for (const key of keys) {
    // eslint-disable-next-line security/detect-object-injection -- `key` is a WebsiteSettings field name from the caller's fixed list
    if (from[key] !== undefined) website[key] = from[key];
    // eslint-disable-next-line security/detect-object-injection -- as above
    else delete website[key];
  }
  if (next.website === undefined && Object.keys(website).length === 0) return next;
  return { ...next, website: website as WebsiteSettings };
}

/** A db handle or a transaction handle — both expose the query builder used here. */
type Executor = Database;

/** Optional narrowing shared by every list path. */
/** A page or entry that carries a scheduled moment not yet settled (see {@link ContentRepository.scheduled}). */
export interface ScheduledItem {
  projectId: string;
  kind: 'page' | 'entry';
  /** The dataset of an entry; `''` for a page. */
  scope: string;
  entityId: string;
  status?: 'draft' | 'published';
  publishAt?: string;
  unpublishAt?: string;
  /** The page title, or the entry id: what a list of scheduled moments names. */
  label: string;
}

/**
 * The condition `content_scheduled_idx` is defined by (db/schema.ts), repeated word for word: SQLite uses a partial
 * index only for a query whose WHERE contains its condition, and without it every pass would read the whole table.
 */
const SCHEDULED_CONDITION = sql`(json_extract(${content.data}, '$.publishAt') IS NOT NULL OR json_extract(${content.data}, '$.unpublishAt') IS NOT NULL)`;

export interface ListFilter {
  /** Uniqueness SCOPE — the owning dataset slug for `entry`, `''` for project-global kinds. */
  scope?: string;
  /** Case-insensitive substring search over the entity id and its human-facing fields. */
  q?: string;
}

/** Longest accepted `?q=` — a search term, not a document. Bounds the scan a caller can ask for. */
export const MAX_SEARCH_QUERY = 200;

/**
 * The `?q=` predicate: a case-insensitive substring match over the entity id plus the fields a human
 * would search by. `title`/`name`/`path`/`description` cover pages, datasets, templates, snippets and
 * forms; `values` is the whole stored object of a dataset ENTRY, whose searchable text lives inside it
 * rather than at the top level. Kinds without those fields simply never match on them.
 */
function searchClause(q: string) {
  const needle = `%${escapeLike(q.toLowerCase())}%`;
  const field = (path: string) => sql`lower(coalesce(json_extract(${content.data}, ${path}), '')) LIKE ${needle} ESCAPE '\\'`;
  return sql`(
    lower(${content.entityId}) LIKE ${needle} ESCAPE '\\'
    OR ${field('$.title')}
    OR ${field('$.name')}
    OR ${field('$.path')}
    OR ${field('$.description')}
    OR ${field('$.values')}
  )`;
}

/**
 * Project-scoped content access. Every query filters by `ctx.projectId` (which
 * the caller verified belongs to `ctx.orgId`); writes require owner/admin and
 * validate the payload against the content schema for its kind.
 */
/**
 * Kinds that are NOT publishable site content — credentials, machine config and the notes for agents. Excluded from every
 * "has the site changed?" question. ★ One constant because there are now three call sites
 * (`latestContentUpdate`, `previewContentVersion`, and the delete marker) and they must agree: a kind
 * counted by one and not the others is a signal that fires or misses at random.
 */
const NON_PUBLISHABLE_KINDS: ContentKind[] = ['deploy_target', 'project_smtp', 'project_captcha', 'ai_config', 'agent_notes'];

export class ContentRepository {
  /**
   * @param events optional change bus — when present, successful writes publish a
   *   {@link ContentChange} so live-preview clients can reload. Omitted in unit
   *   tests that don't exercise the stream.
   */
  constructor(
    private readonly db: Database,
    private readonly events?: ProjectEventBus,
    private readonly revisions?: RevisionsRepository,
  ) {}

  /**
   * Snapshot a content write into history — BEST-EFFORT: a failure here is logged-away (swallowed) and
   * never breaks the user's save, mirroring the fire-and-forget change-event emit. Non-revisioned kinds
   * are filtered inside the repo. No-op when no RevisionsRepository is wired (unit tests).
   */
  private async recordRevision(
    ctx: ProjectContext,
    kind: ContentKind,
    entityId: string,
    scope: string,
    data: unknown,
    op: RevisionOp,
    note?: string,
  ): Promise<void> {
    if (!this.revisions) return;
    try {
      await this.revisions.record(ctx, kind, entityId, scope, data, op, note);
    } catch {
      /* best-effort: never fail a save because history couldn't be written */
    }
  }

  /**
   * Normalize a stored row on the way OUT.
   *
   * Reads return `row.data` RAW — the kind's schema (and therefore its `z.preprocess`) runs on WRITE
   * only. So a shape migration wired solely into SettingsSchema would reach a project just once it next
   * SAVED, and every read until then (publish, preview, editor, MCP) would see the old shape. For the
   * flat→scoped reserved-translation rename that is a SILENT regression: `cart_currency_symbol` stops
   * resolving and the cart quietly falls back to the built-in `$`.
   *
   * So settings are normalized here too, at the read boundary. It is cheap (one key scan; the migrator
   * returns the SAME reference when there is nothing to lift) and idempotent, and the next `put` of that
   * project persists the lifted shape — the same converge-on-write pattern `mergeLegacyIdentity` uses.
   */
  private normalizeOnRead(kind: ContentKind, data: unknown): unknown {
    return kind === 'settings' ? mergeLegacyTranslations(data) : data;
  }

  /**
   * Find which project owns a `preview_share` row, by its id alone — ACROSS projects.
   *
   * ★ The one deliberately project-less read in this repo, and the reason is the share URL. A share
   * token is `<shareId>-<mac>` where the MAC binds the PROJECT ID, so historically the URL had to carry
   * that id for the check to be possible. Resolving the owner from the id instead frees the first path
   * segment to be the project SLUG — which is what people want to see and send — and makes the link
   * RENAME-PROOF, because the slug in it is then decoration rather than the lookup key.
   *
   * Safe without a project context precisely because it grants nothing: it returns only an owning
   * project id, and the caller still has to verify the MAC against it (a forged token fails) and that
   * the row exists (a deleted row is the revocation). Scoped to `preview_share` so it can never be
   * repurposed into a cross-tenant read of authored content.
   */
  async findPreviewShareOwner(shareId: string): Promise<{ projectId: string; expiresAt?: number } | null> {
    const [row] = await this.db
      .select({ projectId: content.projectId, data: content.data })
      .from(content)
      .where(and(eq(content.kind, 'preview_share'), eq(content.entityId, shareId)));
    if (!row) return null;
    const expiresAt = (row.data as { expiresAt?: unknown } | null)?.expiresAt;
    return { projectId: row.projectId, ...(typeof expiresAt === 'number' ? { expiresAt } : {}) };
  }

  /**
   * Every page and entry carrying a scheduled moment that has not been settled yet: of one project, or of every
   * live project (the scheduler's pass). Reads only the fields it names, through `content_scheduled_idx`, so the
   * cost follows the number of scheduled items, not the size of the table. A soft-deleted project's items are left
   * out: it is not deployed while it is in the bin, and its moments settle if it is restored.
   */
  async scheduled(projectId?: string): Promise<ScheduledItem[]> {
    const rows = await this.scheduledQuery(projectId);
    return rows.map((r) => ({
      projectId: r.projectId,
      kind: r.kind as 'page' | 'entry',
      scope: r.scope,
      entityId: r.entityId,
      ...(r.status === 'draft' || r.status === 'published' ? { status: r.status } : {}),
      ...(typeof r.publishAt === 'string' ? { publishAt: r.publishAt } : {}),
      ...(typeof r.unpublishAt === 'string' ? { unpublishAt: r.unpublishAt } : {}),
      label: r.kind === 'page' && typeof r.title === 'string' && r.title !== '' ? r.title : r.entityId,
    }));
  }

  /** The query {@link scheduled} runs, unexecuted: a test asks SQLite for its plan, to prove the index is used. */
  scheduledQuery(projectId?: string) {
    const text = (path: string) => sql<string | null>`json_extract(${content.data}, ${path})`;
    return this.db
      .select({
        projectId: content.projectId,
        kind: content.kind,
        scope: content.scope,
        entityId: content.entityId,
        status: text('$.status'),
        publishAt: text('$.publishAt'),
        unpublishAt: text('$.unpublishAt'),
        title: text('$.title'),
      })
      .from(content)
      .innerJoin(projects, eq(projects.id, content.projectId))
      .where(
        and(
          SCHEDULED_CONDITION,
          inArray(content.kind, ['page', 'entry']),
          isNull(content.deletedAt),
          isNull(projects.deletedAt),
          ...(projectId === undefined ? [] : [eq(content.projectId, projectId)]),
        ),
      );
  }

  async list(ctx: ProjectContext, kind: ContentKind, filter: ListFilter = {}): Promise<unknown[]> {
    const rows = await this.db.select().from(content).where(this.listWhere(ctx, kind, filter));
    return rows.map((row) => this.normalizeOnRead(kind, row.data));
  }

  /** {@link list} through `exec` — a transaction reads with it, never the outer client (see db/sqlite.ts). */
  private async listIn(exec: Executor, ctx: ProjectContext, kind: ContentKind, filter: ListFilter = {}): Promise<unknown[]> {
    const rows = await exec.select().from(content).where(this.listWhere(ctx, kind, filter));
    return rows.map((row) => this.normalizeOnRead(kind, row.data));
  }

  /** {@link list}, with each row's entity id — for a kind whose row id carries meaning of its own. */
  async listWithIds(ctx: ProjectContext, kind: ContentKind): Promise<Array<{ id: string; data: unknown }>> {
    const rows = await this.db.select().from(content).where(this.listWhere(ctx, kind, {}));
    return rows.map((row) => ({ id: row.entityId, data: this.normalizeOnRead(kind, row.data) }));
  }

  /**
   * The WHERE every list path shares: the project + kind, minus soft-deleted rows, plus the optional
   * dataset scope and text search.
   *
   * ★ Both filters belong in SQL, not after the fact. The dataset filter used to run in memory on the
   * caller's side, which is why it could not be combined with a page: a slice taken BEFORE the filter
   * yields "the first N rows of ALL datasets that happen to be X", with a total that means nothing —
   * wrong data wearing a plausible shape. Scoping here makes `?dataset=` + `?limit=` simply correct.
   */
  private listWhere(ctx: ProjectContext, kind: ContentKind, filter: ListFilter) {
    return and(
      eq(content.projectId, ctx.projectId),
      eq(content.kind, kind),
      // Exclude soft-deleted rows (currently only media) so every list caller — File Manager, render,
      // exports, fonts — transparently skips items in the Recycle Bin. `deletedAt` is NULL for all other
      // kinds, so this is a no-op for them.
      isNull(content.deletedAt),
      // `scope` is the OWNING DATASET SLUG for entries and '' for every project-global kind, so this is
      // the indexed column the dataset filter was always looking for.
      filter.scope === undefined ? undefined : eq(content.scope, filter.scope),
      filter.q ? searchClause(filter.q) : undefined,
    );
  }

  /**
   * Roughly how many bytes `list(kind)` is about to materialise — WITHOUT materialising it.
   *
   * `list` has no bound, and measured on a 61-page project one call peaked 37MB against a 13MB
   * payload (~2.8x: the rows, the normalised copies and the serialised body are all live at once)
   * while THREE concurrent peaked 206MB. To admit that against a memory budget the cost has to be
   * known BEFORE the rows are read, and `sum(length(data))` answers that from the column itself.
   *
   * An estimate, deliberately: `length()` counts characters rather than bytes, so multi-byte content
   * reads low. The caller multiplies by the measured amplification and the ledger has its own
   * headroom, so erring slightly low here is absorbed rather than fatal.
   */
  async estimateListBytes(ctx: ProjectContext, kind: ContentKind, filter: ListFilter = {}): Promise<number> {
    const rows = await this.db
      .select({ total: sql<number>`coalesce(sum(length(${content.data})), 0)` })
      .from(content)
      // The SAME filter the list will use — a search that returns three rows must not be admitted (or
      // shed) as though it were about to materialise the whole kind.
      .where(this.listWhere(ctx, kind, filter));
    return Number(rows[0]?.total ?? 0);
  }

  /**
   * A PAGE of rows, plus the total, for callers that must not materialise a whole kind at once.
   *
   * `list` selects every row of a kind with no bound, and its callers include the File Manager,
   * render, exports and fonts. Measured against a 61-page project: one list call peaked 37 MB (2.8x
   * the 13 MB payload — the rows, the normalised copies and the serialised body all live at once),
   * and THREE concurrent calls peaked 206 MB, which is worse than linear. On a large project that
   * is an OOM from ordinary editing, with no upload or image work involved.
   *
   * `list` is deliberately left alone: it is the shape every existing caller expects, and silently
   * truncating it would turn a memory bug into a data bug. This is the opt-in escape hatch.
   */
  async listPaged(
    ctx: ProjectContext,
    kind: ContentKind,
    opts: { limit: number; offset?: number } & ListFilter,
  ): Promise<{ items: unknown[]; total: number; limit: number; offset: number }> {
    const where = this.listWhere(ctx, kind, { scope: opts.scope, q: opts.q });
    const limit = Math.max(1, Math.floor(opts.limit));
    const offset = Math.max(0, Math.floor(opts.offset ?? 0));
    // Count first so a caller can page without guessing how far to go. `id` is indexed by the
    // primary key, so this does not read the (potentially large) `data` column.
    const counted = await this.db.select({ n: count() }).from(content).where(where);
    const rows = await this.db
      .select()
      .from(content)
      // A stable order is what makes paging correct: without it SQLite may return rows in a
      // different order between pages and a caller would both miss and repeat rows.
      .orderBy(content.id)
      .limit(limit)
      .offset(offset)
      .where(where);
    return {
      items: rows.map((row) => this.normalizeOnRead(kind, row.data)),
      total: Number(counted[0]?.n ?? 0),
      limit,
      offset,
    };
  }

  /**
   * The newest content `updatedAt` for the project, EXCLUDING the non-published config kinds
   * (deploy_target / project_smtp — credentials, not site content). Null when there is no
   * publishable content yet. Powers the publish "dirty" signal (has the site changed since the last
   * release?). Filters by the indexed `project_id`, then order-by/limit so the column mapper
   * returns a real Date (there is no index on `updated_at` — fine at these row counts).
   *
   * An edit to the instance library counts too, but only for a project that RENDERS the edited snippet
   * or template — see {@link latestLibraryUpdateInUse}.
   */
  async latestContentUpdate(ctx: ProjectContext): Promise<Date | null> {
    const [row] = await this.db
      .select({ updatedAt: content.updatedAt })
      .from(content)
      .where(
        and(
          eq(content.projectId, ctx.projectId),
          notInArray(content.kind, NON_PUBLISHABLE_KINDS),
        ),
      )
      .orderBy(desc(content.updatedAt))
      .limit(1);
    // ★ A MAXIMUM OVER SURVIVING ROWS CANNOT SEE A DELETE. The row is gone, so the maximum stays
    // wherever it was and the site reads clean while still serving the page that was removed —
    // measured on a live instance. `contentDeletedAt` records the removal so it counts as a change.
    const [proj] = await this.db
      .select({ deletedAt: projects.contentDeletedAt })
      .from(projects)
      .where(eq(projects.id, ctx.projectId))
      .limit(1);
    const updated = row?.updatedAt ?? null;
    const removed = proj?.deletedAt ?? null;
    const own = updated === null || (removed !== null && removed.getTime() > updated.getTime()) ? removed : updated;
    // A project with no content of its own has nothing to publish, whatever the library did.
    return own === null ? null : ((await this.latestLibraryUpdateInUse(ctx, own)) ?? own);
  }

  /**
   * The newest edit AFTER `since` to a library snippet or template this project renders, or null.
   *
   * Reading what a project renders takes all its sources, so it happens only when the library holds
   * something newer than the project's own last change, and ONCE for that state: an edit this project does
   * not use stays newer until the project itself changes, and the editor polls this.
   *
   * A library row that was DELETED is not counted: the live site keeps working as it is, and publishing
   * would fail on the missing snippet, so "publish this" would be the wrong thing to ask for.
   */
  private async latestLibraryUpdateInUse(ctx: ProjectContext, since: Date): Promise<Date | null> {
    const inLibrary = and(eq(content.projectId, GLOBAL_SCOPE_ID), inArray(content.kind, ['snippet', 'template']));
    const newer = await this.db
      .select({ kind: content.kind, id: content.entityId, updatedAt: content.updatedAt })
      .from(content)
      .where(and(inLibrary, gt(content.updatedAt, since)))
      .orderBy(desc(content.updatedAt));
    if (newer.length === 0) return null;
    // Deleting a library row changes what a site reaches without leaving a newer row, so the count is in the key.
    const [total] = await this.db.select({ n: count() }).from(content).where(inLibrary);
    const state = `${since.getTime()}:${newer[0]!.updatedAt.getTime()}:${newer.length}:${total?.n ?? 0}`;
    const known = this.libraryUseByProject.get(ctx.projectId);
    if (known?.state === state) return known.latest;
    const latest = newer.find(await this.usedByProject(ctx))?.updatedAt ?? null;
    this.libraryUseByProject.set(ctx.projectId, { state, latest });
    return latest;
  }

  /** The last answer of {@link latestLibraryUpdateInUse} per project, and the state it was given for. */
  private readonly libraryUseByProject = new Map<string, { state: string; latest: Date | null }>();

  /** Whether a library row is one this project renders. Reads all the project's sources. */
  private async usedByProject(ctx: ProjectContext): Promise<(row: { kind: string; id: string }) => boolean> {
    const library: ProjectContext = { ...ctx, projectId: GLOBAL_SCOPE_ID };
    const [pages, templates, snippets, libraryTemplates, librarySnippets, settingsRow] = await Promise.all([
      this.list(ctx, 'page') as Promise<Page[]>,
      this.list(ctx, 'template') as Promise<Template[]>,
      this.list(ctx, 'snippet') as Promise<Snippet[]>,
      this.list(library, 'template') as Promise<Template[]>,
      this.list(library, 'snippet') as Promise<Snippet[]>,
      this.row(this.db, ctx, 'settings', SETTINGS_ENTITY_ID),
    ]);
    const settings = settingsRow?.data as SettingsRow | undefined;
    const used = libraryRowsInUse({
      pages,
      templates,
      snippets,
      ...(settings ? { website: settings.website } : {}),
      defaultLocale: defaultLocaleOf(settings),
      library: { templates: libraryTemplates, snippets: librarySnippets },
    });
    return (row) => (row.kind === 'template' ? used.templates : used.snippets).has(row.id);
  }

  /**
   * Mark that publishable content was deleted, so {@link latestContentUpdate} can see it.
   *
   * Silent for the non-publishable kinds: removing a deploy target or an SMTP credential changes
   * nothing a visitor could see, and marking the site dirty for it would be a lie the author cannot
   * clear except by publishing.
   */
  private async markContentDeleted(exec: Executor, ctx: ProjectContext, kinds: readonly ContentKind[]): Promise<void> {
    if (!kinds.some((k) => !NON_PUBLISHABLE_KINDS.includes(k))) return;
    await exec.update(projects).set({ contentDeletedAt: new Date() }).where(eq(projects.id, ctx.projectId));
  }

  /**
   * A version string for the project's publishable content — what the DRAFT PREVIEW rebuilds on.
   *
   * ★ It counts the rows as well as timestamping them, because `MAX(updated_at)` alone cannot see a
   * DELETE. Content rows are removed outright, so deleting a page leaves the maximum wherever it was
   * (usually on some other, newer row) — the version never moves, no rebuild is triggered, and the
   * deleted page keeps SERVING in the preview until an unrelated edit happens to bump the clock.
   * Measured on a live instance before this existed: a page deleted a minute earlier still returned
   * 200 with its old content.
   *
   * A media asset in the Recycle Bin is not counted: binning sets only `deletedAt`, so counting the row would
   * leave the version where it was and the preview would keep showing the file.
   *
   * The instance-wide snippets and templates count too, because every project's pages can include them: an
   * admin's edit to one changes what this project's preview renders.
   *
   * One aggregate query, on the indexed `project_id`. Separate from {@link latestContentUpdate},
   * which answers a different question (has anything changed since the last release?) for the
   * publish "dirty" signal.
   */
  async previewContentVersion(ctx: ProjectContext): Promise<string> {
    const [row] = await this.db
      .select({
        latest: sql<number | null>`max(${content.updatedAt})`,
        rows: sql<number>`count(*)`,
        own: sql<number>`coalesce(sum(${content.projectId} = ${ctx.projectId}), 0)`,
      })
      .from(content)
      .where(
        and(
          isNull(content.deletedAt),
          or(
            and(eq(content.projectId, ctx.projectId), notInArray(content.kind, NON_PUBLISHABLE_KINDS)),
            and(eq(content.projectId, GLOBAL_SCOPE_ID), inArray(content.kind, ['snippet', 'template'])),
          ),
        ),
      );
    if (Number(row?.own ?? 0) === 0) return 'empty';
    return `${Number(row?.latest ?? 0)}:${Number(row?.rows ?? 0)}`;
  }

  /**
   * Fetch one entity's data. `scope` narrows the (kind, entityId) key: pass the OWNING DATASET SLUG for
   * an `entry` (its id is only unique within its dataset); leave it `''` for every project-global kind.
   */
  async get(ctx: ProjectContext, kind: ContentKind, entityId: string, scope = ''): Promise<unknown> {
    const row = await this.row(this.db, ctx, kind, entityId, scope);
    if (!row) throw new NotFoundError(`${kind} not found`);
    return this.normalizeOnRead(kind, row.data);
  }

  /**
   * Same as {@link get}, plus the entity's current VERSION — the token a caller sends back as
   * `If-Match` on the next write so a stale buffer cannot silently overwrite someone else's work.
   *
   * ★ Content writes are last-write-wins by default, and both the editor and the MCP tools do FULL
   * REPLACES. So an operator with the editor open while an agent edits the same project saves their
   * pre-agent buffer over the agent's work, with no error and no diff — the loss is silent and the
   * only recovery is the revision history. Handing the reader a version is what makes the write side
   * able to refuse. See {@link put}'s `expectedVersion`.
   *
   * The version is a hash of the STORED row (not `updatedAt`): two writes inside the same millisecond
   * would share a timestamp, and an idempotent re-write of identical content correctly keeps the same
   * version rather than inventing a conflict.
   */
  async getWithVersion(
    ctx: ProjectContext,
    kind: ContentKind,
    entityId: string,
    scope = '',
  ): Promise<{ item: unknown; version: string }> {
    const row = await this.row(this.db, ctx, kind, entityId, scope);
    if (!row) throw new NotFoundError(`${kind} not found`);
    return { item: this.normalizeOnRead(kind, row.data), version: contentVersion(row.data) };
  }

  /** The current version of one entity, or `null` when it does not exist. */
  async versionOf(ctx: ProjectContext, kind: ContentKind, entityId: string, scope = ''): Promise<string | null> {
    const row = await this.row(this.db, ctx, kind, entityId, scope);
    return row ? contentVersion(row.data) : null;
  }

  /**
   * Validates `raw` against the kind's schema, then upserts. Returns the parsed value. Any user with
   * project access (owner or member) may write any content kind — the source⇄content distinction is
   * a UI default (toggle), not a write restriction. Project administration (delete project, manage
   * team) is gated separately at the route layer.
   */
  async put(
    ctx: ProjectContext,
    kind: ContentKind,
    entityId: string,
    raw: unknown,
    opts?: {
      /**
       * Tag the revision as a `restore`. A plain write leaves it out: whether that write CREATED the
       * entity or UPDATED it is decided here from the stored row, never by the caller.
       */
      op?: 'put' | 'restore';
      note?: string;
      /**
       * This write is a `?merge=1` PATCH of the stored entity, not a full replace. It changes what an
       * ABSENT `parent` means: the fragment was already deep-merged over the stored page, so the field
       * can only be missing because the caller CLEARED it (`parent: null`) — the documented way to
       * un-nest. A full replace omits it for the opposite reason (it just wasn't sent).
       */
      merged?: boolean;
      /**
       * OPTIMISTIC CONCURRENCY. The version the caller based this write on (from
       * {@link ContentRepository.getWithVersion} / the `If-Match` header). When present, the write is
       * refused with {@link VersionConflictError} if the stored entity has moved since — which is the
       * only thing that actually stops a stale editor buffer or an agent's full replace from silently
       * discarding the other one's work.
       *
       * ABSENT means "no check", deliberately: every internal caller (seeding, imports, revision
       * restore, locale backfill) writes without a base version, and making the check mandatory would
       * break them all. It is therefore opt-IN per caller, enforced HERE so any channel that sends a
       * token is covered by the same code.
       *
       * Sending it today: the EDITOR, on every content save (the reported clobber — an operator's stale
       * buffer landing on top of an agent's work). NOT yet the MCP write tools: threading a token
       * through `put_content` / `put_page` / `patch_page` means an extra tool argument and passing
       * `If-Match` down the client's 401-refresh retry path, so an AGENT can still overwrite an
       * operator edit made moments earlier. That direction is the follow-up; the mechanism it needs is
       * already here.
       */
      expectedVersion?: string;
      /**
       * The write is the social feeds' own: only it may create or change a feed's dataset (see
       * `SOCIAL_CHANNEL_DATASETS`). Every route leaves it out.
       */
      system?: boolean;
    },
  ): Promise<unknown> {
    const parsed = schemaFor(kind).parse(raw);
    if (kind === 'dataset' && !opts?.system && (isSocialFeedDataset(entityId) || isSocialFeedDataset((parsed as { slug?: string }).slug))) {
      throw new ForbiddenError(SOCIAL_DATASET_MANAGED);
    }
    /** The revision note — a restore may extend it with what it had to leave out. */
    let note = opts?.note;
    /** An entry restore, with only the languages the site still has. */
    let restoredEntry: Entry | undefined;
    // Rich (data-sw-html) content now lives in the single page.data store and is sanitized at RENDER
    // (the html sink always runs sanitizeRichHtml). page.data is generic JSON whose HTML leaves aren't
    // known at this boundary, so there is no at-rest HTML pass here — the render sink is authoritative.
    const key = this.entityKey(kind, entityId, parsed);
    // Dataset SLUGS must stay unique, but datasets are keyed by entity ID and `renameDataset` changes only
    // the slug — so after a rename, a put addressed by the NEW slug would silently INSERT a second dataset
    // carrying the same slug (loops then resolve ambiguously). Mirror renameDataset's collision check and
    // point the caller at the real entity id instead.
    if (kind === 'dataset') {
      const slug = (parsed as { slug?: string }).slug;
      const dup = slug ? ((await this.list(ctx, 'dataset')) as Array<{ id: string; slug?: string }>).find((d) => d.id !== key && d.slug === slug) : undefined;
      if (dup) throw new ConflictError(`a dataset with slug "${slug}" already exists (entity id "${dup.id}") — write it via that id (rename_dataset keeps the original id)`);
    }
    // An ENTRY must belong to an EXISTING dataset — writing one against an unknown slug creates an
    // ORPHAN no loop or editor can ever reach (dataset deletes cascade their entries, and the export
    // skips strays, so this closes the last way orphans were minted: an entry put racing/preceding
    // its dataset, or carrying a stale slug after rename_dataset).
    if (kind === 'entry') {
      const slug = (parsed as { dataset?: string }).dataset;
      const known = slug ? ((await this.list(ctx, 'dataset')) as Array<{ slug?: string }>).some((d) => d.slug === slug) : false;
      if (!known) throw new ConflictError(`entry "${key}" references unknown dataset "${slug ?? ''}" — create the dataset first (after rename_dataset, entries must carry the NEW slug)`);
      // A RESTORE brings back a snapshot as it was — possibly with a language removed since. Refusing it
      // would make History unable to restore the very version it kept; it comes back without that one.
      if (opts?.op === 'restore') {
        const kept = keepEntryLanguages(parsed as Entry, (await this.siteLanguages(ctx)).others);
        restoredEntry = kept.entry;
        if (kept.dropped.length > 0) note = `${note ?? 'Restored'} — without ${kept.dropped.join(', ')}, no longer a language of the site`;
      } else {
        await this.assertEntryLanguages(ctx, key, parsed as Entry);
      }
    }
    // A TRANSLATION (a page's per-locale title) must target an EXISTING page, and a page must use an
    // EXISTING project template — the same rule as an entry and its dataset. Either written against a
    // missing target is a row the integrity check can only report afterwards (`orphan_translation`,
    // `missing_page_template`, which fails the whole publish). A `global:` template resolves against the
    // instance library, which a project write does not own, so it is not checked here.
    //
    // Only a write that INTRODUCES the reference (a new row, or a changed target) is refused. A row that
    // already points at nothing — legacy data the integrity check reports — must stay editable and
    // movable, or the very repairs that fix its other problems (re-parenting) would be refused too.
    if (kind === 'translation') {
      const pageId = (parsed as { pageId?: string }).pageId;
      const stored = (await this.row(this.db, ctx, 'translation', key))?.data as { pageId?: string } | undefined;
      if (stored?.pageId !== pageId && (!pageId || !(await this.row(this.db, ctx, 'page', pageId)))) {
        throw new ConflictError(`translation "${key}" targets unknown page "${pageId ?? ''}" — create the page first`);
      }
    }
    if (kind === 'page') {
      const template = (parsed as Page).template;
      if (template && !isGlobalTemplate(template)) {
        const stored = (await this.row(this.db, ctx, 'page', key))?.data as { template?: string } | undefined;
        if (stored?.template !== template && !(await this.row(this.db, ctx, 'template', template))) {
          throw new ConflictError(`page "${key}" references unknown template "${template}" — create the template first`);
        }
      }
    }
    // THE PAGE-TREE INVARIANT (see `withResolvedParent`): a page always hangs off a home. Applied here
    // rather than at the route because the MCP tools, the editor and a bundle import do not share one.
    // An entry's translations keep only what DIFFERS from its main language; the rest follows `values`.
    const value =
      kind === 'page'
        ? await this.withPageParent(ctx, parsed as Page, opts?.merged === true)
        : kind === 'entry'
          ? normalizeEntryTranslations(restoredEntry ?? (parsed as Entry))
          : parsed;
    // The dataset-scope is derived from the parsed body (entry.dataset), so PUT needs no dataset param.
    const scope = this.scopeForData(kind, value);
    // OPTIMISTIC CONCURRENCY — checked here, at the single write chokepoint, so it covers EVERY channel
    // (editor, MCP agent, CLI, webchat) rather than one route.
    //
    // ★ The compare and the write MUST be ATOMIC. As two bare awaits they are a check-then-act race:
    // two writers both read version V0, both pass the check, and the second silently overwrites the
    // first — the exact lost update this feature exists to prevent.
    //
    // Not a DB transaction: when this was written, a second concurrent `BEGIN IMMEDIATE` failed
    // outright with SQLITE_BUSY (measured — the losers got an opaque 500 instead of a 409). Write
    // transactions queue now (db/sqlite.ts), but this predates that: every write to ONE entity is
    // serialized in-process, which makes the read-compare-write indivisible without holding the
    // instance's one writer, and lets a genuine loser fall out as a clean VersionConflictError. Same single-container boundary the event bus already declares; a
    // multi-instance deployment would need the check pushed into SQL (a conditional UPDATE).
    // `content-version-race.test.ts` races real concurrent writes and is the evidence for this.
    // What gets STORED is not always what was passed in — an `imagemap` is sanitized at rest inside
    // writeRow. Everything downstream (the revision, the emitted version, the echoed entity and its
    // etag) must describe the persisted bytes: hashing the pre-sanitize value hands the client a
    // version the store never had, so its very next If-Match save 409s against itself.
    const persisted = await this.withEntityLock(`${ctx.projectId}:${kind}:${scope}:${key}`, async () => {
      if (opts?.expectedVersion !== undefined) {
        const existing = await this.row(this.db, ctx, kind, key, scope);
        const current = existing ? contentVersion(existing.data) : null;
        if (current !== opts.expectedVersion) {
          throw new VersionConflictError(kind, key, opts.expectedVersion as string, current);
        }
      }
      const { data, created } = await this.writeRowReporting(this.db, ctx, kind, key, value);
      // A restore tags its revision `restore` (+ a note). Otherwise the write itself says what happened:
      // ★ `create` when there was NO stored row (a new entity, or one re-made after a delete), else `put`.
      // Decided HERE, inside the write, rather than guessed later from "the entity's oldest revision" —
      // history is pruned per entity and swept by age, so the oldest SURVIVING row is very often an edit.
      const op: RevisionOp = opts?.op === 'restore' ? 'restore' : created ? 'create' : 'put';
      // ★ Recorded INSIDE the lock, like `stripEntryLanguage` does, so an entity's revisions are written
      // in the order its writes were. Outside it, a save right behind a create could record FIRST: its
      // `put` found no row to coalesce into, and the `create` then landed on top of it, newer than the
      // update and holding the older snapshot. The cost is one revision insert (+ prune) of extra lock
      // time, which only delays the next write to this same entity; `recordRevision` never throws, so it
      // cannot leave the lock held or fail the save.
      await this.recordRevision(ctx, kind, key, scope, data, op, note);
      return data;
    });
    this.events?.emit(ctx.projectId, { kind, entityId: key, op: 'put', actor: ctx.actor, scope, version: contentVersion(persisted) });
    return persisted;
  }

  /**
   * A single page write, with the tree invariant applied.
   *
   * ORDER MATTERS, and it depends on HOW the page was written.
   *
   * A FULL REPLACE omits every field the caller didn't send, so its own stored parent wins: recomputing
   * from scratch would yank `/services/web-design` up to `/web-design` — a live URL change on somebody's
   * site, from a routine metadata write. Only a page that has never had a parent gets the computed
   * default.
   *
   * A MERGE (`patch_page`) is the opposite. The fragment has already been merged over the stored page,
   * so an absent `parent` means the caller sent `parent: null` to CLEAR it. Carrying the stored value
   * there would make the documented un-nest a silent no-op. Under the invariant "un-nest" cannot mean
   * "no parent at all", so it resolves to the page's home — the tree's root for that language — which
   * is exactly where an un-nested page belongs.
   *
   * A parent naming a page that does not exist is LEFT ALONE either way (`repairDangling` stays off): a
   * caller may legitimately create a child before its parent, and the whole-project passes (import,
   * backfill) fix what is genuinely dangling.
   *
   * Costs at most two reads, and only on the path that needs them — a write that already carries a
   * parent, and every non-page kind, pays nothing.
   */
  private async withPageParent(ctx: ProjectContext, page: Page, merged: boolean): Promise<Page> {
    if (page.parent !== undefined) return page;
    // The ROOT HOME is parentless by definition, and it is the most-edited page on any site. Recognising
    // it from the payload alone keeps the busiest write on this path free of the project-wide read below.
    // (`locale` absent IS the default locale, so this needs no settings lookup; a locale-tagged page at
    // the empty slug is rare enough to fall through to the full resolution.)
    if (page.path === '' && page.locale === undefined && !isLinkPage(page)) return page;
    if (!merged) {
      const prior = (await this.row(this.db, ctx, 'page', page.id, '')) ?? null;
      const priorParent = prior ? (prior.data as { parent?: unknown }).parent : undefined;
      if (typeof priorParent === 'string' && priorParent !== '') return { ...page, parent: priorParent };
    }
    // A DEFAULT-LOCALE page (no `locale`) only needs the root home, and the seeded home is keyed `home`
    // — one indexed row read instead of listing every page in the project. Verified before it is used,
    // so an imported project whose home carries a different id still falls through to the full pass.
    if (page.locale === undefined) {
      const homeRow = await this.row(this.db, ctx, 'page', 'home', '');
      const home = homeRow?.data as Page | undefined;
      if (home && home.path === '' && home.locale === undefined && !isLinkPage(home) && home.id !== page.id) {
        return { ...page, parent: home.id };
      }
    }
    const [pages, defaultLocale] = await Promise.all([
      this.list(ctx, 'page') as Promise<Page[]>,
      this.defaultLocaleOf(ctx),
    ]);
    // `page` may be new (absent from the list) — resolve against the list PLUS itself.
    const known = pages.some((p) => p.id === page.id) ? pages : [...pages, page];
    return withResolvedParent(page, known, defaultLocale);
  }

  /** The project's default locale, falling back to `en` when settings are absent or unreadable. */
  /**
   * An entry's translations must be for a language the site HAS, and never for its main language (that
   * is `values`). Only a language this write INTRODUCES is checked: one already stored on the row stays
   * writable, so an entry is never locked against edits by data the check would now refuse.
   */
  private async assertEntryLanguages(ctx: ProjectContext, key: string, entry: Entry): Promise<void> {
    const locales = Object.keys(entry.translations ?? {});
    if (locales.length === 0) return;
    const stored = (await this.row(this.db, ctx, 'entry', key, entry.dataset))?.data as Entry | undefined;
    const introduced = locales.filter((l) => !Object.hasOwn(stored?.translations ?? {}, l));
    if (introduced.length === 0) return;
    const { main, others } = await this.siteLanguages(ctx);
    const bad = introduced.find((l) => !others.includes(l));
    if (bad === undefined) return;
    if (bad === main) {
      throw new ConflictError(`entry "${key}": "${bad}" is the site's main language — its text is the entry's \`values\`, not a translation`);
    }
    throw new ConflictError(
      `entry "${key}": the site has no "${bad}" language — add it first (add_language)` +
        (others.length > 0 ? `; its other languages are ${others.join(', ')}` : '; the site has only its main language'),
    );
  }

  /** The project's language settings — one language (`en`) when it has none stored yet. */
  private async siteSettingsOf(ctx: ProjectContext): Promise<{ defaultLocale: string; locales: string[] }> {
    const settings = (await this.get(ctx, 'settings', SETTINGS_ENTITY_ID).catch(() => undefined)) as Settings | undefined;
    return settings?.settings ?? { defaultLocale: 'en', locales: ['en'] };
  }

  /** The site's MAIN language and its OTHERS — the only languages an entry may carry a version in. */
  private async siteLanguages(ctx: ProjectContext): Promise<{ main: string; others: string[] }> {
    const { defaultLocale: main, locales } = await this.siteSettingsOf(ctx);
    return { main, others: locales.filter((l) => l !== main) };
  }

  private async defaultLocaleOf(ctx: ProjectContext): Promise<string> {
    try {
      const settings = (await this.get(ctx, 'settings', 'settings')) as Settings;
      return settings.settings.defaultLocale;
    } catch {
      return 'en';
    }
  }

  /**
   * APPEND-ONLY, RACE-SAFE backfill of a widget dataset's field schema. Adds any `manifestFields` the
   * stored `dataset` lacks (matched by `name`) — never removes, reorders, or overwrites an existing
   * field, never touches entries, and preserves every other dataset property (name, slug, …). The
   * read-modify-write runs in ONE transaction, so a concurrent dataset edit cannot be lost to a stale
   * snapshot (SQLite serializes the transaction). No-op — returns false, no write — when the dataset is
   * absent or already has every manifest field. Used by widget provisioning to backfill a field added
   * to a widget after a project already provisioned its dataset (e.g. the hero widget's `height`).
   */
  async reconcileDatasetFields(
    ctx: ProjectContext,
    slug: string,
    manifestFields: ReadonlyArray<{ name: string }>,
  ): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      const exec = tx as unknown as Executor; // tx exposes the same query builder
      const existing = await this.row(exec, ctx, 'dataset', slug, '');
      if (!existing) return false;
      const data = existing.data as { fields?: Array<{ name?: string }> } & Record<string, unknown>;
      const have = new Set((data.fields ?? []).map((f) => f?.name));
      const missing = manifestFields.filter((f) => !have.has(f.name));
      if (!missing.length) return false;
      await this.writeRow(exec, ctx, 'dataset', slug, { ...data, fields: [...(data.fields ?? []), ...missing] });
      return true;
    });
  }

  /**
   * Delete one entity. `scope` narrows the (kind, entityId) key — pass the OWNING DATASET SLUG for an
   * `entry` (so the right dataset's row is removed), `''` for project-global kinds.
   */
  async remove(ctx: ProjectContext, kind: ContentKind, entityId: string, scope = '', opts?: { system?: boolean }): Promise<void> {
    if (kind === 'dataset' && !opts?.system && isSocialFeedDataset(entityId)) throw new ForbiddenError(SOCIAL_DATASET_MANAGED);
    if (kind === 'settings') {
      throw new ForbiddenError('the settings singleton cannot be deleted');
    }
    // Live holds and requests name its offerings; an empty set-up is how booking is switched off.
    if (kind === 'booking') {
      throw new ForbiddenError('the booking set-up cannot be deleted; save an empty one (no resources, no offerings) to switch booking off');
    }
    // A page takes what depends on it along (or refuses) — see removePage.
    if (kind === 'page') return this.removePage(ctx, entityId);
    const row = await this.row(this.db, ctx, kind, entityId, scope);
    if (!row) throw new NotFoundError(`${kind} not found`);
    if (kind === 'dataset' && !opts?.system && isSocialFeedDataset((row.data as { slug?: string }).slug)) throw new ForbiddenError(SOCIAL_DATASET_MANAGED);
    if (kind === 'template') await this.assertTemplateUnused(ctx, entityId);
    // Deleting a DATASET removes its entries with it — an entry is unreachable without its dataset
    // (no loop resolves it, no editor lists it), and leaving it behind creates ORPHANS that used to
    // make the project un-importable (export shipped them; import's validateProject rejected the
    // bundle). Tombstone each entry first (same abort-on-history-failure rule as the dataset itself)
    // so a deleted dataset's rows stay individually restorable from the History rail.
    const cascade: Array<{ id: string; scope: string; data: unknown }> = [];
    if (kind === 'dataset') {
      const slug = (row.data as { slug?: string }).slug;
      if (slug) {
        const rows = await this.db
          .select()
          .from(content)
          .where(and(eq(content.projectId, ctx.projectId), eq(content.kind, 'entry'), eq(content.scope, slug)));
        for (const entry of rows) cascade.push({ id: entry.entityId, scope: slug, data: entry.data });
      }
    }
    // Tombstone BEFORE the delete, and NOT best-effort (unlike `put` history): a lost put-revision is
    // harmless because the entity still exists, but a lost delete-tombstone would make the entity
    // unrecoverable. So if history can't be written we abort the delete rather than destroy data.
    // (No-op for non-revisioned kinds — record() filters them.)
    for (const entry of cascade) {
      await this.revisions?.record(ctx, 'entry', entry.id, entry.scope, entry.data, 'delete');
    }
    await this.revisions?.record(ctx, kind, entityId, scope, row.data, 'delete');
    const cascadeSlug = kind === 'dataset' ? (row.data as { slug?: string }).slug : undefined;
    await this.db.transaction(async (tx) => {
      // Delete cascaded entries BY SCOPE inside the transaction (not by the pre-captured row ids):
      // an entry written between the tombstone scan and this transaction still dies WITH its dataset,
      // so a delete can never leave an orphan behind. Such a racing entry misses its individual
      // tombstone (only the pre-scanned rows got one) — an accepted, tiny history gap in exchange
      // for the hard no-orphans invariant.
      if (cascadeSlug) {
        await tx
          .delete(content)
          .where(and(eq(content.projectId, ctx.projectId), eq(content.kind, 'entry'), eq(content.scope, cascadeSlug)));
      }
      await tx.delete(content).where(and(eq(content.id, row.id), eq(content.projectId, ctx.projectId)));
      await this.markContentDeleted(tx as unknown as Executor, ctx, [kind]);
    });
    this.events?.emit(ctx.projectId, { kind, entityId, op: 'delete', actor: ctx.actor, scope });
  }

  /**
   * Delete ONE page together with what cannot outlive it, or refuse:
   *  - REFUSED for the root home (every page hangs under it) and a language's home (removed with its
   *    language), and when moving the children up would put two pages on one address — publish
   *    refuses a duplicate route, so the delete would only trade one broken state for another;
   *  - its CHILDREN move up to the nearest ancestor that stays (they used to keep pointing at the
   *    deleted page: `missing_page_parent`);
   *  - its language VARIANTS that follow its code go with it, and the ones with their own code are
   *    detached — what the editor's "delete across languages" did, now true of every delete path (an
   *    API or MCP delete used to leave the followers rendering empty);
   *  - its per-locale TITLES (`translation` rows) are deleted (they used to stay: `orphan_translation`).
   * Everything removed is tombstoned first, so it is restorable from History.
   */
  private async removePage(ctx: ProjectContext, entityId: string): Promise<void> {
    const pages = (await this.list(ctx, 'page')) as Page[];
    const page = pages.find((p) => p.id === entityId);
    if (!page) throw new NotFoundError('page not found');
    const defaultLocale = await this.defaultLocaleOf(ctx);
    const refusal = pageRemovalRefusal(page, pages, defaultLocale);
    if (refusal) throw new ConflictError(refusal);
    await this.commitPageRemoval(ctx, planPageRemoval(pages, [entityId], defaultLocale, { cascadeVariants: true }), {}, pages);
  }

  /**
   * Delete MANY pages under ONE plan — the bulk route and the integrity repair. One read of the project
   * instead of one per page, and the right result when a parent and its child go in the same call (the
   * child is deleted, never first moved up). Each id is judged on its own — unknown → not found, the
   * home or a language home with pages under it → refused — and the rest go together. A move that would
   * put two pages on one address refuses all of them: nothing is deleted.
   */
  async removePages(ctx: ProjectContext, ids: readonly string[]): Promise<{ deleted: string[]; failed: Array<{ id: string; error: string }> }> {
    const pages = (await this.list(ctx, 'page')) as Page[];
    const byId = new Map(pages.map((p) => [p.id, p]));
    const defaultLocale = await this.defaultLocaleOf(ctx);
    const failed: Array<{ id: string; error: string }> = [];
    const go: string[] = [];
    for (const id of new Set(ids)) {
      const page = byId.get(id);
      const refusal = page ? pageRemovalRefusal(page, pages, defaultLocale) : 'page not found';
      if (refusal) failed.push({ id, error: refusal });
      else go.push(id);
    }
    if (go.length === 0) return { deleted: [], failed };
    const plan = planPageRemoval(pages, go, defaultLocale, { cascadeVariants: true });
    if (plan.clashes.length > 0) {
      const error = clashMessage(plan.clashes);
      return { deleted: [], failed: [...failed, ...go.map((id) => ({ id, error }))] };
    }
    await this.commitPageRemoval(ctx, plan, {}, pages);
    return { deleted: go, failed };
  }

  /**
   * Apply a {@link planPageRemoval} plan (plus any other page/settings writes the caller batches with
   * it) in ONE transaction. Shared by {@link removePage} and {@link applyLocaleChange}, so deleting a
   * page, deleting it across languages and removing a whole language all leave the same tree behind.
   * `removedLocale` also deletes that language's per-locale titles — they are keyed by the MAIN page,
   * which stays, so the page rule alone would never reach them.
   */
  private async commitPageRemoval(
    ctx: ProjectContext,
    plan: PageRemovalPlan,
    extra: { putPages?: readonly Page[]; settings?: unknown; removedLocale?: string },
    /** The pages the plan was computed from — what a moved page must still be when it is rewritten. */
    planned: readonly Page[],
  ): Promise<void> {
    if (plan.clashes.length > 0) throw new ConflictError(clashMessage(plan.clashes));
    // The moved and detached pages are rewritten WHOLE from the snapshot the plan was built on. Without a
    // check, an edit saved to one of them in the meantime would be silently overwritten (and a page deleted
    // meanwhile brought back). Compared before anything is written, and again inside the transaction.
    const callerWrites = new Set((extra.putPages ?? []).map((p) => p.id));
    const plannedById = new Map(planned.map((p) => [p.id, p]));
    const rewritten = [...plan.detached, ...plan.reparented].filter((p) => !callerWrites.has(p.id)).map((p) => p.id);
    const assertUnchanged = async (exec: Executor) => {
      for (const id of new Set(rewritten)) {
        const row = await this.row(exec, ctx, 'page', id);
        const before = plannedById.get(id);
        if (!row || !before || contentVersion(row.data) !== contentVersion(before)) {
          throw new ConflictError(`page "${id}" changed while it was being moved — try the delete again`);
        }
      }
    };
    await assertUnchanged(this.db as unknown as Executor);
    const removedIds = new Set(plan.removed.map((p) => p.id));
    const titles =
      removedIds.size > 0 || extra.removedLocale !== undefined
        ? ((await this.list(ctx, 'translation')) as PageTranslation[]).filter(
            (t) => removedIds.has(t.pageId) || (extra.removedLocale !== undefined && t.locale === extra.removedLocale),
          )
        : [];
    // Tombstone BEFORE the delete, and NOT best-effort — the same rule as `remove`: a lost tombstone
    // makes a deleted page unrecoverable, so a history failure aborts the delete.
    for (const p of plan.removed) await this.revisions?.record(ctx, 'page', p.id, '', p, 'delete');
    for (const t of titles) await this.revisions?.record(ctx, 'translation', t.id, '', t, 'delete');

    // One write per page, the most complete version winning: the caller's, then detached, then moved.
    const writes = new Map<string, Page>();
    for (const p of [...(extra.putPages ?? []), ...plan.detached, ...plan.reparented]) writes.set(p.id, p);
    const deleted: string[] = [];
    await this.db.transaction(async (tx) => {
      const exec = tx as unknown as Executor;
      await assertUnchanged(exec);
      if (extra.settings !== undefined) await this.writeRow(exec, ctx, 'settings', SETTINGS_ENTITY_ID, extra.settings);
      for (const page of writes.values()) await this.writeRow(exec, ctx, 'page', page.id, page);
      for (const id of removedIds) {
        const gone = await exec
          .delete(content)
          .where(and(eq(content.projectId, ctx.projectId), eq(content.kind, 'page'), eq(content.entityId, id), eq(content.scope, '')))
          .returning({ id: content.id });
        if (gone.length > 0) deleted.push(id);
      }
      for (const t of titles) {
        await exec
          .delete(content)
          .where(and(eq(content.projectId, ctx.projectId), eq(content.kind, 'translation'), eq(content.entityId, t.id), eq(content.scope, '')));
      }
      const kinds: ContentKind[] = [...(deleted.length > 0 ? (['page'] as const) : []), ...(titles.length > 0 ? (['translation'] as const) : [])];
      if (kinds.length > 0) await this.markContentDeleted(exec, ctx, kinds);
    });
    // History for the pages that MOVED, so the History rail explains why their parent changed. Best-effort,
    // like every put revision: the move itself is already committed.
    const reparentedIds = new Set(plan.reparented.map((p) => p.id));
    for (const p of plan.reparented) {
      await this.revisions?.record(ctx, 'page', p.id, '', p, 'put', 'Moved up: its parent page was deleted').catch(() => undefined);
    }
    for (const p of plan.detached.filter((d) => !reparentedIds.has(d.id))) {
      await this.revisions?.record(ctx, 'page', p.id, '', p, 'put', 'Detached: its main-language page was deleted').catch(() => undefined);
    }

    if (extra.settings !== undefined) {
      this.events?.emit(ctx.projectId, { kind: 'settings', entityId: SETTINGS_ENTITY_ID, op: 'put', actor: ctx.actor });
    }
    for (const id of writes.keys()) this.events?.emit(ctx.projectId, { kind: 'page', entityId: id, op: 'put', actor: ctx.actor });
    for (const id of deleted) this.events?.emit(ctx.projectId, { kind: 'page', entityId: id, op: 'delete', actor: ctx.actor, scope: '' });
    for (const t of titles) this.events?.emit(ctx.projectId, { kind: 'translation', entityId: t.id, op: 'delete', actor: ctx.actor, scope: '' });
    if (extra.removedLocale !== undefined) await this.stripEntryLanguage(ctx, extra.removedLocale);
  }

  /**
   * A language left the site: take its version out of every dataset entry (the entry stays).
   *
   * AFTER the settings commit, one entry at a time, each re-read under that entry's write lock and
   * changed only in `translations`. Rewriting rows from a list taken before the commit would revert an
   * edit saved in between — the lost update every other read-modify-write here is guarded against —
   * and listing only after the commit also catches a row given this language just before it: a write
   * now can no longer introduce it (`assertEntryLanguages`). History records the version first, so it
   * can be brought back once the language is added again.
   */
  private async stripEntryLanguage(ctx: ProjectContext, locale: string): Promise<void> {
    const carrying = ((await this.list(ctx, 'entry')) as Entry[]).filter((e) => Object.hasOwn(e.translations ?? {}, locale));
    for (const { id, dataset } of carrying) {
      await this.withEntityLock(`${ctx.projectId}:entry:${dataset}:${id}`, async () => {
        const current = (await this.row(this.db, ctx, 'entry', id, dataset))?.data as Entry | undefined;
        if (!current || !Object.hasOwn(current.translations ?? {}, locale)) return;
        // Not best-effort: without this snapshot the removed version could not be restored.
        await this.revisions?.record(ctx, 'entry', id, dataset, current, 'put', 'Before its language was removed');
        const persisted = await this.writeRow(this.db, ctx, 'entry', id, withoutEntryTranslation(current, locale));
        await this.recordRevision(ctx, 'entry', id, dataset, persisted, 'put', `Its ${locale} version was removed with the language`);
        this.events?.emit(ctx.projectId, { kind: 'entry', entityId: id, op: 'put', actor: ctx.actor, scope: dataset, version: contentVersion(persisted) });
      });
    }
  }

  /**
   * Refuse to delete a template a page still uses — the page would fail to render, and so would the
   * whole publish (`missing_page_template`). A GLOBAL-library template is referenced as `global:<id>`
   * from pages in ANY project (deleted ones included: a restore would bring them back broken).
   */
  private async assertTemplateUnused(ctx: ProjectContext, id: string): Promise<void> {
    const global = ctx.projectId === GLOBAL_SCOPE_ID;
    const ref = global ? `${GLOBAL_TEMPLATE_PREFIX}${id}` : id;
    const users = await this.db
      .select({ pageId: content.entityId, slug: projects.slug })
      .from(content)
      .innerJoin(projects, eq(projects.id, content.projectId))
      .where(
        and(
          global ? undefined : eq(content.projectId, ctx.projectId),
          eq(content.kind, 'page'),
          sql`json_extract(${content.data}, '$.template') = ${ref}`,
        ),
      )
      .limit(6);
    if (users.length === 0) return;
    const names = users.slice(0, 5).map((u) => (global ? `${u.slug}/${u.pageId}` : u.pageId));
    throw new ConflictError(
      `template "${id}" is used by ${users.length > 5 ? 'more than 5 pages' : `${users.length} page${users.length === 1 ? '' : 's'}`} (${names.join(', ')}${users.length > 5 ? ', …' : ''}) — point them at another template first`,
    );
  }

  /**
   * SOFT-DELETE a media asset → the Recycle Bin. Hides it from every list but RETAINS the row + the
   * on-disk binary so it can be restored. No revision (media isn't versioned) and no binary removal.
   * Throws NotFound if the asset doesn't exist or is already deleted.
   */
  async softDeleteMedia(ctx: ProjectContext, id: string, now: Date = new Date()): Promise<void> {
    const res = await this.db
      .update(content)
      .set({ deletedAt: now })
      .where(and(eq(content.projectId, ctx.projectId), eq(content.kind, 'media'), eq(content.entityId, id), isNull(content.deletedAt)))
      .returning({ id: content.id });
    if (res.length === 0) throw new NotFoundError('media not found');
    this.events?.emit(ctx.projectId, { kind: 'media', entityId: id, op: 'delete', actor: ctx.actor });
  }

  /**
   * SOFT-DELETE several media assets in ONE statement — the bulk form of {@link softDeleteMedia}.
   * Returns the ids that went to the Recycle Bin. An id that does not exist, is already binned or
   * belongs to another project is simply absent from the result; reporting it is the caller's job.
   */
  async softDeleteMediaMany(ctx: ProjectContext, ids: readonly string[], now: Date = new Date()): Promise<string[]> {
    if (ids.length === 0) return [];
    const res = await this.db
      .update(content)
      .set({ deletedAt: now })
      .where(
        and(eq(content.projectId, ctx.projectId), eq(content.kind, 'media'), inArray(content.entityId, [...ids]), isNull(content.deletedAt)),
      )
      .returning({ entityId: content.entityId });
    const binned = res.map((r) => r.entityId as string);
    for (const id of binned) this.events?.emit(ctx.projectId, { kind: 'media', entityId: id, op: 'delete', actor: ctx.actor });
    return binned;
  }

  /** Restore a soft-deleted media asset (clears `deletedAt`). Throws NotFound if it isn't in the bin. */
  async restoreMedia(ctx: ProjectContext, id: string): Promise<void> {
    const res = await this.db
      .update(content)
      .set({ deletedAt: null })
      .where(and(eq(content.projectId, ctx.projectId), eq(content.kind, 'media'), eq(content.entityId, id), isNotNull(content.deletedAt)))
      .returning({ id: content.id });
    if (res.length === 0) throw new NotFoundError('deleted media not found');
    this.events?.emit(ctx.projectId, { kind: 'media', entityId: id, op: 'put', actor: ctx.actor });
  }

  /** The project's SOFT-DELETED media (the Recycle Bin), newest-deleted first, each carrying `deletedAt`. */
  async listDeletedMedia(ctx: ProjectContext): Promise<Array<MediaAsset & { deletedAt: number }>> {
    const rows = await this.db
      .select()
      .from(content)
      .where(and(eq(content.projectId, ctx.projectId), eq(content.kind, 'media'), isNotNull(content.deletedAt)))
      .orderBy(desc(content.deletedAt));
    return rows.map((r) => ({ ...(r.data as MediaAsset), deletedAt: (r.deletedAt as Date).getTime() }));
  }

  /**
   * Fetch a LIVE (non-binned) media asset. Throws NotFound if it's missing OR soft-deleted, so
   * mutating routes (rename/move/copy) can't reach a Recycle-Bin row — renaming a trashed asset or
   * "copying" it back into the library would bypass the restore flow.
   */
  async getLiveMedia(ctx: ProjectContext, id: string): Promise<MediaAsset> {
    return (await this.getLiveMediaWithVersion(ctx, id)).asset;
  }

  /**
   * {@link getLiveMedia} plus the asset's VERSION (as {@link getWithVersion} gives for any entity). A
   * route that reads an asset, changes part of it and writes the WHOLE asset back passes this as
   * {@link put}'s `expectedVersion`, so a write landing in between (a rename, an alt, a transform or a
   * byte replace of the same asset) makes it lose and re-apply rather than be silently reverted.
   */
  async getLiveMediaWithVersion(ctx: ProjectContext, id: string): Promise<{ asset: MediaAsset; version: string }> {
    const row = await this.row(this.db, ctx, 'media', id);
    if (!row || row.deletedAt) throw new NotFoundError('media not found');
    return { asset: row.data as MediaAsset, version: contentVersion(row.data) };
  }

  /**
   * PERMANENTLY delete a media asset from the Recycle Bin: drops the DB row. Guards on
   * `isNotNull(deletedAt)` so a LIVE asset can NEVER be hard-deleted through this path — purge is a
   * bin-only operation and the 90-day recovery window can't be skipped. Throws NotFound if the asset
   * isn't in the bin. Binary removal is the caller's job (it needs the project slug).
   */
  async purgeMedia(ctx: ProjectContext, id: string): Promise<void> {
    const res = await this.db
      .delete(content)
      .where(and(eq(content.projectId, ctx.projectId), eq(content.kind, 'media'), eq(content.entityId, id), isNotNull(content.deletedAt)))
      .returning({ id: content.id });
    if (res.length === 0) throw new NotFoundError('deleted media not found');
    this.events?.emit(ctx.projectId, { kind: 'media', entityId: id, op: 'delete', actor: ctx.actor });
  }

  /**
   * PERMANENTLY delete EVERY soft-deleted media asset (empty the Recycle Bin) in one statement. The
   * same `isNotNull(deletedAt)` guard as {@link purgeMedia} means a LIVE asset can NEVER be reached —
   * only binned rows are dropped. Returns the purged asset ids so the caller can remove each binary
   * (that needs the project slug). Emits a `delete` event per purged asset so open editors refresh.
   */
  async purgeAllDeletedMedia(ctx: ProjectContext): Promise<string[]> {
    const res = await this.db
      .delete(content)
      .where(and(eq(content.projectId, ctx.projectId), eq(content.kind, 'media'), isNotNull(content.deletedAt)))
      .returning({ entityId: content.entityId });
    const ids = res.map((r) => r.entityId as string);
    for (const id of ids) this.events?.emit(ctx.projectId, { kind: 'media', entityId: id, op: 'delete', actor: ctx.actor });
    return ids;
  }

  /** Assembles the full project as an on-disk-format bundle (the export side of D11). */
  async exportBundle(ctx: ProjectContext, project: ProjectIdentity): Promise<ExportBundle> {
    const settings = (await this.list(ctx, 'settings'))[0] as Settings | undefined;
    const datasets = (await this.list(ctx, 'dataset')) as Dataset[];
    const entries = (await this.list(ctx, 'entry')) as Entry[];
    // Export ONLY entries whose owning dataset still exists. Historic dataset deletes did not cascade
    // (fixed in `remove`), so long-lived projects can hold ORPHANED entries — and a bundle that ships
    // them is rejected by importBundle's validateProject (`unknown_dataset`), making the project
    // un-importable/un-duplicatable. An orphan is invisible to every loop/editor anyway; exporting the
    // consistent subset keeps export→import self-consistent without destructive cleanup.
    const datasetSlugs = new Set(datasets.map((dataset) => dataset.slug));
    return {
      formatVersion: PROJECT_FORMAT_VERSION,
      project: {
        id: project.id,
        name: project.name,
        slug: project.slug,
        identity: settings?.identity ?? { name: project.name, colors: {} },
        website: settings?.website,
        settings: settings?.settings ?? { defaultLocale: 'en', locales: ['en'] },
      },
      pages: (await this.list(ctx, 'page')) as Page[],
      templates: (await this.list(ctx, 'template')) as Template[],
      datasets,
      entries: entries.filter((entry) => datasetSlugs.has(entry.dataset)),
    };
  }

  /**
   * Assembles the **complete**, portable bundle for a project export zip — the
   * legacy {@link exportBundle} sections plus the ones a whole-project archive
   * must round-trip: snippets, per-locale translations, forms, and media
   * **metadata** (binaries are collected separately from disk by the zip route).
   * Secrets (deploy targets, project SMTP) are never listed here.
   */
  async assembleExportBundle(
    ctx: ProjectContext,
    project: ProjectIdentity,
  ): Promise<ProjectExportBundle> {
    // The five extra sections are independent, project-scoped list queries → fetch them in
    // parallel (alongside the base bundle) rather than serially. NOTE: `form` rows are exported
    // whole, so `form.recipient`/`subject`/`mode` travel too — already readable by any member via
    // the content API (form is not a DEDICATED_KIND) and required to restore a working form.
    const [base, snippets, translations, forms, imageMaps, media, mediaFolders, booking, agentNotes] = await Promise.all([
      this.exportBundle(ctx, project),
      this.list(ctx, 'snippet') as Promise<Snippet[]>,
      this.list(ctx, 'translation') as Promise<PageTranslation[]>,
      this.list(ctx, 'form') as Promise<Form[]>,
      this.list(ctx, 'imagemap') as Promise<ImageMap[]>,
      this.list(ctx, 'media') as Promise<MediaAsset[]>,
      this.list(ctx, 'mediafolder') as Promise<MediaFolderRecord[]>,
      // A project without a booking set-up exports no `booking` key at all.
      (this.list(ctx, 'booking') as Promise<BookingConfig[]>).then((rows) => rows[0]),
      (this.list(ctx, 'agent_notes') as Promise<AgentNotes[]>).then((rows) => rows[0]),
    ]);
    return { ...base, snippets, translations, forms, imageMaps, media, mediaFolders, ...(booking ? { booking } : {}), ...(agentNotes ? { agentNotes } : {}) };
  }

  /**
   * Imports an on-disk-format bundle (the import side of D11): bounds the input,
   * guards tree depth, validates every entity, runs cross-entity integrity checks
   * via `validateProject`, then writes **atomically** in one transaction.
   *
   * NOTE: batch writes here go straight through `writeRow` (for the transaction) and therefore do NOT
   * record revisions — a bulk import is itself a checkpoint and the pre-import state is still in each
   * entity's history. Per-entity import/locale revisioning is a deferred enhancement (see
   * `applyLocaleChange` too).
   */
  async importBundle(
    ctx: ProjectContext,
    project: ProjectIdentity,
    raw: unknown,
    opts: ImportBundleOptions = {},
  ): Promise<{ imported: number }> {
    const input = z
      .object({
        // Accept a v2 `{identity}` project OR a legacy `{brand,company}` one
        // (mergeLegacyIdentity folds the latter), so old exported bundles import.
        // mergeLegacyTranslations likewise lifts a bundle whose catalog still holds the
        // flat reserved keys, so an old export keeps its cart/consent/theme overrides.
        project: z
          .preprocess(
            (raw) => mergeLegacyTranslations(mergeLegacyIdentity(raw)),
            z.object({
              identity: CorporateIdentitySchema,
              website: WebsiteSettingsSchema.optional(),
              settings: ProjectSettingsSchema,
            }),
          )
          .optional(),
        pages: z.array(PageSchema).max(MAX_BUNDLE.pages).default([]),
        templates: z.array(TemplateSchema).max(MAX_BUNDLE.templates).default([]),
        datasets: z.array(DatasetSchema).max(MAX_BUNDLE.datasets).default([]),
        entries: z.array(EntrySchema).max(MAX_BUNDLE.entries).default([]),
        // The whole-project sections (a zip import) — optional so a minimal JSON bundle still imports.
        snippets: z.array(SnippetSchema).max(EXPORT_BUNDLE_CAPS.snippets).default([]),
        translations: z.array(PageTranslationSchema).max(EXPORT_BUNDLE_CAPS.translations).default([]),
        forms: z.array(FormSchema).max(EXPORT_BUNDLE_CAPS.forms).default([]),
        imageMaps: z.array(ImageMapSchema).max(EXPORT_BUNDLE_CAPS.imageMaps).default([]),
        media: z.array(MediaAssetSchema).max(EXPORT_BUNDLE_CAPS.media).default([]),
        mediaFolders: z.array(MediaFolderRecordSchema).max(EXPORT_BUNDLE_CAPS.mediaFolders).default([]),
        booking: BookingConfigSchema.optional(),
        agentNotes: AgentNotesSchema.optional(),
      })
      .parse(raw);

    // THE PAGE-TREE INVARIANT, applied to the WHOLE bundle before it is validated or written. Every
    // page is present here, so a `parent` that is unresolvable OR circular is genuinely broken (it
    // renders as a second root) rather than a child that merely arrived first — hence `repairDangling`.
    //
    // ★ The locale comes from the bundle when it carries settings, and from the PROJECT otherwise. A
    // content-only bundle (`{pages:[…]}`, no `project` block) is a supported re-import, and assuming
    // `en` there parents an `en` page of a German-default project to the ROOT home instead of the
    // English one — silently moving it from `/en/about` to `/about`, onto the German page's slug.
    const bundleLocale = input.project?.settings?.defaultLocale ?? (await this.defaultLocaleOf(ctx));
    const importPages = await this.resolveBatchParents(ctx, input.pages, bundleLocale, { repairDangling: true });

    // An entry may only carry versions in the site's OTHER languages, and only what differs — the same
    // rule `put` holds every write to. A bundle is the site it brings (its settings) or this project.
    const siteSettings = input.project?.settings ?? (await this.siteSettingsOf(ctx));
    const bundleOthers = siteSettings.locales.filter((l) => l !== siteSettings.defaultLocale);
    const importEntries = input.entries.map((e) => normalizeEntryTranslations(keepEntryLanguages(e, bundleOthers).entry));

    const bundle: ProjectBundle = {
      project: {
        formatVersion: PROJECT_FORMAT_VERSION,
        id: project.id,
        name: project.name,
        slug: project.slug,
        identity: input.project?.identity ?? { name: project.name, colors: {} },
        website: input.project?.website,
        settings: input.project?.settings ?? { defaultLocale: 'en', locales: ['en'] },
      },
      pages: importPages,
      templates: input.templates,
      datasets: input.datasets,
      entries: importEntries,
    };
    const issues = validateProject(bundle);
    if (issues.length > 0) {
      throw new ConflictError(`invalid project bundle: ${issues.map((i) => i.code).join(', ')}`);
    }

    let imported = 0;
    let settingsWritten: unknown;
    await this.db.transaction(async (tx) => {
      const exec = tx as unknown as Executor; // tx exposes the same query builder
      if (input.project) {
        const keep = opts.keepStoredWebsite ?? [];
        // The stored row is read in the transaction that replaces it, so the value kept is the one being replaced.
        const stored = keep.length ? await this.row(exec, ctx, 'settings', SETTINGS_ENTITY_ID) : undefined;
        const settings = keep.length ? withStoredWebsite(input.project, stored?.data, keep) : input.project;
        settingsWritten = await this.writeRow(exec, ctx, 'settings', SETTINGS_ENTITY_ID, settings, stored);
        imported += 1;
      }
      for (const page of importPages) {
        // Rich (data-sw-html) content lives in page.data (the single store) and is sanitized at RENDER
        // by the html sink; an imported page.data HTML leaf is therefore never emitted unsanitized. The
        // bundle's PageSchema bounds + proto-checks page.data (and strips any unknown legacy shapes —
        // no back-compat migration).
        await this.writeRow(exec, ctx, 'page', page.id, page);
        imported += 1;
      }
      for (const template of input.templates) {
        await this.writeRow(exec, ctx, 'template', template.id, template);
        imported += 1;
      }
      // A social feed's dataset is the feed's alone (see SOCIAL_CHANNEL_DATASETS): an import creates one, with its posts,
      // only when the bundle brings its feed too (written after this, by the caller); never without.
      const feedDatasets = new Set(Object.entries(SOCIAL_CHANNEL_DATASETS).filter(([channel]) => opts.dataFeedChannels?.has(channel)).map(([, dataset]) => dataset));
      const reservedOut = (slug: string): boolean => isSocialFeedDataset(slug) && !feedDatasets.has(slug);
      for (const dataset of input.datasets) {
        if (reservedOut(dataset.slug) || reservedOut(dataset.id)) continue;
        await this.writeRow(exec, ctx, 'dataset', dataset.id, dataset);
        imported += 1;
      }
      for (const entry of importEntries) {
        if (reservedOut(entry.dataset)) continue;
        await this.writeRow(exec, ctx, 'entry', entry.id, entry);
        imported += 1;
      }
      // Whole-project sections (present only for a full/zip import; empty for a legacy JSON bundle).
      for (const snippet of input.snippets) {
        await this.writeRow(exec, ctx, 'snippet', snippet.id, snippet);
        imported += 1;
      }
      for (const translation of input.translations) {
        await this.writeRow(exec, ctx, 'translation', translation.id, translation);
        imported += 1;
      }
      for (const form of input.forms) {
        await this.writeRow(exec, ctx, 'form', form.id, form);
        imported += 1;
      }
      for (const map of input.imageMaps) {
        await this.writeRow(exec, ctx, 'imagemap', map.id, map);
        imported += 1;
      }
      for (const asset of input.media) {
        await this.writeRow(exec, ctx, 'media', asset.id, asset);
        imported += 1;
      }
      for (const folder of input.mediaFolders) {
        await this.writeRow(exec, ctx, 'mediafolder', folder.id, folder);
        imported += 1;
      }
      if (input.booking) {
        await this.writeRow(exec, ctx, 'booking', BOOKING_ENTITY_ID, input.booking);
        imported += 1;
      }
      // Only where there are none: every agent follows them, so a bundle from elsewhere must not swap them out unseen
      // (an import records no history).
      if (input.agentNotes && !(await this.row(exec, ctx, 'agent_notes', AGENT_NOTES_ID))) {
        await this.writeRow(exec, ctx, 'agent_notes', AGENT_NOTES_ID, input.agentNotes);
        imported += 1;
      }
    });
    // The settings are announced exactly as a settings save announces them, once the import has committed: what
    // caches them (the statistics collector's per-site settings) drops its copy now instead of when it expires,
    // and an open editor reads them again. Only the settings — one event per imported page would be a request
    // storm for every open editor, and nothing caches the other kinds.
    if (settingsWritten !== undefined) {
      this.events?.emit(ctx.projectId, { kind: 'settings', entityId: SETTINGS_ENTITY_ID, op: 'put', actor: ctx.actor, scope: '', version: contentVersion(settingsWritten) });
    }
    opts.onCommitted?.(ctx.projectId);
    return { imported };
  }

  /**
   * Apply a set of page upserts/removals plus an optional settings update in ONE
   * transaction — the multilingual locale operations (scaffold a translation target,
   * cascade-delete one, propagate a page into all languages) which must not leave a
   * half-built locale subtree behind. Validates every entity up front (so a bad payload
   * fails before any write); change events fire only AFTER the commit succeeds, so
   * live-preview clients reload against committed state.
   *
   * NOTE: like `importBundle`, the transactional `writeRow`s here do NOT record revisions — locale
   * scaffolding/teardown is structural; per-entity revisioning of batch ops is a deferred enhancement.
   */
  /**
   * Apply the page-tree invariant to a BATCH of pages, resolved against the batch AND the project's
   * stored pages.
   *
   * ★ BOTH halves are required. The batch alone is not enough: a content-only import (`{pages:[…]}`) or
   * a locale scaffold may contain a single page whose home already lives in the project — resolving
   * against the batch would find no home and leave it rootless, and with `repairDangling` on it would
   * go further and REPLACE a parent that points at a stored page, on the false reading that the id
   * does not exist. The stored pages alone are not enough either: a scaffold writes a language's home
   * and its children in one call, so a child's locale home may exist only inside the batch. The batch
   * wins on an id collision — it is the newer copy of that page.
   */
  private async resolveBatchParents(
    ctx: ProjectContext,
    batch: Page[],
    defaultLocale: string,
    opts?: { repairDangling?: boolean },
  ): Promise<Page[]> {
    const stored = (await this.list(ctx, 'page')) as Page[];
    const batchIds = new Set(batch.map((p) => p.id));
    const known = [...stored.filter((p) => !batchIds.has(p.id)), ...batch];
    return batch.map((p) => withResolvedParent(p, known, defaultLocale, opts));
  }

  async applyLocaleChange(
    ctx: ProjectContext,
    change: { putPages?: unknown[]; removePageIds?: string[]; settings?: unknown; removedLocale?: string },
  ): Promise<{ pages: Page[] }> {
    const parsedPages = (change.putPages ?? []).map((raw) => PageSchema.parse(raw) as Page);
    // ★ The locale routes pre-compute each variant's parent (buildLocaleVariant / scaffoldLocale /
    // propagatePageToLocales in @sitewright/core), so in practice these arrive correctly parented. This
    // is the BACKSTOP: `applyLocaleChange` writes rows directly, and a second writer relying on its
    // caller to uphold the invariant is precisely the arrangement that let parentless pages exist in the
    // first place. Resolved against the project's whole tree, since a batch references pages outside it.
    const putPages = parsedPages.some((p) => p.parent === undefined)
      ? await this.resolveBatchParents(ctx, parsedPages, await this.defaultLocaleOf(ctx))
      : parsedPages;
    const settings =
      change.settings !== undefined ? schemaFor('settings').parse(change.settings) : undefined;
    const removeIds = change.removePageIds ?? [];
    // Bound the batch so a single locale op can't monopolise the write connection (a scaffold
    // is one variant per default page; the bundle ceiling is the natural upper bound).
    if (putPages.length + removeIds.length > MAX_LOCALE_BATCH) {
      throw new ConflictError(`locale change is too large (max ${MAX_LOCALE_BATCH} pages)`);
    }

    // The caller decided exactly which pages go (a whole language, or a page with its followers), so no
    // variant cascade here — but their CHILDREN and per-locale titles are handled the same way as for a
    // single delete, against the tree as it will be after `putPages`.
    const stored = removeIds.length > 0 ? ((await this.list(ctx, 'page')) as Page[]) : [];
    const overlay = new Map(stored.map((p) => [p.id, p]));
    for (const p of putPages) overlay.set(p.id, p);
    const defaultLocale = (settings as Settings | undefined)?.settings.defaultLocale ?? (await this.defaultLocaleOf(ctx));
    const tree = [...overlay.values()];
    const plan = planPageRemoval(tree, removeIds, defaultLocale);
    await this.commitPageRemoval(ctx, plan, {
      putPages,
      ...(settings !== undefined ? { settings } : {}),
      ...(change.removedLocale !== undefined ? { removedLocale: change.removedLocale } : {}),
    }, tree);
    return { pages: putPages };
  }

  /**
   * Rename a dataset's `slug` (its reference handle; the entity `id`/key is unchanged).
   *
   * ENTRIES ALWAYS MOVE WITH THE DATASET — `cascade` does NOT govern them. An entry is not a thing that
   * *refers* to a dataset, it is a thing the dataset *owns*: its row `scope` IS the dataset slug, and
   * that is the only handle by which it can ever be listed, read, exported or rendered. Leaving entries
   * on the old slug therefore does not "keep a reference the author will fix later" — it makes them
   * permanently invisible, reachable by no query and no UI. That is exactly how one project accumulated
   * 336 unreachable entry rows. There is deliberately no flag that can produce that state.
   *
   * `cascade` governs only EXTERNAL references — things whose owner is somebody else and which an author
   * may legitimately want to fix by hand: every Handlebars source (page, template, snippet, website chrome
   * slot — `dataset.<slug>` / `item.<slug>` paths and `dataset="<slug>"` picker args), the values a
   * `{{sw-control as="dataset"}}` stored, `website.dataFiles`, other datasets' `reference` fields (target
   * `config.dataset`), and the dataset's per-language copies (`<slug>_<locale>`, renamed with it — a page in
   * that language finds its copy only by that name). See `planDatasetRename` for the whole list.
   *
   * REFUSED (409, nothing written) when a slug — the new one or a language copy's — is invalid or taken, when
   * `<new>_<locale>` already exists (that language would silently switch to it), when a platform widget on the
   * site reads the dataset by its fixed name, or (with cascade) when a shared library template/snippet the site
   * renders reads it — neither of those can be rewritten from here.
   *
   * READ, PLANNED AND WRITTEN IN ONE WRITE TRANSACTION. Writes queue one behind the other (db/sqlite.ts
   * `WriteGate`), so nothing commits between these reads and the rename's writes: a save that lands first is
   * read and kept, one that lands after is written on top of the rename. Planning from rows read BEFORE the
   * transaction wrote them back stale over a save made in between — a page title, the footer, a field added
   * in another tab, an entry created under the old slug. (Per-entity write locks are NOT taken: `put` holds
   * its entity lock while it waits for the gate, so a rename holding the gate and then waiting for entity
   * locks would deadlock with it. A guarded `put` that checked its version before the rename committed and
   * writes after it lands as a full replace — the same as against an import or a locale change.)
   *
   * Events fire AFTER commit, shaped like a save's (scope + version), so live-preview reloads against
   * committed state. Returns per-kind counts.
   */
  async renameDataset(ctx: ProjectContext, datasetId: string, newSlug: string, opts: { cascade: boolean; name?: string }): Promise<DatasetRenameResult> {
    const { result, written } = await this.db.transaction(async (tx) => this.renameDatasetIn(tx as unknown as Executor, ctx, datasetId, newSlug, opts));
    for (const w of written) {
      this.events?.emit(ctx.projectId, { kind: w.kind, entityId: w.entityId, op: 'put', actor: ctx.actor, scope: w.scope, version: contentVersion(w.data) });
    }
    return result;
  }

  /** {@link renameDataset}'s body, inside its transaction. Returns what it wrote, for the events. */
  private async renameDatasetIn(
    exec: Executor,
    ctx: ProjectContext,
    datasetId: string,
    newSlug: string,
    opts: { cascade: boolean; name?: string },
  ): Promise<{ result: DatasetRenameResult; written: Array<{ kind: ContentKind; entityId: string; scope: string; data: unknown }> }> {
    const dsRow = await this.row(exec, ctx, 'dataset', datasetId);
    if (!dsRow) throw new NotFoundError('dataset not found');
    const ds = dsRow.data as Dataset;
    const oldSlug = ds.slug;
    if (isSocialFeedDataset(oldSlug) || isSocialFeedDataset(datasetId) || isSocialFeedDataset(newSlug)) throw new ForbiddenError(SOCIAL_DATASET_MANAGED);
    // Validate the new slug (+ optional display name) by re-parsing the dataset through its schema.
    const newName = opts.name?.trim() || ds.name;
    const renamed = DatasetSchema.parse({ ...ds, slug: newSlug, name: newName }) as Dataset;
    if (renamed.slug === oldSlug) {
      // Slug unchanged — but a display-name change still needs persisting (a name-only rename).
      if (renamed.name === ds.name) return { result: renameResult(oldSlug, oldSlug, opts.cascade), written: [] };
      const data = await this.writeRow(exec, ctx, 'dataset', datasetId, renamed, dsRow);
      return { result: renameResult(oldSlug, oldSlug, opts.cascade), written: [{ kind: 'dataset', entityId: datasetId, scope: '', data }] };
    }
    // The settings row is read RAW (not normalised) so writing it back changes only what the rename rewrote.
    // The instance library is read only to SEE what the site renders through it — it is never written.
    const settingsRow = await this.row(exec, ctx, 'settings', SETTINGS_ENTITY_ID);
    const settings = settingsRow?.data as SettingsRow | undefined;
    const library = { ...ctx, projectId: GLOBAL_SCOPE_ID };
    const datasets = (await this.listIn(exec, ctx, 'dataset')) as Dataset[];
    // Only the entries that move — those filed under a renamed slug's scope (indexed). Loading every entry of the
    // project here would hold the write gate for all of them, and other writers give up after BUSY_WAIT_MS.
    const entries: Array<{ scope: string; entry: Entry }> = [];
    for (const { oldSlug: scope } of plannedSlugChanges({ renamed, oldSlug, cascade: opts.cascade, datasets, ...(settings ? { settings } : {}) }).pairs) {
      for (const entry of (await this.listIn(exec, ctx, 'entry', { scope })) as Entry[]) entries.push({ scope, entry });
    }
    const plan = planDatasetRename({
      renamed,
      oldSlug,
      cascade: opts.cascade,
      datasets,
      entries,
      pages: (await this.listIn(exec, ctx, 'page')) as Page[],
      templates: (await this.listIn(exec, ctx, 'template')) as Template[],
      snippets: (await this.listIn(exec, ctx, 'snippet')) as Snippet[],
      ...(settings ? { settings } : {}),
      library: { templates: (await this.listIn(exec, library, 'template')) as Template[], snippets: (await this.listIn(exec, library, 'snippet')) as Snippet[] },
    });
    // An entry id is unique per (dataset) scope, so a LEFTOVER row already filed under a new slug with the same
    // id — stranded there by some earlier mishap, with no dataset of that name — would make the move below hit
    // the unique key mid-transaction and surface as an opaque failure. Name it instead (one query per slug).
    for (const p of plan.pairs) {
      const moving = new Set(plan.entries.filter((e) => e.entry.dataset === p.newSlug).map((e) => e.entry.id));
      if (moving.size === 0) continue;
      const clash = ((await this.listIn(exec, ctx, 'entry', { scope: p.newSlug })) as Entry[]).find((e) => moving.has(e.id));
      if (clash) {
        throw new ConflictError(
          `entry "${clash.id}" already exists under "${p.newSlug}" (a leftover row, with no dataset of that name) — ` +
            `delete it or rename "${p.oldSlug}" to another slug`,
        );
      }
    }

    const written: Array<{ kind: ContentKind; entityId: string; scope: string; data: unknown }> = [];
    const write = async (kind: ContentKind, entityId: string, data: unknown, knownRow?: Awaited<ReturnType<ContentRepository['row']>>) => {
      written.push({ kind, entityId, scope: '', data: await this.writeRow(exec, ctx, kind, entityId, data, knownRow) });
    };
    for (const d of plan.datasets) await write('dataset', d.id, d, d.id === datasetId ? dsRow : undefined);
    // Entries are dataset-SCOPED: a rename moves each entry's row from the old slug's scope to the new
    // one (in place) — a plain writeRow would compute the new scope, miss the old-scope row, and insert
    // a duplicate. rescopeEntry re-keys the single existing row.
    for (const { entry, oldScope } of plan.entries) {
      await this.rescopeEntry(exec, ctx, entry.id, oldScope, entry);
      written.push({ kind: 'entry', entityId: entry.id, scope: entry.dataset, data: entry });
    }
    // History is keyed by the same dataset slug, so it has to move WITH the rows. Without this the
    // entities land on the new slug while every snapshot stays on the old one, and the History panel
    // — which asks by the current slug — shows no past at all.
    for (const p of plan.pairs) await this.revisions?.rescopeEntries(ctx, p.oldSlug, p.newSlug, exec);
    for (const p of plan.pages) await write('page', p.id, p);
    for (const t of plan.templates) await write('template', t.id, t);
    for (const s of plan.snippets) await write('snippet', s.id, s);
    if (plan.settings) await write('settings', SETTINGS_ENTITY_ID, plan.settings, settingsRow);

    return {
      written,
      result: {
        ...renameResult(oldSlug, renamed.slug, opts.cascade),
        entriesUpdated: plan.entries.length,
        pagesUpdated: plan.pages.length,
        templatesUpdated: plan.templates.length,
        snippetsUpdated: plan.snippets.length,
        settingsUpdated: plan.settings !== undefined,
        referencesUpdated: plan.referencesUpdated,
        localeCopiesRenamed: plan.pairs.slice(1).map(({ oldSlug: from, newSlug: to }) => ({ oldSlug: from, newSlug: to })),
        localeCopiesNotRenamed: plan.localeCopiesNotRenamed,
      },
    };
  }

  /**
   * PROJECT SLUG RENAME — repoint every `/media/<oldSlug>/…` URL in this project's content at
   * `/media/<newSlug>/…`. Returns how many rows were rewritten.
   *
   * Deliberately ONE raw UPDATE rather than a read → {@link put} → write loop over an allow-list of
   * kinds, because that loop was actively unsafe:
   *
   * - `put` enforces AUTHORING invariants (an entry must reference a live dataset; dataset slugs must
   *   be unique). Those are correct for a person editing one record and WRONG for a mechanical URL
   *   migration: any pre-existing invalid row — e.g. an entry orphaned by an older dataset rename —
   *   made the loop throw PART-WAY, after earlier kinds had already been committed. That is precisely
   *   how a project ended up with its settings + pages pointing at a slug it did not have, every image
   *   404ing, and no way back. A migration must not re-run authoring validation over untouched fields.
   * - A per-kind allow-list silently drifts as kinds are added. Rewriting this project's whole
   *   `content` table covers every kind, including future ones.
   *
   * `instr()` rather than LIKE so the match is literal — a slug is never read as a wildcard pattern.
   * `scope` is untouched: only `entry.dataset` determines an entry's scope, and this never edits it.
   *
   * MUST be called inside the same transaction as {@link ProjectRepository.rename} so the references
   * and the project's slug can never disagree. See the PATCH /projects/:id route.
   */
  async rewriteMediaSlug(ctx: ProjectContext, oldSlug: string, newSlug: string, exec?: Executor): Promise<number> {
    const db = exec ?? this.db;
    const from = `/media/${oldSlug}/`;
    const to = `/media/${newSlug}/`;
    const pending = async (): Promise<number> => {
      const rows = (await db.all(
        sql`select count(*) as n from content where project_id = ${ctx.projectId} and instr(data, ${from}) > 0`,
      )) as Array<{ n: number }>;
      return Number(rows[0]?.n ?? 0);
    };
    const before = await pending();
    await db.run(
      sql`update content set data = replace(data, ${from}, ${to}), updated_at = ${Date.now()}
          where project_id = ${ctx.projectId} and instr(data, ${from}) > 0`,
    );
    // POST-CONDITION — the guard that makes a half-rename impossible. If ANY row still references the
    // old slug the rewrite did not fully apply, so the rename is not safe to commit: throwing here
    // aborts the enclosing transaction, and the project keeps BOTH its old slug and its working
    // references rather than being left in the broken in-between state.
    const remaining = await pending();
    if (remaining > 0) {
      throw new ConflictError(
        `could not repoint ${remaining} media reference(s) from "${oldSlug}" to "${newSlug}" — the rename was rolled back and the project is unchanged`,
      );
    }
    return before;
  }

  /** The storage key for an entity: a singleton's fixed id, or the entity's own id (which must match the path). */
  private entityKey(kind: ContentKind, entityId: string, data: unknown): string {
    if (kind === 'settings') return SETTINGS_ENTITY_ID;
    // One booking set-up per project, always at the same id, so there is never a second one to disagree with.
    if (kind === 'booking') {
      if (entityId !== BOOKING_ENTITY_ID) throw new ConflictError(`the booking set-up is one entity, id "${BOOKING_ENTITY_ID}"`);
      return BOOKING_ENTITY_ID;
    }
    if (kind === 'agent_notes') {
      if (entityId !== AGENT_NOTES_ID) throw new ConflictError(`a project's notes for agents are one entity, id "${AGENT_NOTES_ID}"`);
      return AGENT_NOTES_ID;
    }
    // project_smtp / project_captcha / project_payment are per-project singletons with no `id` field
    // (keyed by path). `payment_gateway` is NOT one of these: it carries its own id, which must match
    // the path exactly as every other keyed entity does.
    if (kind === 'project_smtp' || kind === 'project_captcha' || kind === 'project_payment') return entityId;
    const id = (data as { id?: string }).id;
    if (id !== entityId) {
      throw new ConflictError(`${kind} id "${id ?? ''}" does not match path "${entityId}"`);
    }
    return entityId;
  }

  /**
   * The uniqueness SCOPE of a row derived from its data: an `entry` is scoped to its owning DATASET
   * SLUG (so its id only has to be unique within that dataset); every other kind is project-global
   * (`''`). Read-side callers (get/remove/row) that lack the data pass the scope explicitly.
   */
  private scopeForData(kind: ContentKind, data: unknown): string {
    return kind === 'entry' ? String((data as { dataset?: string }).dataset ?? '') : '';
  }

  /**
   * Serializes writes to ONE entity (different entities still run in parallel). Callers chain onto the
   * previous write's tail, so a read-compare-write inside `fn` cannot be interleaved by another writer.
   *
   * The stored tail never rejects, so one failed write cannot poison the queue for the next caller, and
   * the key is dropped once nothing is queued behind it so the map does not grow with the project.
   */
  private readonly writeLocks = new Map<string, Promise<void>>();
  private withEntityLock<T>(lockKey: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.writeLocks.get(lockKey) ?? Promise.resolve();
    const next = prev.then(fn, fn); // run regardless of how the predecessor settled
    const tail = next.then(
      () => undefined,
      () => undefined,
    );
    this.writeLocks.set(lockKey, tail);
    void tail.then(() => {
      if (this.writeLocks.get(lockKey) === tail) this.writeLocks.delete(lockKey);
    });
    return next;
  }

  private async writeRow(
    exec: Executor,
    ctx: ProjectContext,
    kind: ContentKind,
    entityId: string,
    data: unknown,
    /** The row, when the caller has ALREADY read it — saves a redundant SELECT in a batch. */
    knownRow?: Awaited<ReturnType<ContentRepository['row']>>,
    /** Returns what was ACTUALLY PERSISTED, which is not always `data` — see `clean` below. Callers
     *  that hash, echo or record the write must use this, or they describe bytes that were never stored. */
  ): Promise<unknown> {
    return (await this.writeRowReporting(exec, ctx, kind, entityId, data, knownRow)).data;
  }

  /**
   * {@link writeRow}, also reporting whether it INSERTED the row (`created`) rather than updating one —
   * which is what lets a revision say "Created" instead of "Updated" without a second read.
   */
  private async writeRowReporting(
    exec: Executor,
    ctx: ProjectContext,
    kind: ContentKind,
    entityId: string,
    data: unknown,
    knownRow?: Awaited<ReturnType<ContentRepository['row']>>,
  ): Promise<{ data: unknown; created: boolean }> {
    const now = new Date();
    // AT-REST sanitizing for image maps. Three config values are authored MARKUP by design — a
    // tooltip block's `text`, a YouTube block's `embedCode`, and an SVG region's `svg.html` — and
    // the render sink already cleans them on the way OUT (image-map-embed.ts). Cleaning them on the
    // way IN as well means the STORE is clean too, which matters for every consumer that isn't the
    // page renderer: the Studio reads a map back to edit it, get_content hands one to an agent, and
    // an export ships one to another instance. This is the single low-level write — put(), the
    // bundle import and a revision restore all funnel through here — so no path can skip it.
    const clean = kind === 'imagemap' ? sanitizeImageMapConfig(data) : data;
    const scope = this.scopeForData(kind, clean);
    const existing = knownRow ?? (await this.row(exec, ctx, kind, entityId, scope));
    if (existing) {
      await exec
        .update(content)
        .set({ data: clean, updatedAt: now })
        .where(and(eq(content.id, existing.id), eq(content.projectId, ctx.projectId)));
    } else {
      await exec.insert(content).values({
        id: newId(),
        projectId: ctx.projectId,
        kind,
        entityId,
        scope,
        data: clean,
        createdAt: now,
        updatedAt: now,
      });
    }
    return { data: clean, created: !existing };
  }

  /**
   * Move an `entry` row from `oldScope` (its previous dataset slug) to the scope derived from `data`
   * (its new dataset slug) — used by the dataset-rename cascade. Re-keys the ONE existing row in place
   * (data + scope) so the entry moves rather than duplicating; inserts fresh if no old-scope row exists.
   * (Entry revision history stays under the old scope — rename is rare and history is best-effort.)
   */
  private async rescopeEntry(exec: Executor, ctx: ProjectContext, entityId: string, oldScope: string, data: unknown): Promise<void> {
    const existing = await this.row(exec, ctx, 'entry', entityId, oldScope);
    if (!existing) {
      await this.writeRow(exec, ctx, 'entry', entityId, data);
      return;
    }
    await exec
      .update(content)
      .set({ data, scope: this.scopeForData('entry', data), updatedAt: new Date() })
      .where(and(eq(content.id, existing.id), eq(content.projectId, ctx.projectId)));
  }

  /**
   * Rewrite the sibling `order` of many entities of one kind, in ONE transaction.
   *
   * ★ Why this exists: reordering assigned a DENSE 0..n rank, so moving one item rewrote every item
   * after it — ~700 individual PUTs for one drag in an 831-page group, against a route capped at
   * 60/min. Midpoint insertion makes the ordinary move a single write; this is for the two cases that
   * genuinely touch many rows: re-spacing a group whose gap ran out, and importing an explicit order.
   *
   * ATOMIC. An unknown id (or one belonging to another project) aborts the whole batch — a half-applied
   * reorder is a group in an order nobody chose, and the caller cannot tell which half landed.
   *
   * Records NO revisions, matching `importBundle` and `applyLocaleChange`: a reorder is structural, and
   * a 700-row re-space would otherwise bury a project's real edit history under its own bookkeeping.
   * The entity is otherwise untouched — only `order` is replaced on the stored object.
   */
  async reorder(
    ctx: ProjectContext,
    kind: ContentKind,
    scope: string,
    items: ReadonlyArray<{ id: string; order: number }>,
  ): Promise<number> {
    const schema = schemaFor(kind);
    let updated = 0;
    await this.db.transaction(async (tx) => {
      const exec = tx as unknown as Executor;
      for (const { id, order } of items) {
        const existing = await this.row(exec, ctx, kind, id, scope);
        if (!existing) throw new NotFoundError(`${kind} not found: ${id}`);
        // Re-validate the WHOLE entity, not just the number: the stored object has to remain a valid
        // page/entry after the patch, and this is the same gate `put` applies.
        const next = schema.parse({ ...(existing.data as Record<string, unknown>), order });
        // ★ Hand `writeRow` the row we just read. Without it, it looks the same row up AGAIN — two
        // SELECTs plus an UPDATE per item, all sequential inside one transaction. This runs on ONE
        // shared SQLite writer for every tenant (others wait up to 5s), so a long re-space is not just slow
        // for the caller: it is a write stall for every OTHER project on the instance.
        await this.writeRow(exec, ctx, kind, id, next, existing);
        updated += 1;
      }
    });
    // Emitted AFTER the transaction commits, so a subscriber never sees an order that was rolled back.
    for (const { id } of items) this.events?.emit(ctx.projectId, { kind, entityId: id, op: 'put', actor: ctx.actor });
    return updated;
  }

  private async row(exec: Executor, ctx: ProjectContext, kind: ContentKind, entityId: string, scope = '') {
    const [row] = await exec
      .select()
      .from(content)
      .where(
        and(
          eq(content.projectId, ctx.projectId),
          eq(content.kind, kind),
          eq(content.scope, scope),
          eq(content.entityId, entityId),
        ),
      );
    return row;
  }
}

export { SETTINGS_ENTITY_ID };
