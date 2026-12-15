import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useUnsavedWork } from '../../lib/unsaved-work';
import { useExternalEdit } from '../../lib/use-external-edit';
import { ExternalChangeBanner } from '../ui/ExternalChangeBanner';
import { ChevronRight, ChevronUp, ChevronDown, Trash2, Plus, Copy, GripVertical, History } from 'lucide-react';
import type { Dataset, Entry, Field, Page } from '@sitewright/schema';
import { compareEntryOrder, hasPageField, jsonEqual } from '@sitewright/core';
import {
  coerceFieldValue,
  defaultFieldValues,
  entryLabel,
  fieldReferenceDataset,
  fieldSelectOptions,
  identifierize,
  isJsonValid,
  readValue,
} from '../../lib/entry-form';
import { api } from '../../api';
import { RevisionHistoryModal } from '../RevisionHistoryModal';
import { fieldShell, ghostButton, glassInput, gradientSurface, toggleInput } from '../../theme';
import { Modal } from '../ui/Modal';
import { useDialogs } from '../ui/Dialogs';
import { useToast } from '../ui/Toast';
import { isGroupFieldType } from './NestedFieldsEditor';
import { RichTextField } from './RichTextField';
import { AssetField } from '../files/AssetField';
import { FolderField } from '../files/FolderField';
import { ACCEPT } from '../files/FileBrowser';
import { CodeEditor } from '../../lib/code-editor';
import { IconField } from '../ui/IconPicker';
import { SearchSelect, type SearchOption } from '../ui/SearchSelect';
import { Tooltip } from '../ui/Tooltip';
import { useSiteLocales } from '../../lib/site-locales';
import { useShopMarkets } from '../../lib/shop-markets';
import { changedFields, EntryLanguageTabs, FieldLanguageBadge, TranslationNotice, UntranslatedNotice } from './EntryLanguages';
import { localeLabel } from '../i18n/locale-catalog';
import { ScheduleFields, scheduleProblem, scheduleToSave, type ScheduleValues } from '../publish/ScheduleFields';
import { useSiteTimeZone } from '../../lib/site-time-zone';

// Monotonic key source for list items (stable React keys that travel with an item across reorder,
// without polluting the saved data shape). See ListField.
let listKeySeq = 0;

// Stable empty fallbacks for the optional project-data props — a fresh `[]` default on every render
// would change the EntryFormContext identity each render and re-fire the json-validity effect (a
// re-render loop for an invalid field). Module constants keep the context stable when omitted.
const NO_DATASETS: readonly Dataset[] = [];
const NO_ENTRIES: readonly Entry[] = [];
const NO_PAGES: readonly Page[] = [];

/**
 * Project-wide data the entry form's leaf inputs need: the dataset/entry lists (for a `reference`
 * field's picker) and a validity sink (json fields report parse errors here so the modal can block
 * Save). Provided once by the modal; read by ReferenceField / JsonField.
 */
interface EntryFormCtx {
  datasets: readonly Dataset[];
  entries: readonly Entry[];
  /** The project's pages, for a `page` field's picker. Fetched by the modal on demand — see below. */
  pages: readonly Page[];
  reportValidity: (path: string, valid: boolean) => void;
}
const EntryFormContext = createContext<EntryFormCtx | null>(null);

/** Plain-text preview of an item — the first text/richtext field's value, HTML stripped + clipped. */
function itemSummary(fields: readonly Field[], item: Record<string, unknown>): string {
  const f = fields.find((x) => x.type === 'text' || x.type === 'richtext');
  if (!f) return '';
  const v = readValue(item, f.name);
  if (typeof v !== 'string' || v === '') return '';
  const text = v.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return text.length > 60 ? `${text.slice(0, 59)}…` : text;
}

/** A labelled stack of child-field inputs — shared by the modal body, an `object` field, and each
 *  item of a `list` field. Each child change is coerced to the child's type before bubbling up.
 *  `path` makes DOM ids unique across the tree; `itemIndex` (set inside a list) disambiguates the
 *  accessible labels of repeated fields ("caption (item 2)"). A group field (list/object) renders its
 *  OWN titled header, so only scalar fields get a heading here. */
function FieldGroup({
  fields,
  values,
  projectId,
  path,
  itemIndex,
  onChange,
}: {
  fields: readonly Field[];
  values: Record<string, unknown>;
  projectId: string;
  path: string;
  itemIndex?: number;
  onChange: (name: string, value: unknown) => void;
}) {
  return (
    <div className="space-y-3">
      {fields.map((f) => {
        const childPath = `${path}.${f.name}`;
        const aria = itemIndex === undefined ? f.name : `${f.name} (item ${itemIndex + 1})`;
        const input = (
          <FieldInput
            field={f}
            value={readValue(values, f.name)}
            projectId={projectId}
            path={childPath}
            ariaLabel={aria}
            onRaw={(raw) => onChange(f.name, coerceFieldValue(f.type, raw))}
          />
        );
        if (isGroupFieldType(f.type)) return <div key={f.name}>{input}</div>;
        return (
          <div key={f.name}>
            <label htmlFor={`entry-${childPath}`} className="mb-1 block text-xs font-medium text-slate-500 dark:text-slate-400">
              {f.name}
              {f.required ? <span className="text-rose-400"> *</span> : null}
            </label>
            {input}
          </div>
        );
      })}
    </div>
  );
}

/** A collapsible, titled shell for a group (`list`/`object`) field — collapsed by default to keep the
 *  entry form compact. `meta` is a small count badge; `actions` sit on the right of the header. */
function GroupShell({
  title,
  required,
  meta,
  open,
  onToggle,
  children,
}: {
  title: string;
  required?: boolean;
  meta: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-lg border border-slate-200/80 dark:border-slate-700/80 bg-slate-50/70 dark:bg-white/5">
      <div className="flex items-center gap-2 px-2.5 py-1.5">
        <button type="button" aria-expanded={open} onClick={onToggle} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <ChevronRight aria-hidden className={`h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400 transition-transform ${open ? 'rotate-90' : ''}`} />
          <span className="truncate text-xs font-semibold text-slate-600 dark:text-slate-300">
            {title}
            {required ? <span className="text-rose-400"> *</span> : null}
          </span>
          <span className="shrink-0 rounded-full bg-slate-200/70 dark:bg-white/10 px-1.5 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">{meta}</span>
        </button>
      </div>
      {open ? <div className="space-y-2 px-2.5 pb-2.5">{children}</div> : null}
    </div>
  );
}

