import { describe, expect, it } from 'vitest';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { GLOBAL_SNIPPETS } from '@sitewright/core';
import { makeTestDb } from './helpers.js';

const at = (path: string): string => fileURLToPath(new URL(path, import.meta.url));
const MIGRATIONS = ['0062_nav_header_burger_icon', '0063_stock_header_long_names'];
const HEADERS = ['nav-header', 'navbar'] as const;

/** The shipped migration statements, comments stripped — exactly what runs on an update. */
async function statements(): Promise<string[]> {
  const all: string[] = [];
  for (const tag of MIGRATIONS) {
    const raw = await readFile(at(`../drizzle/${tag}.sql`), 'utf8');
    for (const part of raw.split('--> statement-breakpoint')) {
      all.push(part.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n').trim());
    }
  }
  return all;
}

/** A header as every instance seeded before these two migrations holds it. */
const asSeeded = (name: string): Promise<string> => readFile(at(`./fixtures/stock-header/${name}.hbs`), 'utf8');
const current = (name: string): string => GLOBAL_SNIPPETS.find((s) => s.name === name)!.source;

async function migrate(projectId: string, name: string, source: string): Promise<{ source: string; updatedAt: number; name: string }> {
  const db = await makeTestDb();
  await db.run(`INSERT INTO projects (id, name, slug, created_at) VALUES ('${projectId}','P','p',0)`);
  const data = JSON.stringify({ id: name, name, source }).replaceAll("'", "''");
  await db.run(
    `INSERT INTO content (id, project_id, kind, entity_id, scope, data, created_at, updated_at)
     VALUES ('row', '${projectId}', 'snippet', '${name}', '', '${data}', 5, 5)`,
  );
  // Twice: a second run changes nothing more.
  for (let run = 0; run < 2; run++) for (const sql of await statements()) await db.run(sql);
  const [row] = await db.all<{ data: string; updated_at: number }>(`SELECT data, updated_at FROM content WHERE id='row'`);
  const parsed = JSON.parse(row!.data) as { source: string; name: string };
  return { source: parsed.source, name: parsed.name, updatedAt: row!.updated_at };
}

describe('0062 + 0063: the stock headers in an existing library', () => {
  it.each(HEADERS)('turns the seeded %s into exactly what a new instance is seeded with', async (name) => {
    const seeded = await asSeeded(name);
    expect(seeded).not.toBe(current(name));
    const out = await migrate('__global__', name, seeded);
    expect(out.source).toBe(current(name));
    expect(out.name).toBe(name);
  });

  it.each(HEADERS)('★ does not move updated_at of %s: an upgrade must not mark sites as having changes to publish', async (name) => {
    expect((await migrate('__global__', name, await asSeeded(name))).updatedAt).toBe(5);
  });

  it('leaves a passage an admin rewrote alone, and still fixes the others', async () => {
    const seeded = await asSeeded('nav-header');
    const own = seeded.replace('<label for="sw-nav-drawer" class="btn btn-ghost btn-square" aria-hidden', '<label for="sw-nav-drawer" class="my-burger" aria-hidden');
    expect(own).not.toBe(seeded);
    const out = (await migrate('__global__', 'nav-header', own)).source;
    expect(out).toContain('class="my-burger" aria-hidden="true">{{sw-icon "list" "h-6 w-6"}}');
    expect(out).toContain('max-w-72'); // the desktop brand link is stock, so it is fixed
    // The phone bar is taken as a whole: half of it would put the theme toggle in the middle.
    expect(out).not.toContain('navbar-start w-auto');
    expect(out).toContain('<div class="navbar-end">{{sw-theme-toggle}}</div>');
  });

  it.each(HEADERS)('leaves a project’s own %s alone', async (name) => {
    const seeded = await asSeeded(name);
    expect((await migrate('p1', name, seeded)).source).toBe(seeded);
  });
});
