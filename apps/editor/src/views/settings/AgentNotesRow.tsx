import { useEffect, useId, useRef, useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { AGENT_NOTES_MAX } from '@sitewright/schema';
import { api, ApiError } from '../../api';
import { useUnsavedWork } from '../../lib/unsaved-work';
import { fieldLabel, ghostButton, glassInput } from '../../theme';
import { Modal } from '../ui/Modal';
import { useDialogs } from '../ui/Dialogs';
import { PartRow } from './board/Tile';

/**
 * The stored notes and the version they were read at. `null` for a project without any: that write is sent
 * unguarded, never with a version remembered from notes that were deleted since.
 */
interface StoredNotes {
  text: string;
  version: string | null;
}

async function readNotes(projectId: string): Promise<StoredNotes> {
  try {
    const r = await api.getAgentNotes(projectId);
    return { text: r.item.text, version: r.version ?? null };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return { text: '', version: null };
    throw err;
  }
}

const count = (n: number): string => n.toLocaleString('en-US');

/**
 * The project's NOTES FOR AGENTS, on the AI Agent tile: whether there are any, and the dialog that edits them.
 * An agent can write them too, so the row says when there are some: what every agent is told should be no secret
 * to the people who work here.
 */
export function AgentNotesRow({ projectId }: { projectId: string }) {
  const [state, setState] = useState<string | undefined>(undefined);
  const [open, setOpen] = useState(false);

  // Read when the tile appears, and again each time the dialog closes.
  useEffect(() => {
    if (open) return;
    let live = true;
    readNotes(projectId).then(
      (notes) => {
        if (live) setState(notes.text.trim() === '' ? 'none' : 'written');
      },
      () => {
        if (live) setState('not readable');
      },
    );
    return () => {
      live = false;
    };
  }, [projectId, open]);

  return (
    <>
      {/* A short label: at common desktop widths the tile leaves a longer one no room for the state beside it. */}
      <PartRow label="Notes" value={state} ariaLabel="Edit this project's notes for agents" onClick={() => setOpen(true)} />
      {open && (
        <AgentNotesModal projectId={projectId} onClose={() => setOpen(false)} />
      )}
    </>
  );
}

function AgentNotesModal({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const { confirm, dialog } = useDialogs();
  const ids = useId();
  const [saved, setSaved] = useState<StoredNotes | null>(null);
  const [text, setText] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'error' | 'ok'; text: string; reload?: boolean } | null>(null);
  const [reloads, setReloads] = useState(0);

  useEffect(() => {
    let live = true;
    setSaved(null);
    setLoadError(null);
    setNotice(null);
    readNotes(projectId).then(
      (notes) => {
        if (!live) return;
        setSaved(notes);
        setText(notes.text);
      },
      (err: unknown) => {
        if (live) setLoadError(err instanceof ApiError ? err.message : 'The notes could not be loaded.');
      },
    );
    return () => {
      live = false;
    };
  }, [projectId, reloads]);

  const dirty = saved !== null && text !== saved.text;
  const tooLong = text.length > AGENT_NOTES_MAX;
  useUnsavedWork(dirty, 'Notes for agents');
  // The latest text, for a save that finishes after more was typed.
  const textRef = useRef(text);
  textRef.current = text;

  async function save(): Promise<void> {
    if (!saved || !dirty || tooLong) return;
    setSaving(true);
    setNotice(null);
    try {
      const r = await api.putAgentNotes(projectId, { text }, saved.version);
      // Only what was stored counts as saved: text typed meanwhile stays, and stays unsaved.
      setSaved({ text: r.item.text, version: r.version ?? null });
      if (textRef.current === r.item.text) setNotice({ tone: 'ok', text: 'Saved. Agents read the notes from their next session on.' });
    } catch (err) {
      setNotice(
        err instanceof ApiError && err.status === 409
          ? { tone: 'error', text: 'The notes were changed elsewhere meanwhile (another tab, or an agent). Reload to see that version; your changes here would be lost.', reload: true }
          : { tone: 'error', text: err instanceof ApiError ? err.message : 'The notes could not be saved. Try again in a moment.' },
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="Notes for agents"
      size="lg"
      onClose={onClose}
      onSave={() => void save()}
      saving={saving}
      saveDisabled={!dirty || tooLong}
      saveLabel="Save notes"
      onBeforeClose={() => {
        // A save on its way cannot be taken back, so "discard" would be untrue until it has answered.
        if (saving) return false;
        return dirty ? confirm({ title: 'Discard changes', message: 'Discard your unsaved changes to the notes?', confirmLabel: 'Discard' }) : true;
      }}
    >
      {dialog}
      <div className="flex flex-col gap-4 p-5">
        <p id={`${ids}-about`} className="text-sm text-slate-600 dark:text-slate-300">
          Every AI agent that works on this project reads these notes first: the assistant in the editor, and any agent you connect yourself. Write
          down what should hold every time, such as how to address visitors, how pages are named, or what must stay as it is.
        </p>
        {loadError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-rose-600 dark:text-rose-400">
            <AlertTriangle aria-hidden className="h-4 w-4" />
            <span className="min-w-0 flex-1">{loadError}</span>
            <button type="button" className={ghostButton} onClick={() => setReloads((n) => n + 1)}>
              Try again
            </button>
          </div>
        ) : saved === null ? (
          <p role="status" className="flex items-center gap-2 text-sm text-slate-500 dark:text-slate-400">
            <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> Loading the notes…
          </p>
        ) : (
          <div>
            <label htmlFor={`${ids}-text`} className={fieldLabel}>
              Notes
            </label>
            <textarea
              id={`${ids}-text`}
              // It appears once the notes are read, so this also keeps the focus in the dialog after a reload.
              autoFocus
              className={`${glassInput} min-h-64 resize-y leading-relaxed`}
              rows={12}
              value={text}
              aria-invalid={tooLong}
              aria-describedby={`${ids}-about ${ids}-count ${ids}-secrets`}
              placeholder={'For example:\nAddress visitors formally.\nPrices always include VAT.\nNever change the opening hours without asking.'}
              onChange={(e) => {
                setText(e.target.value);
                setNotice(null);
              }}
            />
            <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
              <span id={`${ids}-secrets`}>No passwords or keys: everyone who can open this project can read the notes.</span>
              <span id={`${ids}-count`} className={`tabular-nums ${tooLong ? 'font-semibold text-rose-600 dark:text-rose-400' : ''}`}>
                {count(text.length)} of {count(AGENT_NOTES_MAX)} characters{tooLong ? `: shorten by ${count(text.length - AGENT_NOTES_MAX)} to save` : ''}
              </span>
            </div>
          </div>
        )}
        {notice && (
          <div
            role={notice.tone === 'error' ? 'alert' : 'status'}
            className={`flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 text-xs ${
              notice.tone === 'error' ? 'bg-rose-50 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300' : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-300'
            }`}
          >
            <span className="min-w-0 flex-1">{notice.text}</span>
            {notice.reload && (
              <button type="button" className={ghostButton} onClick={() => setReloads((n) => n + 1)}>
                Reload
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
