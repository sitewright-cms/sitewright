import { z } from 'zod';
import { IdSchema } from './primitives.js';

/** True if `value` contains an ASCII control character (mirrors DeployConfigSchema). */
function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/** Encrypted-at-rest secret envelope (AES-256-GCM, base64 fields). The ciphertext now holds a JSON
 *  blob `{password?, privateKey?, passphrase?}`, so `ct` is sized to fit a PEM private key (a few KB
 *  of plaintext → a ~16KB base64 ceiling). */
export const EncryptedSecretSchema = z.object({
  iv: z.string().min(1).max(64),
  ct: z.string().min(1).max(16384),
  tag: z.string().min(1).max(64),
});
export type EncryptedSecret = z.infer<typeof EncryptedSecretSchema>;

/** Deploy protocols. `local` = host the built site on THIS server at `/sites/<slug>/` (no credentials);
 *  `ftp`/`ftps`/`sftp` = upload it to an external server; `git` = commit it to a branch of a remote repo. */
export const DeployProtocolSchema = z.enum(['local', 'ftp', 'ftps', 'sftp', 'git']);
export type DeployProtocol = z.infer<typeof DeployProtocolSchema>;

/**
 * How TLS is negotiated on an `ftps` target.
 *
 * - `explicit` (default, RFC 4217): connect in the clear on the normal FTP port, then send `AUTH TLS`
 *   to upgrade the control connection before logging in. This is what "FTPS" means almost everywhere.
 * - `implicit`: the connection is TLS from the very first byte, conventionally on port 990. Legacy,
 *   but still what a number of hosting panels hand out — and previously unreachable here, so such a
 *   target could not be configured at all: it would speak plaintext FTP at a socket expecting a TLS
 *   ClientHello and hang until the timeout.
 *
 * A plain `ftp` target has no mode: it starts in the clear and OPPORTUNISTICALLY upgrades when the
 * server advertises `AUTH TLS` in its FEAT list (see the FTP transport), falling back to plaintext if
 * the upgrade fails.
 */
export const FtpsModeSchema = z.enum(['explicit', 'implicit']);
export type FtpsMode = z.infer<typeof FtpsModeSchema>;

/** A SHA-256 certificate fingerprint as 64 lowercase hex chars, colons/uppercase accepted on input. */
export const CertFingerprintSchema = z
  .string()
  .min(1)
  .max(200)
  .transform((v) => v.trim().toLowerCase().replace(/:/g, ''))
  .refine((v) => /^[0-9a-f]{64}$/.test(v), 'certFingerprint must be a SHA-256 fingerprint (64 hex characters)');

/** Soft "unlisted preview" gate for a locally-hosted site: a url-safe token required as `?token=`. */
const PreviewTokenSchema = z
  .string()
  .min(16)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, 'previewToken must be url-safe (A–Z, a–z, 0–9, _ or -)');

// A git remote URL is one of: http(s) (token auth), `ssh://[user@]host[:port]/path`, or the scp-like
// `user@host:path` (both SSH = key auth).
const GIT_HTTP_RE = /^https?:\/\/[^\s]+$/i;
const GIT_SSH_URL_RE = /^ssh:\/\/[^\s]+$/i;
const GIT_SCP_RE = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[^\s]+$/;

/** True for an SSH git remote (`ssh://…` or scp-like `user@host:path`) — i.e. key auth, not token. */
export function isSshRepoUrl(repoUrl: string): boolean {
  return GIT_SSH_URL_RE.test(repoUrl) || (GIT_SCP_RE.test(repoUrl) && !repoUrl.includes('://'));
}

/** Extract the host of a git remote (http(s), ssh://, or scp-like) — used for the SSRF allow-list. */
export function gitRepoHost(repoUrl: string): string {
  if (GIT_SCP_RE.test(repoUrl) && !repoUrl.includes('://')) {
    const afterUser = repoUrl.slice(repoUrl.indexOf('@') + 1);
    const colon = afterUser.indexOf(':');
    return colon === -1 ? afterUser : afterUser.slice(0, colon);
  }
  return new URL(repoUrl).hostname;
}