/** An `object` field: a named sub-group, rendered as a collapsible shell around its child fields. */
function ObjectField({
  field,
  value,
  projectId,
  path,
  onRaw,
}: {
  field: Field;
  value: unknown;
  projectId: string;
  path: string;
  onRaw: (raw: unknown) => void;
}) {
  const [open, setOpen] = useState(false);
  const isObj = !!value && typeof value === 'object' && !Array.isArray(value);
  const rec = isObj ? (value as Record<string, unknown>) : {};
  const malformed = value !== undefined && !isObj;
  const count = (field.fields ?? []).length;
  return (
    <GroupShell title={field.name} required={field.required} meta={`${count} ${count === 1 ? 'field' : 'fields'}`} open={open} onToggle={() => setOpen((v) => !v)}>
      {malformed ? (
        <p className="rounded bg-amber-50 dark:bg-amber-500/10 px-2 py-1 text-xs text-amber-700 dark:text-amber-400">This field's stored value isn't an object and is shown empty — saving will replace it.</p>
      ) : null}
      <FieldGroup fields={field.fields ?? []} values={rec} projectId={projectId} path={path} onChange={(name, v) => onRaw({ ...rec, [name]: v })} />
    </GroupShell>
  );
}

/** A `list` field: an ordered array of item records (each shaped by `field.fields`). Collapsible;
 *  items support drag-reorder (by the grip), duplicate-after, and remove; a parallel `keys` ref keeps
 *  React identity aligned with each item through every op (so an item's local UI state — e.g. an open
 *  AssetField picker — follows the item rather than its index). */
