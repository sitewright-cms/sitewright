import { describe, it, expect, beforeEach, vi } from 'vitest';
import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import type { StockProviderName, MediaAsset, MediaFolderRecord } from '@sitewright/schema';
import type { ContentChange } from '../src/lib/use-project-events';

const listMedia = vi.fn();
const listMediaFolders = vi.fn();
const stockProviders = vi.fn();
const createMediaFolder = vi.fn();
const renameMediaFolder = vi.fn();
const copyMediaFolder = vi.fn();
const deleteMediaFolder = vi.fn();
const patchMedia = vi.fn();
const copyMedia = vi.fn();
const deleteMedia = vi.fn();
const replaceMediaContent = vi.fn();
const uploadMedia = vi.fn();

vi.mock('../src/api', () => ({
  api: {
    listMedia: () => listMedia(),
    listMediaFolders: () => listMediaFolders(),
    uploadMedia: (...a: unknown[]) => uploadMedia(...a),
    deleteMedia: (...a: unknown[]) => deleteMedia(...a),
    replaceMediaContent: (...a: unknown[]) => replaceMediaContent(...a),
    patchMedia: (...a: unknown[]) => patchMedia(...a),
    copyMedia: (...a: unknown[]) => copyMedia(...a),
    createMediaFolder: (...a: unknown[]) => createMediaFolder(...a),
    renameMediaFolder: (...a: unknown[]) => renameMediaFolder(...a),
    copyMediaFolder: (...a: unknown[]) => copyMediaFolder(...a),
    deleteMediaFolder: (...a: unknown[]) => deleteMediaFolder(...a),
    stockProviders: () => stockProviders(),
    searchStock: vi.fn(),
    importStock: vi.fn(),
  },
}));

// The live stream is pushed by hand: the module that owns the EventSource is replaced.
const live = vi.hoisted(() => ({ emit: null as ((c: ContentChange) => void) | null }));
vi.mock('../src/lib/use-project-events', () => ({
  useProjectEvents: (_projectId: string, listener: (c: ContentChange) => void) => {
    live.emit = listener;
  },
}));

import { FileBrowser } from '../src/views/files/FileBrowser';

const project = { id: 'p', name: 'Acme', slug: 'acme', role: 'owner' as const };

const image: MediaAsset = {
  kind: 'image',
  id: 'img1',
  filename: 'hero.png',
  folder: '',
  bytes: 2048,
  format: 'png',
  width: 100,
  height: 100,
  hasAlpha: false,
  animated: false,
  original: 'hero.png',
  url: '/media/p/img1/hero.png',
};
const file: MediaAsset = {
  kind: 'file',
  id: 'file1',
  filename: 'brochure.pdf',
  folder: '',
  bytes: 1048576,
  contentType: 'application/pdf',
  storedName: 'brochure.pdf',
  url: '/media/p/file1/file/brochure.pdf',
};
const nested: MediaAsset = { ...file, id: 'file2', filename: 'q4.pdf', folder: 'Docs', storedName: 'q4.pdf', url: '/media/p/file2/file/q4.pdf' };
const emptyFolder: MediaFolderRecord = { id: 'fr1', path: 'Empty' };

beforeEach(() => {
  vi.clearAllMocks();
  listMedia.mockResolvedValue({ items: [image, file, nested] });
  listMediaFolders.mockResolvedValue({ items: [emptyFolder] });
  stockProviders.mockResolvedValue({ providers: [{ name: 'openverse' as StockProviderName, available: true, requiresKey: false }] });
  createMediaFolder.mockResolvedValue({ ok: true });
  renameMediaFolder.mockResolvedValue({ ok: true });
  copyMediaFolder.mockResolvedValue({ ok: true });
  deleteMediaFolder.mockResolvedValue(undefined);
  patchMedia.mockResolvedValue({ item: image });
  copyMedia.mockResolvedValue({ item: image });
  deleteMedia.mockResolvedValue(undefined);
  uploadMedia.mockResolvedValue(undefined);
  replaceMediaContent.mockResolvedValue({ item: image, previous: { bytes: 2048, width: 100, height: 100 }, snapshotId: 'snap1' });
});