/** A git remote URL for a `git` target — http(s) (token) or ssh (key), bounded, no control chars. */
const RepoUrlSchema = z
  .string()
  .min(1)
  .max(2048)
  .refine((v) => GIT_HTTP_RE.test(v) || GIT_SSH_URL_RE.test(v) || GIT_SCP_RE.test(v), {
    message: 'repoUrl must be an http(s) URL or an ssh URL (ssh://… or user@host:path)',
  })
  .refine((v) => !hasControlChars(v), 'repoUrl must not contain control characters')
  // http(s)/ssh:// must be URL-parseable (so host extraction can never throw); scp-like is parsed by hand.
  .refine((v) => {
    if (GIT_SCP_RE.test(v) && !v.includes('://')) return true;
    try {
      new URL(v);
      return true;
    } catch {
      return false;
    }
  }, 'repoUrl must be a valid URL')
  // http(s) must not embed credentials (the token lives in the encrypted secret). An SSH user (git@) is fine.
  .refine((v) => {
    if (!GIT_HTTP_RE.test(v)) return true;
    try {
      const u = new URL(v);
      return !u.username && !u.password;
    } catch {
      return true;
    }
  }, 'repoUrl must not embed credentials — use the token field')
  // Belt-and-suspenders against argument injection: a repoUrl can never be read as a git/ssh flag.
  .refine((v) => !v.startsWith('-'), 'repoUrl must not start with "-"');

/** A git branch/ref name — conservative safe charset, no traversal. */
const GitBranchSchema = z
  .string()
  .min(1)
  .max(255)
  .regex(/^[A-Za-z0-9._/-]+$/, 'branch may use letters, digits, ".", "_", "/" or "-"')
  .refine((v) => !v.split('/').some((seg) => seg === '..'), 'branch must not contain ".." segments');

/**
 * A saved deploy target. `local` hosts the built site on this platform at `/sites/<slug>/` (with serve
 * options); `ftp`/`ftps`/`sftp` upload it to an external server; `git` commits it to a branch of a
 * remote repo. Credentials (FTP/SFTP password/key, or the git token) are stored only as an encrypted
 * `secret` — plaintext is never persisted, and the API never returns `secret` to clients.
 */
