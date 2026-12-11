import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { X, Check } from 'lucide-react';
import { CodeEditorModal } from '../ui/CodeEditorModal';
import { useDialogs } from '../ui/Dialogs';
import { useToast } from '../ui/Toast';
import { useCopy } from '../ui/useCopy';
import { primaryButton, ghostButton, glassPanel } from '../../theme';
import { SnippetPreviewButton } from './SnippetPreviewButton';
import { HoverTip } from '../ui/HoverTip';
import { useProjectEvents } from '../../lib/use-project-events';
import { isOwnContentChange, ApiError } from '../../api';
import { Tooltip } from '../ui/Tooltip';
import { SidePanelOpen } from '../ui/SidePanel';

/** The shared shape of a name + Handlebars source record (snippet, template). */
export interface CodeRecord {
  id: string;
  name: string;
  source: string;
}

/** Turn a typed name into a valid, unique id — or an error to show. */
export type MakeId = (name: string, existing: readonly CodeRecord[]) => { id: string } | { error: string };

/** load/save/remove for one scope. The global adapters ignore the projectId (instance-wide). */
export interface RecordAdapters {
  load: (projectId: string) => Promise<CodeRecord[]>;
  save: (projectId: string, rec: CodeRecord) => Promise<unknown>;
  remove: (projectId: string, id: string) => Promise<unknown>;
}

type Scope = 'project' | 'global';

export interface CodeRecordManagerProps {
  projectId: string;
  /** Singular noun for labels/messages, e.g. `snippet` / `template`. */
  noun: string;
  load: RecordAdapters['load'];
  save: RecordAdapters['save'];
  remove: RecordAdapters['remove'];
  makeId: MakeId;
  /** One-line hint shown above the source editor (bindings / how to reference it). */
  hint?: string;
  /** Help text under the toolbar (naming rules). */
  nameHint?: string;
  /** Adapters for the GLOBAL (instance-wide) library — present → a "Global" section is shown. */
  globalAdapters?: RecordAdapters;
  /**
   * Optional metadata to GROUP + describe the global library chips (the reference cookbook): `meta`
   * maps a record name → { group label, optional description-tooltip }; `groupOrder` lists the group
   * labels in display order. A name without an entry falls into an "Other" group. Omit → flat list.
   */
  globalCatalog?: { meta: Record<string, { group: string; description?: string }>; groupOrder: readonly string[] };
  /** True for an instance admin: globals become editable + a global scope can be chosen on create. */
  isAdmin?: boolean;
  /** How to reference a record for the copy button (snippets → `{{> name}}`); omit for templates. */
  includeRef?: (rec: CodeRecord) => string;
  /** Tailwind classes for the record-chip grid. Defaults to a responsive up-to-4-column grid. */
  gridClassName?: string;
  /** When set, each chip gets an eye button that previews the rendered record on hover. Returns the
   *  sandboxed preview iframe URL for a record at a scope. */
  previewUrl?: (rec: CodeRecord, scope: Scope) => string;
  /**
   * Edit a record's display NAME in the editor. `editableName` keeps the stable id (templates — page
   * references survive). `renamable` RE-KEYS (snippets — the id IS the `{{> name}}` include, so a
   * rename can't auto-update existing references; the user is warned). Use one or the other.
   */
  editableName?: boolean;
  renamable?: boolean;
}

const byName = (a: CodeRecord, b: CodeRecord) => a.name.localeCompare(b.name);

/**
 * A CRUD manager for "named Handlebars source" records (snippets, templates). Lists the project's own
 * records and the shared GLOBAL library; creates one (name → generated id → empty source → straight
 * into the editor) at a chosen scope; edits a record's source in the {@link CodeEditorModal}; deletes
 * with a confirm. Storage-agnostic via injected adapters. Project users manage only their own records;
 * an instance admin can additionally edit/delete globals and create at the global scope.
 */