// jsdom reports no layout and loads no CSS, so the separator between a control's child texts
// is not something it can get right: dom-accessibility-api only spaces children it sees as
// non-inline, jsdom 25 reported every element's computed `display` as '' (so everything looked
// block-level and every name came out spaced) and jsdom 30 reports the real value, running
// sibling <span>s together. The browser DOES space these — the real CSS makes the wrappers
// flex — so the query stays whole-name and exact, and only the gap is made optional.
describe('FileBrowser (Assets)', () => {
  it('defaults to LIST view and shows assets + folders (incl. a persisted empty folder)', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    expect(screen.getByLabelText('Upload files')).toHaveAttribute('multiple');
    // …but the native control is hidden: the visible affordance is the branded button.
    expect(screen.getByLabelText('Upload files')).toHaveClass('hidden');
    expect(screen.getByRole('button', { name: 'Upload files' })).toBeInTheDocument();
    // List view is the default → a table with a Size column.
    expect(await screen.findByRole('columnheader', { name: 'Size' })).toBeInTheDocument();
    // Await the asset row itself: the table shell (and its 'Size' header) can render before
    // the async asset load resolves, so don't assume the rows are present yet.
    expect(await screen.findByRole('button', { name: 'hero.png' })).toBeInTheDocument();
    expect(within(screen.getByRole('table')).getByText('application/pdf')).toBeInTheDocument();
    // brochure.pdf (1 MB) AND the Docs folder (its 1 MB q4.pdf) both show a size now.
    expect(screen.getAllByText('1.0 MB')).toHaveLength(2);
    // The empty folder record persists into the list (the bug fix).
    expect(screen.getByRole('button', { name: 'Empty' })).toBeInTheDocument();
    // The nested asset is filed away under Docs (a folder), not shown at root.
    expect(screen.queryByRole('button', { name: 'q4.pdf' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Docs' })).toBeInTheDocument();
  });

  it('navigates into a folder and back via the breadcrumb', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Docs' }));
    expect(await screen.findByRole('button', { name: 'q4.pdf' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'brochure.pdf' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Assets' }));
    expect(await screen.findByRole('button', { name: 'brochure.pdf' })).toBeInTheDocument();
  });

  it('creates a new folder through the modal → createMediaFolder', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });
    fireEvent.click(screen.getByRole('button', { name: '+ New folder' }));
    const field = await screen.findByLabelText('Folder name'); // the modal prompt
    fireEvent.change(field, { target: { value: 'Brand' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(createMediaFolder).toHaveBeenCalledWith('p', 'Brand'));
  });

  it('renaming a folder that could not re-file every asset says so, by name — and still refreshes', async () => {
    // The server re-roots the folder and re-files its assets one by one; one it could not move stays under
    // the old name. `ok: false` plus `failed` — not a silent success.
    renameMediaFolder.mockResolvedValue({ ok: false, moved: [], failed: [{ id: 'file2', error: 'the entity kept changing' }] });
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });
    const loadsBefore = listMedia.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: 'Rename Docs' }));
    fireEvent.change(await screen.findByLabelText('Folder name'), { target: { value: 'Papers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('1 file could not be moved — try again (q4.pdf).')).toBeInTheDocument();
    expect(renameMediaFolder).toHaveBeenCalledWith('p', 'Docs', 'Papers');
    expect(listMedia.mock.calls.length).toBeGreaterThan(loadsBefore); // the folder DID move: show it
  });

  it('a folder rename that re-filed everything shows no error', async () => {
    renameMediaFolder.mockResolvedValue({ ok: true, moved: ['file2'], failed: [] });
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });
    fireEvent.click(screen.getByRole('button', { name: 'Rename Docs' }));
    fireEvent.change(await screen.findByLabelText('Folder name'), { target: { value: 'Papers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(renameMediaFolder).toHaveBeenCalledWith('p', 'Docs', 'Papers'));
    await waitFor(() => expect(listMedia.mock.calls.length).toBeGreaterThan(1));
    expect(screen.queryByText(/could not be moved/)).toBeNull();
  });

  it('indicates folder sizes (the recursive total of the assets inside)', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    const docsRow = (await screen.findByRole('button', { name: 'Docs' })).closest('tr')!;
    expect(within(docsRow).getByText('1.0 MB')).toBeInTheDocument(); // q4.pdf lives under Docs
    const emptyRow = screen.getByRole('button', { name: 'Empty' }).closest('tr')!;
    expect(within(emptyRow).getByText('0 B')).toBeInTheDocument();
  });

  it('sorts by Size when its column header is clicked (default is name-ascending)', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    const before = (a: HTMLElement, b: HTMLElement) =>
      Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
    // Default name-ascending: brochure.pdf precedes hero.png.
    const hero = await screen.findByRole('button', { name: 'hero.png' });
    expect(before(screen.getByRole('button', { name: 'brochure.pdf' }), hero)).toBe(true);
    // Sort by size ascending: the 2 KB image now precedes the 1 MB pdf.
    fireEvent.click(screen.getByRole('button', { name: 'Size' }));
    expect(before(screen.getByRole('button', { name: 'hero.png' }), screen.getByRole('button', { name: 'brochure.pdf' }))).toBe(true);
  });

  it('searches files and folders by name (a result carries its folder location)', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });
    fireEvent.change(screen.getByLabelText('Search assets by name'), { target: { value: 'hero' } });
    // The name-cell button now reads "<filename> in <folder>" (the location subtitle).
    expect(screen.getByRole('button', { name: /^hero\.png\s*in Assets$/ })).toBeInTheDocument();
    expect(screen.queryByText('brochure.pdf')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Docs' })).toBeNull(); // folders are filtered too
  });

  it('search is GLOBAL: surfaces a file from another folder at the root, showing where it lives', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });
    // q4.pdf lives in Docs; at the root it is NOT listed until a global search surfaces it.
    expect(screen.queryByText('q4.pdf')).toBeNull();
    fireEvent.change(screen.getByLabelText('Search assets by name'), { target: { value: 'q4' } });
    expect(await screen.findByRole('button', { name: /^q4\.pdf\s*in Docs$/ })).toBeInTheDocument();
    expect(screen.getByText('in Docs')).toBeInTheDocument(); // the result shows its folder location
  });

  it('clears the search when navigating into a folder (no silent stale filter)', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });
    // Search for something that only matches a folder, then open it.
    fireEvent.change(screen.getByLabelText('Search assets by name'), { target: { value: 'Docs' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Docs' }));
    // Inside Docs: q4.pdf (which would NOT match the old "Docs" query) is visible → search was reset.
    expect(await screen.findByRole('button', { name: 'q4.pdf' })).toBeInTheDocument();
    expect((screen.getByLabelText('Search assets by name') as HTMLInputElement).value).toBe('');
  });

  it('downloads an asset via a blob fetch (forces the download dialog, never a new tab)', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, blob: async () => new Blob(['x']) });
    vi.stubGlobal('fetch', fetchMock);
    (URL as unknown as { createObjectURL: () => string }).createObjectURL = () => 'blob:x';
    (URL as unknown as { revokeObjectURL: () => void }).revokeObjectURL = () => {};
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Download brochure.pdf' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/media/p/file1/file/brochure.pdf'));
    vi.unstubAllGlobals();
  });

  it('renames a file through the prompt dialog → patchMedia', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rename brochure.pdf' }));
    // The prompt dialog appears, pre-filled; change + save.
    const field = await screen.findByLabelText('Display name');
    fireEvent.change(field, { target: { value: 'flyer.pdf' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(patchMedia).toHaveBeenCalledWith('p', 'file1', { filename: 'flyer.pdf' }));
  });

  it('copies a file URL to the clipboard (one click, replaces the old duplicate action)', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<FileBrowser projectId={project.id} mode="manage" />);
    // The old "Copy" (duplicate) action is gone; the new one copies the URL.
    expect(screen.queryByRole('button', { name: 'Copy brochure.pdf' })).toBeNull();
    fireEvent.click(await screen.findByRole('button', { name: 'Copy URL of brochure.pdf' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('/media/p/file1/file/brochure.pdf'));
    expect(copyMedia).not.toHaveBeenCalled(); // no server-side duplicate
  });

  it('offers copyable embed URLs (default + original + sizes) in the image preview', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name: 'hero.png' }));
    const dialog = await screen.findByRole('dialog', { name: 'hero.png' });
    expect(within(dialog).getByText('Embed URLs')).toBeInTheDocument();
    // The Original chip copies the raw-source URL (the hint moved into a DaisyUI tooltip; the
    // accessible name carries the variant + URL).
    fireEvent.click(within(dialog).getByRole('button', { name: 'Copy Original URL: /media/p/img1/hero.png?size=original' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('/media/p/img1/hero.png?size=original'));
  });

  it('the rename dialog explains the name is the alt text (image) and shows the filename helper', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Rename hero.png' }));
    await screen.findByLabelText('Display name');
    expect(screen.getByText('alt text')).toBeInTheDocument();
    expect(screen.getByText('{{sw-image}}')).toBeInTheDocument();
    expect(screen.getByText('{{this.filename}}')).toBeInTheDocument();
  });

  it('deletes a file only after the confirm dialog', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete brochure.pdf' }));
    expect(deleteMedia).not.toHaveBeenCalled(); // not until confirmed
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(deleteMedia).toHaveBeenCalledWith('p', 'file1'));
  });

  it('deletes a folder recursively, warning how many items are inside', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete Docs' }));
    // The confirm dialog states the cascade (1 file under Docs) and that it's recoverable.
    expect(await screen.findByText(/moves 1 file.*to the Recycle Bin/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Delete all' }));
    await waitFor(() => expect(deleteMediaFolder).toHaveBeenCalledWith('p', 'Docs'));
  });

  it('opens an image in an IN-APP preview modal (not a new tab)', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name: 'hero.png' }));
    const dialog = await screen.findByRole('dialog', { name: 'hero.png' });
    expect(within(dialog).getByRole('img')).toHaveAttribute('src', '/media/p/img1/hero.png');
  });

  it('opens the stock-image search in a modal scoped to the current folder', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Search stock images' }));
    expect(await screen.findByRole('dialog', { name: /Search stock images/ })).toBeInTheDocument();
    await waitFor(() => expect(stockProviders).toHaveBeenCalled());
  });
});

