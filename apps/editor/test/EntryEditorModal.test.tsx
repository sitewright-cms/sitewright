import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { Dataset, Entry } from '@sitewright/schema';

// Mock the API so submit() resolves without a backend.
const { putEntry, listPages } = vi.hoisted(() => ({
  putEntry: vi.fn<(pid: string, e: Entry, baseVersion?: string) => Promise<unknown>>(),
  listPages: vi.fn<(pid: string) => Promise<unknown>>(),
}));
vi.mock('../src/api', () => ({
  api: { putEntry: (pid: string, e: Entry, baseVersion?: string) => putEntry(pid, e, baseVersion), listPages: (pid: string) => listPages(pid) },
}));

// Swap CodeMirror for a plain textarea so the json edit→validate flow runs in jsdom; the real
// editor is covered by the Playwright browser E2E (mirrors CodeField.test).
vi.mock('../src/lib/code-editor', () => ({
  CodeEditor: ({ value, onChange, ariaLabel }: { value: string; onChange: (v: string) => void; ariaLabel?: string }) => (
    <textarea aria-label={ariaLabel} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

import { EntryEditorModal } from '../src/views/datasets/EntryEditorModal';
import { stubMatchMedia } from './stub-match-media';

// A nested dataset: a scalar setting + a `list` of items shaped by child fields.
const dataset: Dataset = {
  id: 'hero',
  name: 'Hero',
  slug: 'hero',
  fields: [
    { name: 'show_navigation', type: 'boolean', required: false, localized: false },
    {
      name: 'slides',
      type: 'list',
      required: false,
      localized: false,
      fields: [{ name: 'caption', type: 'text', required: false, localized: false }],
    },
  ],
};
const entry: Entry = {
  id: 'h1',
  dataset: 'hero',
  status: 'published',
  values: { show_navigation: true, slides: [{ caption: 'First' }] },
};

beforeEach(() => {
  putEntry.mockReset();
  // The real helper resolves { item, version } — a bare undefined is not a shape the API can return.
  putEntry.mockResolvedValue({ item: {}, version: 'v-saved' });
  putEntry.mockResolvedValue(undefined);
  listPages.mockReset();
  listPages.mockResolvedValue({ items: [] });
});

describe('EntryEditorModal — recursive nested-list editing', () => {
  it('adds, edits, reorders, and saves list items (values stay typed/nested)', async () => {
    render(<EntryEditorModal projectId="p" dataset={dataset} entry={entry} onSaved={() => {}} onClose={() => {}} />);

    // The `list` section is collapsed by default — expand it to reveal its items.
    fireEvent.click(screen.getByRole('button', { name: /slides/i }));

    // The existing item's caption is editable (not a JSON blob); labels are item-disambiguated.
    expect((screen.getByLabelText('caption (item 1)') as HTMLInputElement).value).toBe('First');

    // Add a second item, then type into it.
    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    fireEvent.change(screen.getByLabelText('caption (item 2)'), { target: { value: 'Second' } });

    // Move the second item up → order becomes [Second, First].
    fireEvent.click(screen.getByRole('button', { name: 'Move item 2 up' }));

    // Save → the persisted entry keeps the nested array (reordered) AND the sibling scalar.
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(putEntry).toHaveBeenCalledTimes(1));
    const saved = putEntry.mock.calls[0]![1];
    expect(saved.values.slides).toEqual([{ caption: 'Second' }, { caption: 'First' }]);
    expect(saved.values.show_navigation).toBe(true);
  });

  it('removing an item drops it from the saved array', async () => {
    render(<EntryEditorModal projectId="p" dataset={dataset} entry={entry} onSaved={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /slides/i })); // expand the collapsed list
    fireEvent.click(screen.getByRole('button', { name: /add item/i }));
    fireEvent.change(screen.getByLabelText('caption (item 2)'), { target: { value: 'Second' } });
    fireEvent.click(screen.getByRole('button', { name: 'Remove item 1' })); // remove the first
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(putEntry).toHaveBeenCalledTimes(1));
    expect(putEntry.mock.calls[0]![1].values.slides).toEqual([{ caption: 'Second' }]);
  });

  it('duplicates an item directly after its source', async () => {
    render(<EntryEditorModal projectId="p" dataset={dataset} entry={entry} onSaved={() => {}} onClose={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /slides/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Duplicate item 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(putEntry).toHaveBeenCalledTimes(1));
    expect(putEntry.mock.calls[0]![1].values.slides).toEqual([{ caption: 'First' }, { caption: 'First' }]);
  });
});

const ds = (fields: Dataset['fields'], over: Partial<Dataset> = {}): Dataset => ({ id: 'd', name: 'D', slug: 'd', fields, ...over });
const row = (over: Partial<Entry>): Entry => ({ id: 'r1', dataset: 'd', status: 'draft', values: {}, ...over });

describe('EntryEditorModal — Save gating + toasts behaviour', () => {
  it('disables Save until there is a change, then keeps the modal OPEN after saving', async () => {
    const onClose = vi.fn();
    render(<EntryEditorModal projectId="p" dataset={ds([{ name: 'title', type: 'text', required: false, localized: false }])} entry={row({ values: { title: 'Hi' } })} onSaved={() => {}} onClose={onClose} />);
    const save = () => screen.getByRole('button', { name: 'Save' });
    expect(save()).toBeDisabled(); // pristine existing entry
    fireEvent.change(screen.getByLabelText('title'), { target: { value: 'Hello' } });
    expect(save()).not.toBeDisabled();
    fireEvent.click(save());
    await waitFor(() => expect(putEntry).toHaveBeenCalledTimes(1));
    expect(onClose).not.toHaveBeenCalled(); // save does NOT close the editor
    expect(save()).toBeDisabled(); // baseline reset → no longer dirty
  });

  it('blocks Save while a json field is malformed and shows an error', async () => {
    render(<EntryEditorModal projectId="p" dataset={ds([{ name: 'meta', type: 'json', required: false, localized: false }])} entry={row({ values: { meta: { a: 1 } } })} onSaved={() => {}} onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('meta'), { target: { value: '{ bad' } });
    expect(screen.getByText(/invalid json/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('meta'), { target: { value: '{"a":2}' } });
    expect(screen.getByRole('button', { name: 'Save' })).not.toBeDisabled();
  });

  it('Format prettifies a valid json field (and is disabled while malformed)', () => {
    render(<EntryEditorModal projectId="p" dataset={ds([{ name: 'meta', type: 'json', required: false, localized: false }])} entry={row({ values: {} })} onSaved={() => {}} onClose={() => {}} />);
    const field = () => screen.getByLabelText('meta') as HTMLTextAreaElement;
    const format = () => screen.getByRole('button', { name: 'Format' });
    fireEvent.change(field(), { target: { value: '{ bad' } });
    expect(format()).toBeDisabled();
    fireEvent.change(field(), { target: { value: '{"a":1,"b":2}' } });
    expect(format()).not.toBeDisabled();
    fireEvent.click(format());
    expect(field().value).toBe('{\n  "a": 1,\n  "b": 2\n}');
  });
});

describe('EntryEditorModal — asset-valued fields (image / file / folder)', () => {
  it('renders a file field as a browsable asset input holding its path', () => {
    const dataset = ds([{ name: 'attachment', type: 'file', required: false, localized: false }]);
    render(<EntryEditorModal projectId="p" dataset={dataset} entry={row({ values: { attachment: '/files/brochure.pdf' } })} onSaved={() => {}} onClose={() => {}} />);
    // The asset input is labelled by the field heading ("attachment (file)") — match by role + name.
    expect((screen.getByRole('textbox', { name: /attachment/ }) as HTMLInputElement).value).toBe('/files/brochure.pdf');
    expect(screen.getByRole('button', { name: /browse for attachment/i })).toBeInTheDocument();
  });

  it('renders a folder field as a browsable input holding a folder path, and saves it', async () => {
    const dataset = ds([{ name: 'gallery', type: 'folder', required: false, localized: false }]);
    render(<EntryEditorModal projectId="p" dataset={dataset} entry={row({ values: { gallery: 'photos/team' } })} onSaved={() => {}} onClose={() => {}} />);
    const input = screen.getByRole('textbox', { name: /gallery/ }) as HTMLInputElement;
    expect(input.value).toBe('photos/team');
    expect(screen.getByRole('button', { name: /browse for gallery/i })).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'photos/events' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(putEntry).toHaveBeenCalledTimes(1));
    expect(putEntry.mock.calls[0]![1].values.gallery).toBe('photos/events');
  });
});

describe('EntryEditorModal — config-driven + temporal inputs', () => {
  it('renders a select of the configured choices and saves the chosen value', async () => {
    const dataset = ds([{ name: 'category', type: 'select', required: false, localized: false, config: { options: ['News', 'Blog'] } }]);
    render(<EntryEditorModal projectId="p" dataset={dataset} entry={row({ values: { category: '' } })} onSaved={() => {}} onClose={() => {}} />);
    const sel = screen.getByLabelText('category') as HTMLSelectElement;
    expect(Array.from(sel.options).map((o) => o.value)).toEqual(['', 'News', 'Blog']);
    fireEvent.change(sel, { target: { value: 'Blog' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(putEntry).toHaveBeenCalledTimes(1));
    expect(putEntry.mock.calls[0]![1].values.category).toBe('Blog');
  });

  it('renders a reference picker of the target dataset entries and saves the entry id', async () => {
    const posts = ds([{ name: 'author', type: 'reference', required: false, localized: false, config: { dataset: 'authors' } }], { id: 'posts', slug: 'posts', name: 'Posts' });
    const authors = ds([{ name: 'name', type: 'text', required: false, localized: false }], { id: 'authors', slug: 'authors', name: 'Authors' });
    const jane: Entry = { id: 'jane', dataset: 'authors', status: 'published', values: { name: 'Jane' } };
    render(
      <EntryEditorModal projectId="p" dataset={posts} entry={row({ dataset: 'posts', values: { author: '' } })} allDatasets={[posts, authors]} allEntries={[jane]} onSaved={() => {}} onClose={() => {}} />,
    );
    // Searchable rather than a native select: a dataset is not five rows, and the entry you want sits
    // in an order you cannot predict.
    fireEvent.click(screen.getByRole('button', { name: 'author' }));
    fireEvent.change(screen.getByLabelText('Search author'), { target: { value: 'jane' } });
    fireEvent.click(screen.getByRole('option', { name: /Jane/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(putEntry).toHaveBeenCalledTimes(1));
    expect(putEntry.mock.calls[0]![1].values.author).toBe('jane');
  });

  it('a `page` field picks a PAGE and stores its id', async () => {
    listPages.mockResolvedValue({
      items: [
        { id: 'web', title: 'Web design', path: 'web-design', status: 'published' },
        { id: 'nav-only', title: 'External', path: '', kind: 'link', status: 'published' },
      ],
    });
    const promos = ds([{ name: 'target', type: 'page', required: false, localized: false }], { id: 'promos', slug: 'promos', name: 'Promos' });
    render(<EntryEditorModal projectId="p" dataset={promos} entry={row({ dataset: 'promos', values: { target: '' } })} onSaved={() => {}} onClose={() => {}} />);
    // The list is fetched by the MODAL, not passed in — it opens from several places and a prop
    // threaded through only one of them means an empty picker in the others.
    await waitFor(() => expect(listPages).toHaveBeenCalledWith('p'));
    fireEvent.click(screen.getByRole('button', { name: 'target' }));
    // A kind:"link" placeholder has no route of its own, so pointing a row at one links to nowhere.
    expect(screen.queryByRole('option', { name: /External/ })).toBeNull();
    fireEvent.click(await screen.findByRole('option', { name: /Web design/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(putEntry).toHaveBeenCalledTimes(1));
    // The ID, not the path — that is what survives the page being renamed, moved or re-slugged.
    expect(putEntry.mock.calls[0]![1].values.target).toBe('web');
  });

  it('does not fetch pages for a dataset with no page field', () => {
    const plain = ds([{ name: 'title', type: 'text', required: false, localized: false }]);
    render(<EntryEditorModal projectId="p" dataset={plain} entry={row({ values: {} })} onSaved={() => {}} onClose={() => {}} />);
    expect(listPages).not.toHaveBeenCalled();
  });

  it('renders native time + datetime-local inputs for the temporal field types', () => {
    const dataset = ds([
      { name: 'opens', type: 'time', required: false, localized: false },
      { name: 'when', type: 'datetime', required: false, localized: false },
    ]);
    render(<EntryEditorModal projectId="p" dataset={dataset} entry={row({ values: {} })} onSaved={() => {}} onClose={() => {}} />);
    expect((screen.getByLabelText('opens') as HTMLInputElement).type).toBe('time');
    expect((screen.getByLabelText('when') as HTMLInputElement).type).toBe('datetime-local');
  });
});

describe('an `icon` field', () => {
  it('offers the icon PICKER rather than a text box', () => {
    // The one field type where a typo is invisible: {{sw-icon}} renders nothing for an unknown name,
    // so the row just looks broken with no clue why. The control must be a chooser, not free text.
    const iconSet: Dataset = {
      id: 'ranges',
      name: 'Ranges',
      slug: 'ranges',
      fields: [{ name: 'icon', type: 'icon', required: false, localized: false }],
    };
    const row: Entry = { id: 'drinks', dataset: 'ranges', status: 'published', values: { icon: 'leaf:duotone' } };
    render(<EntryEditorModal projectId="p" dataset={iconSet} entry={row} onSaved={() => {}} onClose={() => {}} />);

    const control = screen.getByRole('button', { name: /choose the icon/i });
    // it shows the CURRENT name, so a row's icon is identifiable without opening the picker
    expect(control.textContent).toContain('leaf:duotone');
    // and it is not a free-text input
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

describe('the way back to the entry’s dataset', () => {
  it('offers it when the entry was opened from a page, naming the dataset', async () => {
    // Opened over the page editor, the row gives no clue WHICH dataset it belongs to — and the answer
    // is one rail away only if you already know the name.
    const onViewDataset = vi.fn();
    render(
      <EntryEditorModal projectId="p" dataset={dataset} entry={entry} onSaved={() => {}} onClose={() => {}} onViewDataset={onViewDataset} />,
    );
    const link = await screen.findByRole('button', { name: /View dataset .*Hero/ });
    fireEvent.click(link);
    expect(onViewDataset).toHaveBeenCalledTimes(1);
  });

  it('omits it inside the Data rail, where the reader is already there', () => {
    render(<EntryEditorModal projectId="p" dataset={dataset} entry={entry} onSaved={() => {}} onClose={() => {}} />);
    expect(screen.queryByRole('button', { name: /View dataset/ })).toBeNull();
  });

  it('falls back to the slug when the dataset has no display name', async () => {
    render(
      <EntryEditorModal
        projectId="p"
        dataset={{ ...dataset, name: '' }}
        entry={entry}
        onSaved={() => {}}
        onClose={() => {}}
        onViewDataset={() => {}}
      />,
    );
    expect(await screen.findByRole('button', { name: /View dataset .*hero/ })).toBeInTheDocument();
  });
});

describe('EntryEditorModal — scheduling', () => {
  beforeEach(() => {
    stubMatchMedia();
    vi.useFakeTimers({ now: Date.parse('2026-12-15T12:00:00Z'), toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('an entry given a go-live saves it in UTC; a scheduled entry opens with its Schedule showing', async () => {
    putEntry.mockResolvedValue({ version: 'v2' });
    const draft = row({ status: 'draft', values: { title: 'Sale' } });
    const { unmount } = render(<EntryEditorModal projectId="p" dataset={ds([{ name: 'title', type: 'text', required: false, localized: false }])} entry={draft} onSaved={() => {}} onClose={() => {}} />);
    const save = () => screen.getByRole('button', { name: 'Save' });
    expect(save()).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Goes live at' }));
    fireEvent.click(screen.getByRole('button', { name: 'In 1 hour' }));
    expect(save()).not.toBeDisabled();
    fireEvent.click(save());
    await waitFor(() => expect(putEntry).toHaveBeenCalledTimes(1));
    const saved = putEntry.mock.calls[0]![1];
    expect(saved.status).toBe('draft');
    expect(saved.publishAt).toBe('2026-12-15T13:00:00.000Z'); // an hour on, whatever zone the browser is in
    await waitFor(() => expect(save()).toBeDisabled()); // the baseline includes the schedule now
    unmount();

    render(<EntryEditorModal projectId="p" dataset={ds([{ name: 'title', type: 'text', required: false, localized: false }])} entry={{ ...draft, publishAt: saved.publishAt }} onSaved={() => {}} onClose={() => {}} />);
    expect(screen.getByText('Schedule').closest('details')).toHaveAttribute('open');
  });
});
