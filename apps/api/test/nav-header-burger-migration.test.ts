import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { GLOBAL_SNIPPETS } from '@sitewright/core';
import { makeTestDb } from './helpers.js';

const SQL = fileURLToPath(new URL('../drizzle/0062_nav_header_burger_icon.sql', import.meta.url));

/** The shipped migration statement, comments stripped — exactly what runs on an update. */
async function migrationSql(): Promise<string> {
  const raw = await readFile(SQL, 'utf8');
  return raw.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n').trim();
}

const current = GLOBAL_SNIPPETS.find((s) => s.name === 'nav-header')!.source;
/** What every instance seeded before this release holds. */
const asSeeded = current.replace('{{sw-icon "list:bold" "h-6 w-6"}}', '{{sw-icon "list" "h-6 w-6"}}');

async function migrate(projectId: string, source: string): Promise<{ source: string; updatedAt: number; name: string }> {
  const db = await makeTestDb();
  await db.run(`INSERT INTO projects (id, name, slug, created_at) VALUES ('${projectId}','P','p',0)`);
  const data = JSON.stringify({ id: 'nav-header', name: 'nav-header', source }).replaceAll("'", "''");
  await db.run(
    `INSERT INTO content (id, project_id, kind, entity_id, scope, data, created_at, updated_at)
     VALUES ('row', '${projectId}', 'snippet', 'nav-header', '', '${data}', 5, 5)`,
  );
  const sql = await migrationSql();
  await db.run(sql);
  await db.run(sql); // a second run changes nothing more
  const [row] = await db.all<{ data: string; updated_at: number }>(`SELECT data, updated_at FROM content WHERE id='row'`);
  const parsed = JSON.parse(row!.data) as { source: string; name: string };
  return { source: parsed.source, name: parsed.name, updatedAt: row!.updated_at };
}

describe('0062 nav-header burger icon', () => {
  it('turns the seeded library copy into exactly what a new instance is seeded with', async () => {
    expect(asSeeded).not.toBe(current); // the line the migration looks for is still the one that ships
    const out = await migrate('__global__', asSeeded);
    expect(out.source).toBe(current);
    expect(out.name).toBe('nav-header');
  });

  it('★ does not move updated_at: an upgrade must not mark sites as having changes to publish', async () => {
    expect((await migrate('__global__', asSeeded)).updatedAt).toBe(5);
  });

  it('leaves a menu button an admin rewrote alone', async () => {
    const own = asSeeded.replace('class="btn btn-ghost btn-square" aria-hidden="true">{{sw-icon "list"', 'class="my-burger" aria-hidden="true">{{sw-icon "list"');
    expect(own).not.toBe(asSeeded);
    expect((await migrate('__global__', own)).source).toBe(own);
  });

  it('leaves a project’s own snippet of that name alone', async () => {
    expect((await migrate('p1', asSeeded)).source).toBe(asSeeded);
  });
});