// ── Scale: a DHPS-sized media library ────────────────────────────────────────────────────────────
// Measured on a deployed instance with 3,000 assets in one folder: 75,686 DOM nodes and 3,000 <img>
// elements, a 78MB JS heap, ~334ms per search keystroke. The API side was never the problem
// (0.84MB in 42ms) — the browser was.

const many = (n: number): MediaAsset[] =>
  Array.from({ length: n }, (_, i) => ({
    ...image,
    id: `m${i}`,
    filename: `photo-${String(i).padStart(4, '0')}.png`,
    url: `/media/p/m${i}/photo-${String(i).padStart(4, '0')}.png`,
  }));

/**
 * jsdom does no layout, so every measured height is 0 and the virtualiser takes its deliberate
 * render-everything fallback. Stub a realistic list geometry, or a test that claims to prove windowing
 * proves only that the fallback works — the exact silent-no-op this feature shipped once already.
 */
const ROW_H = 44;
function stubListGeometry(): void {
  vi.spyOn(window, 'innerHeight', 'get').mockReturnValue(900);
  // O(1): walk backwards over previous siblings rather than materialising the whole child list for
  // every read. jsdom's own getter is a no-op, so the cost of the STUB is what would dominate.
  vi.spyOn(HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
    if (!this.hasAttribute('data-virtual-row')) return 0;
    let idx = 0;
    for (let prev = this.previousElementSibling; prev; prev = prev.previousElementSibling) {
      if (prev.hasAttribute('data-virtual-row')) idx += 1;
    }
    return idx * ROW_H;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(ROW_H);
}

describe('FileBrowser at media-library scale', () => {
  it('★ asks for the SMALLEST thumbnail rung, not the 2400px original', async () => {
    // A bare media URL serves the `xl` (2400px) variant by default — the file manager was painting a
    // 32px list icon from it. Measured on a photo-like source: sm 36KB vs xl 2,120KB. The LIST now
    // asks for `xs` (150px), which still covers the 4x hover zoom on a 32px box; the GRID tile keeps
    // `sm` because it paints at 96px and the zoom takes it to ~384px.
    render(<FileBrowser projectId={project.id} mode="manage" />);
    // Wait for the ROW, then read its thumbnail. The thumbnail is decorative (`alt=""`), which gives it
    // no `img` role — so the `findByRole('img')` this used to open with could never match: it sat out
    // the whole async-query timeout and only then fell back to the selector below. That made this the
    // slowest test in the suite by construction (15s, once that ceiling went to 15s), 5s short of the
    // test timeout, and red on any CI runner that was a little starved.
    await screen.findByText('hero.png');
    const el = document.querySelector('img');
    expect(el, 'the list row renders a thumbnail').toBeTruthy();
    expect((el as HTMLImageElement).getAttribute('src')).toBe(`${image.url}?size=xs`);
  });

  it('★ renders only a WINDOW of a long list, not every row', async () => {
    stubListGeometry();
    listMedia.mockResolvedValue({ items: many(300) });
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByText('photo-0000.png');
    const rows = document.querySelectorAll('tr[data-virtual-row]');
    expect(rows.length, 'a windowed list must not mount all 300 rows').toBeLessThan(300);
    expect(rows.length).toBeGreaterThan(0);
  });

  it('keeps a SHORT list on exactly the code path it had before', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByText('hero.png');
    // 3 assets: no spacers, nothing skipped.
    expect(document.querySelectorAll('[data-virtual-spacer]').length).toBe(0);
    expect(screen.getByText('brochure.pdf')).toBeInTheDocument();
  });

  it('★ reserves the skipped height, so the scrollbar still spans the whole library', async () => {
    stubListGeometry();
    listMedia.mockResolvedValue({ items: many(300) });
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByText('photo-0000.png');
    const spacers = [...document.querySelectorAll('[data-virtual-spacer]')];
    expect(spacers.length, 'the skipped rows must still occupy their height').toBeGreaterThan(0);
    // ★ A <tr>, never a <div>: anything else inside <tbody> is invalid HTML and the browser hoists it
    // out of the table, silently losing the reserved height.
    for (const el of spacers) expect(el.tagName).toBe('TR');
    // The list spacer carries its height on the <td> (a <tr> cannot be sized directly); the grid one
    // carries it on the element itself. Read whichever actually has it.
    const heightOf = (el: Element): number => {
      const own = Number.parseInt((el as HTMLElement).style.height || '0', 10);
      if (own > 0) return own;
      const cell = el.firstElementChild as HTMLElement | null;
      return Number.parseInt(cell?.style.height || '0', 10);
    };
    const reserved = spacers.reduce((n, el) => n + heightOf(el), 0);
    expect(reserved, '300 rows at 44px is ~13,200px of list').toBeGreaterThan(8_000);
  });
});

