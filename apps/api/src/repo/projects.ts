import { newId } from '../id.js';
import { desc, eq, inArray, isNotNull } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import {
  bookingCalendars,
  bookingCalendarWrites,
  bookingFeeds,
  bookingClaims,
  bookingMails,
  agentGrants,
  aiUsage,
  apiKeys,
  memberTokenProjects,
  content,
  contentRevisions,
  formFiltered,
  projectReleases,
  formSubmissions,
  invites,
  oauthAuthCodes,
  oauthDeviceCodes,
  oauthRefreshTokens,
  projectMembers,
  projects,
  shopCatalog,
  shopStock,
  shopTransactions,
  shopFiltered,
  projectDomains,
  rankChecks,
  rankKeywords,
  rankProjects,
  socialFeedPosts,
  socialFeeds,
  dataFeedSnapshots,
  webmasterSites,
  imageGenProjects,
  scheduleRuns,
  scheduleMoments,
  imageGenerations,
} from '../db/schema.js';
import { ConflictError, NotFoundError } from './context.js';

export interface Project {
  id: string;
  name: string;
  slug: string;
  createdAt: Date;
  /** Soft-delete marker — NULL on a live project; set once an owner/admin deletes it (recoverable). */
  deletedAt: Date | null;
  /** The user who soft-deleted it (display only). */
  deletedBy: string | null;
}

export interface CreateProjectInput {
  name: string;
  slug: string;
}

/**
 * CRUD for projects — the tenancy boundary. Access is enforced upstream by `resolveProject`
 * (via `resolveProjectRole`), and project ids are global UUIDs, so these methods take no role
 * context. The HTTP layer gates WHO may create/delete (platform admin/developer to create; owner or
 * platform admin to delete) before calling these.
 */
export class ProjectRepository {
  constructor(private readonly db: Database) {}

  /**
   * Creates a project. Slug must be unique across the instance (there is one platform). When
   * `ownerUserId` is given, the project row and the creator's `owner` membership are written in ONE
   * transaction — so a project never exists without an owner (the invariant every access gate
   * relies on). Repo-layer tests that don't care about membership omit `ownerUserId`.
   */
  async create(input: CreateProjectInput, ownerUserId?: string): Promise<Project> {
    // A soft-deleted project keeps its (unique) slug until it is reaped, so a clash may be a deleted
    // project the admin can restore or remove — say which, so the operator has a path to resolution.
    const [duplicate] = await this.db
      .select({ deletedAt: projects.deletedAt })
      .from(projects)
      .where(eq(projects.slug, input.slug));
    if (duplicate) {
      throw new ConflictError(
        duplicate.deletedAt
          ? 'a deleted project is holding this slug — restore or permanently remove it first'
          : 'a project with this slug already exists',
      );
    }
    const project: Project = {
      id: newId(),
      name: input.name,
      slug: input.slug,
      createdAt: new Date(),
      deletedAt: null,
      deletedBy: null,
    };
    if (ownerUserId === undefined) {
      await this.db.insert(projects).values(project);
      return project;
    }
    await this.db.transaction(async (tx) => {
      await tx.insert(projects).values(project);
      await tx.insert(projectMembers).values({
        id: newId(),
        userId: ownerUserId,
        projectId: project.id,
        role: 'owner',
        createdAt: project.createdAt,
      });
    });
    return project;
  }

  /** A project by id; throws NotFound if absent. (The caller must have already resolved access.)
   *  Pass `exec` to read through an enclosing transaction rather than the pooled handle. */
  async get(id: string, exec?: Database): Promise<Project> {
    const [project] = await (exec ?? this.db).select().from(projects).where(eq(projects.id, id));
    if (!project) throw new NotFoundError('project not found');
    return project;
  }

