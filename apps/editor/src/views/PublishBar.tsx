import { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, ChevronDown, ExternalLink, Download, Link2 } from 'lucide-react';
import { api, eventsUrl, type DeployTargetView, type Project, type Release } from '../api';
import { openLiveStream } from '../lib/live-stream';
import { AgentDetailsModal } from './AgentDetailsModal';
import { AgentIndicator } from './AgentIndicator';
import { useLongPress } from '../lib/use-long-press';
import { DeployModal } from './publish/DeployModal';
import { LocalDeployModal, type LocalDeployState } from './publish/LocalDeployModal';
import { withPreviewToken } from './publish/DeployLinks';
import { Modal } from './ui/Modal';
import { PreviewShareLinks } from './settings/PreviewShareLinks';
import { ScheduledPublishing } from './publish/ScheduledPublishing';
import { buildPreviewUrl } from '../lib/preview-target';
import { useToast } from './ui/Toast';
import { localSiteLabel } from '../lib/local-site-url';
import { Tooltip } from './ui/Tooltip';

/** Eye glyph for the "Preview" (browse the live draft site). */
function PreviewIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" className="h-4 w-4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/** Server/upload glyph for the Deploy action. */
function DeployIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" className="h-4 w-4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="4" width="18" height="6" rx="1.5" />
      <rect x="3" y="14" width="18" height="6" rx="1.5" />
      <path d="M7 7h.01M7 17h.01" />
    </svg>
  );
}

/** Where a deploy target sends the site (the dropdown sub-label). */
function targetWhere(t: DeployTargetView, slug: string, sitesDomain?: string): string {
  // Name the address the site actually serves at: `<slug>.<sitesDomain>` when subdomain routing is
  // on (the `/sites/` form only 301s there), else the path form.
  if (t.protocol === 'local') return `Local Hosting · ${localSiteLabel(slug, sitesDomain)}`;
  if (t.protocol === 'git') return `Git · ${t.branch ?? ''}`;
  return `${t.protocol.toUpperCase()}@${t.host ?? ''}`;
}

/**
 * The header DEPLOY control. An always-on split button: the primary action deploys the last-used (or
 * default) target in one click; the ▾ opens a dropdown listing every target (click to deploy) plus
 * "Manage Deploy Targets" and "Download .zip". With no targets, the button opens the config modal. A `local`
 * target is published to Local Hosting (built + served at /sites/); a remote target streams an upload.
 */
/** Failed scheduled deploys newer than the newest one that went through (`runs` newest first). */
export function failedSinceLastSuccess(runs: ReadonlyArray<{ state: string }>): number {
  const lastDone = runs.findIndex((r) => r.state === 'done');
  return (lastDone === -1 ? runs : runs.slice(0, lastDone)).filter((r) => r.state === 'failed').length;
}

