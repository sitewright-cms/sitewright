import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useScrollTopOnChange } from '../lib/scroll-top';
import { revealSettingsTile, type OpenSystemSettings, type WebsiteSettingsTile } from '../lib/settings-links';
import { NO_STATISTICS_ACCESS, type StatisticsAccess } from '../lib/statistics-enabled';
import { Settings } from 'lucide-react';
import { isLinkPage, NAV_SLOTS, type JsonValue, type NavSlot, type Page, type Template } from '@sitewright/schema';
import { pagePath, pagesById, pagesInLocale, localeOf, orderAfterSibling } from '@sitewright/core';
import { api, previewDocUrl, type Project } from '../api';
import { hasOwnSource } from '../page-summary';
import { useVirtualRows } from '../lib/virtual-rows';
import { useLongPress } from '../lib/use-long-press';
import { useIsMobile } from '../lib/use-is-mobile';
import { ContextMenu, type ContextMenuRow } from './ui/ContextMenu';
import { useProjectEvents } from '../lib/use-project-events';
import { useSingleFlight } from '../lib/single-flight';
import { CodePageEditor } from './CodePageEditor';
import { PageSettingsModal, applyPageSettings, pageSettingsFromPage, type PageSettingsValues } from './PageSettingsModal';
import { formatShortInZone } from '../lib/zoned-time';
import { scheduleZone } from './publish/ScheduledPublishing';
import { useDialogs } from './ui/Dialogs';
import { Modal } from './ui/Modal';
import { Tooltip } from './ui/Tooltip';
import { SearchField } from './ui/SearchField';
import { PlaceholderLabel } from './PlaceholderLabel';
import { FormsManager } from './FormsManager';
import { SettingsView } from './settings/SettingsView';
import { WebsiteDataModal } from './settings/WebsiteDataModal';
import { HistoryView } from './HistoryView';
import { StatisticsTab } from './stats/StatisticsTab';
import { OrdersView } from './OrdersView';
import { BookingsView } from './BookingsView';
import { glassCard, glassInput, fieldLabel, primaryButton, ghostButton, gradientHover, gradientSurface, toggleInput } from '../theme';
import { orderPagesByTree, canReorder, reorderWithinParent, orderedSiblings, nextSiblingOrder } from './pages-order';
import { dropTargetForEvent } from '../lib/drag-drop';
import { LocalePickerModal } from './i18n/LocalePickerModal';
import { localeFlag, localeLabel } from './i18n/locale-catalog';

interface ProjectViewProps {
  project: Project;
  /** The active top-level tab (lifted to App so the tablist can live in the header bar). */
  tab: Tab;
  /** Switches the top-level tab — lets a view inside send the author to another (Shop → Orders). */
  onSelectTab?: (tab: Tab) => void;
  /** Whether the Orders tab is showing (the project's payments are active). */
  ordersAvailable?: boolean;
  /** Whether the Bookings tab is showing (the project's booking set-up offers something). */
  bookingsAvailable?: boolean;
  /** Whether the Statistics tab is showing (always for staff; for a client while it has something to show). */
  statisticsAvailable?: boolean;
  /** What the Statistics tab has (App's useStatisticsAccess): which views a client sees, and whether visits are on. */
  statisticsAccess?: StatisticsAccess;
  /** Opens System Settings at a tab/section — given for instance admins only (the Statistics setup guides' button). */
  onOpenSystemSettings?: OpenSystemSettings;
  /** The viewer is agency staff (an admin or a developer) — some settings are theirs alone to switch on. */
  isStaff?: boolean;
  /** Fired ONCE when this project's opening data (pages, locales, templates) has settled — success
   *  or failure. The selector modal holds a spinner until then, so picking a project no longer drops
   *  the author into a visibly empty editor that fills in piece by piece. */
  onLoaded?: () => void;
}

// The project's top-level tabs (every project member, incl. invited clients, gets them). Settings is
// lifted into the two leading tabs (Corporate Identity / Website Settings); the submissions Inbox is
// folded into Forms. Administration (Clients / Team / Access / System Settings) lives in the header
// gear menu (opened as modals), not a tab — and Clients/Team stay owner/agency-only there.
// `orders` and `bookings` are CONDITIONAL: the header shows Orders only while the project's payments are
// actually active (see lib/payments-active), and Bookings only while it takes bookings (lib/booking-active), so
// they sit last and their appearing never moves another tab.
export const MANAGE_TABS = [
  'corporate-identity',
  'website-settings',
  'pages',
  'forms',
  'statistics',
  'history',
  'orders',
  'bookings',
] as const;
export type Tab = (typeof MANAGE_TABS)[number];
/** The tabs laid out as wide boards rather than a reading column. */
const BOARD_TABS: ReadonlySet<Tab> = new Set<Tab>(['corporate-identity', 'website-settings', 'statistics', 'orders', 'bookings']);
/** The two tabs ONE SettingsView serves (see the render below). It animates between them itself. */
const SETTINGS_TABS: ReadonlySet<Tab> = new Set<Tab>(['corporate-identity', 'website-settings']);
const sameSettingsView = (prev: Tab, next: Tab): boolean => SETTINGS_TABS.has(prev) && SETTINGS_TABS.has(next);
export const TAB_LABELS: Record<Tab, string> = {
  'corporate-identity': 'Corporate Identity',
  'website-settings': 'Website Settings',
  pages: 'Pages',
  forms: 'Forms',
  statistics: 'Statistics',
  history: 'History',
  orders: 'Orders',
  bookings: 'Bookings',
};
/**
 * The same five tabs, named for a strip that scrolls. Two of the labels are two-word phrases whose
 * first word carries the meaning ("Corporate Identity", "Website Settings"), and at 412px those two
 * alone are most of the strip's scrollable width — so the tail goes and the tabs nearly fit without
 * scrolling at all. Kept as a SEPARATE map rather than truncating, because "Website Sett…" is a
 * clipped label and "Website" is a name.
 */
export const TAB_LABELS_SHORT: Record<Tab, string> = {
  ...TAB_LABELS,
  'corporate-identity': 'Identity',
  'website-settings': 'Website',
  statistics: 'Stats',
};

// A new code page opens with a small, valid Handlebars + Tailwind scaffold so the live
// preview is immediately meaningful: it demonstrates the {{ company.* }} bindings AND a `data-sw-text`
// editable region — the marker that makes a piece of text client-editable (bound to page.data), so a
// freshly created page already has something a client can edit without the developer wiring anything up.
// Neutral <section> wrapper: the skeleton wraps the page body in <main id="page-content">, and the
// validator rejects a nested <main> in author content.
const CODE_PAGE_STARTER = `<section class="mx-auto max-w-3xl px-6 py-16">
  <h1 class="text-4xl font-bold tracking-tight text-slate-900">{{ company.name }}</h1>
  <p class="mt-4 text-lg text-slate-600" data-sw-text="tagline">Edit this tagline</p>
</section>
`;

// A blank draft for the "New page" form (the create-mode PageSettingsModal). Its identity — id,
// final slug, parent, order, language — is assigned from the submitted values in `create()`.
// New pages default INTO the main navigation (header slot) so they're reachable straight away;
// the author can untick it in the modal.
const NEW_PAGE_DRAFT = { id: '__new__', path: '', title: '', nav: { slots: ['header'] } } as Page;