export function CodeRecordManager({ projectId, noun, load, save, remove, makeId, hint, nameHint, globalAdapters, globalCatalog, isAdmin, includeRef, gridClassName, previewUrl, editableName, renamable }: CodeRecordManagerProps) {
  const toast = useToast();
  const [copiedId, copy] = useCopy(() => toast.show('Copied to clipboard'));
  const [records, setRecords] = useState<CodeRecord[]>([]);
  const [globals, setGlobals] = useState<CodeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ rec: CodeRecord; scope: Scope } | null>(null);
  // The in-progress display name while the editor is open (only used when `editableName`). Seeded
  // from the record on open; the stable `id` is never touched, so page references survive a rename.
  const [editName, setEditName] = useState('');
  const { confirm, prompt, dialog } = useDialogs();
  // Uniqueness is checked against the LATEST lists at submit time (the name dialog is async).
  const recordsRef = useRef(records);
  recordsRef.current = records;
  const globalsRef = useRef(globals);
  globalsRef.current = globals;

  // Seed the editable name whenever the editor opens on a record (no-op visually unless `editableName`).
  useEffect(() => {
    if (editing) setEditName(editing.rec.name);
  }, [editing]);

  const adaptersFor = useCallback(
    (scope: Scope): RecordAdapters => (scope === 'global' && globalAdapters ? globalAdapters : { load, save, remove }),
    [globalAdapters, load, save, remove],
  );

  // Bumped by the project change-stream so an agent's snippet/template write shows up here instead of
  // leaving the rail on a pre-agent list until a full SPA reload.
  const [reloadNonce, setReloadNonce] = useState(0);
  // Single-flight, like the other live lists (lib/single-flight.ts): an agent writing 40 snippets sends 40
  // events, one SSE message each, and every bump would re-run the read below. While a read is out, an
  // event only marks the list STALE; when the read settles, one more read covers all of them.
  const reading = useRef(false);
  const staleWhileReading = useRef(false);
  const reread = (): void => {
    if (reading.current) {
      staleWhileReading.current = true;
      return;
    }
    // Claimed now, not when the effect runs: an event arriving before then would bump again and send a
    // second read only to cancel the first.
    reading.current = true;
    setReloadNonce((n) => n + 1);
  };
  useProjectEvents(
    projectId,
    (c) => {
      if (c.kind !== noun) return;
      // Skip the echo of our OWN save (we already hold that version) — it would re-fetch what we wrote.
      // ★ This only recognises the TAB as the writer, not this panel: a write made by a SIBLING view
      // looks identical. Re-opening the rail revalidates (below), which is what covers that case.
      if (isOwnContentChange(projectId, c.kind, c.entityId, c.version, c.scope ?? '')) return;
      reread();
    },
    reread,
  );

  // REVALIDATE ON OPEN. The rail stays mounted behind its backdrop, so without this it serves whatever
  // it fetched when the project view mounted. That went stale the moment another view in this tab wrote
  // a record — promoting a page to a template from the pages list creates one, and the change-stream
  // echo for it is indistinguishable from our own save (see above), so nothing else refetches. The
  // panel's backdrop covers the page, so every such write necessarily happens while it is CLOSED: the
  // false→true edge is both the right moment to re-read and far away from any in-flight write of ours.
  const panelOpen = useContext(SidePanelOpen);
  const wasOpen = useRef(panelOpen);
  useEffect(() => {
    const opening = panelOpen && !wasOpen.current;
    wasOpen.current = panelOpen;
    if (opening) setReloadNonce((n) => n + 1);
  }, [panelOpen]);

  // `loading` is the FIRST-load skeleton for THIS list only. A revalidation (re-open, change-stream
  // echo) keeps the current records on screen and swaps them when the fresh ones land — blanking a
  // list we already have back to a skeleton on every open reads as the rail losing its contents.
  const hydratedFor = useRef('');
  useEffect(() => {
    let alive = true;
    reading.current = true;
    const listKey = `${projectId}:${noun}`;
    if (hydratedFor.current !== listKey) setLoading(true);
    setError(null);
    Promise.all([load(projectId), globalAdapters ? globalAdapters.load(projectId) : Promise.resolve([])])
      .then(([rs, gs]) => {
        if (!alive) return;
        setRecords([...rs].sort(byName));
        setGlobals([...gs].sort(byName));
        hydratedFor.current = listKey;
        setLoading(false);
      })
      .catch(() => alive && (setError(`Couldn’t load the ${noun}s.`), setLoading(false)))
      .finally(() => {
        // A superseded read leaves the flag to the read that replaced it.
        if (!alive) return;
        reading.current = false;
        if (staleWhileReading.current) {
          staleWhileReading.current = false;
          setReloadNonce((n) => n + 1);
        }
      });
    return () => {
      alive = false;
    };
  }, [projectId, noun, load, globalAdapters, reloadNonce]);

  const create = useCallback(
    async (scope: Scope) => {
      const name = await prompt({ title: scope === 'global' ? `New global ${noun}` : `New ${noun}`, label: 'Name', placeholder: nameHint });
      if (!name) return;
      const existing = scope === 'global' ? globalsRef.current : recordsRef.current;
      const res = makeId(name, existing);
      if ('error' in res) {
        setError(res.error);
        return;
      }
      const rec: CodeRecord = { id: res.id, name, source: '' };
      try {
        await adaptersFor(scope).save(projectId, rec);
        const setList = scope === 'global' ? setGlobals : setRecords;
        setList((rs) => [...rs.filter((r) => r.id !== rec.id), rec].sort(byName));
        setError(null);
        setEditing({ rec, scope }); // open the editor on the new record immediately
      } catch {
        setError(`Couldn’t create the ${scope === 'global' ? 'global ' : ''}${noun}.`);
      }
    },
    [prompt, noun, nameHint, makeId, adaptersFor, projectId],
  );

  /** Validate a proposed new name for an existing record: unchanged is always OK; otherwise it must
   *  pass `makeId` (format + uniqueness) against the OTHER records in the same scope. */
  const validateRename = (name: string, { rec, scope }: { rec: CodeRecord; scope: Scope }): string | null => {
    const n = name.trim();
    if (n === rec.name) return null;
    const others = (scope === 'global' ? globalsRef.current : recordsRef.current).filter((r) => r.id !== rec.id);
    const res = makeId(n, others);
    return 'error' in res ? res.error : null;
  };

  // Rejects on failure so the editor stays open (it only closes on a resolved save). Two name modes:
  // `editableName` (templates) edits the display NAME but KEEPS the stable id, so page references
  // survive. `renamable` (snippets) RE-KEYS — a snippet's id IS its name (the `{{> id}}` partial) — so
  // a rename writes a new record + removes the old, and existing references won't auto-update.
  const persist = async ({ rec, scope }: { rec: CodeRecord; scope: Scope }, source: string, newName?: string) => {
    const adapters = adaptersFor(scope);
    const setList = scope === 'global' ? setGlobals : setRecords;
    const trimmed = newName?.trim();
    const renamed = renamable && trimmed !== undefined && trimmed !== '' && trimmed !== rec.name;
    try {
      if (renamed) {
        const others = (scope === 'global' ? globalsRef.current : recordsRef.current).filter((r) => r.id !== rec.id);
        const res = makeId(trimmed, others);
        if ('error' in res) {
          setError(res.error);
          throw new Error('invalid name');
        }
        const next: CodeRecord = { id: res.id, name: trimmed, source };
        // Save the new record FIRST (so a failure can't lose the snippet), then drop the old key.
        await adapters.save(projectId, next);
        try {
          await adapters.remove(projectId, rec.id);
        } catch {
          // The rename succeeded; only the old copy lingers (the user can delete it).
        }
        setList((rs) => [...rs.filter((r) => r.id !== rec.id && r.id !== next.id), next].sort(byName));
        setError(null);
        const ref = includeRef ? includeRef(rec) : `“${rec.name}”`;
        toast.show(`Renamed to “${next.name}”. Existing ${ref} references won’t update automatically.`);
        return;
      }
      // editableName (templates): keep the stable id, apply the edited display name (empty → old name).
      const name = editableName ? trimmed || rec.name : rec.name;
      const next = { ...rec, name, source };
      await adapters.save(projectId, next);
      setList((rs) => rs.map((r) => (r.id === rec.id ? next : r)).sort(byName));
      setError(null);
    } catch (err) {
      if (!(err instanceof Error && err.message === 'invalid name')) {
        setError(`Couldn’t save the ${noun} — your changes are still in the editor; try again.`);
      }
      throw err instanceof Error ? err : new Error('save failed');
    }
  };

  const del = async (rec: CodeRecord, scope: Scope) => {
    if (!(await confirm({ title: `Delete ${scope === 'global' ? 'global ' : ''}${noun}`, message: `Delete “${rec.name}”? This cannot be undone.`, confirmLabel: 'Delete' }))) return;
    try {
      await adaptersFor(scope).remove(projectId, rec.id);
      const setList = scope === 'global' ? setGlobals : setRecords;
      setList((rs) => rs.filter((r) => r.id !== rec.id));
    } catch (err) {
      // The server's refusal says WHY (a template still used by pages names them) — show it, not a shrug.
      setError(err instanceof ApiError ? `Couldn’t delete “${rec.name}”: ${err.message}` : `Couldn’t delete the ${noun}.`);
    }
  };

  /** The reference-cookbook description for a catalogued global snippet (drives the hover tooltip). */
  const chipDesc = (r: CodeRecord, scope: Scope): string | undefined =>
    scope === 'global' ? globalCatalog?.meta[r.name]?.description : undefined;

  /** One record chip: edit/delete (when editable) or copy (read-only globals for non-admins). */
  const chip = (r: CodeRecord, scope: Scope, editable: boolean) => {
    const desc = chipDesc(r, scope);
    return (
    <li key={`${scope}:${r.id}`} className={`${glassPanel} flex items-center gap-2 rounded-xl px-3 py-2`}>
      {desc ? (
        // Hover the name → the cookbook description in a PORTAL tooltip, so it isn't clipped by the
        // side-panel's overflow the way a CSS data-tip bubble would be.
        <HoverTip tip={desc} className="min-w-0 flex-1">
          <span className="block w-full truncate text-left text-sm font-medium text-slate-700 dark:text-slate-200">{r.name}</span>
        </HoverTip>
      ) : (
        <Tooltip tip={r.name} className="min-w-0 flex-1">
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-700 dark:text-slate-200">
            {r.name}
          </span>
        </Tooltip>
      )}
      {previewUrl && <SnippetPreviewButton url={previewUrl(r, scope)} label={r.name} />}
      {editable ? (
        <>
          <button className={`${ghostButton} px-2 py-1 text-xs`} aria-label={`Edit ${r.name}`} onClick={() => setEditing({ rec: r, scope })}>
            Edit
          </button>
          <button className="px-1.5 text-xs text-slate-500 dark:text-slate-400 transition hover:text-rose-600 dark:hover:text-rose-400" aria-label={`Delete ${r.name}`} onClick={() => void del(r, scope)}>
            <X className="h-4 w-4" />
          </button>
        </>
      ) : (
        <>
          {includeRef && (
            <Tooltip tip={`Copy ${includeRef(r)}`}>
              <button className={`${ghostButton} px-2 py-1 font-mono text-[11px]`} aria-label={`Copy ${includeRef(r)}`} onClick={() => copy(includeRef(r), `inc-${r.id}`)}>
                {copiedId === `inc-${r.id}` ? <Check className="h-3.5 w-3.5" /> : '{{>}}'}
              </button>
            </Tooltip>
          )}
          <Tooltip tip="Copy source">
            <button className={`${ghostButton} px-2 py-1 text-[11px]`} aria-label={`Copy ${r.name} source`} onClick={() => copy(r.source, `src-${r.id}`)}>
              {copiedId === `src-${r.id}` ? <Check className="h-3.5 w-3.5" /> : 'Source'}
            </button>
          </Tooltip>
        </>
      )}
    </li>
    );
  };

  const grid = gridClassName ?? 'grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4';

  /** The global library chips: grouped by category when a `globalCatalog` is supplied, else a flat grid. */
  const globalChips = () => {
    if (!globalCatalog) return <ul className={grid}>{globals.map((g) => chip(g, 'global', !!isAdmin))}</ul>;
    const byGroup = new Map<string, CodeRecord[]>();
    for (const g of globals) {
      const group = globalCatalog.meta[g.name]?.group ?? 'Other';
      (byGroup.get(group) ?? byGroup.set(group, []).get(group)!).push(g);
    }
    const order = [...globalCatalog.groupOrder, ...[...byGroup.keys()].filter((k) => !globalCatalog.groupOrder.includes(k))];
    return (
      <div className="space-y-2">
        {order.filter((group) => byGroup.has(group)).map((group) => (
          <div key={group}>
            <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">{group}</p>
            <ul className={grid}>{byGroup.get(group)!.map((g) => chip(g, 'global', !!isAdmin))}</ul>
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="p-3">
      {/* THE PROJECT'S OWN RECORDS COME FIRST. They are what an author works in day to day; the shared
          global library is reference material and is much longer, so leading with it pushed the thing
          people actually came for below the fold. */}
      {globalAdapters && (
        <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Your {noun}s</p>
      )}
      <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1">
        <button className={`${primaryButton} px-3 py-1.5 text-xs`} onClick={() => void create('project')}>
          + New {noun}
        </button>
        {nameHint && <span className="text-[11px] text-slate-500 dark:text-slate-400">{nameHint}</span>}
      </div>
      {error && <p className="mb-2 text-xs text-rose-500">{error}</p>}
      {loading ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">Loading…</p>
      ) : records.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">No {noun}s yet — create one to get started.</p>
      ) : (
        <ul className={grid}>{records.map((r) => chip(r, 'project', true))}</ul>
      )}
      {globalAdapters && (
        <div className="mt-4">
          <div className="mb-1.5 flex items-center gap-2">
            <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Global {noun}s {isAdmin ? '· editable' : '· built-in, read-only'}
            </p>
            {isAdmin && (
              <button className={`${ghostButton} px-2 py-0.5 text-[11px]`} onClick={() => void create('global')}>
                + New global
              </button>
            )}
          </div>
          {globals.length === 0 ? (
            <p className="text-[11px] text-slate-500 dark:text-slate-400">No global {noun}s.</p>
          ) : (
            globalChips()
          )}
        </div>
      )}
      {editing && (
        <CodeEditorModal
          // Reflect the edited name live (via nameEdit.onChange → editName) so the heading doesn't go stale.
          title={`${(editableName || renamable) && editName.trim() ? editName.trim() : editing.rec.name} — ${editing.scope === 'global' ? 'global ' : ''}${noun}`}
          value={editing.rec.source}
          hint={hint}
          // Templates edit the display name (id kept). Snippets RENAME (re-key) — PROJECT scope only,
          // since a global snippet's `{{> id}}` is referenced across every project. Rename is validated.
          nameEdit={
            editableName || (renamable && editing.scope !== 'global')
              ? { value: editing.rec.name, label: `${noun} name`, onChange: setEditName, validate: renamable ? (name) => validateRename(name, editing) : undefined }
              : undefined
          }
          onSave={(src, name) => persist(editing, src, name)}
          onClose={() => setEditing(null)}
        />
      )}
      {dialog}
    </div>
  );
}