// ── REGRESSION: the SPA went blank on the way back out of a folder ───────────────────────────────
//
// Reported from a real project: open the File Manager, enter a folder, click the "Assets" crumb to go
// back — blank page, React error #185 ("Maximum update depth exceeded"). The folder held enough assets
// to virtualise (>80 rows) and the root holds only a handful, so the click flips the virtualiser from
// active to inactive in the same commit that changes the row count. This drives exactly those steps.
describe('navigating back to the Assets root', () => {
  /** One folder with enough rows to virtualise, and almost nothing at the root. */
  function bigLibrary(): MediaAsset[] {
    const many = Array.from({ length: 400 }, (_, i) => ({
      ...image,
      id: `deep${i}`,
      filename: `photo-${String(i).padStart(3, '0')}.png`,
      folder: 'gallery',
      url: `/media/p/deep${i}/photo-${i}.png`,
    }));
    return [{ ...image, id: 'root1', filename: 'crest.png', folder: '' }, ...many];
  }

  beforeEach(() => {
    listMedia.mockResolvedValue({ items: bigLibrary() });
    listMediaFolders.mockResolvedValue({ items: [] as MediaFolderRecord[] });
    stockProviders.mockResolvedValue({ providers: [] as StockProviderName[] });
  });

  it('goes in and back out again without crashing', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByText('gallery');

    fireEvent.click(screen.getByText('gallery'));
    await waitFor(() => expect(screen.getByText(/photo-000/)).toBeTruthy());

    // Back to the root via the crumb — the step that went blank.
    fireEvent.click(screen.getByRole('button', { name: 'Assets' }));
    await waitFor(() => expect(screen.getByText('gallery')).toBeTruthy());
    expect(screen.getByText('crest.png')).toBeTruthy();
  });
});

/**
 * "Replace file" swaps the bytes BEHIND an asset, keeping its id and URL. It is deliberately a
 * different thing from the page editor's "Replace image" picker, which repoints one `<img>` at a
 * different asset — hence the distinct label, and hence the aspect-ratio warning: nothing else tells
 * the author that every page using this asset is about to reflow.
 */
