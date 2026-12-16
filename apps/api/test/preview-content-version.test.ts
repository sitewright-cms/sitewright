import { beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { ContentRepository } from '../src/repo/content.js';
import { GLOBAL_SCOPE_ID, ensureGlobalProject } from '../src/repo/global-library.js';
import { makeTestDb } from './helpers.js';
import { registerAccount, addProjectMember } from '../src/repo/accounts.js';
import { ProjectRepository } from '../src/repo/projects.js';
import { content as rows } from '../src/db/schema.js';
import { newId } from '../src/id.js';
import type { ProjectContext } from '../src/repo/context.js';
import type { Database } from '../src/db/client.js';

/**
 * What the draft preview rebuilds on. A change it cannot see keeps serving the old build until an unrelated
 * edit moves the clock. Two were invisible: a file put in the Recycle Bin, and an edit to a shared snippet.
 */
describe('previewContentVersion', () => {
  let db: Database;
  let repo: ContentRepository;
  let ctx: ProjectContext;

  beforeEach(async () => {
    db = await makeTestDb();
    repo = new ContentRepository(db);
    await ensureGlobalProject(db);
    const a = await registerAccount(db, 'a@acme.test', 'Pw-secret-1');
    const project = await new ProjectRepository(db).create({ name: 'A', slug: 'a' });
    await addProjectMember(db, a.userId, project.id, 'owner');
    ctx = { userId: a.userId, projectId: project.id, role: 'owner' };
  });

  /** A row written straight to the table, with a fixed time, so only the change under test moves the version. */
  const seed = (projectId: string, kind: 'page' | 'media' | 'snippet' | 'dataset', entityId: string, at: number) =>
    db.insert(rows).values({ id: newId(), projectId, kind, entityId, scope: '', createdAt: new Date(at), updatedAt: new Date(at), data: { id: entityId } });

  it('★ moves when a media asset goes to the Recycle Bin, and back when it is restored', async () => {
    await seed(ctx.projectId, 'page', 'home', 2_000);
    await seed(ctx.projectId, 'media', 'photo', 1_000);
    const before = await repo.previewContentVersion(ctx);
    await repo.softDeleteMedia(ctx, 'photo');
    expect(await repo.previewContentVersion(ctx)).not.toBe(before);
    await repo.restoreMedia(ctx, 'photo');
    // Restored content is the same content: whichever way restore stamps it, it is not the binned version.
    expect((await repo.previewContentVersion(ctx)).split(':')[1]).toBe(before.split(':')[1]);
  });

  it('★ moves when an instance-wide snippet changes, because any page may include it', async () => {
    await seed(ctx.projectId, 'page', 'home', 1_000);
    const before = await repo.previewContentVersion(ctx);
    await seed(GLOBAL_SCOPE_ID, 'snippet', 'shared', 5_000);
    const added = await repo.previewContentVersion(ctx);
    expect(added).not.toBe(before);
    await db.update(rows).set({ updatedAt: new Date(6_000) }).where(eq(rows.projectId, GLOBAL_SCOPE_ID)); // an admin edits it
    expect(await repo.previewContentVersion(ctx)).not.toBe(added);
  });

  it('ignores another project\'s content, and is "empty" without content of its own, shared snippets or not', async () => {
    const other = await new ProjectRepository(db).create({ name: 'B', slug: 'b' });
    await seed(GLOBAL_SCOPE_ID, 'snippet', 'shared', 5_000);
    await db.delete(rows).where(eq(rows.projectId, ctx.projectId)); // a new project starts with seeded rows
    expect(await repo.previewContentVersion(ctx)).toBe('empty');
    await seed(ctx.projectId, 'page', 'home', 1_000);
    const before = await repo.previewContentVersion(ctx);
    expect(before).not.toBe('empty');
    await seed(other.id, 'page', 'theirs', 9_000);
    expect(await repo.previewContentVersion(ctx)).toBe(before);
  });
});
