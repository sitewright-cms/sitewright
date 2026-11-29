import { useEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { api, type DeployFailure, type DeploySecurity, type DeployTargetView, type Project } from '../../api';
import { Modal } from '../ui/Modal';
import { ProductionSiteLink, useProductionUrl } from './DeployLinks';
import { CertificateCard } from './ConnectionTestPanel';
import { Tooltip } from '../ui/Tooltip';
import { gitRepoHost, isSshRepoUrl } from '@sitewright/schema';

type Strategy = 'files' | 'rsync';

type Status =
  | { kind: 'running'; phase: string; index: number; total: number; file?: string; skipped?: number; strategy?: Strategy; bytes?: number; bytesTotal?: number; bytesPerSec?: number; elapsedMs?: number; dirs?: number; dirTotal?: number; security?: DeploySecurity }
  | { kind: 'done'; protocol: string; files?: number; uploaded?: number; skipped?: number; removed?: number; strategy?: Strategy; bytes?: number; elapsedMs?: number; branch?: string; commit?: string; security?: DeploySecurity }
  | { kind: 'error'; message: string; failure?: DeployFailure };

/** Who answers a git push, by name where it is a well-known host ("GitHub"), else its host name. */
const GIT_HOSTS: ReadonlyMap<string, string> = new Map([
  ['github.com', 'GitHub'],
  ['gitlab.com', 'GitLab'],
  ['bitbucket.org', 'Bitbucket'],
  ['codeberg.org', 'Codeberg'],
]);
function gitRemoteName(repoUrl: string | undefined): string {
  try {
    const host = repoUrl ? gitRepoHost(repoUrl).toLowerCase() : '';
    return GIT_HOSTS.get(host) ?? (host || 'the remote');
  } catch {
    return 'the remote';
  }
}

/** Human label for a progress phase — FTP/SFTP per-file, or the steps of a git push. */
function phaseLabel(s: Extract<Status, { kind: 'running' }>, target: DeployTargetView): string {
  const isGit = target.protocol === 'git';
  const branch = target.branch ?? 'the branch';
  switch (s.phase) {
    case 'connecting':
      return 'Connecting…';
    case 'checking':
      return 'Checking target & changes…';
    case 'preparing':
      // `preparing` covers two different things: git stages the site's files for its commit, and an
      // FTP/SFTP deploy creates the remote directory tree before any file moves. The payload tells them
      // apart — and the folder pass MUST show its own counter, because it is the phase that used to look hung.
      if (s.dirTotal) return `Creating folders ${s.dirs ?? 0}/${s.dirTotal}…`;
      return isGit && s.total ? `Staging files ${s.index}/${s.total}…` : 'Preparing the build…';
    case 'committing':
      return 'Committing…';
    case 'packing':
      // Over HTTPS the count is the site's files; over SSH, git's own objects as it counts and compresses them.
      if (!s.total) return 'Packing…';
      return s.index ? `Packing objects ${s.index}/${s.total}…` : `Packing ${s.total} files…`;
    case 'confirming':
      // Not "sent": the last few MB may still be in the system's send buffer, on their way.
      return `Waiting for ${gitRemoteName(target.repoUrl)} to receive and accept the push…`;
    case 'pushing':
      return `Pushing to ${branch}…`;
    case 'uploading':
      if (isGit) {
        if (s.bytesTotal) return `Uploading to ${branch}: ${formatBytes(s.bytes ?? 0)} of ${formatBytes(s.bytesTotal)}`;
        return s.total ? `Uploading to ${branch}: ${s.index}/${s.total} objects` : `Uploading to ${branch}…`;
      }
      return `Uploading ${s.index}/${s.total || '…'}`;
    default:
      return `Uploading ${s.index}/${s.total || '…'}`;
  }
}

/**
 * Where the bar stands, for the phases that know: files uploaded (FTP/SFTP), folders created, files staged or bytes
 * (or, over SSH, objects) pushed (git), and a full bar once a push is only waiting for its answer. Undefined leaves
 * the bar indeterminate (animated), never stuck at zero.
 */
function barOf(s: Extract<Status, { kind: 'running' }>, isGit: boolean): { value: number; max: number } | undefined {
  if (s.phase === 'preparing' && (s.dirTotal ?? 0) > 0) return { value: s.dirs ?? 0, max: s.dirTotal! };
  if (isGit && s.phase === 'preparing' && s.total > 0) return { value: s.index, max: s.total };
  if (isGit && s.phase === 'uploading' && (s.bytesTotal ?? 0) > 0) return { value: s.bytes ?? 0, max: s.bytesTotal! };
  if (s.phase === 'uploading' && s.total > 0) return { value: s.index, max: s.total };
  if (isGit && s.phase === 'confirming') return { value: 1, max: 1 };
  return undefined;
}

/** Human byte size (B / KB / MB / GB) — 1-decimal below 10, whole above. */
function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n / 1024;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[i]}`;
}

/** Human duration (ms / s). */
function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms} ms`;
  const s = ms / 1000;
  return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`;
}

/** Throughput label (e.g. "0.6 MB/s"), or null when not yet meaningful. */
function formatRate(bytes: number, ms: number): string | null {
  if (ms <= 0 || bytes <= 0) return null;
  return `${formatBytes(Math.round(bytes / (ms / 1000)))}/s`;
}

/** The transfer mode line: protocol + (for FTP/SFTP) the bulk strategy. */
const SECURITY_LABEL: Record<DeploySecurity, string> = {
  none: 'NOT encrypted',
  opportunistic: 'TLS (unverified)',
  explicit: 'TLS (AUTH TLS)',
  implicit: 'TLS (implicit)',
  ssh: 'SSH',
  https: 'HTTPS',
};

function transferMode(protocol: string, strategy?: Strategy, security?: DeploySecurity): string {
  const proto = protocol.toUpperCase();
  const parts = [proto];
  if (strategy) parts.push(strategy === 'rsync' ? 'rsync' : 'per-file');
  // Whether the transfer was actually encrypted was previously invisible anywhere in the product —
  // the protocol NAME is not the answer, since a plain `ftp` target may upgrade opportunistically and
  // an `ftps` one may be the only thing that guarantees it.
  if (security) parts.push(SECURITY_LABEL[security]);
  return parts.join(' · ');
}

/** The success headline for an FTP/SFTP deploy — uploaded vs total + skipped/removed counts. */
function deployedSummary(s: Extract<Status, { kind: 'done' }>): string {
  const uploaded = s.uploaded ?? s.files ?? 0;
  const total = s.files ?? uploaded;
  const parts = [s.skipped ? `Deployed ${uploaded} of ${total} files` : `Deployed ${uploaded} file${uploaded === 1 ? '' : 's'}`];
  if (s.skipped) parts.push(`${s.skipped} unchanged`);
  if (s.removed) parts.push(`${s.removed} removed`);
  return `${parts.join(' · ')}.`;
}

/** A one-line transfer diagnostics readout: mode · size · time · rate (only what's known). A measured `bytesPerSec`
 *  is shown as the rate when given; otherwise the rate is bytes over time. */
function diagnosticsLine(
  protocol: string,
  strategy: Strategy | undefined,
  bytes: number,
  elapsedMs: number | undefined,
  withDuration: boolean,
  security?: DeploySecurity,
  bytesPerSec?: number,
): string {
  const parts = [transferMode(protocol, strategy, security)];
  if (bytes > 0) parts.push(formatBytes(bytes) + (withDuration && elapsedMs ? ` in ${formatDuration(elapsedMs)}` : ''));
  const rate = bytesPerSec !== undefined ? (bytesPerSec > 0 ? `${formatBytes(bytesPerSec)}/s` : null) : elapsedMs ? formatRate(bytes, elapsedMs) : null;
  if (rate) parts.push(rate);
  return parts.join(' · ');
}

/**
 * Streams a deploy of a SAVED target, showing live progress, transfer diagnostics (mode + speed),
 * the final result, and errors. FTP/SFTP show a determinate per-file bar plus throughput; a `git`
 * target shows each step of its push (stage → commit → pack → upload → the remote's answer), the upload
 * as bytes of the whole (git’s objects over SSH) with its speed, and on success the pushed branch and what it
 * sent. On success it links to the configured production URL.
 */
export function DeployModal({ project, target, onClose }: { project: Project; target: DeployTargetView; onClose: () => void }) {
  const [status, setStatus] = useState<Status>({ kind: 'running', phase: target.protocol === 'git' ? 'preparing' : 'connecting', index: 0, total: 0 });
  const production = useProductionUrl(project.id);
  // A rotated FTPS certificate fails the pin CLOSED, which is the point — but the fix then has to be
  // reachable from where the operator actually is, which on a scheduled-looking failure is this modal
  // and not the target's edit form.
  const [pinState, setPinState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const abortRef = useRef<AbortController | null>(null);
  const isGit = target.protocol === 'git';
  // A git push is over SSH (a key) or HTTP(S) (a token), and a plain http:// remote is said to be unencrypted, as its
  // token travels in the clear. FTP/SFTP report how their connection is protected themselves.
  const gitSecurity: DeploySecurity | undefined =
    isGit && target.repoUrl ? (isSshRepoUrl(target.repoUrl) ? 'ssh' : /^https:/i.test(target.repoUrl) ? 'https' : 'none') : undefined;

  // Start the streaming deploy on open; abort it if the modal is closed mid-flight.
  useEffect(() => {
    let alive = true;
    const ac = new AbortController();
    abortRef.current = ac;
    void api.deployTargetStream(
      project.id,
      target.id,
      {
        onProgress: (e) =>
          alive &&
          setStatus({ kind: 'running', phase: e.phase, index: e.index ?? 0, total: e.total ?? 0, file: e.file, skipped: e.skipped, strategy: e.strategy, bytes: e.bytes, bytesTotal: e.bytesTotal, bytesPerSec: e.bytesPerSec, elapsedMs: e.elapsedMs, dirs: e.dirs, dirTotal: e.dirTotal, security: e.security }),
        onDone: (d) =>
          alive &&
          setStatus({ kind: 'done', protocol: d.protocol, files: d.files, uploaded: d.uploaded, skipped: d.skipped, removed: d.removed, strategy: d.strategy, bytes: d.bytes, elapsedMs: d.elapsedMs, branch: d.branch, commit: d.commit, security: d.security }),
        onError: (message, failure) => alive && setStatus({ kind: 'error', message, failure }),
      },
      ac.signal,
    );
    return () => {
      alive = false;
      ac.abort();
    };
  }, [project.id, target.id]);

  const running = status.kind === 'running';
  const bar = running ? barOf(status, isGit) : undefined;
  // A git push shows its size and speed once bytes are moving (and, done, what it sent in how long).
  const showRunningDiag = running && (!!status.strategy || (status.bytes ?? 0) > 0);
  const showDoneDiag = status.kind === 'done' && (!!status.strategy || (status.bytes ?? 0) > 0);

  return (
    <Modal title={`Deploy to ${target.name}`} size="md" onClose={onClose} saveLabel="Close">
      <div className="space-y-4 p-5">
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {isGit ? (
            <>
              Committing the published site to <span className="font-medium text-slate-700 dark:text-slate-200">{target.branch}</span>
              <span className="text-slate-500 dark:text-slate-400"> · {target.repoUrl}</span>
            </>
          ) : (
            <>
              Uploading the published site to <span className="font-medium text-slate-700 dark:text-slate-200">{target.protocol.toUpperCase()}@{target.host}</span>
              {target.remoteDir ? <span className="text-slate-500 dark:text-slate-400"> · {target.remoteDir}</span> : null}
            </>
          )}
        </p>

        {running && (
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
              <span className="loading loading-spinner loading-sm text-indigo-600 dark:text-indigo-400" aria-hidden />
              {phaseLabel(status, target)}
            </div>
            {/* Determinate once a count is known; indeterminate otherwise (connecting, committing, packing). */}
            <progress className="progress progress-primary w-full" {...(bar ?? {})} aria-label="Deploy progress" />
            {status.file && <Tooltip tip={status.file}>
  <p className="truncate font-mono text-[11px] text-slate-500 dark:text-slate-400">{status.file}</p>
</Tooltip>}
            {showRunningDiag && (
              <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">{/* A git push shows only its MEASURED speed while it runs: bytes over time would count the send buffer. */}
                {isGit
                  ? diagnosticsLine(target.protocol, undefined, status.bytes ?? 0, undefined, false, gitSecurity, status.bytesPerSec)
                  : diagnosticsLine(target.protocol, status.strategy, status.bytes ?? 0, status.elapsedMs, false, status.security)}</p>
            )}
          </div>
        )}

        {status.kind === 'done' && (
          <div className="space-y-3">
            <p className="flex items-center gap-2 text-sm font-medium text-emerald-700 dark:text-emerald-400">
              <Check className="h-4 w-4" />
              {status.protocol === 'git'
                ? `Pushed to ${status.branch ?? 'the branch'}${status.commit ? ` · ${status.commit.slice(0, 7)}` : ''}.`
                : deployedSummary(status)}
            </p>
            {showDoneDiag && (
              <p className="text-xs text-slate-500 dark:text-slate-400">{diagnosticsLine(status.protocol, status.strategy, status.bytes ?? 0, status.elapsedMs, true, isGit ? gitSecurity : undefined)}</p>
            )}
            {production.loaded && <ProductionSiteLink siteUrl={production.siteUrl} />}
          </div>
        )}

        {status.kind === 'error' && (
          <div className="rounded-lg border border-rose-300 dark:border-rose-500/20 bg-rose-50 dark:bg-rose-500/10 p-3 text-sm text-rose-700 dark:text-rose-300">
            <p className="font-medium">{status.message}</p>
            {/* The hint and the server's own words. This used to be one constant sentence for every
                cause, which is why nobody could tell a wrong password from a banned IP. */}
            {status.failure?.hint && <p className="mt-2 text-xs text-rose-800/90 dark:text-rose-200/90">{status.failure.hint}</p>}
            {status.failure?.detail && (
              <p className="mt-2 break-all rounded bg-white/70 dark:bg-slate-900/50 px-2 py-1 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                {status.failure.detail}
              </p>
            )}
            {status.failure?.certificate && (
              <>
                <CertificateCard
                  cert={status.failure.certificate}
                  pinned={pinState === 'saved'}
                  onPin={(fingerprint) => {
                    setPinState('saving');
                    void api
                      .updateDeployTarget(project.id, target.id, { certFingerprint: fingerprint })
                      .then(() => setPinState('saved'))
                      .catch(() => setPinState('error'));
                  }}
                />
                {pinState === 'saved' && (
                  <p className="mt-1 text-xs text-emerald-700 dark:text-emerald-300">Certificate pinned — run the deploy again.</p>
                )}
                {pinState === 'error' && <p className="mt-1 text-xs text-rose-700 dark:text-rose-300">The certificate could not be saved.</p>}
              </>
            )}
            {status.failure?.transcript && status.failure.transcript.length > 0 && (
              <details className="mt-2">
                <summary className="cursor-pointer text-xs text-rose-800/90 dark:text-rose-200/90">
                  What the server said ({status.failure.transcript.length} lines)
                </summary>
                {/* The last control-channel replies before the drop. On the failures this feature
                    exists for — a 421 connection cap, a policy refusal — the reason is HERE and
                    nowhere else. */}
                <pre className="mt-1 max-h-56 overflow-auto rounded bg-slate-900 p-2 font-mono text-[11px] leading-relaxed text-slate-200">
                  {status.failure.transcript.join('\n')}
                </pre>
              </details>
            )}
            <p className="mt-2 text-xs text-rose-800/80 dark:text-rose-200/80">
              Use <strong>Test connection</strong> on this target for a step-by-step check.
            </p>
          </div>
        )}
      </div>
    </Modal>
  );
}
