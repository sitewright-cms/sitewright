import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useUnsavedWork } from '../../lib/unsaved-work';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { scrollToTopNow } from '../../lib/scroll-top';
import { History } from 'lucide-react';
import { ApiError, api, type Project, type SettingsBundle } from '../../api';
import { useExternalEdit } from '../../lib/use-external-edit';
import { ExternalChangeBanner } from '../ui/ExternalChangeBanner';
import { RevisionHistoryModal } from '../RevisionHistoryModal';
import { toForm, toBundle, type SettingsForm } from './model';
import { IdentitySection } from './IdentitySection';
import { WebsiteSection } from './WebsiteSection';
import { sectionVariants } from './motion';
import { SkeletonList } from '../ui/Skeleton';
import { useToast } from '../ui/Toast';
import { saveSurface } from '../../theme';
import { notifyPaymentsChanged } from '../../lib/payments-active';
import { notifyStatisticsChanged } from '../../lib/statistics-enabled';

type Section = 'identity' | 'website';
const SECTIONS: Array<{ key: Section; label: string }> = [
  { key: 'identity', label: 'Corporate Identity' },
  { key: 'website', label: 'Website' },
];

// The form fields owned by the WEBSITE section (website.* + the locale settings, which the Website
// page's LocaleManager edits). Everything else in the form belongs to Corporate Identity. Used to
// scope the dirty check + save + discard so the two sections' Save/Discard buttons are INDEPENDENT:
// editing one section never arms the other's buttons, and saving/discarding one leaves the other's
// pending edits intact.
// EXPORTED for `settings-sections.test.ts`, which derives the true partition from `toBundle` and
// fails if a form field lands in `website.*` without being listed here. Adding a website field and
// forgetting this Set makes the field unsavable (its section never goes dirty) AND arms the OTHER
// section's Discard over it — silent, and invisible until someone reloads.
export const WEBSITE_FORM_KEYS = new Set<keyof SettingsForm>([
  'siteUrl', 'timeZone', 'dailyRebuildAt', 'scheduleFailureMails', 'jsonDataUrl', 'data', 'criticalCss', 'head', 'scripts',
  'mainNav', 'sidebarLeft', 'sidebarRight', 'footer', 'bottom', 'redirects',
  'navEffect', 'buttonEffect', 'buttonAccent', 'buttonShape', 'preloaderEffect',
  'backToTop', 'stickyHeader', 'scrollSpy',
  'navCode', 'buttonCode', 'preloaderCode', 'preloaderBackdrop',
  // website.security (the RFC 9116 security.txt block) — these were missing, so the whole block was
  // unsavable on its own and Identity's Discard silently reverted it.
  'securityEnabled', 'securityContactPageId', 'securityContactUrl', 'securityPhoneMode', 'securityPhone',
  'securityEmailMode', 'securityEmail', 'securityExpiryYears', 'securityPolicyPageId', 'securityPolicyUrl',
  'securityAcknowledgmentsPageId', 'securityAcknowledgmentsUrl',
  'enableThemes', 'defaultTheme', 'containerWidth', 'imageDelivery', 'imageUploadCap',
  // ★ Every shop key belongs here because every one of them writes to `website.shop`. A key missing
  // from this set is UNSAVABLE on its own and silently reverted by the other section's Discard —
  // which is exactly how the security.txt block broke.
  'shopEnabled', 'shopCurrencyPosition', 'shopCurrencyDecimals', 'shopCurrencyCode', 'shopChannels',
  'shopShippingFlat', 'shopShippingFreeOver', 'shopTaxRate', 'shopTaxMode', 'shopPlatformCartStyles',
  'consent', 'statisticsEnabled', 'searchFoldDiacritics', 'installable',
  'defaultLocale', 'locales', 'translations',
]);

const inSection = (key: string, section: Section): boolean =>
  WEBSITE_FORM_KEYS.has(key as keyof SettingsForm) === (section === 'website');

