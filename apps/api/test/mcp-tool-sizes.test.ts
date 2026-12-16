import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeMcpToolHarness, type McpToolHarness, type ToolSize } from './mcp-tool-harness.js';

/**
 * What the heaviest MCP tools cost an agent, on a real site (the Northwind fixture), and a BUDGET per call
 * so a change that makes one of them heavier again fails here instead of in every agent's context window.
 * Tokens are estimated the way the model is billed: text at ~4 characters a token, an image by its pixels
 * (see mcp-tool-harness.ts). Run with SW_TOOL_SIZES_REPORT=1 to print the table.
 *
 * Budgets sit ~25% above what was measured when they were set (2026-12-16). A call that is large BY
 * DESIGN (the whole reference, the whole component catalog, one page's full source) has none: those are
 * the explicit, opt-in reads. Raise a budget only with a reason in the commit.
 */
const BUDGETS: Record<string, number> = {
  'list_pages {}': 17_500,
  'get_page {id, fields:[title,path,status]}': 100,
  'get_page {id, knownVersion} (unchanged)': 50,
  'get_reference {}': 700,
  'get_reference {name:"sw-icon, sw-url"}': 500,
  'get_components {}': 1_400,
  'get_components {type:"carousel", fields:[skeleton]}': 300,
  'get_guide {}': 1_000,
  'get_guide {topic:"import"}': 1_300,
  'patch_page {id, description}': 80,
  'list_revisions page home (13 edits)': 300,
  'create_media_upload {}': 250,
  'generate_image {prompt, aspect:16:9}': 600,
  // Two images (desktop, and the phone page tiled into columns) at ~1,500 tokens each, plus the summary.
  // Both are cut to fixed dimensions (a long page fills its segment), so host fonts do not move this.
  'preview_page {page:{id:"home"}}': 3_600,
};
let h: McpToolHarness;
const rows: Array<{ call: string; size: ToolSize }> = [];

async function record(call: string, name: string, args: Record<string, unknown> = {}): Promise<ToolSize> {
  const size = await h.call(name, args);
  rows.push({ call, size });
  return size;
}

beforeAll(async () => {
  h = await makeMcpToolHarness();
}, 120_000);

afterAll(async () => {
  if (process.env.SW_TOOL_SIZES_REPORT) {
    const line = (c: string, s: ToolSize) =>
      `${c.padEnd(44)} ${String(s.textChars).padStart(8)} ${String(s.images.length).padStart(4)} ${s.images
        .map((i) => `${i.width}x${i.height} ${i.mimeType.replace('image/', '')} ${Math.round(i.bytes / 1024)}K`)
        .join(', ')
        .padEnd(60)} ${String(s.tokens).padStart(7)}${s.isError ? '  ERROR' : ''}`;
    console.log(['call'.padEnd(44) + '    chars imgs images'.padEnd(74) + ' ~tokens', ...rows.map((r) => line(r.call, r.size))].join('\n'));
  }
  await h?.close();
});

/** Records a call, and fails it when it errors or goes over its budget (a call without one is only measured). */
async function within(call: string, name: string, args: Record<string, unknown> = {}): Promise<ToolSize> {
  const size = await record(call, name, args);
  expect(size.isError, `${call}: ${size.text.slice(0, 200)}`).toBe(false);
  const budget = BUDGETS[call];
  if (budget !== undefined) expect(size.tokens, `${call} costs ~${size.tokens} tokens, over its budget of ${budget}`).toBeLessThanOrEqual(budget);
  return size;
}

describe('MCP tool result sizes (one test per tool, so one regression does not hide the rest)', () => {
  it('every budget names a call this file makes', () => {
    const src = readFileSync(fileURLToPath(import.meta.url), 'utf8');
    for (const call of Object.keys(BUDGETS)) expect(src.split(`'${call}'`).length - 1, call).toBeGreaterThan(1);
  });

  it('list_pages', async () => {
    await within('list_pages {}', 'list_pages');
  });

  it('get_page: the whole page, only some fields, and an unchanged page', async () => {
    await within('get_page {id:"home"}', 'get_page', { id: 'home' });
    const pages = JSON.parse((await h.call('list_pages')).text) as Array<{ id: string }>;
    let total = 0;
    for (const p of pages) total += (await h.call('get_page', { id: p.id })).tokens;
    rows.push({ call: `get_page — mean over ${pages.length} pages`, size: { isError: false, text: '', textChars: 0, images: [], tokens: Math.round(total / pages.length) } });
    await within('get_page {id, fields:[title,path,status]}', 'get_page', { id: 'home', fields: ['title', 'path', 'status'] });
    const version = (JSON.parse((await h.call('get_page', { id: 'home', fields: ['title'] })).text) as { _version?: string })._version;
    expect(version, 'get_page carries the version').toBeTruthy();
    await within('get_page {id, knownVersion} (unchanged)', 'get_page', { id: 'home', knownVersion: version });
  });

  it('get_reference: the index, named entries, one section, all of it', async () => {
    await within('get_reference {}', 'get_reference');
    await within('get_reference {name:"sw-icon, sw-url"}', 'get_reference', { name: 'sw-icon, sw-url' });
    await within('get_reference {section:"helpers"}', 'get_reference', { section: 'helpers' });
    await within('get_reference {section:"all"}', 'get_reference', { section: 'all' });
  });

  it('get_components: the index, all, one, one with fields', async () => {
    await within('get_components {}', 'get_components');
    await within('get_components {type:"all"}', 'get_components', { type: 'all' });
    await within('get_components {type:"carousel"}', 'get_components', { type: 'carousel' });
    await within('get_components {type:"carousel", fields:[skeleton]}', 'get_components', { type: 'carousel', fields: ['skeleton'] });
  });

  it('get_guide: the index and the largest topic', async () => {
    await within('get_guide {}', 'get_guide');
    await within('get_guide {topic:"import"}', 'get_guide', { topic: 'import' });
  });

  it('patch_page, then list_revisions over its history', async () => {
    for (let i = 0; i < 12; i++) await h.call('patch_page', { page: { id: 'home', description: `Home, edit ${i}` } });
    await within('patch_page {id, description}', 'patch_page', { page: { id: 'home', description: 'Home' } });
    await within('list_revisions page home (13 edits)', 'list_revisions', { kind: 'page', id: 'home' });
  });

  it('create_media_upload and generate_image', async () => {
    await within('create_media_upload {}', 'create_media_upload');
    await within('generate_image {prompt, aspect:16:9}', 'generate_image', { prompt: 'A lighthouse at dusk, flat illustration', aspect: '16:9' });
  });

  // CI installs no browsers: there the capture cannot start, and this one skips like the other screenshot suites.
  it('preview_page: one image per viewport unless more are asked for', async (ctx) => {
    const size = await h.call('preview_page', { page: { id: 'home' } });
    if (size.images.length === 0 && /could not be taken: browserType\.launch/.test(size.text)) ctx.skip();
    rows.push({ call: 'preview_page {page:{id:"home"}}', size });
    const budget = BUDGETS['preview_page {page:{id:"home"}}']!;
    expect(size.tokens, `preview_page costs ~${size.tokens} tokens, over its budget of ${budget}`).toBeLessThanOrEqual(budget);
    expect(size.images).toHaveLength(2);
  }, 180_000);
});