describe('FileBrowser — replace a file in place', () => {
  it('sends the picked file to replaceMediaContent, filtered to the asset’s own extension', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });

    fireEvent.click(screen.getByRole('button', { name: 'Replace hero.png' }));
    const input = screen.getByLabelText('Replace file') as HTMLInputElement;
    // The server refuses a format change, so the picker never offers one.
    await waitFor(() => expect(input).toHaveAttribute('accept', '.png'));

    const png = new File([new Uint8Array([1, 2, 3])], 'new-hero.png', { type: 'image/png' });
    Object.defineProperty(input, 'files', { value: [png], configurable: true });
    fireEvent.change(input);

    await waitFor(() => expect(replaceMediaContent).toHaveBeenCalledWith('p', 'img1', png));
  });

  it('warns when the replacement has a different aspect ratio', async () => {
    uploadMedia.mockResolvedValue(undefined);
  replaceMediaContent.mockResolvedValue({
      item: { ...image, width: 100, height: 300 },
      previous: { bytes: 2048, width: 100, height: 100 },
      snapshotId: 'snap1',
    });
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });

    fireEvent.click(screen.getByRole('button', { name: 'Replace hero.png' }));
    const input = screen.getByLabelText('Replace file') as HTMLInputElement;
    Object.defineProperty(input, 'files', {
      value: [new File([new Uint8Array([1])], 'tall.png', { type: 'image/png' })],
      configurable: true,
    });
    fireEvent.change(input);

    const note = await screen.findByRole('status');
    expect(note).toHaveTextContent('100×300');
    expect(note).toHaveTextContent('reflow');
  });

  it('surfaces the server’s refusal instead of failing silently', async () => {
    replaceMediaContent.mockRejectedValue(new Error('a replacement must keep the .png extension (got .jpg)'));
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });

    fireEvent.click(screen.getByRole('button', { name: 'Replace hero.png' }));
    const input = screen.getByLabelText('Replace file') as HTMLInputElement;
    Object.defineProperty(input, 'files', {
      value: [new File([new Uint8Array([1])], 'wrong.jpg', { type: 'image/jpeg' })],
      configurable: true,
    });
    fireEvent.change(input);

    expect(await screen.findByText(/must keep the \.png extension/)).toBeInTheDocument();
  });

  it('offers no Replace action for a FONT — a family is many files', async () => {
    const font = {
      kind: 'font' as const,
      id: 'f1',
      filename: 'Inter',
      folder: '',
      bytes: 1000,
      family: 'Inter',
      fallback: 'sans-serif' as const,
      source: { kind: 'upload' as const },
      files: [{ file: 'inter-400.woff2', weight: 400, style: 'normal' as const, format: 'woff2' as const }],
      url: '/media/p/f1/inter-400.woff2',
    } as unknown as MediaAsset;
    listMedia.mockResolvedValue({ items: [font] });
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'Inter' });
    expect(screen.queryByRole('button', { name: 'Replace Inter' })).toBeNull();
  });
});

/**
 * File Manager toolbar + drop-zone UX.
 *
 * The native `<input type=file>` cannot be styled — its browser-drawn "Choose files" control was the
 * one piece of unbranded chrome in the manager. It stays in the DOM (hidden) so it remains the
 * accessible control and still what a test drives; a branded button forwards the click.
 */
describe('FileBrowser — upload affordance and drop zone', () => {
  it('hides the native input behind a branded button that forwards the click', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });

    const input = screen.getByLabelText('Upload files') as HTMLInputElement;
    expect(input).toHaveClass('hidden');

    const btn = screen.getByRole('button', { name: 'Upload files' });
    // The platform's primary styling: brand gradient + the waves ripple.
    expect(btn.className).toContain('sw-brand-gradient');
    expect(btn.className).toContain('waves-effect');

    const clicked = vi.fn();
    input.addEventListener('click', clicked);
    fireEvent.click(btn);
    expect(clicked).toHaveBeenCalled();
  });

  it('puts Upload / Search stock / Search unused on one row', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });
    const upload = screen.getByRole('button', { name: 'Upload files' });
    const stock = screen.getByRole('button', { name: 'Search stock images' });
    const unused = screen.getByRole('button', { name: 'Search for unused files' });
    // Same flex row ⇒ same parent element.
    expect(stock.parentElement).toBe(upload.parentElement);
    expect(unused.parentElement).toBe(upload.parentElement);
    expect(upload.parentElement?.className).toContain('flex');
  });

  it('outlines the whole manager while FILES are dragged over it, and clears on drop', async () => {
    const { container } = render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });
    const pane = container.firstElementChild as HTMLElement;
    expect(pane.getAttribute('data-file-drag')).toBeNull();

    fireEvent.dragEnter(pane, { dataTransfer: { types: ['Files'], files: [] } });
    expect(pane.getAttribute('data-file-drag')).toBe('over');
    expect(pane.className).toContain('outline-dashed');

    fireEvent.drop(pane, { dataTransfer: { types: ['Files'], files: [] } });
    expect(pane.getAttribute('data-file-drag')).toBeNull();
  });

  it('does NOT outline the pane for an internal asset move (that has its own row highlight)', async () => {
    const { container } = render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });
    const pane = container.firstElementChild as HTMLElement;
    // An internal drag carries no 'Files' type — outlining the whole pane would wrongly say
    // "drop anywhere", when a move needs a specific target folder.
    fireEvent.dragEnter(pane, { dataTransfer: { types: ['text/plain'], files: [] } });
    expect(pane.getAttribute('data-file-drag')).toBeNull();
  });

  it('keeps the outline while the pointer crosses child rows (enter/leave depth)', async () => {
    const { container } = render(<FileBrowser projectId={project.id} mode="manage" />);
    const row = await screen.findByRole('button', { name: 'hero.png' });
    const pane = container.firstElementChild as HTMLElement;
    const dt = { types: ['Files'], files: [] };

    fireEvent.dragEnter(pane, { dataTransfer: dt });
    fireEvent.dragEnter(row, { dataTransfer: dt }); // moving onto a descendant…
    fireEvent.dragLeave(pane, { dataTransfer: dt }); // …fires leave for the ancestor
    // Naive boolean tracking would drop the outline here, mid-drag.
    expect(pane.getAttribute('data-file-drag')).toBe('over');

    fireEvent.dragLeave(row, { dataTransfer: dt });
    expect(pane.getAttribute('data-file-drag')).toBeNull();
  });
});

/**
 * Upload progress. A batch can take minutes (uploadBatch waits out 429s), and the previous signal was
 * one line of small print that scrolled away. The modal auto-closes on success so a clean run costs no
 * click, and is held open ONLY on failure — the one case with something to read.
 */