/** A stable JSON snapshot of ONLY the given section's form fields (for the per-section dirty check). */
function sectionSnapshot(form: SettingsForm, section: Section): string {
  return JSON.stringify(Object.fromEntries(Object.entries(form).filter(([k]) => inSection(k, section))));
}

/** `target` with the given section's fields replaced by `source`'s (the others untouched). */
function mergeSection(target: SettingsForm, source: SettingsForm, section: Section): SettingsForm {
  const slice = Object.fromEntries(Object.entries(source).filter(([k]) => inSection(k, section)));
  return { ...target, ...slice } as SettingsForm;
}

function emptyBundle(project: Project): SettingsBundle {
  // The Project type carries no locale metadata, so a fresh project starts at `en`.
  return { identity: { name: project.name, colors: {} }, settings: { defaultLocale: 'en', locales: ['en'] } };
}

/** Floppy-disk save glyph (stroke, 24-grid) — matches the editor's inline-SVG icon convention. */
function SaveIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z" />
      <path d="M17 21v-8H7v8" />
      <path d="M7 3v5h8" />
    </svg>
  );
}

/** Counter-clockwise arrow — the "revert to the last saved state" (discard) affordance. */
function DiscardIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-4 w-4" aria-hidden>
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

// Floating Discard: a SOLID white pill (never transparent in its active state — it overlays page
// content), with a shadow so it reads as a floating control. Disabled = faded + inert.
const floatingDiscard =
  'waves-effect inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 shadow-lg shadow-slate-900/10 transition hover:bg-slate-50 dark:hover:bg-white/5 disabled:pointer-events-none disabled:opacity-40';

/**
 * The project Settings surface: a glassmorphic, animated editor for the unified
 * Corporate Identity (company + brand) and Website settings, over the existing
 * settings-singleton content API. `prefers-reduced-motion` is honored globally.
 *
 * @param section When provided, the view renders ONLY that section and hides the internal
 *   segmented switcher — the project's top-level tabs (Corporate Identity / Website Settings)
 *   own the switching. Omitted, the legacy self-switching surface is shown.
 */