export function PublishBar({
  project,
  sitesDomain,
  onOpenDeploy,
  refreshSignal = 0,
  compact = false,
}: {
  project: Project;
  /** `SW_SITES_DOMAIN` when subdomain routing is on — names the address a local target really serves. */
  sitesDomain?: string;
  /** Open the deploy-targets modal (to add/manage targets). */
  onOpenDeploy?: () => void;
  /** Bumped by the parent when targets change, so the list + default stay current. */
  refreshSignal?: number;
  /**
   * PHONE-SIZED HEADER. This bar measured 447px inside a 412px viewport — on its own, more than the
   * whole screen — and a header that overflows does not merely look wrong on mobile: Chrome widens the
   * LAYOUT VIEWPORT to fit it, so `position: fixed` stops meaning "the screen". That is what put the
   * bottom rail tabs at y=1136 on a 915px-tall device, out of reach of a tap.
   *
   * Compact keeps both PRIMARY actions and drops what is configuration: the labels (every button keeps
   * its `aria-label`, so nothing is lost to a screen reader), the two split-button carets, "View live",
   * and the "Connect an agent" nudge. Everything behind those carets — share links, choosing a target,
   * Download .zip — is reachable from the gear menu's Publish & Deploy Options. A connected or working
   * agent still shows, as its dot/spinner alone (see AgentIndicator's `compact`).
   */
  compact?: boolean;
}) {
  const [release, setRelease] = useState<Release | null>(null);
  const [url, setUrl] = useState('');
  const [dirty, setDirty] = useState(false);
  /** When the project's content last changed — compared against a TARGET's own last deploy. */
  const [latestContentAt, setLatestContentAt] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const toast = useToast();
  const [previewToken, setPreviewToken] = useState<string | undefined>(undefined);
  const [localHosting, setLocalHosting] = useState(false); // a `local` target exists → served at /sites/
  const [targets, setTargets] = useState<DeployTargetView[]>([]);
  const [deploying, setDeploying] = useState<DeployTargetView | null>(null); // → the streaming DeployModal (remote)
  /** A Local Hosting deploy's dialog — the target it went to and how far it got. Null when closed. */
  const [localDeploy, setLocalDeploy] = useState<{ target: DeployTargetView; state: LocalDeployState } | null>(null);
  // Read when the publish settles: closed mid-build means nobody is looking at the dialog, so the
  // outcome falls back to a toast instead.
  const localDeployOpen = useRef(false);
  const [agentActive, setAgentActive] = useState(false);
  const [connectionCount, setConnectionCount] = useState(0);
  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const [previewMenuOpen, setPreviewMenuOpen] = useState(false);
  const [shareLinksOpen, setShareLinksOpen] = useState(false);
  /** Share links listed IN the Preview dropdown, like the Deploy dropdown lists its targets. Empty when
   *  there are none, or when the read fails (a non-owner) — the menu then shows only the manage item. */
  const [shareLinks, setShareLinks] = useState<Array<{ id: string; label: string; url: string }>>([]);
  const [copiedShare, setCopiedShare] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const previewMenuRef = useRef<HTMLDivElement>(null);
  const agentTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Coalesces a burst of content events into ONE status re-read (see the `content` listener). */
  const contentPollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const agentActiveRef = useRef(false);

  // The most-recently-deployed target (per project), so the split button's primary action repeats it.
  const lastKey = `sw:lastDeployTarget:${project.id}`;
  const [lastTargetId, setLastTargetId] = useState<string | null>(() => {
    try {
      return localStorage.getItem(lastKey);
    } catch {
      return null;
    }
  });
  const rememberTarget = useCallback(
    (id: string) => {
      setLastTargetId(id);
      try {
        localStorage.setItem(lastKey, id);
      } catch {
        /* storage unavailable — the in-memory value still works for this session */
      }
    },
    [lastKey],
  );

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const loadConnections = useCallback(() => {
    api
      .listAgentConnections(project.id)
      .then((r) => mountedRef.current && setConnectionCount(r.items.length))
      .catch(() => {
        /* transient / not yet permitted — keep the last known count */
      });
  }, [project.id]);
  const loadConnectionsRef = useRef(loadConnections);
  loadConnectionsRef.current = loadConnections;

  const loadStatus = useCallback(() => {
    api
      .publishStatus(project.id)
      .then((res) => {
        if (!mountedRef.current) return;
        setRelease(res.release);
        setUrl(res.url ?? '');
        setDirty(res.dirty);
        setLatestContentAt(res.latestContentAt ?? null);
        setPreviewToken(res.previewToken);
        setLocalHosting(!!res.localHosting);
      })
      .catch(() => {
        /* no published site yet, or transient */
      });
  }, [project.id]);

  /**
   * ★ Targets are re-read, not just read once. `targetStale()` compares against each target's
   * `lastDeployedAt`, which the SERVER moves on every successful deploy — so a client that loads the
   * targets only on mount believes forever that the target is behind, and the dot never clears.
   */
  const loadTargets = useCallback(() => {
    api
      .listDeployTargets(project.id)
      .then((res) => mountedRef.current && setTargets(res.items))
      .catch(() => {
        /* transient — keep the last known targets rather than blanking the split button */
      });
  }, [project.id]);
  const loadTargetsRef = useRef(loadTargets);
  loadTargetsRef.current = loadTargets;
  const loadStatusRef = useRef(loadStatus);
  loadStatusRef.current = loadStatus;

  /**
   * What is scheduled (the menu's count) and whether a scheduled deploy is waiting or running. A scheduled
   * deploy moves the targets' `lastDeployedAt` with no event of its own, so while one is under way the bar
   * re-reads, and reads the targets once more when it ends — else the green "changes to deploy" stays on.
   */
  const [schedule, setSchedule] = useState<{ upcoming: number; failed: number; active: boolean }>({ upcoming: 0, failed: 0, active: false });
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const loadSchedule = useCallback(() => {
    // Inside the chain, so a call that cannot even be made fails like one that failed: no count, nothing else.
    void Promise.resolve()
      .then(() => api.getSchedule(project.id))
      .then((res) => {
        if (!mountedRef.current) return;
        setSchedule({
          upcoming: res.upcoming.length,
          // Failures since the last scheduled deploy that went through (runs come newest first): a later success
          // means the site is current, and an old failure kept for the history is no longer news.
          failed: failedSinceLastSuccess(res.runs),
          active: res.runs.some((r) => r.state === 'pending' || r.state === 'running'),
        });
      })
      .catch(() => {
        /* a reader without access, or transient — the menu just shows no count */
      });
  }, [project.id]);
  const loadScheduleRef = useRef(loadSchedule);
  loadScheduleRef.current = loadSchedule;

  useEffect(() => {
    loadStatus();
    loadTargets();
    loadSchedule();
  }, [project.id, refreshSignal, loadStatus, loadTargets, loadSchedule]);

  /** Re-read status + targets together — what every successful deploy invalidates. */
  const refreshDeployState = useCallback(() => {
    loadStatusRef.current();
    loadTargetsRef.current();
  }, []);

  const wasScheduling = useRef(false);
  useEffect(() => {
    if (!schedule.active) {
      if (wasScheduling.current) refreshDeployState(); // it ended: the targets moved
      wasScheduling.current = false;
      return;
    }
    wasScheduling.current = true;
    const id = setInterval(() => {
      loadSchedule();
      refreshDeployState();
    }, 10_000);
    return () => clearInterval(id);
  }, [schedule.active, loadSchedule, refreshDeployState]);

  useEffect(() => {
    loadConnections();
    const t = setInterval(loadConnections, 30_000);
    return () => clearInterval(t);
  }, [loadConnections]);

  // Any content change means there are unpublished changes (drives the green "changes to deploy" hint).
  useEffect(() => {
    const onContent = (e: MessageEvent): void => {
      setDirty(true);
      // ★ `dirty` alone cannot raise the dot: with a deploy target the button asks the per-DESTINATION
      // question, and that compares `latestContentAt` to the target's `lastDeployedAt`. Without a
      // re-read the timestamp stays at its mount value and a save shows NOTHING. Debounced so a burst
      // of writes (or an agent editing in a loop) costs one request, and so the read lands after the
      // write it is reacting to — the event is emitted while the write is still being handled.
      if (contentPollTimer.current) clearTimeout(contentPollTimer.current);
      contentPollTimer.current = setTimeout(() => {
        contentPollTimer.current = null;
        loadStatusRef.current();
        // A scheduled moment settling is a content write: it is how the bar learns a scheduled deploy began.
        loadScheduleRef.current();
      }, 300);
      let actor: string | undefined;
      try {
        actor = (JSON.parse(e.data as string) as { actor?: string }).actor;
      } catch {
        /* non-JSON payload — ignore */
      }
      if (actor === 'agent') {
        if (!agentActiveRef.current) loadConnectionsRef.current();
        agentActiveRef.current = true;
        setAgentActive(true);
        if (agentTimer.current) clearTimeout(agentTimer.current);
        agentTimer.current = setTimeout(() => {
          agentActiveRef.current = false;
          setAgentActive(false);
          agentTimer.current = null;
          loadConnectionsRef.current();
        }, 12_000);
      }
    };
    const stream = openLiveStream(eventsUrl(project.id), {
      content: onContent,
      // After a drop, re-read the deploy state: a change made while the stream was down was never announced.
      open: (reopened) => {
        if (!reopened) return;
        loadStatusRef.current();
        loadConnectionsRef.current();
      },
    });
    return () => {
      stream.close();
      if (agentTimer.current) clearTimeout(agentTimer.current);
      if (contentPollTimer.current) clearTimeout(contentPollTimer.current);
    };
  }, [project.id]);

  // Close the deploy dropdown on an outside click.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  // Close the preview dropdown on an outside click.
  useEffect(() => {
    if (!previewMenuOpen) return;
    // Read on OPEN rather than on mount: the menu is the only place these are shown, and a project with
    // no share links should not pay for a request on every page load.
    void api
      .listPreviewShares(project.id)
      .then((r) => setShareLinks(r.items.map((i) => ({ id: i.id, label: i.label, url: i.url }))))
      .catch(() => setShareLinks([]));
    const onDown = (e: MouseEvent) => {
      if (previewMenuRef.current && !previewMenuRef.current.contains(e.target as Node)) setPreviewMenuOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [previewMenuOpen]);

  // Deploy to Local Hosting (build the site + serve it here) via the publish action. The dialog shows it
  // the way a remote deploy is shown, ending on the address it is live at.
  async function publishLocal(target: DeployTargetView) {
    setBusy(true);
    localDeployOpen.current = true;
    setLocalDeploy({ target, state: { kind: 'running' } });
    try {
      const res = await api.publish(project.id);
      setRelease(res.release);
      setUrl(res.url ?? '');
      setDirty(res.dirty);
      setLocalHosting(true);
      // The deploy just moved this target's `lastDeployedAt`; re-read both so the dot clears here
      // rather than on the next full page load.
      refreshDeployState();
      if (localDeployOpen.current) {
        setLocalDeploy({ target, state: { kind: 'done', release: res.release, url: res.url } });
      } else {
        toast.show(`Published to Local Hosting · ${res.release.routes} page${res.release.routes === 1 ? '' : 's'}`, 'success');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'publish failed';
      if (localDeployOpen.current) setLocalDeploy({ target, state: { kind: 'error', message } });
      else toast.show(message, 'error');
    } finally {
      setBusy(false);
    }
  }

  // Deploy to a chosen target: a `local` target publishes locally; a remote target streams an upload.
  function deployTo(target: DeployTargetView) {
    setMenuOpen(false);
    rememberTarget(target.id);
    if (target.protocol === 'local') {
      void publishLocal(target);
    } else {
      setDeploying(target);
    }
  }

  // The target the primary button deploys: last-used → the local target → the first target.
  const defaultTarget =
    targets.find((t) => t.id === lastTargetId) ?? targets.find((t) => t.protocol === 'local') ?? targets[0] ?? null;

  /**
   * Is THIS target behind the current content?
   *
   * ★ The button used to read the project-wide `dirty`, which is derived from the LOCAL release
   * record. A project deployed only over SFTP has no local release at all, so it stayed green with
   * "changes to deploy" forever — seconds after a successful upload. "Are there changes to deploy?"
   * only has an answer relative to a DESTINATION.
   */
  const targetStale = useCallback(
    (t: DeployTargetView | null): boolean => {
      if (!t) return dirty; // no target yet → fall back to the project-wide hint
      if (!t.lastDeployedAt) return true; // never deployed anywhere → there is certainly something to send
      if (!latestContentAt) return false; // no content at all
      return Date.parse(latestContentAt) > Date.parse(t.lastDeployedAt);
    },
    [dirty, latestContentAt],
  );

  /** What the split button shows: is the target it would deploy to behind? */
  const primaryStale = targetStale(defaultTarget);

  const published = release !== null;
  // "View live" opens the served site; shown only when local hosting is configured + published + clean.
  const showView = published && !dirty && localHosting && !!url;
  const viewUrl = url ? withPreviewToken(url, previewToken) : url;
  // `whitespace-nowrap`: same reason as the agent pill above it — these live in a shrinking header
  // row, and a two-word label ("View live") that wraps turns a button into a two-line box.
  /**
   * LONG-PRESS OPENS WHAT THE CARET USED TO.
   *
   * Compact mode drops both split-button carets — they cost ~88px of a 412px header for two actions
   * that are configuration, not the primary verb. Dropping a control is only acceptable if what it
   * opened is still reachable, so the button it was attached to takes over: hold Preview for share
   * links, hold Deploy to choose a target or download the .zip. Same gesture the pages list already
   * teaches for its row menu, and the same helper, so the movement/scroll cancellation is identical.
   */
  const previewHold = useLongPress(() => setPreviewMenuOpen(true));
  const deployHold = useLongPress(() => setMenuOpen(true));

  const btnBase =
    'inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-1.5 text-sm font-bold text-slate-700 dark:text-slate-200 transition hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-400';

  return (
    <div className={`flex items-center ${compact ? 'gap-1' : 'gap-2'}`}>
      {!(compact && !agentActive && connectionCount === 0) && (
        <AgentIndicator
          state={agentActive ? 'working' : connectionCount > 0 ? 'idle' : 'none'}
          count={connectionCount}
          onClick={() => setAgentModalOpen(true)}
          compact={compact}
        />
      )}
      {/* Always-on Preview: a SPLIT button — the main action browses the live site with the latest (saved)
          changes (no publish needed); the caret opens a menu with "Preview share links". */}
      <div className="relative" ref={previewMenuRef}>
        <div className="inline-flex">
          <Tooltip tip="Preview the live site with your latest changes — no publish needed">
            <button
              onClick={() =>
                window.open(buildPreviewUrl(window.location.origin, window.location.pathname, project.id), '_blank', 'noopener')
              }
              aria-label="Preview the live site"
              {...(compact ? previewHold : {})}
              className={`${btnBase} ${compact ? '' : 'rounded-r-none'}`}
            >
              <PreviewIcon />
              {!compact && 'Preview'}
            </button>
          </Tooltip>
          {!compact && (
          <button
            aria-label="Preview options"
            aria-haspopup="menu"
            aria-expanded={previewMenuOpen}
            onClick={() => setPreviewMenuOpen((o) => !o)}
            className="inline-flex cursor-pointer items-center rounded-r-md border border-l-0 border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 px-1.5 py-1.5 text-slate-600 dark:text-slate-300 transition hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-400"
          >
            <ChevronDown className="h-4 w-4" />
          </button>
          )}
        </div>
        {previewMenuOpen && (
          <div role="menu" className="absolute right-0 z-10 mt-1 w-56 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-1 shadow-lg">
            {/* Each share link, like the Deploy dropdown lists its targets — clicking COPIES the URL,
                because the only thing anyone does with a share link is paste it to somebody. */}
            {shareLinks.map((l) => (
              <button
                key={l.id}
                role="menuitem"
                onClick={() => {
                  void navigator.clipboard?.writeText(new URL(l.url, window.location.origin).toString());
                  setCopiedShare(l.id);
                  window.setTimeout(() => setCopiedShare((c) => (c === l.id ? null : c)), 1500);
                }}
                className="flex w-full cursor-pointer items-start gap-2 px-3 py-1.5 text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
              >
                <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-slate-500 dark:text-slate-400" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">{l.label || 'Untitled link'}</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">
                    {copiedShare === l.id ? 'Copied' : 'Click to copy the link'}
                  </span>
                </span>
              </button>
            ))}
            {shareLinks.length > 0 && <div className="my-1 border-t border-slate-200 dark:border-slate-700" />}
            <button
              role="menuitem"
              onClick={() => {
                setPreviewMenuOpen(false);
                setShareLinksOpen(true);
              }}
              className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
            >
              <Link2 className="h-4 w-4 text-slate-500 dark:text-slate-400" />
              Manage share links…
            </button>
          </div>
        )}
      </div>

      {/* DEPLOY — split button. ★ ALWAYS split, INCLUDING with no targets: the ▾ menu is the only
          route to "Download .zip", and a zip download is most useful precisely when there is NO
          deploy target — that IS the manual deployment path (the route says so, and builds a fresh
          archive for exactly that case). Collapsing to a lone button at targets.length === 0 hid the
          feature from the only people who need it. */}
      <div className="relative" ref={menuRef}>
        <div className="inline-flex">
          <Tooltip tip={defaultTarget ? `Deploy to ${defaultTarget.name}` : 'Set up where to deploy your site'}>
            <button
              onClick={() => (defaultTarget ? deployTo(defaultTarget) : onOpenDeploy?.())}
              disabled={busy}
              aria-label={defaultTarget ? `Deploy to ${defaultTarget.name}` : 'Deploy'}
              {...(compact ? deployHold : {})}
              className={`inline-flex cursor-pointer items-center gap-1.5 ${compact ? 'rounded-md' : 'rounded-l-md'} border px-3 py-1.5 text-sm font-bold transition disabled:opacity-50 ${
                // emerald-700, not -600: white on emerald-600 measured 3.61:1 — under AA for a button
                // label. -700 carries the same "there is something to deploy" green at 5.2:1.
                primaryStale
                  ? 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
                  : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:border-indigo-400 hover:text-indigo-700 dark:hover:text-indigo-400'
              }`}
            >
              <DeployIcon />
              {!compact && (busy ? 'Deploying…' : 'Deploy')}
              {primaryStale && <span aria-hidden className="ml-0.5 h-1.5 w-1.5 rounded-full bg-white/90" />}
            </button>
          </Tooltip>
          {!compact && (
          <button
            aria-label="Choose a deploy target"
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            onClick={() => setMenuOpen((o) => !o)}
            className={`inline-flex cursor-pointer items-center rounded-r-md border border-l-0 px-1.5 py-1.5 transition ${
              primaryStale
                ? 'border-emerald-700 bg-emerald-700 text-white hover:bg-emerald-800'
                : 'border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-indigo-400'
            }`}
          >
            <ChevronDown className="h-4 w-4" />
          </button>
          )}
        </div>

        {menuOpen && (
          <div role="menu" className="absolute right-0 z-10 mt-1 w-60 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 py-1 shadow-lg">
            {/* VIEW LIVE lives here rather than as a button of its own. It is the same family as the
                rest of this menu — what happened to the published site — and it only appears at all
                once there IS a served release with nothing pending, so as a top-level button it was a
                control that came and went as you edited, shifting everything beside it. Leads the menu
                because it is the one item that reads rather than writes. */}
            {showView && (
              <>
                <a
                  role="menuitem"
                  href={viewUrl}
                  target="_blank"
                  rel="noreferrer"
                  aria-label="View the live site"
                  className="flex cursor-pointer items-center gap-1.5 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  View live site
                </a>
                <div className="my-1 border-t border-slate-100 dark:border-white/10" />
              </>
            )}
            {targets.length > 0 && (
              <p className="px-3 pb-1 pt-1 text-[10px] font-bold uppercase tracking-wide text-slate-500 dark:text-slate-400">Deploy to…</p>
            )}
            {targets.map((t) => (
              <button
                key={t.id}
                role="menuitem"
                onClick={() => deployTo(t)}
                disabled={busy}
                className="flex w-full cursor-pointer items-center gap-2 px-3 py-1.5 text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5 disabled:opacity-50"
              >
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${t.protocol === 'local' ? 'bg-emerald-500' : 'bg-indigo-500'}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{t.name}</span>
                  {/* Per-target, because deploying to one destination says nothing about the others. */}
                  <span className="block truncate text-[11px] text-slate-500 dark:text-slate-400">
                    {targetStale(t) ? 'changes to deploy · ' : ''}
                    {targetWhere(t, project.slug, sitesDomain)}
                  </span>
                </span>
              </button>
            ))}
            {targets.length > 0 && <div className="my-1 border-t border-slate-100 dark:border-white/10" />}
            <button
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                onOpenDeploy?.();
              }}
              className="block w-full cursor-pointer px-3 py-1.5 text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
            >
              Manage Deploy Targets
            </button>
            {/* ★ ALWAYS ENABLED, unconditionally — no deploy target, no Local Hosting, no release.
                A zip download is the manual deployment path, so it is what you reach for precisely
                when you have none of those; every precondition took the feature away from the only
                people who need it. It was gated on a release until the route stopped answering 409,
                which left a never-published project with a greyed item and no way out. The route
                renders the current content when there is no published build. */}
            <button
              role="menuitem"
              onClick={() => {
                setMenuOpen(false);
                setScheduleOpen(true);
              }}
              className="flex w-full cursor-pointer items-center gap-1.5 px-3 py-1.5 text-left text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
            >
              <CalendarClock className="h-3.5 w-3.5" />
              <span className="flex-1">Scheduled</span>
              {schedule.failed > 0 ? (
                <span className="rounded-full bg-rose-100 px-1.5 text-[11px] font-bold text-rose-800 dark:bg-rose-500/15 dark:text-rose-300">{schedule.failed} failed</span>
              ) : (
                schedule.upcoming > 0 && <span className="rounded-full bg-slate-100 px-1.5 text-[11px] font-bold text-slate-600 dark:bg-white/10 dark:text-slate-300">{schedule.upcoming}</span>
              )}
            </button>
            <a
              role="menuitem"
              href={api.archiveUrl(project.id)}
              aria-label="Download site zip"
              className="flex cursor-pointer items-center gap-1.5 px-3 py-1.5 text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-white/5"
            >
              <Download className="h-3.5 w-3.5" />
              Download .zip
            </a>
          </div>
        )}
      </div>

      {agentModalOpen && (
        <AgentDetailsModal
          projectId={project.id}
          onChanged={loadConnections}
          onClose={() => {
            setAgentModalOpen(false);
            loadConnections();
          }}
        />
      )}
      {localDeploy && (
        <LocalDeployModal
          project={project}
          target={localDeploy.target}
          state={localDeploy.state}
          previewToken={previewToken}
          onClose={() => {
            localDeployOpen.current = false;
            setLocalDeploy(null);
          }}
        />
      )}
      {deploying && (
        <DeployModal
          project={project}
          target={deploying}
          onClose={() => {
            setDeploying(null);
            refreshDeployState();
          }}
        />
      )}
      {scheduleOpen && (
        <Modal
          title="Scheduled publishing"
          size="lg"
          onClose={() => {
            setScheduleOpen(false);
            loadSchedule();
          }}
        >
          <div className="p-5">
            <ScheduledPublishing projectId={project.id} />
          </div>
        </Modal>
      )}
      {shareLinksOpen && (
        <Modal title="Manage share links" size="lg" onClose={() => setShareLinksOpen(false)}>
          <div className="p-5">
            <PreviewShareLinks projectId={project.id} />
          </div>
        </Modal>
      )}
    </div>
  );
}