describe('FileBrowser — upload progress modal', () => {
  const pick = (name = 'a.png') =>
    new File([new Uint8Array([1, 2, 3])], name, { type: 'image/png' });

  function drop(files: File[]) {
    const input = screen.getByLabelText('Upload files') as HTMLInputElement;
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    fireEvent.change(input);
  }

  it('shows progress while uploading and auto-closes on success', async () => {
    let release!: () => void;
    uploadMedia.mockImplementation(() => new Promise<void>((res) => { release = () => res(); }));
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });

    drop([pick()]);
    expect(await screen.findByRole('dialog', { name: /Uploading files/i })).toBeInTheDocument();

    release();
    // Success ⇒ unmounted without any interaction.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /Uploading files/i })).toBeNull());
  });

  it('stays open naming what failed, and closes on demand', async () => {
    uploadMedia.mockRejectedValue(new Error('nope')); // non-transient ⇒ no retry wait
    render(<FileBrowser projectId={project.id} mode="manage" />);
    await screen.findByRole('button', { name: 'hero.png' });

    drop([pick('broken.png')]);

    const dialog = await screen.findByRole('dialog', { name: /errors/i });
    expect(dialog).toHaveTextContent('broken.png'); // the NAME, not just a count
    fireEvent.click(within(dialog).getByRole('button', { name: 'Dismiss' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /errors/i })).toBeNull());
  });
});

/**
 * Stepping through a folder from the preview.
 *
 * The sibling list is the SAME one the rows are built from, so it carries the active folder, the
 * search filter and the chosen sort — stepping in any other order would move through a sequence the
 * author cannot see.
 */
describe('FileBrowser — image preview navigation', () => {
  const img = (id: string, filename: string): MediaAsset => ({
    ...(image as MediaAsset & { kind: 'image' }),
    id,
    filename,
    original: filename,
    url: `/media/p/${id}/${filename}`,
  });

  const three = [img('i1', 'a.png'), img('i2', 'b.png'), img('i3', 'c.png')];

  async function openFirst(items: MediaAsset[] = three) {
    listMedia.mockResolvedValue({ items });
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name: 'a.png' }));
    return screen.findByRole('dialog');
  }

  it('shows chevrons and a position counter, with prev disabled on the first image', async () => {
    const dialog = await openFirst();
    expect(within(dialog).getByRole('button', { name: 'Previous image' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Next image' })).toBeEnabled();
    expect(dialog).toHaveTextContent('1 of 3');
  });

  it('steps forward and back with the chevrons', async () => {
    const dialog = await openFirst();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next image' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('2 of 3');

    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Previous image' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('1 of 3');
  });

  it('disables next on the last image (ends do not wrap — the counter says where you are)', async () => {
    const dialog = await openFirst();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next image' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Next image' }));
    const last = screen.getByRole('dialog');
    expect(last).toHaveTextContent('3 of 3');
    expect(within(last).getByRole('button', { name: 'Next image' })).toBeDisabled();
  });

  it('navigates with the arrow keys wherever focus is', async () => {
    await openFirst();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(await screen.findByRole('dialog')).toHaveTextContent('2 of 3');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(await screen.findByRole('dialog')).toHaveTextContent('1 of 3');
  });

  it('ignores arrows aimed at a text field, and modified arrows', async () => {
    await openFirst();
    const typing = document.createElement('input');
    document.body.appendChild(typing);
    fireEvent.keyDown(typing, { key: 'ArrowRight' }); // caret movement, not navigation
    expect(screen.getByRole('dialog')).toHaveTextContent('1 of 3');
    fireEvent.keyDown(window, { key: 'ArrowRight', metaKey: true }); // a browser/OS shortcut
    expect(screen.getByRole('dialog')).toHaveTextContent('1 of 3');
    typing.remove();
  });

  it('steps past non-images: a PDF between two pictures is skipped', async () => {
    const dialog = await openFirst([three[0]!, file, three[1]!]);
    // The preview cannot render a PDF (clicking one downloads it), so it is not a stop on the way.
    expect(dialog).toHaveTextContent('1 of 2');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next image' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('b.png');
  });

  it('offers no counter when the folder holds a single image', async () => {
    const dialog = await openFirst([three[0]!]);
    expect(dialog).not.toHaveTextContent('1 of 1');
    expect(within(dialog).getByRole('button', { name: 'Next image' })).toBeDisabled();
    expect(within(dialog).getByRole('button', { name: 'Previous image' })).toBeDisabled();
  });
});

/**
 * Videos (and audio, the same asset kind) open in the library's own modal, as images do: played in
 * place, with their type, size and embed URL, stepping through the folder's videos. They used to open
 * in a new tab, which left the editor to watch a clip.
 */
