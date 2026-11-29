import { useState } from 'react';
import { CircleHelp, Globe } from 'lucide-react';
import { CustomDomainsPanel } from './CustomDomainsPanel';
import {
  api,
  type Project,
  type DeployTargetView,
  type DeployConfig,
  type DeployTestResult,
  type GitTargetConfig,
  type LocalTargetConfig,
  type UpdateDeployTargetConfig,
} from '../../api';
import { ConnectionTestPanel } from './ConnectionTestPanel';
import { GitHubPagesGuide } from './GitHubPagesGuide';
import { Field, TextArea } from '../settings/ui';
import { toggleInput, primaryButton, ghostButton, fieldLabel, smallGhostButton } from '../../theme';
import { localSiteUrl } from '../../lib/local-site-url';

/** The wizard protocols. `ftp` covers the FTP/FTPS family (a TLS toggle picks plain vs FTPS). */
export type WizardProtocol = 'local' | 'ftp' | 'ftps' | 'sftp' | 'git';

const TITLES = new Map<WizardProtocol, string>([
  ['local', 'Local Hosting'],
  ['ftp', 'FTP / FTPS Upload'],
  ['ftps', 'FTP / FTPS Upload'],
  ['sftp', 'SSH / SFTP Upload'],
  ['git', 'Git Deploy'],
]);

const DEFAULT_NAMES = new Map<WizardProtocol, string>([
  ['local', 'Local Hosting'],
  ['ftp', 'FTP server'],
  ['ftps', 'FTPS server'],
  ['sftp', 'SFTP server'],
  ['git', 'Git repository'],
]);
const titleFor = (p: WizardProtocol): string => TITLES.get(p) ?? 'Deploy target';
const defaultNameFor = (p: WizardProtocol): string => DEFAULT_NAMES.get(p) ?? 'Deploy target';

/** A url-safe preview token (≈24 chars, within the schema's 16–64 bound). */
function genToken(): string {
  const bytes = new Uint8Array(18);
  crypto.getRandomValues(bytes);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A boolean switch row (DaisyUI toggle) with a label + optional hint. */
function Toggle({ label, checked, onChange, hint, disabled = false }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string; disabled?: boolean }) {
  return (
    <label className="flex items-center gap-2 py-1">
      <input type="checkbox" className={toggleInput} checked={checked} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      <span className="text-sm text-slate-700 dark:text-slate-200">{label}</span>
      {hint && <span className="text-xs text-slate-500 dark:text-slate-400">{hint}</span>}
    </label>
  );
}

/**
 * Step 2 of the deploy-target wizard: the protocol-specific configuration form, for CREATE (no
 * `editing`) or EDIT (prefilled, protocol locked, credentials blank = "keep the stored secret").
 */