// --- pages-list row icons (lucide-style outlines) -----------------------------
const rowIcon = (paths: ReactNode) => (
  <svg aria-hidden viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {paths}
  </svg>
);
const HOME_ICON = rowIcon(<path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 22V12h6v10" />);
// Six-dot grip — the drag affordance for reordering a page within its sibling group.
const GRIP_ICON = rowIcon(
  <>
    <circle cx="9" cy="6" r="1" />
    <circle cx="9" cy="12" r="1" />
    <circle cx="9" cy="18" r="1" />
    <circle cx="15" cy="6" r="1" />
    <circle cx="15" cy="12" r="1" />
    <circle cx="15" cy="18" r="1" />
  </>,
);
const PAGE_ICON = rowIcon(
  <>
    <path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5z" />
    <path d="M14 2v6h6" />
  </>,
);
const PREVIEW_ICON = rowIcon(
  <>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </>,
);
const EDIT_ICON = rowIcon(
  <>
    <path d="m16 18 6-6-6-6" />
    <path d="m8 6-6 6 6 6" />
  </>,
);
const COPY_ICON = rowIcon(
  <>
    <rect x="9" y="9" width="13" height="13" rx="2" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </>,
);
const TRASH_ICON = rowIcon(
  <>
    <path d="M3 6h18" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
  </>,
);
const GLOBE_ICON = rowIcon(
  <>
    <circle cx="12" cy="12" r="10" />
    <path d="M2 12h20" />
    <path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" />
  </>,
);
const TEMPLATE_ICON = rowIcon(
  <>
    <path d="m19 21-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
  </>,
);
// A link/chain glyph — a navigation placeholder (kind:'link') has no page of its own.
const LINK_ICON = rowIcon(
  <>
    <path d="M10 13a5 5 0 0 0 7.07 0l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.07 0l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </>,
);

// On row hover the icons tint white for contrast on the gradient — but ONLY while the icon itself
// isn't hovered (`[&:not(:hover)]`), so a direct hover's white-chip (`hover:bg-white text-slate-900`)
// always wins regardless of Tailwind's variant ordering.
const ROW_ACTION =
  'waves-effect inline-flex cursor-pointer items-center justify-center rounded-lg p-1.5 text-slate-500 dark:text-slate-400 transition group-hover:[&:not(:hover)]:text-white/90 hover:bg-white hover:text-slate-900 dark:hover:bg-white/10 dark:hover:text-slate-100';

export function ProjectView({
  project,
  tab,
  onSelectTab,
  ordersAvailable = false,
  bookingsAvailable = false,
  statisticsAvailable = true,
  statisticsAccess = NO_STATISTICS_ACCESS,
  onOpenSystemSettings,
  isStaff = false,
  onLoaded,
}: ProjectViewProps) {
  const { confirm, dialog } = useDialogs();
  // A link to a Website Settings tile (from a Statistics setup guide): switch tabs, then bring the tile into view once
  // the board has drawn it. Only the newest link is followed, and none outlives the view.
  const revealing = useRef<(() => void) | null>(null);
  useEffect(() => () => revealing.current?.(), []);
  const openWebsiteSettings = (tile?: WebsiteSettingsTile): void => {
    if (!onSelectTab) return;
    revealing.current?.();
    revealing.current = null;
    onSelectTab('website-settings');
    if (tile) revealing.current = revealSettingsTile(tile);
  };
  // A new tab starts at the top. Most tabs swap their content in one commit, so the jump lands before
  // paint; between the two settings tabs SettingsView fades the old board out first and jumps then.
  useScrollTopOnChange(tab, sameSettingsView);
  // Phone-sized viewport: page rows drop their action toolbar in favour of the long-press menu they
  // already carry (see the row's action <div>).
  const isMobile = useIsMobile();
  // Held in a ref so passing a fresh arrow from App can never re-trigger the mount load below.
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;
  /**
   * FULL pages, deliberately.
   *
   * ★ The list was briefly switched to `?summary=1` rows and it was not safe: a summarised row has no
   * `source`/`data`, `Page.source` is optional so TypeScript cannot tell the two apart, and FOUR write
   * paths here spread a row straight back into `putPage` — reorder, the settings modal, duplicate, and
   * in-preview navigation. Each would have deleted the page's code and data on the next save. Adopting
   * summaries needs a summary type that is NOT assignable to Page (so the compiler enumerates the
   * sites), not a swap of the fetch. The endpoint supports `?summary=1` today and MCP uses it.
   */
  const [pages, setPages] = useState<Page[]>([]);
  const [editing, setEditing] = useState<Page | null>(null);
  /** Free-text filter over the list (title / path / id). Purely local to this screen. */
  const [search, setSearch] = useState('');
  /** The page a KEYBOARD reorder just moved — focus returns to its grip once it re-renders. */
  const [keyboardMovedId, setKeyboardMovedId] = useState<string | null>(null);
  /** The open context menu: which page, and where to draw it. */
  const [menu, setMenu] = useState<{ page: Page; at: { x: number; y: number } } | null>(null);
  /**
   * The page picked up by "Move to → Select sibling…" — cut & paste for long moves.
   *
   * ★ Drag is a WITHIN-VIEWPORT gesture: measured, a browser auto-scrolls a drag at ~200px/s, so
   * moving a page 700 rows would mean holding the button for three and a half minutes. Nothing is held
   * here, so the author can scroll and SEARCH their way to the destination — which is why the search
   * box stays usable while a page is picked up, unlike drag (where a filtered list makes "drop below
   * the row above" meaningless).
   */
  const [movingId, setMovingId] = useState<string | null>(null);
  /** The list element, for finding a row's grip after a keyboard move (it may have re-mounted). */
  const listElRef = useRef<HTMLUListElement | null>(null);
  /** The row a touch went down on — the long-press hook is one instance, shared by every row. */
  const pressedPage = useRef<Page | null>(null);
  const longPress = useLongPress((x, y) => {
    const p = pressedPage.current;
    if (p) setMenu({ page: p, at: { x, y } });
  });
  /** Long-press handlers for one row: remember which row, then defer to the single hook instance. */
  const longPressFor = (p: Page) => ({
    ...longPress,
    onTouchStart: (e: React.TouchEvent) => {
      pressedPage.current = p;
      longPress.onTouchStart(e);
    },
  });
  // The "Add page" form is the full Page Settings modal in create mode, opened from a button atop
  // the list; its fields live inside that modal (no separate slug/title state here).
  const [addOpen, setAddOpen] = useState(false);
  const [addSaving, setAddSaving] = useState(false);
  // Add-page errors are scoped to the modal so they never bleed onto the list (and list-op
  // errors never show inside the add form). `error` covers list ops (reorder/delete/copy/…).
  const [addError, setAddError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Settings opened FROM THE LIST (persist-on-save); the editor stacks its own instance.
  const [settingsFor, setSettingsFor] = useState<Page | null>(null);
  /** "Edit page data" from the row context menu: the FULLY loaded page whose `data` is being edited.
   *  Loaded rather than taken from the list row — a listed page carries no `source`/`data`, and putPage
   *  is a whole-entity write, so saving a trimmed row would delete the page's body. */
  const [dataFor, setDataFor] = useState<Page | null>(null);
  const [templates, setTemplates] = useState<Template[]>([]);
  const [settingsSaving, setSettingsSaving] = useState(false);
  // The project's configured locales (Website Settings) — drives the i18n actions.
  const [locales, setLocales] = useState<string[]>(['en']);
  // The site's time zone (Website settings): scheduled times in page settings are typed on its clock.
  const [timeZone, setTimeZone] = useState<string | null>(null);
  const defaultLocale = locales[0] ?? 'en';
  const multilingual = locales.length > 1;
  // The language the pages list is showing; the switcher changes it and the list filters
  // to that locale's pages. Kept in sync with the configured locales below.
  const [currentLocale, setCurrentLocale] = useState(defaultLocale);
  // "Add translation" (a new locale target) modal + its async state.
  const [addLocaleOpen, setAddLocaleOpen] = useState(false);
  const [addLocaleBusy, setAddLocaleBusy] = useState(false);
  const [addLocaleError, setAddLocaleError] = useState<string | null>(null);
  // When multilingual, a new page is either created in ALL languages (default) or only the
  // currently-selected one (a locale-only page).
  const [newPageScope, setNewPageScope] = useState<'all' | 'current'>('all');
  // "New Menu Item" modal — a kind:'link' entry (no page of its own): a menu item that
  // links somewhere or groups child pages in a dropdown.
  const [phOpen, setPhOpen] = useState(false);
  const [phName, setPhName] = useState('');
  const [phTarget, setPhTarget] = useState('');
  const [phNewTab, setPhNewTab] = useState(false);
  const [phSlots, setPhSlots] = useState<NavSlot[]>(['header']);
  const [phDropdown, setPhDropdown] = useState(false);
  const [phError, setPhError] = useState<string | null>(null);
  // Drag&drop reordering of sibling pages (same parent + locale). `dragId` is the page being
  // dragged; `drop` marks where it will land (a row + which side) so the list opens a gap there.
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; pos: 'before' | 'after' } | null>(null);
  // Screen-reader announcement for a completed reorder (drag or keyboard).
  const [reorderMsg, setReorderMsg] = useState('');
  // Always-current `pages` for the reorder handlers: they must compute against the latest
  // committed list, never a stale render closure (rapid keyboard moves / in-flight saves).
  const pagesRef = useRef<Page[]>(pages);
  pagesRef.current = pages;
  // Pages of the CURRENTLY-SELECTED language, in page-tree order (parents followed by their
  // children) with a depth for indenting sub-pages. The list shows one language at a time;
  // the switcher changes which. (Filtering before ordering makes a locale's home the subtree
  // root — its parent, the root home, is outside the filtered set.)
  const orderedPages = useMemo(
    () => orderPagesByTree(pagesInLocale(pages, currentLocale, defaultLocale), defaultLocale),
    [pages, currentLocale, defaultLocale],
  );
  /**
   * The rows actually rendered: the tree, narrowed by the search box.
   *
   * A match keeps its row in TREE ORDER rather than flattening — the depth indent stays meaningful and
   * a matched child still reads as a child. Matching is over the fields visible on the row (title, own
   * slug, id), so what you searched for is what you can see.
   */
  const visiblePages = useMemo(() => {
    const needle = search.trim().toLowerCase();
    if (!needle) return orderedPages;
    return orderedPages.filter(({ page: p }) =>
      [p.title, p.path, p.id].some((v) => (v ?? '').toLowerCase().includes(needle)),
    );
  }, [orderedPages, search]);
  /**
   * Only the rows on screen are rendered once the list is long.
   *
   * ★ The DATA is untouched: `visiblePages` still holds every match and `pages` every page, so
   * reorder, search and the tree all operate on the whole set — only the `.map()` below narrows.
   * Measured on an 865-page project: 905 rows was 42,000 DOM nodes, ~2.9s to open the tab and ~200ms
   * per keystroke in the search box.
   */
  const virt = useVirtualRows(visiblePages.length);
  const windowRows = visiblePages.slice(virt.start, virt.end);
  // The HOME page (empty slug = the tree root) is the default parent for every other
  // page; "no parent" isn't offered for non-home pages.
  const homeId = pages.find((p) => p.path === '' && !isLinkPage(p))?.id ?? 'home';
  // The home page of a given locale (root of its subtree) — the parent for a new locale-only
  // page, falling back to the root home when that locale has no home yet.
  function localeHomeId(locale: string): string {
    if (locale === defaultLocale) return homeId;
    const group = pages.find((p) => p.id === homeId)?.translationGroup ?? homeId;
    return pages.find((p) => (p.translationGroup ?? p.id) === group && localeOf(p, defaultLocale) === locale)?.id ?? homeId;
  }
  // A LOCALE HOME — the root of a language's subtree (a variant of the root home). Treated like
  // the home page in the list: home icon, not draggable, not deletable (remove the whole language
  // in Website Settings instead), and its parent (the root home) is fixed.
  const homeGroup = pages.find((p) => p.id === homeId)?.translationGroup ?? homeId;
  const isLocaleHome = (p: Page): boolean =>
    p.path !== '' && localeOf(p, defaultLocale) !== defaultLocale && (p.translationGroup ?? p.id) === homeGroup;
  // A slugless link placeholder is NOT home — it's a normal, reorderable + deletable nav entry.
  const isHomeLike = (p: Page): boolean => (p.path === '' && !isLinkPage(p)) || isLocaleHome(p);
  // Index for computing each page's full route ({root}/{parent slugs}/{slug}) for display.
  const pageById = useMemo(() => pagesById(pages), [pages]);
  const fullPath = (p: Page): string => pagePath(p, pageById);

  // Reads can ANSWER OUT OF ORDER: when a read taken before an agent's page existed answered last, it
  // overwrote the newer list and the page vanished until something else reloaded. Live events re-read
  // through a single flight (below), so those reads never overlap; this guard covers the opening read
  // and the Settings tab's, which can still answer after a live one. Only the newest read may set the list.
  const loadSeq = useRef(0);
  async function load() {
    const seq = ++loadSeq.current;
    try {
      const res = await api.listPages(project.id);
      if (seq === loadSeq.current) setPages(res.items);
    } catch (err) {
      if (seq === loadSeq.current) setError(err instanceof Error ? err.message : 'failed to load pages');
    }
  }

  /** Re-read the project's configured locales from settings (default first). */
  async function refreshLocales() {
    try {
      const res = await api.getSettings(project.id);
      setTimeZone(res.item?.website?.timeZone ?? null);
      const s = res.item?.settings;
      if (!s?.locales?.length) return;
      // Keep the project's default locale first → `locales[0]` is the default everywhere
      // (Project actions + PageSettingsModal's "Default (…)" label).
      setLocales([s.defaultLocale, ...s.locales.filter((l) => l !== s.defaultLocale)]);
    } catch {
      /* settings may not exist yet → single default locale */
    }
  }

  // When a language is added/removed in Website Settings (a sibling tab of THIS view), the pages
  // list must refresh its locale set + pages — otherwise a removed language lingers until a full
  // reload. Threaded into SettingsView → WebsiteSection → LocaleManager.
  async function onLocalesChangedInSettings() {
    await refreshLocales();
    await load();
  }

  useEffect(() => {
    // Templates power the "New page" + Page Settings template selector; load them up front so the
    // create modal always offers project templates (not just the built-in globals) on first open.
    // allSettled, not all: one failing call must still release the opening spinner (the view renders
    // its own error state) — otherwise a single bad response would strand the selector modal.
    void Promise.allSettled([
      load(),
      refreshLocales(),
      api.listTemplates(project.id).then((r) => setTemplates(r.items)),
    ]).then(() => onLoadedRef.current?.());
  }, [project.id]);

  // LIVE-REFRESH: an agent (or another tab) that creates/edits/deletes a page — or changes the site
  // settings (e.g. locales) — updates the page list + locale set here, no full SPA reload needed.
  // Each re-read is single-flight: a bulk page delete emits one event per page, and re-reading per event
  // would send hundreds of requests into the session's rate limit.
  const reloadPages = useSingleFlight(load);
  const reloadLocales = useSingleFlight(refreshLocales);
  const reloadTemplates = useSingleFlight(() =>
    api
      .listTemplates(project.id)
      .then((r) => setTemplates(r.items))
      .catch(() => {}),
  );
  useProjectEvents(
    project.id,
    (c) => {
      if (c.kind === 'page' || c.kind === 'template') void reloadPages();
      if (c.kind === 'page' || c.kind === 'settings') void reloadLocales();
      if (c.kind === 'template') void reloadTemplates();
    },
    () => {
      void reloadPages();
      void reloadLocales();
      void reloadTemplates();
    },
  );

  // Keep the selected language valid: when the configured locales load/change (or one is
  // removed), snap back to the default if the current selection is no longer available.
  useEffect(() => {
    // Snap the selected language back to the default whenever it is no longer configured
    // (initial load, or a locale was removed). Terminates: resetting to a valid default no-ops.
    if (!locales.includes(currentLocale)) setCurrentLocale(defaultLocale);
  }, [locales, currentLocale, defaultLocale]);

  // Escape abandons a pick-up. (The context menu handles its own Escape via the overlay stack.)
  useEffect(() => {
    if (!movingId) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setMovingId(null);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [movingId]);

  /**
   * ★ Drag cleanup lives on the DOCUMENT, not on the dragged row.
   *
   * Once the list is virtualised the source row unmounts as soon as it scrolls out of the window, and
   * React delegates events at the root container — so a `dragend` fired at a detached node never
   * reaches an `onDragEnd` prop. The drag state would stay set: a stuck insertion line and a row
   * frozen at 40% opacity until the next click. Bound while a drag is in flight only.
   */
  useEffect(() => {
    if (!dragId) return;
    const end = (): void => {
      setDragId(null);
      setDrop(null);
    };
    document.addEventListener('dragend', end);
    document.addEventListener('drop', end);
    return () => {
      document.removeEventListener('dragend', end);
      document.removeEventListener('drop', end);
    };
  }, [dragId]);

  /** Commits a drag: reorder the sibling group, apply optimistically, persist moved pages. */
  async function persistReorder(sourceId: string, targetId: string, pos: 'before' | 'after') {
    const current = pagesRef.current; // latest committed list, not a stale closure
    const updated = reorderWithinParent(current, sourceId, targetId, pos, defaultLocale);
    if (updated.length === 0) return;
    const updatedById = new Map(updated.map((p) => [p.id, p] as const));
    const next = current.map((p) => updatedById.get(p.id) ?? p);
    pagesRef.current = next;
    setPages(next); // optimistic
    // Announce the move for assistive tech (the DOM reorder is otherwise silent).
    const srcTitle = current.find((p) => p.id === sourceId)?.title ?? 'page';
    const tgtTitle = current.find((p) => p.id === targetId)?.title ?? '';
    setReorderMsg(`Moved ${srcTitle} ${pos} ${tgtTitle}`.trim());
    try {
      // ★ One changed page = a midpoint move = one PUT. More than one means the gap ran out and the
      // group was RE-SPACED — that goes in a single transactional request, because N individual PUTs
      // meet the content route's 60/min limit and leave the group in an order nobody chose.
      if (updated.length === 1) {
        await api.putPage(project.id, updated[0]!);
      } else {
        await api.reorderContent(project.id, 'page', updated.map((p) => ({ id: p.id, order: p.order ?? 0 })));
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to reorder pages');
      await load(); // resync from the server on failure
    }
  }

  /**
   * Keyboard reordering parity for the drag handle: Arrow Up/Down move within the sibling group.
   *
   * ★ Virtualised, the moved row can leave the rendered window — its grip button (the element holding
   * FOCUS) then unmounts, focus falls to `<body>`, and the next Arrow press does nothing. Before
   * virtualisation every row stayed mounted, so this could not happen. `keyboardMovedId` re-focuses
   * and scrolls the row back into view once it re-renders at its new position.
   */
  function moveByKey(p: Page, dir: 'up' | 'down') {
    const group = orderedSiblings(pagesRef.current, p.id, defaultLocale);
    const i = group.findIndex((g) => g.id === p.id);
    if (i < 0) return;
    const prev = group[i - 1];
    const next = group[i + 1];
    if (dir === 'up' && prev) {
      setKeyboardMovedId(p.id);
      void persistReorder(p.id, prev.id, 'before');
    }
    if (dir === 'down' && next) {
      setKeyboardMovedId(p.id);
      void persistReorder(p.id, next.id, 'after');
    }
  }

  /**
   * After a KEYBOARD move, bring the row back into view and return focus to its grip.
   *
   * Runs on every render while a keyboard move is pending: the row may need one render to reach its
   * new position and another for the virtual window to catch up with it, and the element only exists
   * once both have happened.
   */
  useEffect(() => {
    if (!keyboardMovedId) return;
    const grip = listElRef.current?.querySelector<HTMLElement>(`[data-grip-for="${CSS.escape(keyboardMovedId)}"]`);
    if (!grip) {
      // Not rendered yet: the row is outside the virtual window, so it has no element to focus or
      // scroll to. Scroll by the number of rows it sits beyond the window, which mounts it, and this
      // effect runs again on the resulting render.
      const idx = visiblePages.findIndex(({ page: q }) => q.id === keyboardMovedId);
      if (idx >= 0 && virt.active && virt.rowHeight > 0) {
        const rowsAway = idx < virt.start ? idx - virt.start : idx - virt.end + 1;
        window.scrollBy({ top: rowsAway * virt.rowHeight });
      }
      return;
    }
    grip.scrollIntoView({ block: 'nearest' });
    grip.focus();
    setKeyboardMovedId(null);
  });

  /**
   * Create a page from the full New-page settings form. The modal supplies the whole field set
   * (title, slug, meta, OG image, noindex, parent, template, nav, raw-HTML, status); this owns the
   * identity — slug → id (locale-suffixed for a "this language only" page), uniqueness + reserved
   * `home` guard, the starter code (or none, for a templated page), the append-last `order`, and the
   * all-languages fan-out. A failure keeps the modal open with `addError`.
   */
  async function create(values: PageSettingsValues) {
    setAddError(null);
    const title = values.title.trim();
    // The slug is one segment (no slashes); the modal already slugifies as you type — normalize again.
    const seg = values.path.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (!seg) {
      setAddError('Enter a page slug (e.g. "about").');
      return;
    }
    if (!title) {
      setAddError('Enter a page title.');
      return;
    }
    // The submitted `values.locale` is the canonical target language (the modal stamps it from the
    // scope control). A non-default locale ⇒ a "this language only" page: a locale-suffixed id (so
    // it never collides with a future default page of the same slug) nested under that language's
    // home. A default-locale page (locale '') is authored in the default language.
    const pageLocale = values.locale || defaultLocale;
    const localeOnly = pageLocale !== defaultLocale;
    const id = localeOnly ? `${seg}-${pageLocale.toLowerCase()}` : seg;
    if (pages.some((p) => p.id === id)) {
      setAddError(id === 'home' ? '"home" is reserved for the site root — pick another slug.' : `A page "${id}" already exists.`);
      return;
    }
    // Respect a chosen parent (a sub-page), else the home of the target language. The new page
    // lands LAST under that parent (append to the bottom of the list, not sorted in by title);
    // an all-languages page's variants append last in each language too (core nextChildOrder).
    const parentId = values.parent || (localeOnly ? localeHomeId(pageLocale) : homeId);
    // Build the record from the form's full field set (nav/meta/image/noindex/template/rawHtml/
    // status/parent/locale), then stamp identity + starter code + append-last order. A templated
    // page carries no own source; a code-first page gets the starter.
    const base: Page = { id, path: seg, title, source: values.template ? undefined : CODE_PAGE_STARTER };
    const starter: Page = {
      ...applyPageSettings(base, { ...values, title, path: seg }),
      order: nextSiblingOrder(pages, parentId, pageLocale, defaultLocale),
    };
    setAddSaving(true);
    try {
      await api.putPage(project.id, starter);
    } catch (err) {
      setAddError(err instanceof Error ? err.message : 'failed to create page');
      setAddSaving(false);
      return;
    }
    // The page exists now — close the form regardless of what the propagation step does.
    setAddOpen(false);
    setAddSaving(false);
    // "All languages": the owner was authored in the default language; fan it out into every
    // other configured locale as inherit-mode variants (they follow this page's code). A failure
    // here leaves a valid (un-propagated) page — say so precisely instead of "failed to create".
    if (multilingual && !localeOnly && newPageScope === 'all') {
      try {
        await api.translatePage(project.id, id);
      } catch (err) {
        await load();
        setError(
          `“${title}” was created but could not be added to every language ` +
            `(${err instanceof Error ? err.message : 'error'}). Use the translate action on it to retry.`,
        );
        return;
      }
    }
    await load();
  }

  /** Create a kind:'link' navigation placeholder (no page/code/route). */
  async function createPlaceholder(e: FormEvent) {
    e.preventDefault();
    setPhError(null);
    const name = phName.trim();
    if (!name) {
      setPhError('Enter a name (shown in the menu).');
      return;
    }
    const target = phTarget.trim();
    if (!target && !phDropdown) {
      setPhError('Enter a link target, or enable “Dropdown of child pages”.');
      return;
    }
    if (phSlots.length === 0) {
      setPhError('Pick at least one menu (header / footer / mobile).');
      return;
    }
    // A stable, unique id derived from the name — never the reserved 'home'.
    const base = `nav-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'item'}`;
    let id = base;
    for (let n = 2; pages.some((p) => p.id === id); n += 1) id = `${base}-${n}`;
    // Created while viewing a non-default language → a locale-only placeholder; else the
    // default-language owner that fans out to every locale below.
    const localeOnly = multilingual && currentLocale !== defaultLocale;
    const parentId = localeOnly ? localeHomeId(currentLocale) : homeId;
    const placeholderLocale = localeOnly ? currentLocale : defaultLocale;
    const placeholder: Page = {
      id,
      path: '', // routing-transparent: no slug, no emitted route
      title: name,
      kind: 'link',
      link: { ...(target ? { target } : {}), ...(phNewTab ? { newTab: true } : {}) },
      nav: { slots: phSlots, ...(phDropdown ? { dropdown: true } : {}) },
      parent: parentId,
      order: nextSiblingOrder(pages, parentId, placeholderLocale, defaultLocale), // append last among siblings
      ...(localeOnly ? { locale: currentLocale } : {}),
    };
    try {
      await api.putPage(project.id, placeholder);
    } catch (err) {
      setPhError(err instanceof Error ? err.message : 'failed to create menu item');
      return;
    }
    setPhName('');
    setPhTarget('');
    setPhNewTab(false);
    setPhSlots(['header']);
    setPhDropdown(false);
    setPhOpen(false);
    // Fan a default-language placeholder out to every other locale (so it shows in each language's nav).
    if (multilingual && !localeOnly) {
      try {
        await api.translatePage(project.id, id);
      } catch (err) {
        await load();
        setError(`“${name}” was created but could not be added to every language (${err instanceof Error ? err.message : 'error'}).`);
        return;
      }
    }
    await load();
  }

  /** Renders the SAVED page via /preview and opens the sandboxed document in a new tab. */
  async function previewInTab(p: Page) {
    // Open synchronously (popup blockers require a user-gesture window), then navigate.
    // No 'noopener': it would null the handle we need for the deferred navigation, and
    // the preview document is served under `CSP: sandbox` (opaque origin) — its scripts
    // cannot reach `window.opener` across that origin boundary anyway.
    const win = window.open('', '_blank');
    try {
      const { token } = await api.preview(project.id, p);
      if (win) win.location = previewDocUrl(project.slug, token);
    } catch (err) {
      win?.close();
      setError(err instanceof Error ? err.message : 'preview failed');
    }
  }

  /** Opens the page-settings modal (persist-on-save) with the template list loaded. */
  async function openSettings(p: Page) {
    try {
      setTemplates((await api.listTemplates(project.id)).items);
    } catch {
      setTemplates([]); // globals still show
    }
    setSettingsFor(p);
  }

  async function saveSettings(values: PageSettingsValues) {
    if (!settingsFor) return;
    setSettingsSaving(true);
    setError(null);
    try {
      await api.putPage(project.id, applyPageSettings(settingsFor, values));
      setSettingsFor(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to save settings');
    } finally {
      setSettingsSaving(false);
    }
  }

  /**
   * Duplicates a page under a fresh path/id (short random suffix), placed IMMEDIATELY AFTER its source.
   *
   * ★ The copy used to inherit the source's exact `order` and tie with it — it only appeared adjacent
   * because "About (Copy)" happens to sort after "About" on the title tie-break. A nav label that
   * sorted earlier put the copy somewhere else entirely. `orderAfterSibling` places it deterministically
   * (one write), re-spacing the group first on the rare occasion the pair has no gap between them.
   */
  async function duplicatePage(p: Page) {
    setError(null);
    const rand = Math.random().toString(36).slice(2, 6);
    const siblings = orderedSiblings(pagesRef.current, p.id, defaultLocale);
    const at = orderAfterSibling(siblings.length > 0 ? siblings : [p], p.id);
    const copy: Page = {
      ...p,
      order: at.order,
      id: `${p.id}-${rand}`,
      // Slug-only suffix (the home copy gets a real slug — it can't be the empty root).
      path: p.path === '' ? `home-${rand}` : `${p.path}-${rand}`,
      title: `${p.title} (Copy)`,
      // The MENU label wins over the title in the pages list and in the auto-nav, so a copy that
      // inherited it verbatim shows up as a second identical row (and a second identical menu item),
      // distinguishable only by path. Suffix it the same way the title is.
      nav: p.nav?.title ? { ...p.nav, title: `${p.nav.title} (Copy)` } : p.nav,
      // A copy is its own page, not a translation sibling.
      translationGroup: undefined,
      // The copy is never the home page, so it must have a parent — keep the original's,
      // falling back to HOME (the tree root).
      parent: p.parent ?? homeId,
    };
    try {
      // A re-space (no gap between the source and its neighbour) goes first, in one request, so the
      // copy has somewhere to land.
      if (at.respace.length > 0) {
        await api.reorderContent(project.id, 'page', at.respace.map((r: Page) => ({ id: r.id, order: r.order ?? 0 })));
      }
      await api.putPage(project.id, copy);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to duplicate page');
    }
  }

  /** Move a page to the very top or bottom of its sibling group — one write via the same reorder path. */
  async function moveToEdge(p: Page, edge: 'top' | 'bottom') {
    const group = orderedSiblings(pagesRef.current, p.id, defaultLocale).filter((g) => g.id !== p.id);
    const target = edge === 'top' ? group[0] : group.at(-1);
    if (!target) return; // a lone page in its group is already at both ends
    await persistReorder(p.id, target.id, edge === 'top' ? 'before' : 'after');
  }

  /**
   * The context-menu rows for a page — the SAME handlers the row buttons call, so there is one
   * behaviour with two entry points rather than two implementations.
   *
   * Conditional items mirror the row exactly: a link placeholder has no editor or preview, Home is not
   * deletable, and translate/template only apply where the row shows them.
   */
  function menuRowsFor(p: Page): ContextMenuRow[] {
    const isLink = isLinkPage(p);
    const isHome = isHomeLike(p);
    const group = orderedSiblings(pagesRef.current, p.id, defaultLocale).filter((g) => g.id !== p.id);
    const rows: ContextMenuRow[] = [];
    if (!isLink) {
      rows.push({ kind: 'item', label: 'Open page editor', onSelect: () => void openEditor(p) });
    }
    rows.push({ kind: 'item', label: isLink ? 'Edit menu item settings' : 'Edit page settings', onSelect: () => void openSettings(p) });
    if (!isLink) {
      // A placeholder has no template to read page.data, so the store would have nothing to bind to.
      rows.push({ kind: 'item', label: 'Edit page data', onSelect: () => void openPageData(p) });
      rows.push({ kind: 'item', label: 'Preview in new tab', onSelect: () => void previewInTab(p) });
    }
    rows.push({ kind: 'divider' });
    rows.push({ kind: 'item', label: 'Duplicate page', onSelect: () => void duplicatePage(p) });
    if (hasOwnSource(p) && !p.template) {
      rows.push({ kind: 'item', label: 'Save as template', onSelect: () => void saveAsTemplate(p) });
    }
    if (currentLocale === defaultLocale && !p.locale && !isLink && missingLocalesFor(p).length > 0) {
      rows.push({ kind: 'item', label: 'Translate into all languages', onSelect: () => void translatePage(p) });
    }
    // Home is pinned first and never joins a sibling group, so it has nothing to move within.
    if (!isHome) {
      rows.push({
        kind: 'submenu',
        label: 'Move to',
        items: [
          { kind: 'item', label: 'Top of group', disabled: group.length === 0, onSelect: () => void moveToEdge(p, 'top') },
          { kind: 'item', label: 'Select sibling…', disabled: group.length === 0, onSelect: () => setMovingId(p.id) },
          { kind: 'item', label: 'Bottom of group', disabled: group.length === 0, onSelect: () => void moveToEdge(p, 'bottom') },
        ],
      });
    }
    if (!isHome) {
      rows.push({ kind: 'divider' });
      rows.push({ kind: 'item', label: 'Delete page', danger: true, onSelect: () => void removePage(p) });
    }
    return rows;
  }

  /** The non-default locales a default-language page is still missing a variant for (gates the action). */
  function missingLocalesFor(primary: Page): string[] {
    const group = primary.translationGroup ?? primary.id;
    const inGroup = pages.filter((p) => p.translationGroup === group || p.id === primary.id);
    const present = new Set(inGroup.map((p) => p.locale ?? defaultLocale));
    return locales.filter((l) => l !== defaultLocale && !present.has(l));
  }

  /** Add a translation target: the server appends the locale + scaffolds a variant of every
   *  default-language page into it (inherit-mode). Jumps the list to the new language after. */
  async function addLocale(locale: string) {
    setAddLocaleError(null);
    setAddLocaleBusy(true);
    try {
      await api.addLocale(project.id, locale);
      setLocales((prev) => (prev.includes(locale) ? prev : [...prev, locale]));
      setAddLocaleOpen(false);
      setCurrentLocale(locale);
      await load();
    } catch (err) {
      setAddLocaleError(err instanceof Error ? err.message : 'failed to add translation');
    } finally {
      setAddLocaleBusy(false);
    }
  }

  /** Make a default-language page available in every language it's still missing (inherit variants). */
  async function translatePage(p: Page) {
    setError(null);
    try {
      await api.translatePage(project.id, p.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to translate page');
    }
  }

  /**
   * Promotes a page's source into a reusable project TEMPLATE and converts the page to
   * reference it. Its inherit-mode locale variants follow automatically (they resolve the
   * owner's template), so only the page itself is converted. No-op once templated.
   */
  /**
   * Opens the code editor on the FULL page.
   *
   * ★ The row in the list is a SUMMARY — its `source` and `data` are omitted. Handing that to the
   * editor would seed the code buffer from an absent body and the first save would persist the empty
   * page, so the body is fetched here rather than inherited from the list.
   */
  async function openEditor(p: Page) {
    setError(null);
    try {
      setEditing((await api.getPage(project.id, p.id)).item);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to open the page');
    }
  }

  /** Open the page-data tree editor on a page from the LIST. Reads the full page first: the list rows
   *  are summaries, and `putPage` replaces the whole entity — saving from a summary would drop the body. */
  async function openPageData(p: Page) {
    setError(null);
    try {
      setDataFor((await api.getPage(project.id, p.id)).item);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to open the page data');
    }
  }

  /** Persist an edited page.data. `{}` is stored as undefined so a page that never used the store stays
   *  minimal, matching what the page editor writes (pageDataObject). */
  async function savePageData(page: Page, data: JsonValue) {
    setError(null);
    const empty = !data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length === 0;
    try {
      await api.putPage(project.id, { ...page, data: empty ? undefined : data });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to save the page data');
    }
  }

  async function saveAsTemplate(p: Page) {
    if (!hasOwnSource(p) || p.template) return;
    setError(null);
    const tplId = `${p.id}-template`;
    try {
      // The list row has no body — read the page whose code is about to become the template.
      const full = (await api.getPage(project.id, p.id)).item;
      if (!full.source) return;
      await api.putTemplate(project.id, { id: tplId, name: `${full.title} layout`, source: full.source });
      await api.putPage(project.id, { ...full, template: tplId, source: undefined });
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to save as template');
    }
  }

  /**
   * Deletes a page. The root home is permanent; a locale home is removed by removing its
   * whole language (Website Settings). Deleting a MAIN-language page that has translations
   * cascades the variants that FOLLOW its code (forked/template variants are kept) — a clear
   * warning lists them; deleting any other page removes just that one.
   */
  async function removePage(p: Page) {
    if (p.path === '' && !isLinkPage(p)) return; // the root home is permanent (a slugless link IS deletable)
    const homeGroup = pages.find((x) => x.id === homeId)?.translationGroup ?? homeId;
    const isLocaleHome = localeOf(p, defaultLocale) !== defaultLocale && (p.translationGroup ?? p.id) === homeGroup;
    if (isLocaleHome) {
      setError('To remove a language, use Website Settings → Localization.');
      return;
    }
    setError(null);
    // The server moves the page's children up to its own parent (they used to be left pointing at a page
    // that was gone) — say so, because their addresses change with it.
    const children = pages.filter((x) => x.parent === p.id).length;
    const childNote = children
      ? ` ${children === 1 ? 'Its sub-page moves' : `Its ${children} sub-pages move`} up one level, to where it was.`
      : '';
    const group = p.translationGroup;
    const inGroup = group ? pages.filter((x) => x.translationGroup === group) : [];
    const isOwner = localeOf(p, defaultLocale) === defaultLocale && inGroup.length > 1;
    if (isOwner) {
      // ★ `hasOwnSource`, never `!x.source`: these two lists decide which locale variants are DELETED
      // with the page and which survive. Read against a summarised row, a raw `source` check reports
      // every variant as an inherit-mode follower — including forked ones, which would then be deleted.
      const followers = inGroup.filter((x) => x.id !== p.id && !hasOwnSource(x) && !x.template);
      const kept = inGroup.filter((x) => x.id !== p.id && (hasOwnSource(x) || x.template));
      const labels = (xs: Page[]) => xs.map((x) => localeLabel(x.locale ?? defaultLocale)).join(', ');
      const parts = [`"${p.title}" is the main-language page.`];
      parts.push(
        followers.length
          ? `Deleting it also removes the ${followers.length} translation${followers.length > 1 ? 's' : ''} that follow its layout (${labels(followers)}).`
          : 'It has no translations that follow its layout.',
      );
      if (kept.length) parts.push(`Translations with their own code are kept (${labels(kept)}).`);
      if (childNote) parts.push(childNote.trim());
      if (!(await confirm({ title: 'Delete across languages', message: parts.join(' '), confirmLabel: 'Delete' }))) return;
      try {
        await api.deletePageGroup(project.id, p.id);
        await load();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to delete page');
      }
      return;
    }
    if (
      !(await confirm({
        title: 'Delete page',
        message: `Delete page "${p.title}" (${fullPath(p)})?${childNote} You can restore it from History.`,
        confirmLabel: 'Delete',
      }))
    )
      return;
    try {
      await api.deletePage(project.id, p.id);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to delete page');
    }
  }

  const closeEditor = async () => {
    setEditing(null);
    await load();
  };

  return (
    <>
    {/* `inert` while the editor modal is open: everything behind the blurred backdrop is
        unfocusable/unclickable (belt-and-suspenders beyond the modal's focus trap). The
        empty-string spread is the React 18 idiom for this boolean HTML attribute. */}
    {/* The left Library rail (a fixed 44px strip); pad the content so it never sits under the
        collapsed rail. Every project member (incl. invited clients) gets the full studio. */}
    <main
      {...(editing ? ({ inert: '' } as object) : {})}
      // `pl-14` reserves room for the LEFT edge rails' collapsed tabs. A phone mounts none of those —
      // its two rails dock to the bottom corners — so on mobile that 56px is pure waste at the exact
      // width where waste hurts most, and the gutters shrink with it.
      // The settings boards and the orders table are 12-column dashboards; the pages list keeps its
      // reading width.
      className={`mx-auto ${BOARD_TABS.has(tab) ? 'max-w-6xl' : 'max-w-5xl'} ${isMobile ? 'px-3 py-4' : 'px-6 py-8 pl-14'}`}
    >
      {dialog}
      {/* The project name, tablist, and Publish control now live in the App header bar. */}
      {tab === 'corporate-identity' || tab === 'website-settings' ? (
        // ONE SettingsView instance across both settings tabs (section is a prop, not a remount),
        // so switching Corporate Identity ↔ Website Settings preserves the in-progress form.
        <SettingsView
          key={project.id}
          project={project}
          section={tab === 'corporate-identity' ? 'identity' : 'website'}
          onLocalesChanged={() => void onLocalesChangedInSettings()}
          onOpenOrders={ordersAvailable && onSelectTab ? () => onSelectTab('orders') : undefined}
          onOpenBookings={bookingsAvailable && onSelectTab ? () => onSelectTab('bookings') : undefined}
          isStaff={isStaff}
        />
      ) : tab === 'orders' && ordersAvailable ? (
        // Guarded HERE too, not only in the tab list: the content must assert the same invariant the
        // strip does, so no future way of setting `tab` (a deep link, a new caller) can open it early.
        <OrdersView key={project.id} project={project} />
      ) : tab === 'bookings' && bookingsAvailable ? (
        // The same double guard as Orders.
        <BookingsView key={project.id} project={project} />
      ) : tab === 'forms' ? (
        // Submissions are folded in per-form (each row's "Show submissions").
        <FormsManager key={project.id} project={project} />
      ) : tab === 'statistics' && statisticsAvailable ? (
        <StatisticsTab
          key={project.id}
          project={project}
          access={statisticsAccess}
          isStaff={isStaff}
          onOpenSystemSettings={onOpenSystemSettings}
          onOpenSettings={onSelectTab ? openWebsiteSettings : undefined}
        />
      ) : tab === 'history' ? (
        <HistoryView key={project.id} project={project} />
      ) : (
        <>
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              {/* Language switcher — the list shows one language at a time. Hidden until a
                  second language exists (a single-language project needs no switcher). */}
              {multilingual && (
                <div role="tablist" aria-label="Language" className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-white/10 p-1">
                  {locales.map((loc) => (
                    <Tooltip key={loc} tip={`${localeLabel(loc)}${loc === defaultLocale ? ' (main language)' : ''}`}>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={loc === currentLocale}
                        className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-sm font-medium transition ${
                          loc === currentLocale ? gradientSurface : `text-slate-600 dark:text-slate-300 ${gradientHover}`
                        }`}
                        onClick={() => setCurrentLocale(loc)}
                      >
                        <span aria-hidden>{localeFlag(loc)}</span>
                        <span className="uppercase">{loc}</span>
                      </button>
                    </Tooltip>
                  ))}
                </div>
              )}
            </div>
            <div className="flex items-center gap-2">
              {/* Search sits INLINE with the actions — a project can carry hundreds of pages, where
                  scrolling the tree is not a way to find one. Filters the rows already loaded, so it
                  is instant and needs no round trip. The count rides in the placeholder (and is
                  per-language, like the list itself) rather than in a separate readout. */}
              {orderedPages.length > 8 && (
                <SearchField
                  value={search}
                  onChange={setSearch}
                  // "N pages", not "Search N pages": at the requested 160px the longer form is
                  // CLIPPED from three digits up ("Search 905 page|s"), and real projects reach
                  // hundreds. The magnifier already says search, so the count is what the width is
                  // spent on. Verified by screenshot at 32 / 340 / 905 / 1240.
                  placeholder={`${orderedPages.length} pages`}
                  ariaLabel="Search pages by title, slug or id"
                  className="w-40 shrink-0"
                  noFocusRing
                  dense
                />
              )}
              {/* Adding a whole LANGUAGE to the project is a setup decision, not day-to-day editing —
                  and it is the widest control in this row. Mobile drops it; per-page translation is
                  still there in the row’s long-press menu ("Translate into all languages"). */}
              {!isMobile && (
              <button
                type="button"
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white/70 dark:bg-slate-900/70 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 transition hover:bg-white dark:hover:bg-white/10"
                onClick={() => {
                  setAddLocaleError(null);
                  setAddLocaleOpen(true);
                }}
              >
                + Add translation
              </button>
              )}
              <Tooltip tip="A menu item with no page of its own — links somewhere or groups child pages in a dropdown">
                <button
                  type="button"
                  className={ghostButton}
                  onClick={() => {
                    setPhError(null);
                    setPhName('');
                    setPhTarget('');
                    setPhNewTab(false);
                    setPhSlots(['header']);
                    setPhDropdown(false);
                    setPhOpen(true);
                  }}
                >
                  + {isMobile ? 'Menu Item' : 'New Menu Item'}
                </button>
              </Tooltip>
              <button
                type="button"
                className={primaryButton}
                onClick={() => {
                  setAddError(null);
                  setNewPageScope('all');
                  setAddOpen(true);
                }}
              >
                + {isMobile ? 'Page' : 'New page'}
              </button>
            </div>
          </div>
          <ul
            className="mb-8 flex flex-col gap-2"
            ref={(el) => {
              listElRef.current = el;
              virt.listRef(el);
            }}
            /* ★ The LIST is the drop surface, not each row. HTML5 DnD only permits a drop where the
               last `dragover` called preventDefault(), so with the handlers on the rows the `gap-2`
               between them, the virtualiser's spacers and the space past the last row were all dead
               zones: releasing there fired no `drop` at all and the browser snapped the page back to
               where it started. Only rows this drag may legally land on are considered (see
               `canReorder`), so the nearest LEGAL row wins rather than a refused one. */
            onDragOver={(e) => {
              if (!dragId) return;
              const next = dropTargetForEvent(e.currentTarget, e.clientY, (id) => canReorder(pages, dragId, id, defaultLocale));
              if (!next) return; // nothing legal under the pointer — leave the drop disallowed
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
              setDrop((d) => (d && d.id === next.id && d.pos === next.pos ? d : next));
            }}
            onDrop={(e) => {
              if (!dragId) return;
              e.preventDefault();
              // From the drop event's OWN coordinates: the indicator is a render behind the pointer.
              const target = dropTargetForEvent(e.currentTarget, e.clientY, (id) => canReorder(pages, dragId, id, defaultLocale)) ?? drop;
              if (target) void persistReorder(dragId, target.id, target.pos);
              setDragId(null);
              setDrop(null);
            }}
          >
            {search.trim() !== '' && visiblePages.length === 0 && (
              <li className="rounded-lg border border-dashed border-slate-300 bg-slate-100 px-3 py-6 text-center text-sm text-slate-600 dark:border-slate-600 dark:bg-white/5 dark:text-slate-300">
                No page matches “{search.trim()}”.
              </li>
            )}
            {virt.padTop > 0 && <li aria-hidden style={{ height: virt.padTop }} />}
            {windowRows.map(({ page: p, depth }, windowIndex) => {
              const i = virt.start + windowIndex;
              // A locale home (the root of a language's subtree) is treated like the root home:
              // home icon, not draggable, not deletable (remove the language in Website Settings).
              const isHome = isHomeLike(p);
              // A navigation placeholder (kind:'link'): no page/code/route — the row opens Settings
              // (not the code editor), shows its link target, and hides the page-only actions.
              const isLink = isLinkPage(p);
              // Indent sub-pages per the page tree — a left margin shrinks the card so nested
              // rows sit inside their parent (capped so deep trees stay readable).
              const indent = depth > 0 ? { marginLeft: `${Math.min(depth, 6) * 1.5}rem` } : undefined;
              // Where a dragged page would land — a thin line drawn in the row's OWN gutter (not a
              // layout-shifting gap), so the geometry under the pointer never changes mid-drag (the
              // gap approach re-triggered dragover and flickered).
              const dropping = drop && drop.id === p.id;
              return (
                  <li
                    key={p.id}
                    // Marks a real row (not a spacer) so the virtualiser can measure one.
                    data-virtual-row=""
                    // The LIST owns dragover/drop (see the <ul>); this is how it resolves a pointer.
                    // ★ The datasets panel marks its rows with this attribute too, so a test selector
                    // must be SCOPED to one list — a bare `[data-drag-row]` spans both.
                    data-drag-row={p.id}
                    // Right-click anywhere on the row. Suppressed only here — a link inside the row
                    // keeps the browser's own menu, so "open in new tab" is never taken away.
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenu({ page: p, at: { x: e.clientX, y: e.clientY } });
                    }}
                    // Keyboard parity: the ContextMenu key (and Shift+F10, its universal alias) opens
                    // the same menu, anchored to the row rather than to a pointer that does not exist.
                    onKeyDown={(e) => {
                      if (e.key !== 'ContextMenu' && !(e.shiftKey && e.key === 'F10')) return;
                      e.preventDefault();
                      const r = e.currentTarget.getBoundingClientRect();
                      setMenu({ page: p, at: { x: r.left + 24, y: r.bottom } });
                    }}
                    {...longPressFor(p)}
                    // A screen reader must hear "item 412 of 905", not "item 3 of 25".
                    aria-setsize={visiblePages.length}
                    aria-posinset={i + 1}
                    // ★ The stagger is a ONE-TIME reveal. Virtualised, rows mount and unmount as the
                    // window slides, so a per-position delay replays the entrance animation on every
                    // scroll — continuous flicker instead of a single reveal. Only stagger when the
                    // whole list mounts at once.
                    style={{ ...indent, ...(virt.active ? {} : { animationDelay: `${Math.min(windowIndex, 24) * 35}ms` }) }}
                    // Only non-Home pages reorder (Home is pinned first). The whole row is the
                    // drag source; the grip is the visible affordance + keyboard entry point.
                    draggable={!isHome}
                    // Same reason as data-drop-indicator: "the drag really started" must be assertable.
                    // Native HTML5 DnD only fires dragstart once the pointer crosses a threshold, so a
                    // driver that jumps straight to the target drags NOTHING and the drop is a no-op.
                    data-dragging={dragId === p.id ? '' : undefined}
                    onDragStart={(e) => {
                      if (isHome) return;
                      setDragId(p.id);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', p.id);
                    }}
                    onDragEnd={() => {
                      setDragId(null);
                      setDrop(null);
                    }}
                    className={`sw-stack-in group relative flex items-center gap-1 ${glassCard} px-3 py-2 transition ${gradientHover} ${
                      dragId === p.id ? 'opacity-40' : ''
                    } ${movingId === p.id ? 'opacity-60 ring-2 ring-indigo-400' : ''} ${
                      // Every OTHER row in the same group becomes a destination while a page is held.
                      movingId && movingId !== p.id && canReorder(pages, movingId, p.id, defaultLocale)
                        ? 'cursor-copy ring-1 ring-indigo-300 dark:ring-indigo-500/50'
                        : ''
                    }`}
                  >
                  {dropping && (
                    <span
                      aria-hidden
                      // A STABLE hook for "this row is the drop target right now". The indicator is
                      // otherwise identifiable only by its colour class, which a restyle would break
                      // silently; an E2E drag has to wait for this before releasing, or it releases
                      // over a row that has not registered the dragover yet.
                      data-drop-indicator=""
                      className={`pointer-events-none absolute inset-x-2 z-10 h-0.5 rounded-full bg-indigo-500 ${
                        drop.pos === 'before' ? '-top-1' : '-bottom-1'
                      }`}
                    />
                  )}
                  {/* Reordering is hidden while a search is active: the visible rows are a FILTERED
                      subset, so "drop below the row above" would move the page next to a sibling the
                      author cannot see. Clear the search to reorder. */}
                  {!isHome && search.trim() === '' && (
                    <Tooltip tip="Drag to reorder — or focus and use ↑/↓" side="right" className="shrink-0">
                    <button
                      type="button"
                      aria-label={`Reorder ${p.title}`}
                      data-grip-for={p.id}
                      className="waves-effect inline-flex shrink-0 cursor-grab items-center justify-center rounded-lg p-1.5 text-slate-300 transition group-hover:[&:not(:hover)]:text-white/80 hover:bg-white dark:hover:bg-white/10 hover:text-slate-600 dark:hover:text-slate-300 active:cursor-grabbing"
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowUp') {
                          e.preventDefault();
                          moveByKey(p, 'up');
                        } else if (e.key === 'ArrowDown') {
                          e.preventDefault();
                          moveByKey(p, 'down');
                        }
                      }}
                    >
                      {GRIP_ICON}
                    </button>
                    </Tooltip>
                  )}
                  <button
                    className="waves-effect flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-lg px-1 py-1 text-left"
                    onClick={() => {
                      // While a page is picked up, clicking a row places it AFTER that row. The whole
                      // row is the target (not a hairline gap), which is what makes this usable on touch.
                      if (movingId && movingId !== p.id) {
                        const src = movingId;
                        setMovingId(null);
                        void persistReorder(src, p.id, 'after');
                        return;
                      }
                      if (movingId === p.id) {
                        setMovingId(null); // clicking the picked-up row puts it back down
                        return;
                      }
                      void (isLink ? openSettings(p) : openEditor(p));
                    }}
                  >
                    {/* A native `title`, deliberately: this sits INSIDE an interactive control, and DaisyUI
                        renders `data-tip` as generated content, which the browser folds into that control's
                        ACCESSIBLE NAME (the pages-list row became "Home page Home /"). A descendant `title`
                        does not. */}
                    <span
                      aria-hidden
                      className={`${isLink ? 'text-violet-500' : isHome ? 'text-indigo-500 dark:text-indigo-300' : 'text-slate-500 dark:text-slate-400'} group-hover:text-white`}
                     title={isLink ? 'Menu item' : isHome ? 'Home page' : 'Page'}>
                      {isLink ? LINK_ICON : isHome ? HOME_ICON : PAGE_ICON}
                    </span>
                  
                    {/* The MENU label (nav title falls back to the page title), rendered clean — icon/flag
                        + text for a rich label (placeholder or a page with a rich menu title), never raw markup. */}
                    <span className="truncate font-medium"><PlaceholderLabel name={p.nav?.title || p.title} /></span>
                    <span className="truncate text-sm text-slate-500 dark:text-slate-400 group-hover:text-white/90">
                      {isLink ? p.link?.target || '— (dropdown)' : fullPath(p)}
                    </span>
                    {isLink && (
                      <span className="rounded-full bg-violet-100/80 px-2 py-0.5 text-[11px] font-medium text-violet-700 group-hover:bg-white/25 group-hover:text-white dark:bg-violet-500/15 dark:text-violet-300">menu item</span>
                    )}
                    {p.status === 'draft' && !p.publishAt && (
                      <span className="rounded-full bg-slate-200/80 dark:bg-white/10 px-2 py-0.5 text-[11px] font-medium text-slate-600 dark:text-slate-300 group-hover:bg-white/25 group-hover:text-white">draft</span>
                    )}
                    {/* Scheduled moments, on the site's clock: a draft that will go live, a page that will come down. */}
                    {p.status === 'draft' && p.publishAt && (
                      <span className="shrink-0 whitespace-nowrap rounded-full bg-emerald-100/80 px-2 py-0.5 text-[11px] font-medium text-emerald-800 group-hover:bg-white/25 group-hover:text-white dark:bg-emerald-500/15 dark:text-emerald-300">
                        live {formatShortInZone(p.publishAt, scheduleZone(timeZone).zone)}
                      </span>
                    )}
                    {p.unpublishAt && (
                      <span className="shrink-0 whitespace-nowrap rounded-full bg-amber-100/80 px-2 py-0.5 text-[11px] font-medium text-amber-800 group-hover:bg-white/25 group-hover:text-white dark:bg-amber-500/15 dark:text-amber-300">
                        down {formatShortInZone(p.unpublishAt, scheduleZone(timeZone).zone)}
                      </span>
                    )}
                    {p.template && (
                      <span className="rounded-full bg-indigo-100/80 dark:bg-indigo-500/15 px-2 py-0.5 text-[11px] font-medium text-indigo-700 dark:text-indigo-300 group-hover:bg-white/25 group-hover:text-white">template</span>
                    )}
                    {/* Code-mode badge for a translated page: it follows the main language's
                        layout ("inherited") or carries its own forked code ("custom code"); a
                        template page already shows the "template" chip above. */}
                    {multilingual && p.locale && !isLink && !hasOwnSource(p) && !p.template && (
                      // A native `title`, deliberately: this sits INSIDE an interactive control, and DaisyUI
                      // renders `data-tip` as generated content, which the browser folds into that
                      // control's ACCESSIBLE NAME. A descendant `title` does not.
                      <span className="rounded-full bg-emerald-100/80 dark:bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300 group-hover:bg-white/25 group-hover:text-white" title="Layout inherited from the main language">
                        inherited
                      </span>
                    )}
                    {multilingual && p.locale && !isLink && hasOwnSource(p) && (
                      // A native `title`, deliberately: this sits INSIDE an interactive control, and DaisyUI
                      // renders `data-tip` as generated content, which the browser folds into that
                      // control's ACCESSIBLE NAME. A descendant `title` does not.
                      <span className="rounded-full bg-amber-100/80 dark:bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300 group-hover:bg-white/25 group-hover:text-white" title="This language has its own forked code">
                        custom code
                      </span>
                    )}
                  </button>
                  {/* The per-row action toolbar. NOT MOUNTED ON MOBILE: seven icon buttons on a phone row
                      leave no width for the page name they act on, and every one of them is already in
                      the long-press context menu (menuRowsFor is a strict superset — it adds "Move to"
                      on top). So mobile loses no capability, only the crowding. Unmounted rather than
                      `hidden` so the buttons leave the tab order and the accessibility tree too. */}
                  {!isMobile && (
                  <div className="flex shrink-0 items-center gap-0.5">
                    {/* Preview + code editor are page-only — a link placeholder renders nothing. */}
                    {!isLink && (
                      <>
                        <Tooltip tip="Preview in a new tab" side="top">
                          <button aria-label={`Preview ${p.title}`} className={ROW_ACTION} onClick={() => void previewInTab(p)}>
                            {PREVIEW_ICON}
                          </button>
                        </Tooltip>
                        <Tooltip tip="Open page editor" side="top">
                          <button aria-label={`Edit ${p.title}`} className={ROW_ACTION} onClick={() => void openEditor(p)}>
                            {EDIT_ICON}
                          </button>
                        </Tooltip>
                      </>
                    )}
                    <Tooltip tip={isLink ? 'Edit menu item settings' : 'Edit page settings'} side="top">
                      <button aria-label={`Settings for ${p.title}`} className={ROW_ACTION} onClick={() => void openSettings(p)}>
                        <Settings className="h-4 w-4" />
                      </button>
                    </Tooltip>
                    {/* "Make available in all languages" — only on a MAIN-language page (default
                        locale view) that's still missing at least one configured language. It fans
                        the page out as inherit-mode variants; once present in every language the
                        action disappears. (Adding a whole new language is the top "Add translation".) */}
                    {currentLocale === defaultLocale && !p.locale && !isLink && missingLocalesFor(p).length > 0 && (
                      <Tooltip tip="Make this page available in all languages" side="top">
                        <button aria-label={`Translate ${p.title} into all languages`} className={ROW_ACTION} onClick={() => void translatePage(p)}>
                          {GLOBE_ICON}
                        </button>
                      </Tooltip>
                    )}
                    {/* "Save as template" — promote a page's own code into a reusable
                        template shared by its locale siblings. Hidden once templated. */}
                    {hasOwnSource(p) && !p.template && (
                      <Tooltip tip="Promote this page's code to a reusable template" side="top">
                        <button aria-label={`Save ${p.title} as template`} className={ROW_ACTION} onClick={() => void saveAsTemplate(p)}>
                          {TEMPLATE_ICON}
                        </button>
                      </Tooltip>
                    )}
                    {!isLink && (
                      <Tooltip tip="Copy page" side="top">
                        <button aria-label={`Duplicate ${p.title}`} className={ROW_ACTION} onClick={() => void duplicatePage(p)}>
                          {COPY_ICON}
                        </button>
                      </Tooltip>
                    )}
                    {!isHome && (
                      <Tooltip tip="Delete page" side="top">
                        <button
                          aria-label={`Delete ${p.title}`}
                          className={`${ROW_ACTION} hover:bg-rose-50 dark:hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400`}
                          onClick={() => void removePage(p)}
                        >
                          {TRASH_ICON}
                        </button>
                      </Tooltip>
                    )}
                  </div>
                  )}
                  </li>
              );
            })}
            {pages.length === 0 && <li className="text-sm text-slate-500 dark:text-slate-400">No pages yet.</li>}
            {virt.padBottom > 0 && <li aria-hidden style={{ height: virt.padBottom }} />}
          </ul>
          {movingId && (
            // Says what is happening and how to get out of it — a mode with no visible exit is a trap.
            <div
              role="status"
              // Named: the list already has an sr-only status region for reorder announcements, and an
              // unnamed second one is ambiguous to both a screen reader and a test.
              aria-label="Move in progress"
              className="sticky bottom-3 z-30 mx-auto flex w-fit items-center gap-3 rounded-full border border-indigo-200 bg-indigo-50 px-4 py-2 text-sm text-indigo-800 shadow-lg dark:border-indigo-400/30 dark:bg-indigo-500/15 dark:text-indigo-200"
            >
              <span>
                Moving “{pages.find((x) => x.id === movingId)?.title ?? 'page'}” — pick a sibling to place it after.
              </span>
              <button type="button" className="rounded-md px-2 py-0.5 font-medium underline-offset-2 hover:underline" onClick={() => setMovingId(null)}>
                Cancel
              </button>
            </div>
          )}
          {menu && (
            <ContextMenu at={menu.at} label={`Actions for ${menu.page.title}`} rows={menuRowsFor(menu.page)} onClose={() => setMenu(null)} />
          )}
          {/* "Edit page data" from a row: the SAME tree/JSON store editor the page editor opens, on a
              freshly loaded page so the write carries the whole entity. */}
          {dataFor && (
            <WebsiteDataModal
              title={`Page data — ${dataFor.title}`}
              namespace="page.data"
              value={dataFor.data ?? {}}
              onSave={(v) => void savePageData(dataFor, v)}
              onClose={() => setDataFor(null)}
            />
          )}
          {/* Announces a completed reorder to assistive tech (the list re-sort is otherwise silent). */}
          <div role="status" aria-live="polite" className="sr-only">
            {reorderMsg}
          </div>

          {/* List-level errors (reorder/delete) — the add-page error lives inside its own modal. */}
          {error && <p className="mt-2 text-sm text-red-600 dark:text-red-400">{error}</p>}
          {phOpen && (
            <Modal title="New Menu Item" size="md" onClose={() => { setPhOpen(false); setPhError(null); }}>
              <form onSubmit={createPlaceholder} className="flex flex-col gap-4 p-5">
                <div className="flex flex-col">
                  <label className={fieldLabel}>Name (menu label)</label>
                  <input
                    aria-label="Menu item name"
                    className={glassInput}
                    value={phName}
                    onChange={(e) => setPhName(e.target.value)}
                    placeholder="Services"
                    autoFocus
                    required
                  />
                  <span className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Shown in the menu. Supports basic HTML + <code>{'{{sw-icon "name"}}'}</code> / <code>{'{{sw-flag "de"}}'}</code>.
                  </span>
                </div>
                <div className="flex flex-col">
                  <label className={fieldLabel}>Link target</label>
                  <input
                    aria-label="Link target"
                    list="sw-ph-targets"
                    className={`font-mono ${glassInput}`}
                    value={phTarget}
                    onChange={(e) => setPhTarget(e.target.value)}
                    placeholder="/about, https://…, mailto:…, #section, #dialog-id"
                  />
                  <datalist id="sw-ph-targets">
                    {pages.filter((p) => !isLinkPage(p)).map((p) => (
                      <option key={p.id} value={fullPath(p)}>{p.title}</option>
                    ))}
                  </datalist>
                  <span className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                    Internal <code>/path</code>, external <code>https://</code>/<code>mailto:</code>/<code>tel:</code>, a same-page <code>#section</code>, or a <code>#dialog-id</code> (opens that modal). Leave empty for a dropdown-only parent.
                  </span>
                  <label className="mt-2 flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                    <input type="checkbox" className={toggleInput} aria-label="Open in new tab" checked={phNewTab} onChange={(e) => setPhNewTab(e.target.checked)} />
                    Open in a new tab
                  </label>
                </div>
                <fieldset className="flex flex-col gap-2 rounded-xl border border-slate-200 dark:border-slate-700 p-3">
                  <legend className="px-1 text-xs font-medium uppercase tracking-wide text-slate-500 dark:text-slate-400">Show in</legend>
                  <div className="flex flex-wrap gap-4">
                    {NAV_SLOTS.map((slot) => (
                      <label key={slot} className="flex items-center gap-1.5 text-sm capitalize">
                        <input
                          type="checkbox"
                          className={toggleInput}
                          aria-label={`Menu: ${slot}`}
                          checked={phSlots.includes(slot)}
                          onChange={(e) => setPhSlots((s) => (e.target.checked ? [...s, slot] : s.filter((x) => x !== slot)))}
                        />
                        {slot}
                      </label>
                    ))}
                  </div>
                  <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
                    <input type="checkbox" className={toggleInput} aria-label="Dropdown of child pages" checked={phDropdown} onChange={(e) => setPhDropdown(e.target.checked)} />
                    Dropdown of child pages
                  </label>
                </fieldset>
                {phError && <p className="text-sm text-red-600 dark:text-red-400">{phError}</p>}
                <div className="flex justify-end">
                  <button type="submit" className={primaryButton}>Add menu item</button>
                </div>
              </form>
            </Modal>
          )}
          {addOpen && (
            // The full Page Settings modal in CREATE mode — configure everything (meta, OG image,
            // noindex, parent, template, nav, language scope) up front, not just title + slug.
            <PageSettingsModal
              mode="create"
              page={NEW_PAGE_DRAFT}
              projectId={project.id}
              initial={pageSettingsFromPage(NEW_PAGE_DRAFT)}
              pages={pages}
              templates={templates}
              locales={locales}
              timeZone={timeZone}
              currentLocale={currentLocale}
              scope={newPageScope}
              onScopeChange={setNewPageScope}
              saving={addSaving}
              error={addError}
              onClose={() => {
                setAddOpen(false);
                setAddError(null);
                setNewPageScope('all');
              }}
              onSubmit={(values) => void create(values)}
            />
          )}
          {addLocaleOpen && (
            <LocalePickerModal
              title="Add a translation target"
              description="Pick a language to translate the site into. Every existing page is duplicated into it, following the main language's layout — you then translate the text."
              actionLabel="Add language"
              exclude={locales}
              busy={addLocaleBusy}
              error={addLocaleError}
              onPick={(locale) => void addLocale(locale)}
              onClose={() => {
                if (addLocaleBusy) return;
                setAddLocaleOpen(false);
                setAddLocaleError(null);
              }}
            />
          )}
        </>
      )}
      {/* The page editor: a near-fullscreen modal portalled over this list (blurred
          backdrop) — Esc/× returns here. BOTH edit modes live inside it; it opens in the
          Content Editor (the live preview) for everyone, and the in-modal toggle switches
          to the Code Editor losslessly. */}
      {editing && (
        <CodePageEditor
          key={editing.id} // React-enforced remount per page — drafts can never bleed across pages
          project={project}
          page={editing}
          pages={pages}
          locales={locales}
          timeZone={timeZone}
          onClose={() => void closeEditor()}
          // Clicking an internal link in the preview switches the editor to that page: swapping
          // `editing` changes the child's `key`, so the modal remounts (visibly closes + reopens) for
          // the target. The unsaved-changes warning is handled inside the editor before this fires.
          onNavigate={(id) => {
            const target = pages.find((p) => p.id === id);
            if (target) setEditing(target);
          }}
          initialMode="content"
        />
      )}
      {/* Page settings opened FROM THE LIST: persist-on-save (the editor's own settings
          modal applies to its draft instead). */}
      {settingsFor && (
        <PageSettingsModal
          page={settingsFor}
          projectId={project.id}
          initial={pageSettingsFromPage(settingsFor)}
          pages={pages}
          templates={templates}
          locales={locales}
          timeZone={timeZone}
          saving={settingsSaving}
          onClose={() => setSettingsFor(null)}
          onSubmit={(values) => void saveSettings(values)}
        />
      )}
    </main>
    </>
  );
}