  /**
   * Rename a project's display NAME and/or its SLUG. The name is cosmetic; a slug change is only the DB
   * row here — media URLs embed the slug, so the CALLER must copy the media binaries first and then run
   * {@link ContentRepository.rewriteMediaSlug} and this method INSIDE ONE TRANSACTION (pass it as `exec`).
   * Ordering alone is not enough: doing the rewrite first and flipping the row "last" still strands the
   * content on the new slug if the flip fails, which is how a project lost every image reference.
   * Rejects a slug already held by any project (incl. a soft-deleted one, which keeps
   * its slug until reaped). A no-op patch returns the current project.
   */
  async rename(id: string, patch: { name?: string; slug?: string }, exec?: Database): Promise<Project> {
    // A slug rename must commit ATOMICALLY with the `/media/<slug>/` reference rewrite (see
    // ContentRepository.rewriteMediaSlug) — otherwise a failure between the two leaves the project's
    // pages/settings pointing at a slug the project does not have, i.e. every image broken. Callers
    // doing both pass the enclosing transaction here so the two land or fail together.
    const db = exec ?? this.db;
    // Read through the SAME executor: inside a transaction, querying the outer handle would read
    // outside it (and can block on the write lock the transaction already holds).
    const current = await this.get(id, db);
    if (current.deletedAt) throw new NotFoundError('project not found');
    const slug = patch.slug ?? current.slug;
    if (patch.slug && patch.slug !== current.slug) {
      // Re-checked INSIDE the caller's transaction (not just in the route's preflight) so a concurrent
      // rename racing between the preflight and here cannot mint two projects on one slug.
      const [dup] = await db.select({ deletedAt: projects.deletedAt }).from(projects).where(eq(projects.slug, patch.slug));
      if (dup) {
        throw new ConflictError(
          dup.deletedAt
            ? 'a deleted project is holding this slug — restore or permanently remove it first'
            : 'a project with this slug already exists',
        );
      }
    }
    const name = patch.name ?? current.name;
    await db.update(projects).set({ name, slug }).where(eq(projects.id, id));
    return { ...current, name, slug };
  }

  /** A project by its instance-unique slug; throws NotFound if absent. */
  async getBySlug(slug: string): Promise<Project> {
    const [project] = await this.db.select().from(projects).where(eq(projects.slug, slug));
    if (!project) throw new NotFoundError('project not found');
    return project;
  }