export function SettingsView({
  project,
  section: fixedSection,
  onLocalesChanged,
  onOpenOrders,
  onOpenBookings,
  isStaff = false,
}: {
  project: Project;
  section?: Section;
  /** The viewer is agency staff — passed on to the sections whose switches only staff may turn on. */
  isStaff?: boolean;
  /** Notifies the parent (the pages list) when a language is added/removed here, so it can refresh. */
  onLocalesChanged?: () => void;
  /** Switches to the project's Orders tab — offered on the Shop tile while payments are active. */
  onOpenOrders?: () => void;
  /** Switches to the project's Bookings tab — offered on the Booking tile while something is offered. */
  onOpenBookings?: () => void;
}) {
  const [form, setForm] = useState<SettingsForm | null>(null);
  // The last-loaded bundle — the baseline for fields the form doesn't surface
  // (logoLight/logoDark, spacing, radii, typography.scale) so a save never drops them, and the
  // carry-through source for the section NOT being saved.
  const [base, setBase] = useState<SettingsBundle | null>(null);
  // The form snapshot the dirty check compares against. Reset wholesale on load, and PER-SECTION on
  // save/discard, so each section's dirty state is tracked independently. Rows carry transient ids
  // and toForm/toBundle normalize, so snapshotting the form (not the assembled bundle) is precise.
  const [baseline, setBaseline] = useState<SettingsForm | null>(null);
  /**
   * The version THIS form was built from — the optimistic-concurrency token that actually describes
   * what a save is about to overwrite. It is deliberately NOT the tab-wide one: the Critical CSS
   * shortcut writes the same singleton by a different route, and letting its version stand in for this
   * form's is what reverted a customer's criticalCss.
   */
  const [baseVersion, setBaseVersion] = useState<string | undefined>(undefined);
  const [internalSection, setSection] = useState<Section>('identity');
  // When the parent fixes the section (top-tab driven), use it and hide the switcher.
  const section = fixedSection ?? internalSection;
  const showSwitcher = fixedSection === undefined;
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const tabRefs = useRef<Record<Section, HTMLButtonElement | null>>({ identity: null, website: null });
  const toast = useToast();

  // Hydrate the editable form from a bundle and reset the dirty baseline to it (initial load).
  const applyBundle = useCallback((bundle: SettingsBundle, version?: string) => {
    const f = toForm(bundle);
    setBase(bundle);
    setForm(f);
    setBaseline(f);
    setBaseVersion(version);
  }, []);

  // Re-fetch + re-hydrate the whole settings form from the server (form + baseline reset, so it's
  // clean). Used after a server-side action that changes settings outside the form's save flow —
  // e.g. changing the main language (LocaleManager) — so the form reflects the new state and isn't
  // left falsely dirty. (Discards any unsaved settings edits — only invoked behind a confirm.)
  const reloadSettings = useCallback(async () => {
    try {
      const res = await api.getSettings(project.id);
      applyBundle(res.item, res.version);
    } catch {
      /* keep the current form if the refetch fails */
    }
  }, [project.id, applyBundle]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await api.getSettings(project.id);
        if (active) applyBundle(res.item, res.version);
      } catch (err) {
        // No settings singleton yet → start from sensible defaults rather than erroring.
        if (err instanceof ApiError && err.status === 404) {
          if (active) applyBundle(emptyBundle(project));
        } else if (active) {
          setLoadError(err instanceof Error ? err.message : 'failed to load settings');
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [project.id, applyBundle]);

  // Dirty for the ACTIVE section only — editing identity never arms the website buttons, or vice versa.
  const dirty = useMemo(
    () => form != null && baseline != null && sectionSnapshot(form, section) !== sectionSnapshot(baseline, section),
    [form, baseline, section],
  );
  // Guard LEAVING the page too, not just closing this surface — see lib/unsaved-work.
  useUnsavedWork(dirty, 'Website settings');

  /**
   * Settings changing underneath the operator. This is the WORST clobber on the platform: `putSettings`
   * replaces the whole singleton, so one stale save reverts the nav, footer, skeleton slots,
   * translations, identity AND criticalCss in a single write — every field the form happens to be
   * holding an older copy of, including ones this operator never looked at.
   *
   * Dirtiness is checked across BOTH sections, not just the visible one: an unsaved edit in the tab
   * you are not looking at is exactly as losable, and reloading would discard it silently.
   */
  const anyDirty = useMemo(
    () => form != null && baseline != null && SECTIONS.some((s) => sectionSnapshot(form, s.key) !== sectionSnapshot(baseline, s.key)),
    [form, baseline],
  );
  const externalEdit = useExternalEdit({
    projectId: project.id,
    match: (c) => c.kind === 'settings',
    isDirty: () => anyDirty,
    onRefresh: () => void reloadSettings(),
    baseVersion: () => baseVersion,
    isSaving: () => saving,
  });

  function patch(p: Partial<SettingsForm>) {
    setForm((f) => (f ? { ...f, ...p } : f));
  }

  /**
   * Persist the active section.
   *
   * `overrides` exists for edits that must be saved in the SAME gesture that made them — a code
   * editor's own Save button / Ctrl+S. `patch()` schedules a state update, so a `save()` called
   * straight after it would still close over the PREVIOUS form and quietly persist the old value.
   * Passing the same partial to both is what makes "Save" in that modal mean saved.
   */
  /**
   * Persist the active section. Returns WHETHER IT PERSISTED — it still toasts the error itself, but
   * a caller that has its own UI riding on the outcome (the code editor's "Saved" state) must be able
   * to tell success from failure. Swallowing the error AND returning void made every failed save look
   * identical to a successful one from the outside.
   */
  async function save(overrides?: Partial<SettingsForm>): Promise<boolean> {
    if (!form || !base) return false;
    setSaving(true);
    const snapshot = overrides ? { ...form, ...overrides } : form; // the values being persisted (form may change during the await)
    try {
      const assembled = toBundle(snapshot, base);
      // Persist ONLY the active section's slice; carry the OTHER section through from `base` so an
      // unsaved edit there stays pending (the two sections save independently).
      const bundle: SettingsBundle =
        section === 'identity'
          ? { identity: assembled.identity, settings: base.settings, ...(base.website ? { website: base.website } : {}) }
          : { identity: base.identity, settings: assembled.settings, ...(assembled.website ? { website: assembled.website } : {}) };
      const res = await api.putSettings(project.id, bundle, baseVersion);
      setBase(res.item);
      setBaseVersion(res?.version); // re-arm from what was stored; absent just means the next save is unguarded
      // Clear ONLY this section's dirty state; the other section's pending edits remain dirty.
      setBaseline((b) => (b ? mergeSection(b, snapshot, section) : toForm(res.item)));
      // The shop switch is a Website field, and it is half of whether the Orders tab shows.
      if (section === 'website') {
        notifyPaymentsChanged(project.id);
        notifyStatisticsChanged(project.id);
      }
      toast.show('Settings saved', 'success');
      return true;
    } catch (err) {
      toast.show(err instanceof Error ? err.message : 'Failed to save settings', 'error');
      return false;
    } finally {
      setSaving(false);
    }
  }

  // Revert ONLY the active section's fields to the baseline (the other section's edits are untouched).
  function discard() {
    if (!baseline) return;
    setForm((f) => (f ? mergeSection(f, baseline, section) : f));
    toast.show('Changes discarded', 'info');
  }

  // APG tab pattern: arrow keys move between tabs and focus the target.
  function onTabKey(e: KeyboardEvent, i: number) {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const next = SECTIONS[(i + (e.key === 'ArrowRight' ? 1 : SECTIONS.length - 1)) % SECTIONS.length]!.key;
    setSection(next);
    // eslint-disable-next-line security/detect-object-injection -- next is a typed Section literal
    tabRefs.current[next]?.focus();
  }

  // What a drill-in's own Save needs: the same section save the floating bar runs.
  const sheetSave = { onSave: () => save(), dirty, saving };

  if (loadError) return <p className="p-6 text-sm text-red-600 dark:text-red-400">{loadError}</p>;
  if (!form) return <SkeletonList rows={5} className="max-w-2xl" label="Loading settings…" />;

  return (
    <MotionConfig reducedMotion="user">
      {/* No own chrome/background or extra padding: the cards sit flush on the page
          surface that `<main>` already pads — settings match the other tabs. */}
      <div>
        {externalEdit.pending && (
          <div className="mb-4 overflow-hidden rounded-2xl">
            <ExternalChangeBanner
              change={externalEdit.pending}
              label="Website settings"
              onReload={externalEdit.reload}
              onDismiss={externalEdit.dismiss}
            />
          </div>
        )}
        {showSwitcher && (
          // Legacy self-switching surface (the project's top tabs drive the fixed-section case).
          <div className="mb-4 flex">
            <div role="tablist" aria-label="Settings sections" className="flex items-center gap-2 rounded-2xl border border-white/50 dark:border-white/10 bg-white/50 dark:bg-white/5 p-1 shadow-sm backdrop-blur-3xl">
              {SECTIONS.map((s, i) => (
                <button
                  key={s.key}
                  ref={(el) => {
                    tabRefs.current[s.key] = el;
                  }}
                  type="button"
                  role="tab"
                  id={`settings-tab-${s.key}`}
                  aria-selected={section === s.key}
                  aria-controls={`settings-panel-${s.key}`}
                  tabIndex={section === s.key ? 0 : -1}
                  onClick={() => setSection(s.key)}
                  onKeyDown={(e) => onTabKey(e, i)}
                  className="waves-effect relative rounded-xl px-4 py-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 transition"
                >
                  {section === s.key && (
                    <motion.span
                      layoutId="settings-seg"
                      className="absolute inset-0 -z-10 rounded-xl bg-white dark:bg-slate-900 shadow-md shadow-slate-900/5"
                      transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                    />
                  )}
                  <span className={section === s.key ? 'text-slate-900 dark:text-slate-100' : ''}>{s.label}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="relative">
          {/* Floating, sticky Save + Discard — NO wrapper. The zero-height sticky row overlays the
              first card's header (top-right) and aligns with its headline, while the section renders
              at full height underneath; only the buttons are interactive. It stays visible while
              scrolling. Both are enabled ONLY when the ACTIVE section has unsaved changes, and they
              act on that section alone. Outcomes are reported via toasts. */}
          {/* Sticks at 108px, and the buttons hang BELOW that line (`items-start`): centred on it, as they
              used to be, their top 19px tucked under the phone header (101px tall with its tab strip). */}
          <div className="pointer-events-none sticky top-[6.75rem] z-10 flex h-0 items-start justify-end">
            <div className="pointer-events-auto flex items-center gap-2">
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() => setHistoryOpen(true)}
                className={floatingDiscard}
                aria-label="Revision history"
              >
                <History className="h-4 w-4" aria-hidden />
                History
              </motion.button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={discard}
                disabled={!dirty || saving}
                className={floatingDiscard}
              >
                <DiscardIcon />
                Discard
              </motion.button>
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() => void save()}
                disabled={!dirty || saving}
                // Gradient only while there are unsaved changes; neutral when clean (same geometry, so
                // the bar does not shift as the section becomes dirty).
                className={`${saveSurface(dirty)} waves-effect inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-sm font-bold shadow-lg transition disabled:pointer-events-none`}
              >
                <SaveIcon />
                {saving ? 'Saving…' : 'Save'}
              </motion.button>
            </div>
          </div>

          {/* Active section — fades/slides, cards cascade in via stagger. `pt-14` keeps the board's first
              row clear of the floating bar at rest: on a board every tile head carries state, so the bar may
              float over content while scrolling but must never sit on a tile the author has not reached. */}
          {/* Switching section: the old board fades out, THEN the page jumps to the top, THEN the new board
              fades in. Jumping on the click instead flashed the top of the board being left. */}
          <AnimatePresence mode="wait" onExitComplete={scrollToTopNow}>
            <motion.div
              key={section}
              // `pb-28`: the last band's tiles stay clear of the floating rail buttons along the bottom edge.
              className="pt-14 pb-28"
              role="tabpanel"
              id={`settings-panel-${section}`}
              aria-labelledby={`settings-tab-${section}`}
              tabIndex={0}
              variants={sectionVariants}
              initial="hidden"
              animate="show"
              exit="exit"
            >
              {section === 'identity' ? (
                <IdentitySection form={form} patch={patch} projectId={project.id} save={sheetSave} />
              ) : (
                <WebsiteSection
                  form={form}
                  patch={patch}
                  project={project}
                  isStaff={isStaff}
                  // Saving inside a code editor SAVES. Without this the modal's Save button only
                  // staged the change into the form and the author had to find the tab's own Save —
                  // which reads, correctly, as "I saved and it didn't save".
                  saveNow={async (p) => {
                    patch(p);
                    // Reject on failure so the editor stays dirty and keeps the draft — the toast has
                    // already said what went wrong; what must not happen is the editor reporting the
                    // work as stored when it is not.
                    if (!(await save(p))) throw new Error('settings save failed');
                  }}
                  save={sheetSave}
                  projectId={project.id}
                  onLocalesChanged={onLocalesChanged}
                  onReloadSettings={reloadSettings}
                  onOpenOrders={onOpenOrders}
                  onOpenBookings={onOpenBookings}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
      {historyOpen && (
        <RevisionHistoryModal
          projectId={project.id}
          kind="settings"
          entityId="settings"
          label="Project settings"
          onClose={() => setHistoryOpen(false)}
          onRestored={async () => {
            const res = await api.getSettings(project.id);
            applyBundle(res.item);
          }}
        />
      )}
    </MotionConfig>
  );
}