describe('FileBrowser — video preview', () => {
  const vid = (id: string, filename: string, extra: Partial<MediaAsset & { kind: 'video' }> = {}): MediaAsset => ({
    kind: 'video',
    id,
    filename,
    folder: '',
    bytes: 3 * 1048576,
    contentType: 'video/mp4',
    storedName: filename,
    url: `/media/p/${id}-${filename}`,
    ...extra,
  });
  const clipA = vid('v1', 'a-clip.mp4', { width: 1280, height: 720, poster: 'img1' });
  const clipB = vid('v2', 'b-clip.mp4');
  const song = vid('a1', 'c-song.mp3', { contentType: 'audio/mpeg' });

  async function open(name: string, items: MediaAsset[] = [clipA, image, clipB]) {
    listMedia.mockResolvedValue({ items });
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name }));
    return screen.findByRole('dialog', { name });
  }

  it('plays a video in an IN-APP modal, not a new tab, with its poster, type, size and embed URL', async () => {
    const opened = vi.spyOn(window, 'open').mockReturnValue(null);
    const dialog = await open('a-clip.mp4');
    expect(opened).not.toHaveBeenCalled();
    const video = dialog.querySelector('video')!;
    expect(video).toHaveAttribute('src', '/media/p/v1-a-clip.mp4');
    expect(video).toHaveAttribute('controls');
    // The poster is an image asset of the library: its URL, not its id.
    expect(video).toHaveAttribute('poster', '/media/p/img1/hero.png');
    expect(dialog).toHaveTextContent('video/mp4 · 1280×720 · 3.0 MB');
    expect(within(dialog).getByRole('button', { name: /Copy URL URL: \/media\/p\/v1-a-clip\.mp4/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('link', { name: 'Open original' })).toHaveAttribute('href', '/media/p/v1-a-clip.mp4');
    expect(within(dialog).getByRole('button', { name: 'Replace file' })).toBeInTheDocument();
    opened.mockRestore();
  });

  it('steps through the folder’s videos only, by chevron and by arrow key', async () => {
    const dialog = await open('a-clip.mp4');
    // The image between them is not a stop: the chevrons move between videos.
    expect(dialog).toHaveTextContent('1 of 2');
    expect(within(dialog).getByRole('button', { name: 'Previous video' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next video' }));
    expect(await screen.findByRole('dialog', { name: 'b-clip.mp4' })).toHaveTextContent('2 of 2');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(await screen.findByRole('dialog', { name: 'a-clip.mp4' })).toBeInTheDocument();
  });

  it('leaves the arrow keys to a focused player, which seeks with them', async () => {
    const dialog = await open('a-clip.mp4');
    fireEvent.keyDown(dialog.querySelector('video')!, { key: 'ArrowRight' });
    expect(screen.getByRole('dialog', { name: 'a-clip.mp4' })).toHaveTextContent('1 of 2');
    // The same key anywhere else still steps: the listener is there, the player is what kept it.
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(await screen.findByRole('dialog', { name: 'b-clip.mp4' })).toBeInTheDocument();
  });

  it('plays an audio file with an audio player, stepping through audio files only', async () => {
    const dialog = await open('c-song.mp3', [clipA, song, vid('a2', 'd-song.mp3', { contentType: 'audio/mpeg' })]);
    expect(dialog.querySelector('video')).toBeNull();
    expect(dialog.querySelector('audio')).toHaveAttribute('src', '/media/p/a1-c-song.mp3');
    expect(dialog.querySelector('audio')).toHaveAttribute('aria-label', 'c-song.mp3');
    expect(dialog).toHaveTextContent('audio/mpeg · 3.0 MB');
    // The video before it is not a stop: "Next audio file" leads to an audio file.
    expect(dialog).toHaveTextContent('1 of 2');
    expect(within(dialog).getByRole('button', { name: 'Previous audio file' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next audio file' }));
    expect(await screen.findByRole('dialog', { name: 'd-song.mp3' })).toBeInTheDocument();
  });

  it('shows no poster when the poster image is not in the library, and keeps the frame’s shape meanwhile', async () => {
    const dialog = await open('a-clip.mp4', [{ ...clipA, poster: 'gone' } as MediaAsset]);
    const video = dialog.querySelector('video')!;
    expect(video).not.toHaveAttribute('poster');
    expect(video).toHaveAttribute('aria-label', 'a-clip.mp4');
    expect(video.style.aspectRatio).toBe('1280 / 720');
    expect(within(dialog).getByRole('button', { name: 'Next video' })).toBeDisabled();
  });
});

/**
 * An image's ALT TEXT, set where the image is looked at. `{{sw-image}}` and every `{{#sw-folder}}`
 * gallery read the asset's stored `alt`, but until now only an MCP agent could write it — so a gallery
 * an author built by hand shipped `alt=""` on every photo.
 */
describe('FileBrowser — alt text for an image', () => {
  const described = { ...image, alt: 'A red bicycle against a white wall' } as MediaAsset;

  async function openPreview(items: MediaAsset[] = [described, file]) {
    listMedia.mockResolvedValue({ items });
    render(<FileBrowser projectId={project.id} mode="manage" />);
    fireEvent.click(await screen.findByRole('button', { name: (items[0] as MediaAsset).filename }));
    return screen.findByRole('dialog', { name: (items[0] as MediaAsset).filename });
  }
  const altField = (dialog: HTMLElement) => within(dialog).getByRole('textbox', { name: 'Alt text' });
  const saveButton = (dialog: HTMLElement) => within(dialog).getByRole('button', { name: 'Save alt text' });

  it('shows the current alt text in a labelled field that says what it is for', async () => {
    const dialog = await openPreview();
    expect(altField(dialog)).toHaveValue('A red bicycle against a white wall');
    expect(altField(dialog)).toHaveAccessibleDescription(/screen readers and search engines.*galleries use it/i);
    expect(saveButton(dialog)).toBeDisabled(); // nothing to save until it changes
  });

  it('saves an edited alt text through the media PATCH, trimmed', async () => {
    patchMedia.mockResolvedValueOnce({ item: { ...described, alt: 'A red bicycle' } });
    const dialog = await openPreview();
    fireEvent.change(altField(dialog), { target: { value: '  A red bicycle ' } });
    fireEvent.click(saveButton(dialog));

    await waitFor(() => expect(patchMedia).toHaveBeenCalledWith('p', 'img1', { alt: 'A red bicycle' }));
    expect(await within(dialog).findByText('Saved')).toBeInTheDocument();
    expect(saveButton(dialog)).toBeDisabled();
    // The library is re-read, so the saved value is what the rows and the next visit show.
    await waitFor(() => expect(listMedia).toHaveBeenCalledTimes(2));
  });

  it('saves on Enter, like the rest of the File Manager’s fields', async () => {
    const dialog = await openPreview();
    fireEvent.change(altField(dialog), { target: { value: 'A red bicycle' } });
    fireEvent.submit(altField(dialog));
    await waitFor(() => expect(patchMedia).toHaveBeenCalledWith('p', 'img1', { alt: 'A red bicycle' }));
  });

  it('CLEARS it by saving an empty field — the PATCH takes "" as "not described"', async () => {
    patchMedia.mockResolvedValueOnce({ item: image }); // the server drops the key
    const dialog = await openPreview();
    fireEvent.change(altField(dialog), { target: { value: '   ' } });
    fireEvent.click(saveButton(dialog));
    await waitFor(() => expect(patchMedia).toHaveBeenCalledWith('p', 'img1', { alt: '' }));
    expect(await within(dialog).findByText('Saved')).toBeInTheDocument();
    expect(altField(dialog)).toHaveValue('');
  });

  it('starts EMPTY for an image nobody has described yet (the file name is not shown as if it were alt text)', async () => {
    const dialog = await openPreview([image, file]);
    expect(altField(dialog)).toHaveValue('');
  });

  it('shows the server’s refusal and keeps what was typed', async () => {
    patchMedia.mockRejectedValueOnce(new Error('insufficient role for this operation'));
    const dialog = await openPreview();
    fireEvent.change(altField(dialog), { target: { value: 'A red bicycle' } });
    fireEvent.click(saveButton(dialog));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('insufficient role for this operation');
    expect(altField(dialog)).toHaveValue('A red bicycle');
    expect(within(dialog).queryByText('Saved')).toBeNull();
  });

  it('stepping to the next image shows THAT image’s alt text, not the one typed for the last', async () => {
    // Named to sort AFTER hero.png, so it is the "next" image.
    const other = { ...described, id: 'img2', filename: 'z.png', original: 'z.png', url: '/media/p/img2/z.png', alt: 'A blue door' } as MediaAsset;
    const dialog = await openPreview([described, other]);
    fireEvent.change(altField(dialog), { target: { value: 'typed, never saved' } });
    // An arrow key typed IN the field moves the caret; it does not step the preview away from the edit.
    fireEvent.keyDown(altField(dialog), { key: 'ArrowRight' });
    expect(altField(screen.getByRole('dialog'))).toHaveValue('typed, never saved');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Next image' }));
    expect(altField(await screen.findByRole('dialog', { name: 'z.png' }))).toHaveValue('A blue door');
  });

  it('★ a save still in flight when you step to the next image does not snap the preview BACK', async () => {
    const other = { ...described, id: 'img2', filename: 'z.png', original: 'z.png', url: '/media/p/img2/z.png', alt: 'A blue door' } as MediaAsset;
    let answer!: (v: { item: MediaAsset }) => void;
    patchMedia.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const dialog = await openPreview([described, other]);
    fireEvent.change(altField(dialog), { target: { value: 'A red bicycle' } });
    fireEvent.click(saveButton(dialog));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Next image' }));
    expect(await screen.findByRole('dialog', { name: 'z.png' })).toBeInTheDocument();

    await act(async () => answer({ item: { ...described, alt: 'A red bicycle' } }));
    expect(screen.getByRole('dialog', { name: 'z.png' })).toBeInTheDocument(); // still where the author went
    expect(screen.queryByRole('dialog', { name: 'hero.png' })).toBeNull();
  });

  it('announces "Saved" through a live region that is there BEFORE the save (one inserted later is often not read out)', async () => {
    const dialog = await openPreview();
    const live = within(dialog).getAllByRole('status').find((el) => el.closest('form'));
    expect(live).toBeDefined();
    expect(live).toHaveTextContent('');
    fireEvent.change(altField(dialog), { target: { value: 'A red bicycle' } });
    fireEvent.click(saveButton(dialog));
    await waitFor(() => expect(live).toHaveTextContent('Saved'));
  });
});

describe('FileBrowser — live refresh', () => {
  it('★ a bulk delete’s burst of events costs two list reads, not one per file', async () => {
    render(<FileBrowser projectId={project.id} mode="manage" />);
    expect(await screen.findByRole('button', { name: 'hero.png' })).toBeInTheDocument();
    listMedia.mockClear();
    listMediaFolders.mockClear();

    // Moving 450 files to the Recycle Bin emits one `media` event per file. Re-reading per event sent
    // ~900 requests and the session's rate limit refused most of them.
    // The first read is taken mid-delete; the trailing one sees the end state.
    listMedia.mockResolvedValueOnce({ items: [image, file] }).mockResolvedValue({ items: [file] });
    await act(async () => {
      for (let i = 0; i < 450; i += 1) live.emit!({ kind: 'media', entityId: `u${i}`, op: 'delete' });
    });

    // One read in flight, plus ONE trailing read that sees the state after every change.
    await waitFor(() => expect(screen.queryByRole('button', { name: 'hero.png' })).toBeNull());
    expect(listMedia).toHaveBeenCalledTimes(2);
    expect(listMediaFolders).toHaveBeenCalledTimes(2);
  });

  /** A response the test releases when it chooses — to make reads answer out of order. */
  function deferred<T>() {
    let resolve!: (v: T) => void;
    const promise = new Promise<T>((r) => (resolve = r));
    return { promise, resolve };
  }

  it('★ keeps the NEWEST read when the opening read answers after a live one', async () => {
    const opening = deferred<{ items: MediaAsset[] }>();
    listMedia.mockReturnValueOnce(opening.promise).mockResolvedValueOnce({ items: [image, file] });
    render(<FileBrowser projectId={project.id} mode="manage" />);

    // An agent uploads a file while the opening read is still out; the live read answers first.
    await act(async () => live.emit!({ kind: 'media', entityId: 'file1', op: 'put' }));
    expect(await screen.findByRole('button', { name: 'brochure.pdf' })).toBeInTheDocument();

    // The opening read, taken before the upload, answers last and must not hide the new file.
    await act(async () => opening.resolve({ items: [image] }));
    expect(screen.getByRole('button', { name: 'brochure.pdf' })).toBeInTheDocument();
  });
});