  /**
   * The first free slug at or after `base` — appends `-2`, `-3`, … until one is unused (a
   * soft-deleted project still holds its slug, so those are skipped too). Lets project
   * IMPORT/DUPLICATE avoid a collision without failing. `base` must already be a valid slug;
   * the numbered suffixes keep it valid.
   */
  async availableSlug(base: string): Promise<string> {
    for (let n = 1; n < 10_000; n += 1) {
      const candidate = n === 1 ? base : `${base}-${n}`;
      const [existing] = await this.db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.slug, candidate));
      if (!existing) return candidate;
    }
    throw new ConflictError('could not find an available slug');
  }

  /**
   * REAP — permanently deletes a project + ALL of its dependent rows in one transaction (no
   * DB-level ON DELETE CASCADE). Drops content + its revision history, form submissions (visitor
   * PII), API keys + OAuth grants (revokes all tokens), the AI-usage ledger, project memberships,
   * and project invites. On-disk media/publish/preview artifacts are removed by the HTTP layer
   * (keyed by slug). This is the FINAL step behind the admin "deleted projects" reap — callers
   * soft-delete (`softDelete`) first; restore is impossible after this.
   */
  async remove(id: string): Promise<void> {
    await this.get(id); // NotFound if absent
    await this.db.transaction(async (tx) => {
      // EVERY table carrying an FK to `projects` must be cleared here: there is no ON DELETE CASCADE,
      // so a table missed here makes the final delete fail with SQLITE_CONSTRAINT_FOREIGNKEY and the
      // project becomes PERMANENTLY un-reapable (this is exactly how `agent_grants` was missed). The
      // `reap covers every FK child` test in test/project-reap.test.ts introspects the schema and fails
      // if a new referencing table is added without being deleted here — keep that test passing rather
      // than relying on this comment.
      await tx.delete(content).where(eq(content.projectId, id));
      await tx.delete(contentRevisions).where(eq(contentRevisions.projectId, id));
      await tx.delete(formSubmissions).where(eq(formSubmissions.projectId, id));
      await tx.delete(formFiltered).where(eq(formFiltered.projectId, id));
      await tx.delete(projectReleases).where(eq(projectReleases.projectId, id));
      await tx.delete(aiUsage).where(eq(aiUsage.projectId, id));
      await tx.delete(apiKeys).where(eq(apiKeys.projectId, id));
      await tx.delete(memberTokenProjects).where(eq(memberTokenProjects.projectId, id));
      await tx.delete(agentGrants).where(eq(agentGrants.projectId, id));
      await tx.delete(oauthAuthCodes).where(eq(oauthAuthCodes.projectId, id));
      await tx.delete(oauthRefreshTokens).where(eq(oauthRefreshTokens.projectId, id));
      await tx.delete(oauthDeviceCodes).where(eq(oauthDeviceCodes.projectId, id));
      await tx.delete(projectMembers).where(eq(projectMembers.projectId, id));
      await tx.delete(invites).where(eq(invites.projectId, id));
      await tx.delete(projectDomains).where(eq(projectDomains.projectId, id));
      // Shop payments. `shop_payment_events` is deliberately absent: it is keyed by GATEWAY and
      // event id with no FK to projects (event ids are only unique within a provider), and it is
      // swept by age instead.
      await tx.delete(shopCatalog).where(eq(shopCatalog.projectId, id));
      await tx.delete(shopStock).where(eq(shopStock.projectId, id));
      await tx.delete(shopTransactions).where(eq(shopTransactions.projectId, id));
      await tx.delete(shopFiltered).where(eq(shopFiltered.projectId, id));
      // Rank tracking: checks reference keywords, so they go first. What the checks COST stays: `rank_charges` has no
      // FK on purpose and is not cleared here — that money was spent, and the month's budget must keep counting it.
      await tx.delete(rankChecks).where(eq(rankChecks.projectId, id));
      await tx.delete(rankKeywords).where(eq(rankKeywords.projectId, id));
      await tx.delete(rankProjects).where(eq(rankProjects.projectId, id));
      // Social feeds: the posts' index rows, then the feeds. Their media and dataset are project content, gone with it;
      // `social_charges` stays for the same reason `rank_charges` does.
      await tx.delete(socialFeedPosts).where(inArray(socialFeedPosts.feedId, tx.select({ id: socialFeeds.id }).from(socialFeeds).where(eq(socialFeeds.projectId, id))));
      await tx.delete(dataFeedSnapshots).where(inArray(dataFeedSnapshots.feedId, tx.select({ id: socialFeeds.id }).from(socialFeeds).where(eq(socialFeeds.projectId, id))));
      await tx.delete(socialFeeds).where(eq(socialFeeds.projectId, id));
      // Search engine registration. The caller removed the site at Google/Bing first (`SiteRegistrar.removeOnPurge`);
      // what did not get through is queued in `webmaster_removals`, which has no FK and is NOT cleared here: it is the
      // only record of a site still registered once this row is gone.
      await tx.delete(webmasterSites).where(eq(webmasterSites.projectId, id));
      // Booking claims: holds, requests and the small ledger. The bookings in owners' calendars are theirs.
      await tx.delete(bookingClaims).where(eq(bookingClaims.projectId, id));
      await tx.delete(bookingCalendars).where(eq(bookingCalendars.projectId, id));
      await tx.delete(bookingCalendarWrites).where(eq(bookingCalendarWrites.projectId, id));
      await tx.delete(bookingFeeds).where(eq(bookingFeeds.projectId, id));
      await tx.delete(bookingMails).where(eq(bookingMails.projectId, id));
      // Image generation: the project's switch and its claims (they only count against the project's own limits).
      await tx.delete(imageGenProjects).where(eq(imageGenProjects.projectId, id));
      await tx.delete(imageGenerations).where(eq(imageGenerations.projectId, id));
      // Scheduled deploys: pending ones would deploy a project that no longer exists; the history goes with it.
      await tx.delete(scheduleRuns).where(eq(scheduleRuns.projectId, id));
      await tx.delete(scheduleMoments).where(eq(scheduleMoments.projectId, id));
      await tx.delete(projects).where(eq(projects.id, id));
    });
  }

  /**
   * SOFT-delete: mark the project deleted (recoverable). It then drops out of every member-facing
   * query (lists/role resolution/project routes/published site) but keeps ALL rows + on-disk
   * artifacts so an admin can `restore` it. Does NOT free the slug (a restore must find it intact).
   */
  async softDelete(id: string, byUserId: string): Promise<void> {
    await this.get(id); // NotFound if absent
    await this.db.update(projects).set({ deletedAt: new Date(), deletedBy: byUserId }).where(eq(projects.id, id));
  }

  /** Un-delete a soft-deleted project — clears the marker; its retained rows/artifacts come back. */
  async restore(id: string): Promise<void> {
    await this.get(id); // NotFound if absent
    await this.db.update(projects).set({ deletedAt: null, deletedBy: null }).where(eq(projects.id, id));
  }

  /** Every soft-deleted project (the admin "deleted projects" list), most-recently-deleted first. */
  async listDeleted(): Promise<Project[]> {
    return this.db.select().from(projects).where(isNotNull(projects.deletedAt)).orderBy(desc(projects.deletedAt));
  }

  /**
   * Which of `ids` still exist — soft-deleted ones INCLUDED (they can be restored, so what hangs off them must
   * stay). For reconciling stores keyed by project id that live outside this database.
   */
  async existingIds(ids: readonly string[]): Promise<Set<string>> {
    const found = new Set<string>();
    // Chunked: SQLite caps the number of bound parameters in one statement.
    for (let i = 0; i < ids.length; i += 500) {
      const rows = await this.db.select({ id: projects.id }).from(projects).where(inArray(projects.id, ids.slice(i, i + 500)));
      for (const r of rows) found.add(r.id);
    }
    return found;
  }
}