export function TargetConfigForm({
  project,
  sitesDomain,
  isStaff,
  protocol,
  editing,
  onCancel,
  onSaved,
}: {
  project: Project;
  /** `SW_SITES_DOMAIN` when subdomain routing is on — see `localSiteUrl`. */
  sitesDomain?: string;
  /** Agency staff — gates the force-verify escape hatch in the custom-domains panel. */
  isStaff?: boolean;
  protocol: WizardProtocol;
  editing: DeployTargetView | null;
  onCancel: () => void;
  onSaved: () => void;
}) {
  const isEdit = !!editing;
  const isFtpFamily = protocol === 'ftp' || protocol === 'ftps';

  const [name, setName] = useState(editing?.name ?? defaultNameFor(protocol));
  const [minify, setMinify] = useState(!!editing?.minifyHtml);
  const [demo, setDemo] = useState(!!editing?.demo);
  const [demoAck, setDemoAck] = useState(false);
  // A target that already serves a site turns into a demo copy only when that is confirmed (the API refuses otherwise).
  // Set when the server asks for the confirmation the form did not know it needed: the target was deployed after
  // this form was opened.
  const [deployedSinceOpened, setDeployedSinceOpened] = useState(false);
  const demoNeedsAck = demo && !editing?.demo && (!!editing?.lastDeployedAt || deployedSinceOpened);
  const [busy, setBusy] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // FTP family — a TLS toggle selects ftp vs ftps (locked on edit; protocol is immutable).
  const [tls, setTls] = useState(protocol === 'ftps');
  // How FTPS reaches TLS. `explicit` (AUTH TLS, port 21) is what almost every host means by FTPS;
  // `implicit` (TLS from the first byte, port 990) is legacy but still handed out by some panels,
  // and was previously impossible to configure — such a target simply hung.
  const [ftpsMode, setFtpsMode] = useState<'explicit' | 'implicit'>(editing?.ftpsMode ?? 'explicit');
  // A pinned FTPS certificate: accepted from the test panel, applied when the target is saved.
  const [certFingerprint, setCertFingerprint] = useState<string | undefined>(editing?.certFingerprint);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<DeployTestResult | null>(null);
  // Remote transport (ftp/ftps/sftp) shared fields.
  const [host, setHost] = useState(editing?.host ?? '');
  const [port, setPort] = useState(editing?.port ? String(editing.port) : '');
  const [user, setUser] = useState(editing?.user ?? '');
  const [password, setPassword] = useState('');
  const [remoteDir, setRemoteDir] = useState(editing?.remoteDir ?? '/');
  // SFTP key auth.
  const [sftpAuth, setSftpAuth] = useState<'password' | 'key'>('password');
  const [privateKey, setPrivateKey] = useState('');
  const [passphrase, setPassphrase] = useState('');
  const [fingerprint, setFingerprint] = useState(editing?.hostFingerprint ?? '');
  // SFTP-only: rsync-over-SSH transfer (delta + compression) for servers that permit it.
  const [useRsync, setUseRsync] = useState(!!editing?.useRsync);
  // Pruning defaults ON: a mirror that never removes anything leaves a renamed page's old URL live.
  const [rsyncDelete, setRsyncDelete] = useState(editing?.rsyncDelete !== false);
  const [rsyncRootDeleteAck, setRsyncRootDeleteAck] = useState(!!editing?.rsyncRootDeleteAck);
  // git
  const [repoUrl, setRepoUrl] = useState(editing?.repoUrl ?? '');
  const [branch, setBranch] = useState(editing?.branch ?? 'gh-pages');
  const [gitAuth, setGitAuth] = useState<'token' | 'key'>(editing?.repoUrl && !/^https?:\/\//i.test(editing.repoUrl) ? 'key' : 'token');
  const [gitToken, setGitToken] = useState('');
  // local
  const [unlisted, setUnlisted] = useState(!!editing?.previewToken);
  const [previewToken, setPreviewToken] = useState(editing?.previewToken ?? '');

  const keepHint = isEdit ? 'leave blank to keep the current value' : undefined;

  // Keep the git auth method in lock-step with the URL the user types: an http(s) remote uses a token,
  // an ssh remote (ssh:// or git@host:path) uses a key. Avoids a mismatched credential vs the URL (the
  // server enforces the same rule and would 400 otherwise).
  function onRepoUrlChange(v: string) {
    setRepoUrl(v);
    const t = v.trim();
    if (/^https?:\/\//i.test(t)) setGitAuth('token');
    else if (/^ssh:\/\//i.test(t) || /^[^@\s]+@[^:\s]+:/.test(t)) setGitAuth('key');
  }

  /** The protocol this form will actually save/test — the TLS toggle picks it within the FTP family. */
  /** The protocol the FTP/SFTP branch of this form saves and tests. Not read on the git/local paths. */
  const effectiveProtocol: 'ftp' | 'ftps' | 'sftp' = isFtpFamily ? (isEdit ? (protocol as 'ftp' | 'ftps') : tls ? 'ftps' : 'ftp') : 'sftp';
  const isFtps = effectiveProtocol === 'ftps';
  const canTest = isFtpFamily || protocol === 'sftp' || protocol === 'git';

  /**
   * Tests what is ON SCREEN, not what was last saved.
   *
   * ★ Deliberately callable before the target exists. Configuration goes wrong most often on the FIRST
   * attempt, and a test that only worked on saved targets would miss exactly that moment. On an edit,
   * `id` is sent too so the credential fields — which are blank because a stored secret is never shown
   * back — fill themselves in from the stored secret instead of failing as "no password".
   */
  async function runTest() {
    setTesting(true);
    setTestResult(null);
    setError(null);
    try {
      const portNum = port.trim() ? Number(port) : undefined;
      if (portNum !== undefined && (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535)) {
        throw new Error('Port must be a whole number between 1 and 65535.');
      }
      // A git target is a repository + a branch, not a host + a directory — a different payload
      // entirely, so it is assembled separately rather than threaded through the transport fields.
      if (protocol === 'git') {
        setTestResult(
          await api.testDeployTarget(project.id, {
            ...(editing ? { id: editing.id } : {}),
            protocol: 'git',
            ...(repoUrl.trim() ? { repoUrl: repoUrl.trim() } : {}),
            ...(branch.trim() ? { branch: branch.trim() } : {}),
            ...(gitAuth === 'token' && gitToken.trim() ? { token: gitToken.trim() } : {}),
            ...(gitAuth === 'key' && privateKey.trim() ? { privateKey: privateKey.trim(), ...(passphrase ? { passphrase } : {}) } : {}),
            ...(gitAuth === 'key' && fingerprint.trim() ? { hostFingerprint: fingerprint.trim() } : {}),
          }),
        );
        return;
      }
      const useKey = protocol === 'sftp' && sftpAuth === 'key';
      setTestResult(
        await api.testDeployTarget(project.id, {
          ...(editing ? { id: editing.id } : {}),
          protocol: effectiveProtocol,
          ...(host.trim() ? { host: host.trim() } : {}),
          ...(portNum !== undefined ? { port: portNum } : {}),
          ...(user.trim() ? { user: user.trim() } : {}),
          ...(!useKey && password ? { password } : {}),
          ...(useKey && privateKey.trim() ? { privateKey: privateKey.trim(), ...(passphrase ? { passphrase } : {}) } : {}),
          ...(remoteDir ? { remoteDir } : {}),
          ...(protocol === 'sftp' && fingerprint.trim() ? { hostFingerprint: fingerprint.trim() } : {}),
          ...(isFtps ? { ftpsMode } : {}),
          ...(isFtps && certFingerprint ? { certFingerprint } : {}),
          ...(protocol === 'sftp' && useRsync ? { useRsync: true } : {}),
        }),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The connection test could not be run.');
    } finally {
      setTesting(false);
    }
  }

  async function submit() {
    if (!name.trim()) {
      setError('Give this target a name.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await save();
      onSaved();
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not save the target.';
      if (demo && !demoNeedsAck && message.includes('demoAck')) {
        setDeployedSinceOpened(true);
        setError('This target has been deployed since you opened it. Confirm below that it becomes a demo copy.');
      } else {
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    if (demoNeedsAck && !demoAck) throw new Error('Confirm below that this site becomes a demo copy.');
    const portNum = port.trim() ? Number(port) : undefined;
    if (portNum !== undefined && (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535)) {
      throw new Error('Port must be a whole number between 1 and 65535.');
    }

    // ── Local Hosting ──
    if (protocol === 'local') {
      if (isEdit) {
        const body: UpdateDeployTargetConfig = {
          name: name.trim(),
          minifyHtml: minify,
          ...(unlisted ? (previewToken ? { previewToken } : {}) : { clearPreviewToken: true }),
        };
        await api.updateDeployTarget(project.id, editing!.id, body);
        return;
      }
      const cfg: LocalTargetConfig & { name: string } = {
        name: name.trim(),
        protocol: 'local',
        ...(unlisted && previewToken ? { previewToken } : {}),
        ...(minify ? { minifyHtml: true } : {}),
      };
      await api.createDeployTarget(project.id, cfg);
      return;
    }

    // ── git ──
    if (protocol === 'git') {
      if (!repoUrl.trim() || !branch.trim()) throw new Error('Repository URL and branch are required.');
      if (isEdit) {
        const body: UpdateDeployTargetConfig = {
          name: name.trim(),
          repoUrl: repoUrl.trim(),
          branch: branch.trim(),
          minifyHtml: minify,
          demo,
          ...(demoNeedsAck ? { demoAck: true } : {}),
          ...(gitAuth === 'token' && gitToken.trim() ? { token: gitToken.trim() } : {}),
          ...(gitAuth === 'key' && privateKey.trim() ? { privateKey: privateKey.trim(), ...(passphrase ? { passphrase } : {}) } : {}),
          ...(gitAuth === 'key' && fingerprint.trim() ? { hostFingerprint: fingerprint.trim() } : {}),
        };
        await api.updateDeployTarget(project.id, editing!.id, body);
        return;
      }
      if (gitAuth === 'token' && !gitToken.trim()) throw new Error('An access token is required for an HTTPS remote.');
      if (gitAuth === 'key' && !privateKey.trim()) throw new Error('Paste your SSH private key (an SSH remote uses key auth).');
      const base = {
        name: name.trim(),
        protocol: 'git' as const,
        repoUrl: repoUrl.trim(),
        branch: branch.trim(),
        ...(minify ? { minifyHtml: true } : {}),
        ...(demo ? { demo: true } : {}),
      };
      const cfg: GitTargetConfig & { name: string } =
        gitAuth === 'token'
          ? { ...base, token: gitToken.trim() }
          : { ...base, privateKey: privateKey.trim(), ...(passphrase ? { passphrase } : {}), ...(fingerprint.trim() ? { hostFingerprint: fingerprint.trim() } : {}) };
      await api.createDeployTarget(project.id, cfg);
      return;
    }

    // ── FTP / FTPS / SFTP ──
    if (!host.trim() || !user.trim()) throw new Error('Host and user are required.');
    const useKey = protocol === 'sftp' && sftpAuth === 'key';
    if (isEdit) {
      const body: UpdateDeployTargetConfig = {
        name: name.trim(),
        host: host.trim(),
        user: user.trim(),
        remoteDir: remoteDir || '/',
        minifyHtml: minify,
        demo,
        ...(demoNeedsAck ? { demoAck: true } : {}),
        ...(portNum !== undefined ? { port: portNum } : {}),
        ...(protocol === 'sftp' && fingerprint.trim() ? { hostFingerprint: fingerprint.trim() } : {}),
        ...(protocol === 'sftp' ? { useRsync, rsyncDelete, rsyncRootDeleteAck } : {}),
        ...(isFtps ? { ftpsMode } : {}),
        // A blank field means "keep" everywhere else here, so removing a pin needs its own flag.
        ...(isFtps ? (certFingerprint ? { certFingerprint } : { clearCertFingerprint: true }) : {}),
        ...(useKey && privateKey.trim() ? { privateKey: privateKey.trim(), ...(passphrase ? { passphrase } : {}) } : {}),
        ...(!useKey && password ? { password } : {}),
      };
      await api.updateDeployTarget(project.id, editing!.id, body);
      return;
    }
    if (useKey ? !privateKey.trim() : !password) {
      throw new Error(useKey ? 'Paste your SSH private key, or switch to password auth.' : 'A password is required.');
    }
    const cfg: DeployConfig & { name: string } = {
      name: name.trim(),
      protocol: effectiveProtocol,
      host: host.trim(),
      user: user.trim(),
      ...(useKey ? { privateKey: privateKey.trim(), ...(passphrase ? { passphrase } : {}) } : { password }),
      remoteDir: remoteDir || '/',
      ...(portNum !== undefined ? { port: portNum } : {}),
      ...(protocol === 'sftp' && fingerprint.trim() ? { hostFingerprint: fingerprint.trim() } : {}),
      ...(protocol === 'sftp' && useRsync ? { useRsync: true, rsyncDelete, rsyncRootDeleteAck } : {}),
      ...(isFtps ? { ftpsMode } : {}),
      ...(isFtps && certFingerprint ? { certFingerprint } : {}),
      ...(minify ? { minifyHtml: true } : {}),
      ...(demo ? { demo: true } : {}),
    };
    await api.createDeployTarget(project.id, cfg);
  }

  // The address the site really serves at — `<slug>.<sitesDomain>` when subdomain routing is on,
  // otherwise the `/sites/<slug>/` path form. Absolute either way, so it can be shown and copied.
  const relOrAbs = localSiteUrl(project.slug, sitesDomain);
  const siteUrl = relOrAbs.startsWith('/') ? `${window.location.origin}${relOrAbs}` : relOrAbs;

  return (
    <div className="flex flex-col gap-3">
      <header className="flex items-center gap-2">
        <button type="button" className={`${ghostButton} px-2 py-1 text-xs`} onClick={onCancel} aria-label="Back">
          ← Back
        </button>
        <h4 className="text-sm font-bold text-slate-800 dark:text-slate-100">
          {isEdit ? 'Edit' : 'Configure'} {titleFor(protocol)}
        </h4>
      </header>

      <Field label="Name" value={name} onChange={setName} placeholder={defaultNameFor(protocol)} required />

      {protocol === 'local' && (
        <>
          <p className="rounded-lg bg-slate-50 dark:bg-white/5 p-3 text-xs text-slate-500 dark:text-slate-400">
            Serves the built site on this platform at <code className="rounded bg-white dark:bg-slate-900 px-1">{siteUrl}</code>
            {' '}(and at <code className="rounded bg-white dark:bg-slate-900 px-1">{project.slug}.&lt;your sites domain&gt;</code> when subdomain hosting is enabled). Publish from the header to update it.
          </p>
          <Toggle label="Require a secret link (unlisted)" checked={unlisted} hint="hides the site behind a ?token= link" onChange={(v) => { setUnlisted(v); if (v && !previewToken) setPreviewToken(genToken()); }} />
          {unlisted && previewToken && (
            <p className="break-all rounded-lg bg-slate-50 dark:bg-white/5 p-2 text-xs text-slate-500 dark:text-slate-400">
              Unlisted link: <code className="rounded bg-white dark:bg-slate-900 px-1">{siteUrl}?token={previewToken}</code>
            </p>
          )}
          {/* ★ The panel needs a SAVED target — a hostname claimed for a site this platform is not yet
              serving would advertise an address that cannot work. But HIDING the section while creating
              one made the whole feature undiscoverable: nothing on any screen hinted that a site could be
              served at the client's own domain. So it is always present, and simply says what it is
              waiting for. */}
          <div className="border-t border-slate-200 pt-3 dark:border-white/10">
            {isEdit ? (
              <CustomDomainsPanel projectId={project.id} isStaff={!!isStaff} />
            ) : (
              <div>
                <h4 className="flex items-center gap-1.5 text-sm font-bold text-slate-800 dark:text-slate-100">
                  <Globe className="h-4 w-4" aria-hidden /> Custom domains
                </h4>
                <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Save Local Hosting first, then reopen it to serve this site at the client&apos;s own hostname —
                  e.g. <code className="rounded bg-white px-1 dark:bg-slate-900">www.clientbrand.com</code>. You point its
                  DNS here and publish a TXT record to prove you control it.
                </p>
              </div>
            )}
          </div>
        </>
      )}

      {isFtpFamily && (
        <>
          <Toggle label="Use TLS (FTPS)" checked={isEdit ? protocol === 'ftps' : tls} disabled={isEdit} hint={isEdit ? 'protocol is fixed once created' : 'encrypted FTP over TLS'} onChange={setTls} />
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Host" value={host} onChange={setHost} required />
            <Field label="Port" value={port} onChange={setPort} type="number" placeholder="auto" />
            <Field label="User" value={user} onChange={setUser} required />
            <Field label={`Password${isEdit ? ' (keep blank to keep)' : ''}`} value={password} onChange={setPassword} type="password" />
          </div>
          {(isEdit ? protocol === 'ftps' : tls) && (
            <>
              <label className="block">
                <span className={fieldLabel}>TLS mode</span>
                <select
                  aria-label="FTPS TLS mode"
                  className="sw-brand-focus w-full rounded-lg border border-white/60 dark:border-white/10 bg-white/70 dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-800 dark:text-slate-100 shadow-sm outline-none"
                  value={ftpsMode}
                  onChange={(e) => setFtpsMode(e.target.value as 'explicit' | 'implicit')}
                >
                  <option value="explicit">Explicit — AUTH TLS (standard FTPS, usually port 21)</option>
                  <option value="implicit">Implicit — TLS from the first byte (legacy, usually port 990)</option>
                </select>
                <span className="mt-1 block text-[11px] text-slate-500 dark:text-slate-400">
                  Pick explicit unless your host documents port 990. The mode has to match the port — mismatching them
                  looks exactly like a dropped connection.
                </span>
              </label>
              {certFingerprint && (
                <div className="flex items-start gap-2 rounded-lg bg-slate-50 dark:bg-white/5 p-2 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="min-w-0 break-all">
                    Pinned certificate: <span className="font-mono">{certFingerprint}</span>
                  </span>
                  <button type="button" className={`${ghostButton} shrink-0 px-2 py-0.5 text-xs`} onClick={() => setCertFingerprint(undefined)}>
                    Remove pin
                  </button>
                </div>
              )}
            </>
          )}
          <Field label="Remote directory" value={remoteDir} onChange={setRemoteDir} placeholder="/" />
        </>
      )}

      {protocol === 'sftp' && (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Host" value={host} onChange={setHost} required />
            <Field label="Port" value={port} onChange={setPort} type="number" placeholder="22" />
            <Field label="User" value={user} onChange={setUser} required />
            <label className="block">
              <span className={fieldLabel}>Authentication</span>
              <select aria-label="SFTP auth method" className="sw-brand-focus w-full rounded-lg border border-white/60 dark:border-white/10 bg-white/70 dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-800 dark:text-slate-100 shadow-sm outline-none" value={sftpAuth} onChange={(e) => setSftpAuth(e.target.value as 'password' | 'key')}>
                <option value="password">Password</option>
                <option value="key">Private key</option>
              </select>
            </label>
          </div>
          {sftpAuth === 'password' ? (
            <Field label={`Password${isEdit ? ' (keep blank to keep)' : ''}`} value={password} onChange={setPassword} type="password" />
          ) : (
            <>
              <TextArea label={`Private key (PEM / OpenSSH)${isEdit ? ' — keep blank to keep' : ''}`} value={privateKey} onChange={setPrivateKey} rows={4} mono placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />
              <Field label="Key passphrase (optional)" value={passphrase} onChange={setPassphrase} type="password" placeholder="leave blank if the key is unencrypted" />
            </>
          )}
          <Field label="Remote directory" value={remoteDir} onChange={setRemoteDir} placeholder="/" />
          <Field label="Host fingerprint (SHA-256, optional)" value={fingerprint} onChange={setFingerprint} placeholder="leave blank to trust on first use" />
          <Toggle
            label="Transfer with rsync"
            checked={useRsync}
            onChange={setUseRsync}
            hint="Delta + compression over SSH in one connection — much faster for large or repeat deploys. Enable only if your SFTP server permits rsync."
          />
          {useRsync && (
            <>
              <Toggle
                label="Delete remote files not in the build"
                checked={rsyncDelete}
                onChange={setRsyncDelete}
                hint="Keeps the remote an exact mirror, so a renamed or removed page stops being reachable. Turn it off if this directory also holds files SiteWright does not manage. ‘.well-known/’ is never pruned."
              />
              {/* ★ Root + prune is the one genuinely destructive combination, and it is the ONE the
                  API refuses without an explicit acknowledgement. Warn where the choice is made
                  rather than letting the save fail with a validation error. */}
              {rsyncDelete && remoteDir.trim() === '/' && (
                <div
                  role="alert"
                  className="rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
                >
                  <p className="font-bold">This deletes remote files outside your site.</p>
                  <p className="mt-1">
                    The remote directory is the account root, and pruning removes <em>everything</em> under it that this
                    build does not contain — including anything you uploaded by hand. Point it at a sub-directory, turn
                    pruning off, or confirm below.
                  </p>
                  <Toggle
                    label="I understand — mirror the whole root"
                    checked={rsyncRootDeleteAck}
                    onChange={setRsyncRootDeleteAck}
                    hint=""
                  />
                </div>
              )}
            </>
          )}
        </>
      )}

      {protocol === 'git' && (
        <>
          {/* GitHub Pages is where most git targets point, and the steps outside this form (the repository, a token
              scoped to it, GitHub's own Pages switch) are where a first deploy gets stuck. */}
          <div>
            <button type="button" className={smallGhostButton} onClick={() => setGuideOpen(true)}>
              <CircleHelp className="h-3.5 w-3.5" aria-hidden />
              How to deploy to GitHub Pages
            </button>
          </div>
          {guideOpen && <GitHubPagesGuide repoUrl={repoUrl} branch={branch} onClose={() => setGuideOpen(false)} />}
          <label className="block">
            <span className={fieldLabel}>Authentication</span>
            <select aria-label="Git auth method" className="sw-brand-focus w-full rounded-lg border border-white/60 dark:border-white/10 bg-white/70 dark:bg-slate-900/70 px-3 py-2 text-sm text-slate-800 dark:text-slate-100 shadow-sm outline-none" value={gitAuth} onChange={(e) => setGitAuth(e.target.value as 'token' | 'key')}>
              <option value="token">Token (HTTPS)</option>
              <option value="key">SSH key</option>
            </select>
          </label>
          <Field label="Repository URL" value={repoUrl} onChange={onRepoUrlChange} placeholder={gitAuth === 'key' ? 'git@github.com:you/repo.git' : 'https://github.com/you/repo.git'} required />
          <Field label="Branch" value={branch} onChange={setBranch} placeholder="gh-pages" required />
          {gitAuth === 'token' ? (
            <Field label={`Access token${isEdit ? ' (keep blank to keep)' : ''}`} value={gitToken} onChange={setGitToken} type="password" placeholder="ghp_… (HTTPS token)" />
          ) : (
            <>
              <TextArea label={`SSH private key${isEdit ? ' — keep blank to keep' : ''}`} value={privateKey} onChange={setPrivateKey} rows={4} mono placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" />
              <Field label="Key passphrase (optional)" value={passphrase} onChange={setPassphrase} type="password" placeholder="leave blank if unencrypted" />
              <Field label="Host key (optional)" value={fingerprint} onChange={setFingerprint} placeholder="github.com ssh-ed25519 AAAA… — blank to trust on first use" />
            </>
          )}
        </>
      )}

      <Toggle label="Minify HTML" checked={minify} hint="collapse whitespace + drop comments at build" onChange={setMinify} />
      {/* Local Hosting IS the platform, so a demo copy of it would only switch the site's own features off. */}
      {protocol !== 'local' && (
        <Toggle
          label="Demo copy"
          checked={demo}
          hint="forms, checkout and booking work but send nothing; no statistics. Checkout needs an https:// site"
          onChange={setDemo}
        />
      )}
      {demoNeedsAck && (
        <div
          role="alert"
          className="rounded-lg border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
        >
          <p className="font-bold">This target already serves a site.</p>
          <p className="mt-1">The next deploy replaces this site’s working forms, orders and bookings with a demo that sends nothing.</p>
          <Toggle label="I understand — make it a demo copy" checked={demoAck} onChange={setDemoAck} />
        </div>
      )}

      {keepHint && <p className="text-[11px] text-slate-500 dark:text-slate-400">Credential fields are blank — {keepHint} (the stored secret is never shown).</p>}
      {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}

      {testResult && (
        <ConnectionTestPanel
          result={testResult}
          {...(isFtps ? { onPin: setCertFingerprint } : {})}
          {...(certFingerprint ? { pinnedFingerprint: certFingerprint } : {})}
        />
      )}

      <div className="flex items-center gap-2 pt-1">
        <button type="button" className={primaryButton} disabled={busy} onClick={submit}>
          {busy ? 'Saving…' : isEdit ? 'Save changes' : 'Save target'}
        </button>
        {/* Only the remote transports have a connection to test — Local Hosting serves from here, and
            a git push is not a connection in the same sense. */}
        {canTest && (
          <button type="button" className={ghostButton} disabled={busy || testing} onClick={runTest}>
            {testing ? 'Testing…' : 'Test connection'}
          </button>
        )}
        <button type="button" className={ghostButton} disabled={busy} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </div>
  );
}