export const DeployTargetSchema = z
  .object({
    id: IdSchema,
    name: z.string().min(1).max(120),
    protocol: DeployProtocolSchema,
    // ── Remote-transport fields (FTP/FTPS/SFTP) — absent on a `local`/`git` target ──
    // host is passed to the `ssh` CLI as a positional (rsync path), so restrict it to a real
    // hostname/IP charset and forbid a leading `-` — otherwise a value like `-oProxyCommand=…` would
    // be parsed by ssh's own getopt as an option (local command execution). Parity with RepoUrlSchema.
    host: z
      .string()
      .min(1)
      .max(255)
      .regex(/^[A-Za-z0-9]([A-Za-z0-9.:_-]*[A-Za-z0-9])?\.?$/, 'host must be a valid hostname or IP address')
      .optional(),
    port: z.number().int().min(1).max(65535).optional(),
    // user reaches ssh as the `-l` value (opaque), but forbid a leading `-` for defense in depth.
    user: z.string().min(1).max(255).refine((v) => !v.startsWith('-'), 'user must not start with "-"').optional(),
    remoteDir: z
      .string()
      .min(1)
      .max(1024)
      // Parity with DeployConfigSchema: the stored target feeds the FTP/SFTP transport directly, so
      // reject control chars (command/path injection) AND traversal here.
      .refine((v) => !hasControlChars(v), 'remoteDir must not contain control characters')
      .refine((v) => !v.split('/').some((seg) => seg === '..'), 'remoteDir must not contain ".." segments')
      .optional(),
    /** SFTP host-key fingerprint, OR a git-SSH `known_hosts` host-key line for pinning (not secret). */
    hostFingerprint: z
      .string()
      .min(1)
      .max(1024)
      // No control chars / newlines — a multi-line value would silently pre-trust extra SSH hosts.
      .refine((v) => !hasControlChars(v), 'hostFingerprint must not contain control characters')
      .optional(),
    /** How TLS is negotiated on an `ftps` target — see {@link FtpsModeSchema}. Absent = `explicit`. */
    ftpsMode: FtpsModeSchema.optional(),
    /**
     * A PINNED FTPS server certificate (SHA-256 of the leaf, hex). Not secret.
     *
     * ★ Why this exists. FTPS verification is strict — publicly-trusted chain AND a matching hostname
     * — and shared hosting routinely fails both: the control connection presents the HOSTER's
     * certificate (`*.hoster.tld`) while the customer connects to `ftp.theirdomain.tld`. That is not a
     * misconfiguration anyone in the chain can fix, and it left FTPS simply unusable there, with a
     * dropped connection and no stated reason as the only feedback.
     *
     * So: verification stays strict, and a certificate that fails it is REPORTED (issuer, subject,
     * validity, fingerprint) rather than silently refused. Pinning this fingerprint accepts that ONE
     * certificate for this ONE target. If the server later presents a different one — rotation, or an
     * interception — the pin fails closed and the new certificate is reported the same way, to be
     * confirmed again. This is deliberately NOT `rejectUnauthorized: false`, which would accept
     * anything at all forever.
     */
    certFingerprint: CertFingerprintSchema.optional(),
    /** Encrypted credentials: FTP/SFTP `{password?, privateKey?, passphrase?}`, or git `{token}`. */
    secret: EncryptedSecretSchema.optional(),
    // ── Local Hosting serve options (only meaningful on a `local` target) ──
    /** When set, `/sites/<slug>/…` requires a matching `?token=` — a soft "unlisted preview" gate. */
    previewToken: PreviewTokenSchema.optional(),
    /** Minify each page's HTML at build (collapse whitespace, drop comments). Off by default. */
    minifyHtml: z.boolean().optional(),
    /**
     * A DEMO COPY: this target's build shows the live features (forms, the cart's order form and checkout, order
     * status, booking) working in the browser while nothing is sent anywhere. Every receiver is left out of the
     * build: the platform's endpoints, email addresses, WhatsApp numbers, third-party form URLs, `contact.php`,
     * payment links, captcha providers and the statistics counter. Remote targets only: Local Hosting IS the
     * platform, so a demo there would only switch the site's own features off. Off by default.
     */
    demo: z.boolean().optional(),
    /** Transfer with rsync-over-SSH (delta + compression, one connection) instead of per-file SFTP —
     *  for a hardened SFTP server that refuses exec but permits rsync. SFTP-only; off by default. */
    useRsync: z.boolean().optional(),
    /** rsync `--delete` — prune remote files the build no longer contains. Default TRUE (a mirror that
     *  never removes anything leaves a renamed page's old URL live forever). Turn it off when the
     *  remote directory holds files the build does not know about. `.well-known/` is protected either
     *  way. */
    /**
     * When this target last received a SUCCESSFUL deploy (ISO 8601).
     *
     * ★ Why per TARGET and not one flag on the project. "Are there changes to deploy?" only has an
     * answer relative to a destination: publishing to Local Hosting says nothing about whether the
     * customer's SFTP server is current. The editor's Deploy button previously derived that hint from
     * the LOCAL release record alone, so a project deployed only over SFTP — the whole FTP/SFTP/rsync
     * audience — read as "unpublished" with changes pending FOREVER, seconds after a successful upload.
     *
     * The moment the deployed build READ the content, so a page saved during the deploy counts as waiting.
     */
    lastDeployedAt: z.string().datetime().optional(),
    rsyncDelete: z.boolean().optional(),
    /** Explicit acknowledgement of rsync + prune + a ROOT remoteDir — the one genuinely destructive
     *  combination. The UI collects it behind a warning; the schema refuses without it. */
    rsyncRootDeleteAck: z.boolean().optional(),
    // ── git fields (only meaningful on a `git` target) ──
    /** The remote repository — http(s) (token auth) or ssh (key auth). */
    repoUrl: RepoUrlSchema.optional(),
    /** The branch the built site is force-committed to (gh-pages style). */
    branch: GitBranchSchema.optional(),
  })
  // FTP/FTPS/SFTP need a host, a user, and credentials.
  .refine(
    (t) => (t.protocol !== 'ftp' && t.protocol !== 'ftps' && t.protocol !== 'sftp') || (!!t.host && !!t.user && !!t.secret),
    { message: 'host, user and credentials are required for an FTP/FTPS/SFTP target', path: ['host'] },
  )
  // git needs a repoUrl, a branch, and credentials (token for https or a key for ssh — the `secret`).
  .refine((t) => t.protocol !== 'git' || (!!t.repoUrl && !!t.branch && !!t.secret), {
    message: 'repoUrl, branch and credentials are required for a git target',
    path: ['repoUrl'],
  })
  // A local target has no transport credentials or repository.
  .refine((t) => t.protocol !== 'local' || (!t.host && !t.user && !t.secret && !t.repoUrl && !t.branch), {
    message: 'a local hosting target has no host, credentials or repository',
    path: ['protocol'],
  })
  // A demo copy leaves the platform's endpoints out of the build, and Local Hosting is served BY the platform.
  .refine((t) => !t.demo || t.protocol !== 'local', {
    message: 'a demo copy is only available for a remote target (FTP, FTPS, SFTP or git)',
    path: ['demo'],
  })
  // TLS negotiation and a pinned certificate are FTPS concepts — a plain `ftp` target upgrades
  // opportunistically (unverified by definition), and SFTP/git pin an SSH host key via
  // `hostFingerprint` instead. Refusing them here keeps a saved target from carrying a setting that
  // silently does nothing.
  .refine((t) => t.ftpsMode === undefined || t.protocol === 'ftps', {
    message: 'a TLS mode is only meaningful for an FTPS target',
    path: ['ftpsMode'],
  })
  .refine((t) => t.certFingerprint === undefined || t.protocol === 'ftps', {
    message: 'a pinned certificate is only meaningful for an FTPS target',
    path: ['certFingerprint'],
  })
  // rsync rides SSH, so it's only meaningful for an SFTP target.
  .refine((t) => !t.useRsync || t.protocol === 'sftp', {
    message: 'rsync transfer is only available for an SFTP target',
    path: ['useRsync'],
  })
  // ★ A ROOT remoteDir is ALLOWED for rsync. Banning it made rsync unusable for every account already
  // chrooted to its own web root — the common shared-hosting shape, where "/" IS the site, and where
  // the SFTP transport has always been happy. The hazard was never the path, it was the COMBINATION
  // with --delete (which prunes everything under remoteDir the build does not contain, unlike the
  // manifest-scoped SFTP prune). So name the hazard and require it to be asked for.
  // ★ An ABSENT remoteDir is root: `targetToConfig` resolves it with `?? '/'` at deploy time, so
  // treating undefined as "not root" here would let the guard be bypassed by simply omitting the field.
  .refine((t) => !t.useRsync || t.rsyncDelete === false || (t.remoteDir ?? '/') !== '/' || t.rsyncRootDeleteAck === true, {
    message:
      'deploying to "/" with rsync pruning enabled deletes every remote file the build does not contain — ' +
      'turn off "Delete remote files" or confirm you intend to mirror the whole root',
    path: ['remoteDir'],
  })
  // rsync host-key pinning needs a full known_hosts LINE (has whitespace); a SHA-256 fingerprint can't
  // be enforced via ssh, so reject that pairing rather than silently downgrading a pinned target to TOFU.
  .refine((t) => !t.useRsync || !t.hostFingerprint || /\s/.test(t.hostFingerprint), {
    message: 'rsync host-key pinning needs a known_hosts line ("host keytype key"), not a SHA-256 fingerprint — clear it to trust on first use',
    path: ['hostFingerprint'],
  });
export type DeployTarget = z.infer<typeof DeployTargetSchema>;

/** Public view of a deploy target — never includes the encrypted secret. */
export type DeployTargetView = Omit<DeployTarget, 'secret'>;