function ListField({
  field,
  value,
  projectId,
  path,
  onRaw,
}: {
  field: Field;
  value: unknown;
  projectId: string;
  path: string;
  onRaw: (next: Record<string, unknown>[]) => void;
}) {
  const malformed = value !== undefined && !Array.isArray(value);
  const items = (Array.isArray(value) ? value : []) as Record<string, unknown>[];
  const sub = field.fields ?? [];
  const keys = useRef<string[]>([]);
  while (keys.current.length < items.length) keys.current.push(`li${listKeySeq++}`);
  if (keys.current.length > items.length) keys.current.length = items.length;

  const [open, setOpen] = useState(false);
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [drop, setDrop] = useState<{ idx: number; pos: 'before' | 'after' } | null>(null);

  const commit = (nextItems: Record<string, unknown>[], nextKeys: string[]) => {
    keys.current = nextKeys;
    onRaw(nextItems);
  };
  const setItem = (i: number, name: string, v: unknown) => onRaw(items.map((it, idx) => (idx === i ? { ...it, [name]: v } : it)));
  const remove = (i: number) => {
    const nk = [...keys.current];
    nk.splice(i, 1);
    commit(items.filter((_, idx) => idx !== i), nk);
  };
  const duplicate = (i: number) => {
    // Items hold only JSON-serializable values (the field tree forbids anything else), so a JSON
    // round-trip is a safe deep clone. The copy lands DIRECTLY AFTER its source.
    const clone = JSON.parse(JSON.stringify(items[i] ?? {})) as Record<string, unknown>;
    const nextItems = [...items.slice(0, i + 1), clone, ...items.slice(i + 1)];
    const nk = [...keys.current];
    nk.splice(i + 1, 0, `li${listKeySeq++}`);
    commit(nextItems, nk);
  };
  const add = () => {
    const nk = [...keys.current, `li${listKeySeq++}`];
    commit([...items, defaultFieldValues(sub)], nk);
    setOpen(true);
  };
  const moveTo = (from: number, toIdx: number, pos: 'before' | 'after') => {
    let target = toIdx + (pos === 'after' ? 1 : 0);
    if (from < target) target -= 1;
    if (from === target) return;
    const nextItems = [...items];
    const nextKeys = [...keys.current];
    const [mi] = nextItems.splice(from, 1);
    const [mk] = nextKeys.splice(from, 1);
    nextItems.splice(target, 0, mi!);
    nextKeys.splice(target, 0, mk!);
    commit(nextItems, nextKeys);
  };
  // Keyboard-accessible reorder (drag is mouse-only): swap with the neighbour.
  const move = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= items.length) return;
    const nextItems = [...items];
    const nextKeys = [...keys.current];
    [nextItems[i], nextItems[j]] = [nextItems[j]!, nextItems[i]!];
    [nextKeys[i], nextKeys[j]] = [nextKeys[j]!, nextKeys[i]!];
    commit(nextItems, nextKeys);
  };

  const iconBtn = 'rounded p-1 text-slate-500 dark:text-slate-400 transition hover:bg-slate-100 dark:hover:bg-white/10 hover:text-slate-700 dark:hover:text-slate-200 disabled:opacity-30 disabled:hover:bg-transparent';
  return (
    <GroupShell title={field.name} required={field.required} meta={`${items.length} ${items.length === 1 ? 'item' : 'items'}`} open={open} onToggle={() => setOpen((v) => !v)}>
      {malformed ? (
        <p className="rounded bg-amber-50 dark:bg-amber-500/10 px-2 py-1 text-xs text-amber-700 dark:text-amber-400">This field's stored value isn't a list and is shown empty — saving will replace it.</p>
      ) : null}
      {items.length === 0 ? <p className="text-xs text-slate-500 dark:text-slate-400">No items yet.</p> : null}
      {items.map((item, i) => (
        <div
          key={keys.current[i]}
          onDragOver={(ev) => {
            if (dragIdx === null || dragIdx === i) return;
            ev.preventDefault();
            const r = ev.currentTarget.getBoundingClientRect();
            const pos = ev.clientY < r.top + r.height / 2 ? 'before' : 'after';
            setDrop((d) => (d && d.idx === i && d.pos === pos ? d : { idx: i, pos }));
          }}
          onDragLeave={(ev) => {
            if (!ev.currentTarget.contains(ev.relatedTarget as Node | null)) setDrop((d) => (d?.idx === i ? null : d));
          }}
          onDrop={(ev) => {
            ev.preventDefault();
            if (dragIdx !== null && drop) moveTo(dragIdx, drop.idx, drop.pos);
            setDragIdx(null);
            setDrop(null);
          }}
          className={`relative rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-sm transition ${dragIdx === i ? 'opacity-40' : ''}`}
        >
          {drop?.idx === i ? (
            <span aria-hidden className={`pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-indigo-500 ${drop.pos === 'before' ? '-top-1' : '-bottom-1'}`} />
          ) : null}
          <div className="flex items-center gap-1.5 border-b border-slate-100 dark:border-white/10 px-2 py-1">
            <Tooltip tip="Drag to reorder" className="shrink-0">
              <span
                aria-hidden
                draggable
                onDragStart={(ev) => {
                  setDragIdx(i);
                  ev.dataTransfer.effectAllowed = 'move';
                  ev.dataTransfer.setData('text/plain', String(i));
                }}
                onDragEnd={() => {
                  setDragIdx(null);
                  setDrop(null);
                }}
                className="shrink-0 cursor-grab text-slate-500 transition dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 active:cursor-grabbing"
              >
                <GripVertical className="h-4 w-4" />
              </span>
            </Tooltip>
            <span className="shrink-0 text-[11px] font-semibold text-slate-500 dark:text-slate-400">#{i + 1}</span>
            <span className="min-w-0 flex-1 truncate text-[11px] text-slate-500 dark:text-slate-400">{itemSummary(sub, item)}</span>
            <Tooltip tip="Move up">
              <button type="button" className={iconBtn} aria-label={`Move item ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
            <Tooltip tip="Move down">
              <button type="button" className={iconBtn} aria-label={`Move item ${i + 1} down`} disabled={i === items.length - 1} onClick={() => move(i, 1)}>
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
            <Tooltip tip="Duplicate">
              <button type="button" className={iconBtn} aria-label={`Duplicate item ${i + 1}`} onClick={() => duplicate(i)}>
                <Copy className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
            <Tooltip tip="Remove">
              <button type="button" className={`${iconBtn} hover:bg-rose-50 dark:hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400`} aria-label={`Remove item ${i + 1}`} onClick={() => remove(i)}>
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </Tooltip>
          </div>
          <div className="p-2.5">
            <FieldGroup fields={sub} values={item} projectId={projectId} path={`${path}.${i}`} itemIndex={i} onChange={(name, v) => setItem(i, name, v)} />
          </div>
        </div>
      ))}
      <button type="button" className={`${ghostButton} w-full justify-center border border-dashed border-indigo-300/70 text-indigo-600 dark:text-indigo-400`} onClick={add}>
        <Plus className="h-4 w-4" /> Add item
      </button>
    </GroupShell>
  );
}

/** A `select` field: a dropdown of the schema-configured choices (config.options); falls back to a
 *  plain text input when no choices are configured yet. A stored value not in the list is preserved. */
function SelectField({ field, value, onRaw, id, ariaLabel }: { field: Field; value: unknown; onRaw: (raw: unknown) => void; id: string; ariaLabel: string }) {
  const options = fieldSelectOptions(field);
  const cur = typeof value === 'string' ? value : '';
  if (options.length === 0) {
    return <input id={id} aria-label={ariaLabel} className={glassInput} value={cur} onChange={(e) => onRaw(e.target.value)} />;
  }
  const missing = cur !== '' && !options.includes(cur);
  return (
    <select id={id} aria-label={ariaLabel} className={glassInput} value={cur} onChange={(e) => onRaw(e.target.value)}>
      <option value="">— choose —</option>
      {missing ? <option value={cur}>{cur} (not an option)</option> : null}
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
    </select>
  );
}

/** A `reference` field: a SEARCHABLE list of the target dataset's entries (config.dataset), each shown
 *  by its label; stores the chosen entry's id (read in templates via {{item.<target>.<id>.…}}). Falls
 *  back to a text input + hint when no target dataset is configured. */
function ReferenceField({ field, value, onRaw, id, ariaLabel }: { field: Field; value: unknown; onRaw: (raw: unknown) => void; id: string; ariaLabel: string }) {
  const ctx = useContext(EntryFormContext);
  const targetSlug = fieldReferenceDataset(field);
  const targetDataset = ctx?.datasets.find((d) => d.slug === targetSlug);
  const options = useMemo(() => {
    if (!ctx || !targetDataset) return [] as SearchOption[];
    return ctx.entries
      .filter((e) => e.dataset === targetSlug)
      .slice()
      .sort(compareEntryOrder)
      // The entry ID is the HINT, not the label: it is what the stored value actually is, so it has to
      // be visible and searchable — but a human picks the row by its title.
      .map((e) => ({ value: e.id, label: entryLabel(targetDataset, e), hint: e.id }));
  }, [ctx, targetSlug, targetDataset]);
  const cur = typeof value === 'string' ? value : '';
  if (!targetSlug || !targetDataset) {
    return (
      <>
        <input id={id} aria-label={ariaLabel} className={glassInput} value={cur} onChange={(e) => onRaw(e.target.value)} />
        <p className="mt-1 text-[11px] text-amber-600 dark:text-amber-400">No target dataset set — configure this reference in the schema editor.</p>
      </>
    );
  }
  // Searchable because a dataset is not five rows: scrolling a native select for the one entry you
  // want, in an order you cannot predict, is the whole problem — and its type-ahead only matches a
  // PREFIX of the label, which is the part you are least likely to remember.
  return <SearchSelect id={id} ariaLabel={ariaLabel} value={cur} options={options} onChange={onRaw} searchPlaceholder="Search entries…" />;
}

/**
 * A `page` field: pick one of the project's pages; stores its ID.
 *
 * The id — not the path — is what survives the page being renamed, moved under another parent or
 * re-slugged, and the render projection swaps it for the page's attributes on the way into a
 * template, so a loop reads `{{target.path}}` / `{{target.title}}` rather than an opaque id.
 *
 * Link PLACEHOLDERS are excluded: a `kind:"link"` page is a menu entry with no route of its own, so
 * pointing a dataset row at one gives a link to nowhere.
 */
function PageField({ value, onRaw, id, ariaLabel }: { value: unknown; onRaw: (raw: unknown) => void; id: string; ariaLabel: string }) {
  const ctx = useContext(EntryFormContext);
  const options = useMemo(
    () =>
      (ctx?.pages ?? [])
        .filter((p) => p.kind !== 'link')
        .map((p) => ({ value: p.id, label: p.title || p.id, hint: p.path })),
    [ctx],
  );
  const cur = typeof value === 'string' ? value : '';
  return <SearchSelect id={id} ariaLabel={ariaLabel} value={cur} options={options} onChange={onRaw} placeholder="— no page —" searchPlaceholder="Search pages…" />;
}

/** A `json` field: the platform's CodeMirror editor in JSON mode — syntax highlighting + an inline
 *  parse-error gutter — plus a Format (prettify) button. Keeps its OWN text state so a parsed value
 *  isn't re-pretty-printed mid-keystroke; reports validity (by `path`) so the modal can block Save
 *  while the JSON is malformed. */
function JsonField({ value, onRaw, id, ariaLabel, path }: { value: unknown; onRaw: (raw: unknown) => void; id: string; ariaLabel: string; path: string }) {
  const ctx = useContext(EntryFormContext);
  const [text, setText] = useState(() => (typeof value === 'string' ? value : value === undefined ? '' : JSON.stringify(value, null, 2)));
  const valid = isJsonValid(text);
  const empty = text.trim() === '';
  useEffect(() => {
    ctx?.reportValidity(path, valid);
    return () => ctx?.reportValidity(path, true);
  }, [ctx, path, valid]);
  const change = (v: string) => {
    setText(v);
    onRaw(v);
  };
  /** Prettify (2-space) — enabled only when the current text parses. */
  const format = () => {
    try {
      change(JSON.stringify(JSON.parse(text), null, 2));
    } catch {
      /* unreachable: the button is disabled while invalid — guard anyway */
    }
  };
  return (
    <div className={`overflow-hidden rounded-lg border ${valid ? 'border-slate-300 dark:border-slate-600' : 'border-rose-400'}`}>
      <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-white/5 px-2 py-1">
        <span className={`text-[11px] ${valid ? 'text-slate-500 dark:text-slate-400' : 'text-rose-500'}`}>
          {empty ? 'Empty (optional — no value stored)' : valid ? 'Valid JSON' : 'Invalid JSON — fix the syntax to save'}
        </span>
        <button
          type="button"
          onClick={format}
          disabled={!valid || empty}
          className="rounded px-1.5 py-0.5 text-[11px] font-medium text-slate-500 dark:text-slate-400 transition hover:bg-white dark:hover:bg-white/10 hover:text-slate-800 dark:hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Format
        </button>
      </div>
      <div className="h-56">
        <CodeEditor language="json" value={text} onChange={change} id={id} ariaLabel={ariaLabel} />
      </div>
    </div>
  );
}

/** A single field's input, typed by the dataset field's kind. Recurses for `object`/`list`.
 *  `path` is a tree-unique id segment; `ariaLabel` is the human label (item-disambiguated). */
function FieldInput({
  field,
  value,
  projectId,
  onRaw,
  path,
  ariaLabel,
}: {
  field: Field;
  value: unknown;
  projectId: string;
  onRaw: (raw: unknown) => void;
  path: string;
  ariaLabel?: string;
}) {
  const id = `entry-${path}`;
  const aria = ariaLabel ?? field.name;
  const common = { id, 'aria-label': aria };
  switch (field.type) {
    case 'richtext':
      return <RichTextField id={id} ariaLabel={aria} value={typeof value === 'string' ? value : ''} onChange={onRaw} projectId={projectId} />;
    case 'json':
      return <JsonField id={id} ariaLabel={aria} path={path} value={value} onRaw={onRaw} />;
    case 'number':
      return <input {...common} type="number" className={glassInput} value={typeof value === 'number' ? value : ''} onChange={(e) => onRaw(e.target.value)} />;
    case 'boolean':
      return <input {...common} type="checkbox" className={toggleInput} checked={value === true} onChange={(e) => onRaw(e.target.checked)} />;
    case 'date':
      return <input {...common} type="date" className={glassInput} value={typeof value === 'string' ? value : ''} onChange={(e) => onRaw(e.target.value)} />;
    case 'time':
      return <input {...common} type="time" className={glassInput} value={typeof value === 'string' ? value : ''} onChange={(e) => onRaw(e.target.value)} />;
    case 'datetime':
      return <input {...common} type="datetime-local" className={glassInput} value={typeof value === 'string' ? value : ''} onChange={(e) => onRaw(e.target.value)} />;
    case 'image':
      return (
        <AssetField label={field.name} inputId={id} hideLabel value={typeof value === 'string' ? value : ''} onChange={onRaw} projectId={projectId} accept={ACCEPT.image} placeholder="/photo.jpg" />
      );
    case 'file':
      return (
        <AssetField label={field.name} inputId={id} hideLabel value={typeof value === 'string' ? value : ''} onChange={onRaw} projectId={projectId} accept={ACCEPT.any} placeholder="/files/brochure.pdf" />
      );
    case 'icon':
      // The whole platform library behind a picker. Typing an icon name by hand is the one field
      // where a typo is INVISIBLE — {{sw-icon}} renders nothing, so the row just looks broken.
      return (
        <IconField value={typeof value === 'string' ? value : ''} onChange={onRaw} inputId={id} hideLabel />
      );
    case 'folder':
      return (
        <FolderField label={field.name} inputId={id} hideLabel value={typeof value === 'string' ? value : ''} onChange={onRaw} projectId={projectId} />
      );
    case 'select':
      return <SelectField field={field} value={value} onRaw={onRaw} id={id} ariaLabel={aria} />;
    case 'reference':
      return <ReferenceField field={field} value={value} onRaw={onRaw} id={id} ariaLabel={aria} />;
    case 'page':
      return <PageField value={value} onRaw={onRaw} id={id} ariaLabel={aria} />;
    case 'prices':
      return <PricesField value={value} onRaw={onRaw} id={id} ariaLabel={aria} projectId={projectId} />;
    case 'object':
      return <ObjectField field={field} value={value} projectId={projectId} path={path} onRaw={onRaw} />;
    case 'list':
      return <ListField field={field} value={value} projectId={projectId} path={path} onRaw={onRaw} />;
    default:
      // text
      return <input {...common} type="text" className={glassInput} value={typeof value === 'string' ? value : ''} onChange={(e) => onRaw(e.target.value)} />;
  }
}

/** Each language's OWN fields — only what differs from `values`; the rest follows the main language. */
type Translations = Record<string, Record<string, unknown>>;
function ownTranslations(values: Record<string, unknown>, translations: Translations): Translations {
  return Object.fromEntries(
    Object.entries(translations).map(([locale, own]) => {
      const changed = changedFields(values, own);
      return [locale, Object.fromEntries(Object.entries(own).filter(([name]) => changed.has(name)))];
    }),
  );
}

/**
 * A product's price PER MARKET — one input per market of the shop, in that market's currency. A market
 * left blank does not sell the product there ("Not available in …"); nothing is converted between them.
 */
function PricesField({ value, onRaw, id, ariaLabel, projectId }: { value: unknown; onRaw: (raw: unknown) => void; id: string; ariaLabel: string; projectId: string }) {
  const { markets, loaded } = useShopMarkets(projectId);
  const current = value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  // Markets the shop no longer has keep their stored price visible (and editable) rather than vanishing —
  // and until the shop's markets are known, the stored prices show under their ids, labelled as nothing.
  const known = new Set(markets.map((m) => m.id));
  const stray = Object.keys(current).filter((k) => !known.has(k));
  const rows: Array<{ id: string; label: string }> = [
    ...markets.map((m) => ({ id: m.id, label: `${m.name} (${m.currency})` })),
    ...stray.map((k) => ({ id: k, label: loaded ? `${k} — not a market of this shop` : k })),
  ];
  if (!loaded && rows.length === 0) {
    return (
      <p id={id} className="text-[11px] text-slate-500 dark:text-slate-400">
        Reading the shop’s markets…
      </p>
    );
  }
  if (rows.length === 0) {
    return (
      <p id={id} className="text-[11px] text-slate-500 dark:text-slate-400">
        This shop has no markets yet — add them under Settings → Website → Shop → Markets. Until then, use a number field for the price.
      </p>
    );
  }
  return (
    <div id={id} role="group" aria-label={ariaLabel} className="grid gap-2 sm:grid-cols-2">
      {rows.map((r) => {
        const raw = current[r.id];
        return (
          <label key={r.id} className="flex flex-col gap-0.5">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">{r.label}</span>
            <input
              type="number"
              min={0}
              step="any"
              inputMode="decimal"
              className={glassInput}
              aria-label={`${ariaLabel} — ${r.label}`}
              placeholder="not sold here"
              value={typeof raw === 'number' || typeof raw === 'string' ? String(raw) : ''}
              onChange={(e) => onRaw({ ...current, [r.id]: e.target.value })}
            />
          </label>
        );
      })}
    </div>
  );
}

/** An entry's scheduled moments, as the form holds them. */
function scheduleOf(e: { publishAt?: string | undefined; unpublishAt?: string | undefined }): ScheduleValues {
  return { publishAt: e.publishAt ?? '', unpublishAt: e.unpublishAt ?? '' };
}

interface EntryEditorModalProps {
  projectId: string;
  dataset: Dataset;
  entry: Entry;
  /** When true (a NEW entry), the author can set the entry KEY (its id) — used as {{item.<set>.<key>}}.
   *  False/omitted: the key is shown read-only (the id is immutable after creation). */
  keyEditable?: boolean;
  /**
   * Jump to this entry's DATASET. Present only when the modal was opened from the page editor, where
   * the dataset is not otherwise reachable — inside the Data rail the reader is already there, and a
   * link back to the panel they are standing in would be noise.
   */
  onViewDataset?: () => void;
  /** The dataset's existing entry ids — to reject a duplicate key. */
  existingIds?: ReadonlySet<string>;
  /** All datasets + entries in the project — powers a `reference` field's entry picker. */
  allDatasets?: readonly Dataset[];
  allEntries?: readonly Entry[];
  /** Called after a successful save; the parent reloads its list / refreshes the preview. The modal
   *  STAYS OPEN (it resets its dirty baseline) — closing is an explicit user action. */
  onSaved: () => void;
  onClose: () => void;
}

/**
 * Field-typed editor for ONE dataset entry, in its own stacked Modal. The draft/published state is a
 * toggle in the header. Save is enabled only when there are unsaved changes (or the entry is new);
 * saving persists via `putEntry`, surfaces a toast, and keeps the modal open (the baseline resets so
 * the form is no longer dirty) — the parent only reloads its list / refreshes the preview.
 */
export function EntryEditorModal({ projectId, dataset, entry, keyEditable = false, existingIds, allDatasets, allEntries, onSaved, onClose, onViewDataset }: EntryEditorModalProps) {
  const { confirm, dialog } = useDialogs();
  const toast = useToast();
  const [historyOpen, setHistoryOpen] = useState(false);
  const [values, setValues] = useState<Record<string, unknown>>(entry.values);
  const [status, setStatus] = useState<'draft' | 'published'>(entry.status);
  // Scheduled go-live / take-down (UTC ISO; '' = none), typed on the site's clock.
  const [schedule, setSchedule] = useState<ScheduleValues>(() => scheduleOf(entry));
  const timeZone = useSiteTimeZone(projectId);
  // Open when the entry is scheduled; after that the operator decides (clearing a time must not fold it shut).
  const [scheduleOpen, setScheduleOpen] = useState(() => !!(entry.publishAt || entry.unpublishAt));
  // The entry in the site's other languages (only what differs), and the language tab in view.
  const [translations, setTranslations] = useState<Translations>(entry.translations ?? {});
  const [lang, setLang] = useState<string | null>(null);
  const locales = useSiteLocales(projectId);
  // A tab for a language the site no longer has falls back to the main one.
  const activeLang = lang !== null && locales.others.includes(lang) ? lang : null;
  const [keyInput, setKeyInput] = useState('');
  const [editKey, setEditKey] = useState(false);
  const [saving, setSaving] = useState(false);
  // The last SAVED snapshot — the dirty baseline. Starts from `entry`; updates on each save so the
  // modal can stay open and recompute "dirty" from the freshly-persisted state.
  const [base, setBase] = useState<{ id: string; status: 'draft' | 'published'; schedule: ScheduleValues; values: Record<string, unknown>; translations: Translations }>({
    id: entry.id,
    status: entry.status,
    schedule: scheduleOf(entry),
    values: entry.values,
    translations: entry.translations ?? {},
  });
  // Has this entry been written to the server yet? A brand-new entry hasn't — so Save is enabled even
  // with no edits (you're creating it). After the first save it has, so Save then requires a change.
  const [existsServer, setExistsServer] = useState(!keyEditable);
  /** The version this row was loaded at — per-view, for the reason SettingsView documents. */
  const [baseVersion, setBaseVersion] = useState<string | undefined>(undefined);
  // Malformed-JSON paths reported by JsonField children — Save is blocked while any is invalid.
  const [invalidPaths, setInvalidPaths] = useState<ReadonlySet<string>>(() => new Set());

  const reportValidity = useCallback((path: string, valid: boolean) => {
    setInvalidPaths((prev) => {
      const has = prev.has(path);
      if (valid === !has) return prev; // (valid && !has) or (invalid && has) → no change
      const next = new Set(prev);
      if (valid) next.delete(path);
      else next.add(path);
      return next;
    });
  }, []);
  // The pages a `page` field picks from. FETCHED HERE rather than passed in, because this modal opens
  // from several places (the Data panel, a click on a dataset row in the preview, the entry loader) and
  // a prop threaded through only one of them means an empty picker in the others. Gated on the schema
  // actually declaring a page field, so an ordinary dataset makes no request at all.
  const [pages, setPages] = useState<readonly Page[]>(NO_PAGES);
  const needsPages = hasPageField(dataset.fields);
  useEffect(() => {
    if (!needsPages) return;
    let alive = true;
    void api
      .listPages(projectId)
      .then(({ items }) => {
        if (alive) setPages(items);
      })
      .catch(() => undefined); // best-effort: the picker shows "nothing to choose from" rather than breaking the form
    return () => {
      alive = false;
    };
  }, [projectId, needsPages]);

  const ctx = useMemo<EntryFormCtx>(
    () => ({ datasets: allDatasets ?? NO_DATASETS, entries: allEntries ?? NO_ENTRIES, pages, reportValidity }),
    [allDatasets, allEntries, pages, reportValidity],
  );

  const keyFieldOpen = keyEditable || editKey;
  const typedKey = keyFieldOpen && keyInput.trim() !== '';
  // An IDENTIFIER (underscores, not hyphens) so the key works as a bare Handlebars path.
  const computedId = typedKey ? identifierize(keyInput) : base.id;
  const idChanged = computedId !== base.id;
  const keyTaken = idChanged && !!existingIds?.has(computedId);
  const keyInvalid = typedKey && computedId === '';
  const hasInvalidJson = invalidPaths.size > 0;
  const ownNow = useMemo(() => ownTranslations(values, translations), [values, translations]);
  const dirty =
    status !== base.status ||
    JSON.stringify(scheduleToSave(schedule, status)) !== JSON.stringify(scheduleToSave(base.schedule, base.status)) ||
    JSON.stringify(values) !== JSON.stringify(base.values) ||
    !jsonEqual(ownNow, ownTranslations(base.values, base.translations)) ||
    idChanged;
  // Guard LEAVING the page too, not just closing this surface — see lib/unsaved-work.
  useUnsavedWork(dirty, 'Dataset entry');

  /**
   * This row changing underneath the operator. Dataset entries are the most machine-written content on
   * the platform (catalogue syncs, agent imports), so an open row is a live clobber target: the modal
   * saves the whole row, reverting any field the other writer touched.
   *
   * There is nothing to silently refresh onto — the modal IS the buffer — so a clean modal just takes
   * the new values, and a dirty one asks. `onSaved` is the parent's re-read hook.
   */
  /**
   * Re-read THIS row and reseat the modal's own state. `onSaved` is not a substitute: it is a
   * post-save notification to the parent, and its two implementations do the wrong thing here — one
   * CLOSES the modal (jarring when the operator was only reading), the other refreshes the background
   * list while the open modal keeps showing pre-change values, which later surfaces as an unexplained
   * 409 on save. The modal IS the buffer, so it has to refresh itself.
   */
  const reloadEntry = useCallback(async () => {
    try {
      const reloaded = await api.getEntry(projectId, base.id, dataset.slug);
      const fresh = reloaded.item;
      setValues(fresh.values);
      setStatus(fresh.status);
      setSchedule(scheduleOf(fresh));
      setTranslations(fresh.translations ?? {});
      setBase({ id: fresh.id, status: fresh.status, schedule: scheduleOf(fresh), values: fresh.values, translations: fresh.translations ?? {} }); // baseline = reloaded → clean
      setBaseVersion(reloaded.version);
      setExistsServer(true);
    } catch {
      /* the row may have just been deleted — leave the buffer alone rather than blanking it */
    }
  }, [projectId, base.id, dataset.slug]);

  const externalEdit = useExternalEdit({
    projectId,
    // The dataset must match too: entry ids are unique only WITHIN a dataset, so `products/row_1`
    // and `team/row_1` are different rows and the id alone would cross-trigger between them.
    match: (c) => c.kind === 'entry' && c.entityId === entry.id && (c.scope ?? '') === dataset.slug,
    isDirty: () => dirty,
    onRefresh: () => void reloadEntry(),
    baseVersion: () => baseVersion,
    isSaving: () => saving,
  });
  // Save is live when there is something to persist (a change, or an as-yet-uncreated new entry) AND
  // the key + every json field are valid.
  const canSave = (dirty || !existsServer) && !keyTaken && !keyInvalid && !hasInvalidJson && scheduleProblem(schedule, status) === null;

  function setField(field: Field, raw: unknown) {
    setValues((prev) => ({ ...prev, [field.name]: coerceFieldValue(field.type, raw) }));
  }
  /** Give `field` its own value in `locale` (the language tab in view). */
  function setOwnField(locale: string, field: Field, raw: unknown) {
    setTranslations((prev) => ({ ...prev, [locale]: { ...prev[locale], [field.name]: coerceFieldValue(field.type, raw) } }));
  }
  /** `field` follows the main language again in `locale`. */
  function resetOwnField(locale: string, name: string) {
    setTranslations((prev) => ({ ...prev, [locale]: Object.fromEntries(Object.entries(prev[locale] ?? {}).filter(([n]) => n !== name)) }));
  }
  async function removeLanguage(locale: string) {
    const ok = await confirm({
      title: `Remove ${localeLabel(locale)} version`,
      message: `On ${localeLabel(locale)} pages this entry will show its ${localeLabel(locales.main)} content. Saving makes it final; History keeps the old version.`,
      confirmLabel: 'Remove',
    });
    if (ok) setTranslations((prev) => Object.fromEntries(Object.entries(prev).filter(([l]) => l !== locale)));
  }

  async function submit() {
    if (keyInvalid) {
      toast.show('Enter a key with letters, digits, or underscores.', 'error');
      return;
    }
    if (keyTaken) {
      toast.show(`The key “${computedId}” is already used in this dataset.`, 'error');
      return;
    }
    setSaving(true);
    try {
      // Undefined until this row is reloaded (it opens from the parent's list) — which falls back to
      // the shared store; every save re-arms it precisely.
      // Only what differs per language is sent (the server keeps only that too): a field left alone
      // keeps following the main language. No languages at all → no `translations` key.
      const payload: Entry = { ...entry, id: computedId, status, publishAt: undefined, unpublishAt: undefined, ...scheduleToSave(schedule, status), values, translations: ownNow };
      if (Object.keys(ownNow).length === 0) delete payload.translations;
      const saved = await api.putEntry(projectId, payload, baseVersion);
      setBaseVersion(saved?.version); // absent version just means "unguarded next time", never a failed save
      // An EXISTING entry whose key changed is recreated under the new id; drop the old row.
      // (PUT-then-DELETE: a failure leaves the new copy rather than losing the entry.)
      if (existsServer && idChanged) await api.deleteEntry(projectId, base.id, dataset.slug);
      setBase({ id: computedId, status, schedule, values, translations: ownNow });
      setExistsServer(true);
      setKeyInput('');
      setEditKey(false);
      toast.show('Entry saved', 'success');
      onSaved(); // parent reloads its list / refreshes the preview — the modal stays open
    } catch (err) {
      toast.show(err instanceof Error ? err.message : 'Failed to save entry', 'error');
    } finally {
      setSaving(false);
    }
  }

  /** Confirm before discarding unsaved edits on Esc / × / backdrop. */
  async function confirmClose(): Promise<boolean> {
    if (!dirty) return true;
    return confirm({ title: 'Discard changes', message: 'Discard unsaved entry changes?', confirmLabel: 'Discard' });
  }

  // Draft|Published switch + (for an already-saved entry) a Revision-history button.
  const statusSwitch = (
    <div className="flex items-center gap-2">
      {existsServer && (
        <Tooltip tip="Revision history">
          <button
            type="button"
            aria-label="Revision history"
            onClick={() => setHistoryOpen(true)}
            className={`${ghostButton} px-2 py-1`}
          >
            <History className="h-4 w-4" aria-hidden />
          </button>
        </Tooltip>
      )}
      <div role="group" aria-label="Status" className="flex items-center rounded-xl border border-white/60 dark:border-white/10 bg-white/50 dark:bg-white/5 p-0.5 text-xs font-medium shadow-sm backdrop-blur-3xl">
      {(['draft', 'published'] as const).map((s) => (
        <button
          key={s}
          type="button"
          aria-pressed={status === s}
          onClick={() => setStatus(s)}
          className={`waves-effect rounded-lg px-2.5 py-1 capitalize transition ${status === s ? `${gradientSurface} font-bold` : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'}`}
        >
          {s}
        </button>
      ))}
      </div>
    </div>
  );

  // Title reflects the CURRENT (possibly unsaved) first-text-field value, not the stale prop.
  const title = `Edit ${entryLabel(dataset, { ...entry, id: base.id, values })}`;

  // Opened from a page, the row says nothing about WHICH dataset it came from — and the answer is one
  // rail away, but only if you already know the name. Naming it here also makes the row's shape
  // explicable ("this is a Team member") rather than a set of fields that appeared from somewhere.
  const datasetLink = onViewDataset ? (
    <button
      type="button"
      className="mt-0.5 truncate text-[11px] font-medium text-indigo-600 underline-offset-2 hover:underline dark:text-indigo-400"
      onClick={onViewDataset}
    >
      View dataset “{dataset.name || dataset.slug}”
    </button>
  ) : undefined;

  return (
    <>
    <Modal title={title} titleBelow={datasetLink} size="lg" onClose={onClose} onBeforeClose={confirmClose} onSave={() => void submit()} saving={saving} saveDisabled={!canSave} headerExtra={statusSwitch}>
      {externalEdit.pending && (
        <ExternalChangeBanner
          change={externalEdit.pending}
          label="This entry"
          onReload={externalEdit.reload}
          onDismiss={externalEdit.dismiss}
        />
      )}
      <EntryFormContext.Provider value={ctx}>
        <div className="flex flex-col gap-3 p-5">
          {locales.others.length > 0 && (
            <EntryLanguageTabs
              main={locales.main}
              others={locales.others}
              active={activeLang}
              translated={new Set(Object.keys(translations))}
              onSelect={setLang}
            />
          )}
          {/* Every language's panel stays MOUNTED, only hidden: a rich-text or JSON input keeps its own
              in-progress state (half-typed JSON among it), which unmounting on a tab switch threw away. */}
          <div className={activeLang === null ? 'flex flex-col gap-3' : 'hidden'}>
              {keyFieldOpen ? (
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Key <span className="text-slate-500 dark:text-slate-400">— the id used in <code>{`{{item.${dataset.slug}.<key>}}`}</code> (letters, digits, _)</span>
                  </span>
                  <input
                    aria-label="Entry key"
                    className={glassInput}
                    placeholder={`${base.id}${keyEditable ? ' (auto)' : ''}`}
                    value={keyInput}
                    autoFocus={editKey}
                    onChange={(e) => setKeyInput(e.target.value)}
                  />
                  <span className={`text-[11px] ${keyTaken || keyInvalid ? 'text-rose-500' : 'text-slate-500 dark:text-slate-400'}`}>
                    {keyInvalid ? 'enter letters, digits, or underscores' : <>→ <code>{computedId}</code>{keyTaken ? ' · already used in this dataset' : ''}</>}
                  </span>
                  {existsServer && idChanged ? (
                    <span className="rounded-lg bg-amber-50 dark:bg-amber-500/10 px-2 py-1 text-[11px] text-amber-700 dark:text-amber-400">
                      Renaming the key recreates this entry as <code>{computedId}</code> and deletes the old <code>{base.id}</code> — update any{' '}
                      <code>{`{{item.${dataset.slug}.${base.id}}}`}</code> references in your pages.
                    </span>
                  ) : null}
                </label>
              ) : (
                <div className="flex items-center gap-2">
                  {/* The BINDING, not a description of it. The old wording spent its width on "Key: x — read
                      it directly with" and then showed the path with a "…" where the part you actually have
                      to fill in goes. What an author needs to copy is the whole expression with the field
                      name marked, so that is all this is. */}
                  <p className="flex-1 text-[11px] text-slate-500 dark:text-slate-400">
                    <code className="rounded bg-slate-100 dark:bg-white/10 px-1 py-0.5">
                      {`{{item.${dataset.slug}.${base.id}.<attribute>}}`}
                    </code>
                  </p>
                  <button
                    type="button"
                    className="waves-effect shrink-0 rounded-lg border border-white/60 dark:border-white/10 bg-white/50 dark:bg-white/5 px-2 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300 shadow-sm transition hover:bg-white dark:hover:bg-white/10"
                    onClick={() => setEditKey(true)}
                  >
                    Edit key
                  </button>
                </div>
              )}
              {dataset.fields.length === 0 && <p className="text-xs text-slate-500 dark:text-slate-400">This dataset has no fields yet — add some first.</p>}
              {dataset.fields.map((field) => {
                const group = isGroupFieldType(field.type);
                return (
                  // Every field is boxed (10px radius/padding + a one-step-off background) so a long form reads
                  // as rows rather than a stack of loose controls. The KEY field above is deliberately NOT
                  // boxed: it is the entry's identity, not one of its fields.
                  <div key={field.name} className={`flex flex-col gap-1 ${fieldShell}`}>
                    {group ? null : (
                      <label htmlFor={`entry-${field.name}`} className="text-xs font-medium text-slate-500 dark:text-slate-400">
                        {field.name}
                        <span className="ml-1 text-slate-500 dark:text-slate-400">({field.type})</span>
                        {field.required && <span className="ml-1 text-red-400">*</span>}
                      </label>
                    )}
                    <FieldInput field={field} value={readValue(values, field.name)} projectId={projectId} path={field.name} ariaLabel={field.name} onRaw={(raw) => setField(field, raw)} />
                  </div>
                );
              })}
              {/* When the entry goes live or comes down by itself — the status switch above is "now". */}
              <details className={fieldShell} open={scheduleOpen} onToggle={(e) => setScheduleOpen(e.currentTarget.open)}>
                <summary className="cursor-pointer text-xs font-medium text-slate-500 dark:text-slate-400">Schedule</summary>
                <div className="mt-2">
                  <ScheduleFields value={schedule} status={status} timeZone={timeZone} noun="entry" onChange={setSchedule} />
                </div>
              </details>
          </div>
          {locales.others.map((locale) =>
            translations[locale] === undefined ? (
              activeLang === locale && (
                <UntranslatedNotice
                  key={locale}
                  locale={locale}
                  main={locales.main}
                  // Starts the version with nothing of its own: every field shows the main language's content
                  // to edit, and only what is then changed is stored — the rest keeps following it.
                  onTranslate={() => setTranslations((prev) => ({ ...prev, [locale]: {} }))}
                />
              )
            ) : (
              <div key={locale} className={activeLang === locale ? 'flex flex-col gap-3' : 'hidden'}>
                <TranslationNotice locale={locale} main={locales.main} onRemove={() => void removeLanguage(locale)} />
                {dataset.fields.map((field) => {
                  const own = translations[locale] ?? {};
                  const changed = ownNow[locale] !== undefined && Object.hasOwn(ownNow[locale], field.name);
                  const value = Object.hasOwn(own, field.name) ? readValue(own, field.name) : readValue(values, field.name);
                  // `:` cannot occur in a field name, so a language's paths never collide with the main
                  // form's (an object field named `de` with a `title` inside would, joined with a dot).
                  const path = `${locale}:${field.name}`;
                  return (
                    <div key={path} className={`flex flex-col gap-1 ${fieldShell}`}>
                      <div className="flex items-center gap-2">
                        {isGroupFieldType(field.type) ? null : (
                          <label htmlFor={`entry-${path}`} className="text-xs font-medium text-slate-500 dark:text-slate-400">
                            {field.name}
                            <span className="ml-1 text-slate-500 dark:text-slate-400">({field.type})</span>
                          </label>
                        )}
                        <FieldLanguageBadge changed={changed} main={locales.main} field={field.name} onReset={() => resetOwnField(locale, field.name)} />
                      </div>
                      <FieldInput
                        field={field}
                        value={value}
                        projectId={projectId}
                        path={path}
                        ariaLabel={`${field.name} (${localeLabel(locale)})`}
                        onRaw={(raw) => setOwnField(locale, field, raw)}
                      />
                    </div>
                  );
                })}
              </div>
            ),
          )}
        </div>
      </EntryFormContext.Provider>
      {dialog}
    </Modal>
    {historyOpen && (
      <RevisionHistoryModal
        projectId={projectId}
        kind="entry"
        entityId={entry.id}
        dataset={dataset.slug}
        label={entryLabel(dataset, { ...entry, id: base.id, values })}
        onClose={() => setHistoryOpen(false)}
        onRestored={async () => {
          // Rehydrate the form in place from the restored entry (keeps the editor open + non-dirty).
          const res = await api.getEntry(projectId, entry.id, dataset.slug);
          const e = res.item;
          setValues(e.values);
          setStatus(e.status);
          setSchedule(scheduleOf(e));
          setTranslations(e.translations ?? {});
          setBase({ id: e.id, status: e.status, schedule: scheduleOf(e), values: e.values, translations: e.translations ?? {} });
        }}
      />
    )}
    </>
  );
}
