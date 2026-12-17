import { rm } from 'node:fs/promises';
import { newId } from '../id.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DeployTargetSchema, isSshRepoUrl, gitRepoHost, type DeployTarget, type EncryptedSecret } from '@sitewright/schema';
import { encryptSecret, decryptSecret } from '../crypto/secret.js';
import { deploySite, DeployConfigSchema, type DeployConfig } from '../publish/adapters.js';
import { defaultFtpPort } from '../publish/ftp-connect.js';
import { testDeployTarget } from '../publish/deploy-test.js';
import { testGitTarget } from '../publish/git-test.js';
import { describeDeployError, type DeployEndpoint } from '../publish/deploy-errors.js';
import { deployRsync } from '../publish/rsync-deploy.js';
import { deployGit, type GitDeployConfig } from '../publish/git-deploy.js';
import { deployGitSsh, type GitSshDeployConfig } from '../publish/git-ssh-deploy.js';
import { PublishError, type ReleaseManifest } from '../publish/build.js';
import { JsonDataError } from '../publish/json-data.js';
import type { ContentRepository } from '../repo/content.js';
import type { ProjectContext } from '../repo/context.js';
import type { ApiKeyCapability } from '../db/schema.js';

const CreateDeployTargetBody = z
  .object({
    name: z.string().min(1).max(120),
    protocol: z.enum(['local', 'ftp', 'ftps', 'sftp', 'git']),
    // ── Remote-transport fields (FTP/FTPS/SFTP) ──
    host: z.string().min(1).max(255).optional(),
    port: z.number().int().min(1).max(65535).optional(),
    user: z.string().min(1).max(255).optional(),
    password: z.string().min(1).max(1024).optional(),
    privateKey: z.string().min(1).max(16384).optional(), // SFTP or git-SSH private-key CONTENTS (PEM/OpenSSH)
    passphrase: z.string().min(1).max(1024).optional(),
    remoteDir: z.string().min(1).max(1024).optional(),
    // SFTP host-key fingerprint, OR a git-SSH `known_hosts` host-key line (for pinning).
    hostFingerprint: z.string().min(1).max(1024).optional(),
    // FTPS only: how TLS is reached, and an optionally pinned server certificate.
    ftpsMode: z.enum(['explicit', 'implicit']).optional(),
    certFingerprint: z.string().min(1).max(200).optional(),
    useRsync: z.boolean().optional(), // SFTP-only: rsync-over-SSH transfer
    rsyncDelete: z.boolean().optional(), // prune remote files absent from the build (default true)
    rsyncRootDeleteAck: z.boolean().optional(), // required for rsync + prune + a ROOT remoteDir
    // ── Local Hosting serve options ──
    previewToken: z.string().min(16).max(64).regex(/^[A-Za-z0-9_-]+$/, 'previewToken must be url-safe').optional(),
    minifyHtml: z.boolean().optional(),
    // A demo copy (remote targets only): the live features work in the browser, nothing is sent.
    demo: z.boolean().optional(),
    // ── git fields ──
    repoUrl: z.string().min(1).max(2048).optional(),
    branch: z.string().min(1).max(255).optional(),
    token: z.string().min(1).max(1024).optional(), // HTTPS personal-access token (http(s) repoUrl)
  })
  // FTP/FTPS/SFTP need a host + user.
  .refine((b) => (b.protocol !== 'ftp' && b.protocol !== 'ftps' && b.protocol !== 'sftp') || (!!b.host && !!b.user), {
    message: 'host and user are required for an FTP/FTPS/SFTP target',
    path: ['host'],
  })
  // …and a credential (password or key).
  .refine((b) => (b.protocol !== 'ftp' && b.protocol !== 'ftps' && b.protocol !== 'sftp') || b.password !== undefined || b.privateKey !== undefined, {
    message: 'a password or a private key is required',
    path: ['password'],
  })
  // A demo copy leaves the platform's endpoints out, and Local Hosting is served by the platform.
  .refine((b) => !b.demo || b.protocol !== 'local', {
    message: 'a demo copy is only available for a remote target (FTP, FTPS, SFTP or git)',
    path: ['demo'],
  })
  // A private key is only meaningful for SFTP or git (over SSH).
  .refine((b) => b.privateKey === undefined || b.protocol === 'sftp' || b.protocol === 'git', {
    message: 'a private key requires the SFTP or git protocol',
    path: ['privateKey'],
  })
  // git needs a repoUrl + branch, plus a token (http(s) remote) OR a private key (ssh remote).
  .refine(
    (b) => {
      if (b.protocol !== 'git') return true;
      if (!b.repoUrl || !b.branch) return false;
      return isSshRepoUrl(b.repoUrl) ? !!b.privateKey : !!b.token;
    },
    { message: 'a git target needs a branch and either a token (https remote) or a private key (ssh remote)', path: ['repoUrl'] },
  );

// Edit body for PUT /deploy-targets/:id. Every field optional — an OMITTED credential keeps the existing
// encrypted secret (never re-typed). `protocol` is intentionally absent: a target's protocol is immutable
// (to change it, delete + create). `clearPreviewToken` removes a local target's unlisted-link gate (a bare
// `previewToken` omission means "keep", so a dedicated flag is needed to express "remove"). The route does
// protocol-aware validation + merge; the final object is re-validated by DeployTargetSchema.parse.
const UpdateDeployTargetBody = z.object({
  name: z.string().min(1).max(120).optional(),
  host: z.string().min(1).max(255).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  user: z.string().min(1).max(255).optional(),
  password: z.string().min(1).max(1024).optional(),
  privateKey: z.string().min(1).max(16384).optional(),
  passphrase: z.string().min(1).max(1024).optional(),
  remoteDir: z.string().min(1).max(1024).optional(),
  hostFingerprint: z.string().min(1).max(1024).optional(),
  ftpsMode: z.enum(['explicit', 'implicit']).optional(),
  certFingerprint: z.string().min(1).max(200).optional(),
  /** Removes the pinned certificate (an omitted `certFingerprint` means "keep", so "unpin" needs its
   *  own flag — same idiom as `clearPreviewToken`). */
  clearCertFingerprint: z.boolean().optional(),
  previewToken: z.string().min(16).max(64).regex(/^[A-Za-z0-9_-]+$/, 'previewToken must be url-safe').optional(),
  clearPreviewToken: z.boolean().optional(),
  minifyHtml: z.boolean().optional(),
  demo: z.boolean().optional(),
  /** Confirms switching a target that already serves a site to a demo copy (see the PUT route). */
  demoAck: z.boolean().optional(),
  useRsync: z.boolean().optional(),
  rsyncDelete: z.boolean().optional(),
  rsyncRootDeleteAck: z.boolean().optional(),
  repoUrl: z.string().min(1).max(2048).optional(),
  branch: z.string().min(1).max(255).optional(),
  token: z.string().min(1).max(1024).optional(),
})
  // `clearPreviewToken` removes the token; a `previewToken` value sets it — sending both is contradictory.
  .refine((b) => !(b.clearPreviewToken && b.previewToken !== undefined), {
    message: 'send either previewToken or clearPreviewToken, not both',
    path: ['clearPreviewToken'],
  });

/**
 * Body for the connection test. Every field is optional because the test has to work in BOTH places
 * an operator needs it: on a target being typed for the first time (nothing saved yet, so everything
 * arrives here), and on one being edited (where credential fields are deliberately blank because a
 * stored secret is never shown back — `id` then supplies whatever was omitted). Testing only saved
 * targets would leave the first-time case, which is exactly when configuration goes wrong, untestable.
 */
const TestDeployTargetBody = z.object({
  /** A saved target to inherit from. Anything sent alongside it OVERRIDES the stored value. */
  id: z.string().min(1).max(128).optional(),
  protocol: z.enum(['ftp', 'ftps', 'sftp', 'git']).optional(),
  host: z.string().min(1).max(255).optional(),
  port: z.number().int().min(1).max(65535).optional(),
  user: z.string().min(1).max(255).optional(),
  password: z.string().min(1).max(1024).optional(),
  privateKey: z.string().min(1).max(16384).optional(),
  passphrase: z.string().min(1).max(1024).optional(),
  remoteDir: z.string().min(1).max(1024).optional(),
  hostFingerprint: z.string().min(1).max(1024).optional(),
  ftpsMode: z.enum(['explicit', 'implicit']).optional(),
  certFingerprint: z.string().min(1).max(200).optional(),
  useRsync: z.boolean().optional(),
  // git
  repoUrl: z.string().min(1).max(2048).optional(),
  branch: z.string().min(1).max(255).optional(),
  token: z.string().min(1).max(1024).optional(),
});

/** The secret blob stored (encrypted) for a target — FTP/SFTP credentials, or a git token. */
interface TargetCreds {
  password?: string;
  privateKey?: string;
  passphrase?: string;
  token?: string;
}

/** Encrypt the credential blob (password and/or private key + passphrase) as the target's secret. */
function encodeCreds(creds: TargetCreds, key: Buffer): EncryptedSecret {
  return encryptSecret(JSON.stringify(creds), key);
}

/** Decrypt a target's secret → credentials. Back-compat: a legacy secret holding a bare plaintext
 *  password (not JSON) is treated as `{ password }`. */
function decodeCreds(secret: EncryptedSecret, key: Buffer): TargetCreds {
  const raw = decryptSecret(secret, key);
  try {
    const obj: unknown = JSON.parse(raw);
    // Only a credential object (carrying a password or private key) is treated as the blob; any other
    // JSON (or a legacy plaintext password that isn't JSON) falls through to `{ password: raw }`.
    if (obj && typeof obj === 'object' && !Array.isArray(obj) && ('password' in obj || 'privateKey' in obj || 'token' in obj)) {
      return obj as TargetCreds;
    }
  } catch {
    /* legacy: the secret was the plaintext password itself */
  }
  return { password: raw };
}

/** Build the transient DeployConfig for a saved REMOTE target (decrypting its credentials at use).
 *  Only called for a non-`local` target — the schema guarantees host/user/secret are present there. */
function targetToConfig(target: DeployTarget, key: Buffer): DeployConfig {
  const creds = decodeCreds(target.secret!, key);
  return {
    protocol: target.protocol as DeployConfig['protocol'],
    host: target.host!,
    port: target.port,
    user: target.user!,
    ...(creds.password ? { password: creds.password } : {}),
    ...(creds.privateKey ? { privateKey: creds.privateKey } : {}),
    ...(creds.passphrase ? { passphrase: creds.passphrase } : {}),
    remoteDir: target.remoteDir ?? '/',
    hostFingerprint: target.hostFingerprint,
    // FTPS negotiation + pinning. Carried for the same reason as the rsync flags below: a setting the
    // form saves and the deploy never reads is a setting that silently does nothing.
    ...(target.ftpsMode ? { ftpsMode: target.ftpsMode } : {}),
    ...(target.certFingerprint ? { certFingerprint: target.certFingerprint } : {}),
    // ★ These MUST be carried. buildRsyncArgs reads `rsyncDelete` off the config, so omitting it here
    // would leave the toggle saved, displayed, and completely inert — the deploy would keep pruning.
    ...(target.useRsync ? { useRsync: true } : {}),
    ...(target.rsyncDelete === undefined ? {} : { rsyncDelete: target.rsyncDelete }),
  };
}

/** Build the transient GitDeployConfig for a saved `git` target (decrypting its token at use).
 *  Only called for a `git` target — the schema guarantees repoUrl/branch/secret are present. */
function targetToGitConfig(target: DeployTarget, key: Buffer): GitDeployConfig {
  const { token } = decodeCreds(target.secret!, key);
  // A corrupted/legacy secret without a token would otherwise push with empty creds → a confusing 401.
  if (!token) throw new Error('git deploy target has no stored token — re-save it with a new token');
  return { repoUrl: target.repoUrl!, branch: target.branch!, token };
}

/** Build the transient GitSshDeployConfig for a saved SSH `git` target (decrypting its key at use).
 *  `hostFingerprint` carries the optional pinned `known_hosts` host-key line for a git-SSH target. */
function targetToGitSshConfig(target: DeployTarget, key: Buffer): GitSshDeployConfig {
  const { privateKey, passphrase } = decodeCreds(target.secret!, key);
  if (!privateKey) throw new Error('git deploy target has no stored private key — re-save it with a new key');
  return {
    repoUrl: target.repoUrl!,
    branch: target.branch!,
    privateKey,
    ...(passphrase ? { passphrase } : {}),
    ...(target.hostFingerprint ? { hostKey: target.hostFingerprint } : {}),
  };
}

/** The host to SSRF-check for a target: the repo host for `git` (http(s) or ssh), the server host else. */
function deployHostOf(target: DeployTarget): string {
  return target.protocol === 'git' ? gitRepoHost(target.repoUrl!) : target.host!;
}

/** The endpoint a failure message may name: the target's own host and the port actually dialled.
 *  Both are values the caller supplied and can already see, so naming them discloses nothing. */
function deployEndpointOf(target: DeployTarget): DeployEndpoint {
  const host = deployHostOf(target);
  if (target.protocol === 'git') return { protocol: 'git', host, port: target.port ?? (isSshRepoUrl(target.repoUrl!) ? 22 : 443) };
  if (target.protocol === 'sftp') return { protocol: 'sftp', host, port: target.port ?? 22 };
  return {
    protocol: target.protocol,
    host,
    port: target.port ?? defaultFtpPort(target.protocol === 'ftps' ? 'ftps' : 'ftp', target.ftpsMode),
  };
}

type ProjectReq = FastifyRequest<{ Params: { projectId: string } }>;

export interface DeployTargetDeps {
  resolveProject: (
    req: ProjectReq,
    access: ApiKeyCapability | 'session-only',
  ) => Promise<{ ctx: ProjectContext; project: { id: string; slug: string } }>;
  contentRepo: ContentRepository;
  encryptionKey: Buffer;
  /** Per-project deploy lock, shared with the ad-hoc deploy route. */
  activeDeploys: Set<string>;
  assertDeployHostAllowed: (host: string) => void;
  isWriter: (ctx: ProjectContext) => boolean;
  /** Build the site fresh into a temp dir at deploy time, returning its path (caller removes it) and
   *  the build's manifest. `minify` mirrors the target's `minifyHtml` serve option (all target types), and `demo`
   *  its demo-copy flag (remote targets): the build then carries no endpoint or receiver at all. */
  buildForDeploy: (
    ctx: ProjectContext,
    projectId: string,
    opts?: { minify?: boolean; protocol?: string; demo?: boolean },
  ) => Promise<{ dir: string; release: ReleaseManifest }>;
  /**
   * A deploy SUCCEEDED, so its build is now the live site. ★ Saves that build's shop price lists —
   * what checkout charges, which used to be written only by a Local Hosting publish: a shop deployed
   * only by FTP/SFTP/git had no price list at all, or charged the ones from its last publish.
   *
   * A project has ONE live price list, so the most recently deployed build sets it. A project that is
   * BOTH locally hosted and deployed elsewhere stays consistent when every target is deployed together
   * (deploy_project's default); deploying only one of them leaves the other copy showing prices that
   * checkout no longer charges until it is deployed too.
   */
  onDeployed: (projectId: string, release: ReleaseManifest) => Promise<void>;
  /** Delete the LOCALLY-SERVED build for a slug. Called when a `local` target is removed — see the
   *  DELETE route. Remote protocols never write here (they build into a throwaway temp dir). */
  removeLocalSite: (slug: string) => Promise<void>;
  /**
   * Build the site into the locally-served directory. Called when Local Hosting is ADDED, because the
   * build is retained only while such a target exists — without this, switching it on would serve a
   * 404 until the next publish.
   */
  ensureLocalSite: (ctx: ProjectContext, project: { id: string; slug: string }) => Promise<void>;
  /** Whether a publish is building into that same directory right now. The DELETE route refuses
   *  rather than racing its `rm -rf` against a live `buildToDir`. */
  isPublishing: (projectId: string) => boolean;
  rl: (max: number) => { rateLimit: { max: number; timeWindow: string } };
}

/** Public view of a target — never the encrypted secret. */
function sanitize(t: DeployTarget): Record<string, unknown> {
  return Object.fromEntries(Object.entries(t).filter(([k]) => k !== 'secret'));
}

/** How often an otherwise-idle deploy stream emits a comment frame. Well inside the 60s reverse-proxy
 *  idle timeout that reaps a silent connection (nginx's `proxy_read_timeout` default). */
export const SSE_KEEPALIVE_MS = 15_000;

/**
 * Keeps an SSE stream from being reaped while the work behind it is legitimately silent.
 *
 * ★ WHY THIS EXISTS. A deploy has phases that produce no events for a long time — a slow SSH
 * handshake, reading the remote manifest, creating a deep remote directory tree. A reverse proxy
 * reaps an idle connection (nginx `proxy_read_timeout` defaults to 60s), and when it does the SERVER
 * DOES NOT NOTICE: the deploy runs to completion, the manifest is written, the files land — and the
 * browser sits on the last frame it ever saw. That is exactly the reported symptom ("never finishes,
 * no success message") on a target where a single round trip costs ~1s.
 *
 * A comment frame is two bytes, every SSE parser ignores it, and it makes the stream un-reapable.
 * `lastWriteAt` is read (not tracked here) so real traffic counts as activity and a busy stream sends
 * no filler at all.
 */
export function startSseKeepAlive(
  write: (frame: string) => void,
  lastWriteAt: () => number,
  intervalMs: number = SSE_KEEPALIVE_MS,
): { stop: () => void } {
  const timer = setInterval(() => {
    if (Date.now() - lastWriteAt() < intervalMs) return; // real traffic already refreshed it
    write(':\n\n');
  }, intervalMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}

/**
 * Whether two versions of a target receive the SAME site: the same destination, and the same build options that
 * change what is shipped (a demo copy, minified HTML). While they do, when the target was last deployed still says
 * what its destination holds; once either changes, it no longer does, and the editor shows changes to deploy.
 */
export function sameDeployedSite(a: DeployTarget, b: DeployTarget): boolean {
  return (
    a.protocol === b.protocol &&
    a.repoUrl === b.repoUrl &&
    a.branch === b.branch &&
    a.host === b.host &&
    a.port === b.port &&
    a.user === b.user &&
    (a.remoteDir ?? '/') === (b.remoteDir ?? '/') &&
    !!a.demo === !!b.demo &&
    !!a.minifyHtml === !!b.minifyHtml
  );
}

/**
 * Stamps a target as freshly deployed. Read-modify-write of the record STORED NOW, so the encrypted `secret` and
 * every other field are carried through untouched — this runs on the success path of a deploy, and losing a
 * credential here would break the next one. ★ It re-reads rather than writing back `target` (the copy the deploy
 * started from): an edit saved while the deploy ran (a demo copy switched on or off, say) would otherwise be
 * silently undone. When that edit changed which site the target gets, this deploy did not ship it, so nothing is
 * stamped and the editor keeps showing changes to deploy. A target deleted meanwhile is left deleted.
 *
 * ★ `builtAt` is when the deployed build read the content (`release.publishedAt`), not when the upload ended: a page
 * saved in between was not shipped, and would otherwise never be reported as waiting.
 */
export async function recordDeployed(
  contentRepo: DeployTargetDeps['contentRepo'],
  ctx: Parameters<DeployTargetDeps['contentRepo']['put']>[0],
  target: DeployTarget,
  builtAt: string,
): Promise<void> {
  let stored: DeployTarget | undefined;
  try {
    stored = (await contentRepo.get(ctx, 'deploy_target', target.id)) as DeployTarget | undefined;
  } catch {
    return;
  }
  if (!stored || !sameDeployedSite(stored, target)) return;
  await contentRepo.put(ctx, 'deploy_target', target.id, { ...stored, lastDeployedAt: builtAt });
}

/**
 * Runs a deploy and STREAMS its progress as Server-Sent Events on the (hijacked) response:
 *   `event: progress` { phase, index, total, file } … then `event: done` { deployed } OR
 *   `event: error` { message }. The caller must have run all preflight checks (auth/lock/release)
 *   BEFORE calling this — once hijacked, only SSE frames are written.
 */
async function streamDeploy(
  reply: { hijack: () => void; raw: import('node:http').ServerResponse },
  run: (onProgress: (e: unknown) => void) => Promise<unknown>,
  endpoint: DeployEndpoint,
  log: { error: (obj: unknown, msg: string) => void },
  onSuccess?: () => Promise<void>,
): Promise<void> {
  reply.hijack();
  const raw = reply.raw;
  raw.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no', // disable proxy buffering so frames flush immediately
  });
  let lastWriteAt = Date.now();
  const send = (event: string, data: unknown): void => {
    lastWriteAt = Date.now();
    raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };
  const keepAlive = startSseKeepAlive((frame) => raw.write(frame), () => lastWriteAt);
  try {
    const result = await run((e) => send('progress', e));
    // Stamp BEFORE the done frame: the editor refreshes its status when the modal closes, and a
    // stamp written after that read would leave the button stale until the next reload.
    if (onSuccess) {
      try {
        await onSuccess();
      } catch (err) {
        // A bookkeeping failure must not turn a SUCCESSFUL deploy into a reported failure — the files
        // are on the server either way. Worst case the button stays dirty, which is where it was.
        log.error({ ...endpoint, errMsg: err instanceof Error ? err.message : String(err) }, 'recording the deploy failed');
      }
    }
    send('done', { deployed: result });
  } catch (err) {
    // ★ The failure is DESCRIBED, not flattened. This used to send one constant sentence for every
    // cause — a wrong password, a banned IP, a full disk and an unreachable host were indistinguishable
    // — while the real reason went only to the server log, where an operator of a hosted instance
    // cannot read it. What is disclosed is the caller's OWN host/port and the remote server's own reply
    // line; no platform internals, and no credential (basic-ftp redacts PASS at source, and the
    // describer only ever carries the error's message).
    const failure = describeDeployError(err, endpoint);
    log.error({ ...endpoint, kind: failure.kind, errMsg: err instanceof Error ? err.message : String(err) }, 'streaming deploy failed');
    send('error', { message: failure.message, failure });
  } finally {
    keepAlive.stop();
    raw.end();
  }
}

/**
 * Registers the saved-deploy-target routes (create/list/delete + deploy-by-id).
 * Credentials are encrypted at rest and never returned to clients.
 */
/** How deploying one remote target went (see {@link deployRemoteTarget}). */
export type RemoteDeployOutcome =
  | { ok: true; deployed: unknown; release: ReleaseManifest }
  /** 409: the build failed for a reason the author can fix (a route clash, a bad data URL). 502: the upload failed. */
  | { ok: false; status: 409 | 502; error: string; failure?: ReturnType<typeof describeDeployError> };

/**
 * Builds the site fresh and uploads it to one REMOTE target (FTP/FTPS/SFTP, rsync or git), then does the
 * bookkeeping a deploy leaves behind: the deployed price lists and the target's `lastDeployedAt`. The temp build is
 * removed before this returns. The caller holds the project's deploy lock and has refused a `local` target.
 *
 * Shared by the deploy route and the scheduler, so a scheduled deploy leaves the project exactly as a deploy
 * from the editor or an agent does. A host refused by the deploy allow-list throws (a domain error, not an outcome).
 */
export async function deployRemoteTarget(
  deps: Pick<DeployTargetDeps, 'buildForDeploy' | 'onDeployed' | 'contentRepo' | 'encryptionKey' | 'assertDeployHostAllowed'>,
  ctx: ProjectContext,
  projectId: string,
  target: DeployTarget,
  log: { error: (obj: object, msg: string) => void },
): Promise<RemoteDeployOutcome> {
  const { contentRepo, encryptionKey } = deps;
  deps.assertDeployHostAllowed(deployHostOf(target));
  // Build the site FRESH (build-at-deploy-time — no prior publish needed); a build failure
  // (bad route graph / json_data URL) is author-correctable → 409.
  let built: { dir: string; release: ReleaseManifest };
  try {
    built = await deps.buildForDeploy(ctx, projectId, { minify: !!target.minifyHtml, protocol: target.protocol, demo: !!target.demo });
  } catch (err) {
    if (err instanceof PublishError || err instanceof JsonDataError) return { ok: false, status: 409, error: err.message };
    throw err;
  }
  const { dir } = built;
  try {
    const result =
      target.protocol === 'git'
        ? isSshRepoUrl(target.repoUrl!)
          ? await deployGitSsh(dir, targetToGitSshConfig(target, encryptionKey))
          : await deployGit(dir, targetToGitConfig(target, encryptionKey))
        : target.useRsync
          ? await deployRsync(dir, targetToConfig(target, encryptionKey))
          : await deploySite(dir, targetToConfig(target, encryptionKey));
    // Same bookkeeping as the streaming route — an agent deploying through this path must leave
    // the project in the same state a UI deploy does.
    // Bookkeeping after the files are up: a failure here must not report the upload as failed.
    // A demo copy takes no orders, so it never sets what checkout charges.
    if (!target.demo) {
      await deps.onDeployed(projectId, built.release).catch((err: unknown) => {
        log.error({ errMsg: err instanceof Error ? err.message : String(err) }, 'saving the deployed price lists failed');
      });
    }
    await recordDeployed(contentRepo, ctx, target, built.release.publishedAt).catch((err: unknown) => {
      log.error({ errMsg: err instanceof Error ? err.message : String(err) }, 'recording the deploy failed');
    });
    // The manifest goes back as a publish's does: for a shop it names the price lists checkout
    // now charges and every buy button that won't work.
    return { ok: true, deployed: result, release: built.release };
  } catch (err) {
    // Same reasoning as the streaming route: report the cause, not a placeholder for it.
    const failure = describeDeployError(err, deployEndpointOf(target));
    log.error({ ...deployEndpointOf(target), kind: failure.kind, errMsg: err instanceof Error ? err.message : String(err) }, 'saved-target deploy failed');
    return { ok: false, status: 502, error: failure.message, failure };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function registerDeployTargetRoutes(app: FastifyInstance, deps: DeployTargetDeps): void {
  const { resolveProject, contentRepo, encryptionKey, activeDeploys, assertDeployHostAllowed, isWriter, removeLocalSite, ensureLocalSite, isPublishing, rl } = deps;

  app.post<{ Params: { projectId: string } }>(
    '/projects/:projectId/deploy-targets',
    { config: rl(20) },
    async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'deploy');
      if (!isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = CreateDeployTargetBody.parse(req.body);
      // At most one Local Hosting target per project — it is THE local-serving config (findLocalTarget
      // picks one), so a second would silently shadow the first's serve options.
      if (body.protocol === 'local') {
        const existing = (await contentRepo.list(ctx, 'deploy_target')) as DeployTarget[];
        if (existing.some((t) => t.protocol === 'local')) {
          return reply.code(409).send({ error: 'a Local Hosting target already exists for this project' });
        }
      }
      // SSRF-check the destination host: the server host for FTP/SFTP, the repo host for git. (A local
      // target has no host to check.)
      if (body.protocol === 'ftp' || body.protocol === 'ftps' || body.protocol === 'sftp') {
        assertDeployHostAllowed(body.host!);
      } else if (body.protocol === 'git') {
        let repoHost: string;
        try {
          repoHost = gitRepoHost(body.repoUrl!);
        } catch {
          return reply.code(400).send({ error: 'repoUrl must be a valid http(s) or ssh URL' });
        }
        assertDeployHostAllowed(repoHost);
      }
      const id = newId();
      // A `local` (Local Hosting) target has no host/credentials — only serve options; a remote
      // target carries the encrypted credentials + the validated host.
      const target = DeployTargetSchema.parse(
        body.protocol === 'local'
          ? {
              id,
              name: body.name,
              protocol: 'local',
              ...(body.previewToken ? { previewToken: body.previewToken } : {}),
              ...(body.minifyHtml ? { minifyHtml: true } : {}),
            }
          : body.protocol === 'git'
            ? {
                id,
                name: body.name,
                protocol: 'git',
                repoUrl: body.repoUrl,
                branch: body.branch,
                ...(body.minifyHtml ? { minifyHtml: true } : {}),
                ...(body.demo ? { demo: true } : {}),
                // SSH remote → encrypt the private key (+ passphrase) and keep the optional pinned host
                // key; HTTPS remote → encrypt the token.
                ...(isSshRepoUrl(body.repoUrl!) && body.hostFingerprint ? { hostFingerprint: body.hostFingerprint } : {}),
                secret: isSshRepoUrl(body.repoUrl!)
                  ? encodeCreds(
                      { privateKey: body.privateKey, ...(body.passphrase ? { passphrase: body.passphrase } : {}) },
                      encryptionKey,
                    )
                  : encodeCreds({ token: body.token }, encryptionKey),
              }
            : {
              id,
              name: body.name,
              protocol: body.protocol,
              host: body.host,
              ...(body.port ? { port: body.port } : {}),
              user: body.user,
              remoteDir: body.remoteDir ?? '/',
              ...(body.minifyHtml ? { minifyHtml: true } : {}),
              ...(body.demo ? { demo: true } : {}),
              ...(body.useRsync ? { useRsync: true } : {}),
              // `false` must SURVIVE — it is the whole point of the toggle, so it cannot be spread
              // conditionally the way a default-off flag can.
              ...(body.rsyncDelete === undefined ? {} : { rsyncDelete: body.rsyncDelete }),
              ...(body.rsyncRootDeleteAck ? { rsyncRootDeleteAck: true } : {}),
              ...(body.hostFingerprint ? { hostFingerprint: body.hostFingerprint } : {}),
              ...(body.protocol === 'ftps' && body.ftpsMode ? { ftpsMode: body.ftpsMode } : {}),
              ...(body.protocol === 'ftps' && body.certFingerprint ? { certFingerprint: body.certFingerprint } : {}),
              secret: encodeCreds(
                {
                  ...(body.password ? { password: body.password } : {}),
                  ...(body.privateKey ? { privateKey: body.privateKey } : {}),
                  ...(body.passphrase ? { passphrase: body.passphrase } : {}),
                },
                encryptionKey,
              ),
            },
      );
      const saved = (await contentRepo.put(ctx, 'deploy_target', id, target)) as DeployTarget;
      // ★ ADDING LOCAL HOSTING SERVES THE SITE WITHOUT A REPUBLISH — a property worth keeping.
      //
      // The build is retained only while a local target exists, so a project that published without
      // one has no bytes on disk; turning local hosting on would otherwise 404 until someone thought
      // to publish again, with nothing saying so. Rebuilding here restores the old behaviour on the
      // new retention rule. Best-effort: a failure leaves the target created and the site unbuilt,
      // which the next publish fixes — refusing to add the target would be the worse trade.
      if (saved.protocol === 'local') {
        await ensureLocalSite(ctx, project).catch((err: unknown) => {
          req.log.warn({ err, project: project.id }, 'could not build the site when Local Hosting was added');
        });
      }
      return reply.code(201).send({ target: sanitize(saved) });
    },
  );

  // Edit an existing target IN PLACE. The protocol is immutable; credentials are preserved unless a new
  // value is supplied (so passwords/keys/tokens are never re-typed to change an unrelated field). Mirrors
  // the secret-preserve PUT idiom in project-smtp-routes.ts.
  app.put<{ Params: { projectId: string; id: string } }>(
    '/projects/:projectId/deploy-targets/:id',
    { config: rl(20) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'deploy');
      if (!isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      // 404 for free if the target is missing (NotFoundError → global handler).
      const existing = (await contentRepo.get(ctx, 'deploy_target', req.params.id)) as DeployTarget;
      const body = UpdateDeployTargetBody.parse(req.body);
      const protocol = existing.protocol; // immutable — never read from the body
      const name = body.name ?? existing.name;
      // Keep-or-set: an OMITTED minifyHtml keeps the current value; an explicit true/false overrides it.
      // Stored only when truthy (below), so a stored target is ever present-true or absent — never false.
      const minifyHtml = body.minifyHtml ?? existing.minifyHtml;
      // Same keep-or-set for a demo copy. Local Hosting cannot be one (the schema refuses), so it is never carried there.
      const demo = body.demo ?? existing.demo;
      if (protocol === 'local' && body.demo) {
        return reply.code(400).send({ error: 'a demo copy is only available for a remote target (FTP, FTPS, SFTP or git)' });
      }
      // ★ A target that already serves a site is a LIVE site: its next deploy as a demo copy replaces working forms,
      // orders and bookings with ones that send nothing. Asked for explicitly, like rsync's root prune, by every
      // caller (the editor, the API, an agent). Switching a demo copy back to live needs nothing.
      if (demo && !existing.demo && existing.lastDeployedAt && body.demoAck !== true) {
        return reply.code(400).send({
          error:
            'this target already serves a site: its next deploy would replace the working forms, orders and bookings with a demo ' +
            'that sends nothing — send demoAck: true to confirm',
        });
      }

      let target: unknown;
      if (protocol === 'local') {
        // A local target carries no credentials or repository — reject any such field.
        if (
          body.host || body.user || body.password || body.privateKey || body.passphrase ||
          body.repoUrl || body.branch || body.token || body.remoteDir || body.hostFingerprint
        ) {
          return reply.code(400).send({ error: 'a Local Hosting target has no host, credentials or repository' });
        }
        const previewToken = body.clearPreviewToken ? undefined : (body.previewToken ?? existing.previewToken);
        target = {
          id: existing.id,
          name,
          protocol: 'local',
          ...(previewToken ? { previewToken } : {}),
          ...(minifyHtml ? { minifyHtml: true } : {}),
        };
      } else if (protocol === 'git') {
        const repoUrl = body.repoUrl ?? existing.repoUrl!;
        let repoHost: string;
        try {
          repoHost = gitRepoHost(repoUrl);
        } catch {
          return reply.code(400).send({ error: 'repoUrl must be a valid http(s) or ssh URL' });
        }
        assertDeployHostAllowed(repoHost);
        const branch = body.branch ?? existing.branch;
        // Overlay only the provided credential fields onto the existing decrypted blob.
        const creds = decodeCreds(existing.secret!, encryptionKey);
        const merged: TargetCreds = {
          ...creds,
          ...(body.token !== undefined ? { token: body.token } : {}),
          ...(body.privateKey !== undefined ? { privateKey: body.privateKey } : {}),
          ...(body.passphrase !== undefined ? { passphrase: body.passphrase } : {}),
        };
        // Scheme ↔ credential match: an https↔ssh repoUrl flip must carry the matching credential, and
        // the wrong-kind credential is dropped so the stored blob stays clean.
        if (isSshRepoUrl(repoUrl)) {
          if (!merged.privateKey) return reply.code(400).send({ error: 'an SSH git remote requires a private key' });
          delete merged.token;
        } else {
          if (!merged.token) return reply.code(400).send({ error: 'an HTTPS git remote requires an access token' });
          delete merged.privateKey;
          delete merged.passphrase;
        }
        const hostFingerprint = body.hostFingerprint ?? existing.hostFingerprint;
        target = {
          id: existing.id,
          name,
          protocol: 'git',
          repoUrl,
          branch,
          ...(minifyHtml ? { minifyHtml: true } : {}),
          ...(demo ? { demo: true } : {}),
          ...(isSshRepoUrl(repoUrl) && hostFingerprint ? { hostFingerprint } : {}),
          secret: encodeCreds(merged, encryptionKey),
        };
      } else {
        // ftp / ftps / sftp
        const host = body.host ?? existing.host!;
        assertDeployHostAllowed(host);
        const creds = decodeCreds(existing.secret!, encryptionKey);
        const merged: TargetCreds = {
          ...creds,
          ...(body.password !== undefined ? { password: body.password } : {}),
          ...(body.privateKey !== undefined ? { privateKey: body.privateKey } : {}),
          ...(body.passphrase !== undefined ? { passphrase: body.passphrase } : {}),
        };
        if (!merged.password && !merged.privateKey) {
          return reply.code(400).send({ error: 'a password or a private key is required' });
        }
        if (merged.privateKey && protocol !== 'sftp') {
          return reply.code(400).send({ error: 'a private key requires the SFTP protocol' });
        }
        const port = body.port ?? existing.port;
        const remoteDir = body.remoteDir ?? existing.remoteDir ?? '/';
        const hostFingerprint = body.hostFingerprint ?? existing.hostFingerprint;
        const useRsync = body.useRsync ?? existing.useRsync; // explicit false (toggled off) survives — `??` only fills null/undefined
        target = {
          id: existing.id,
          name,
          protocol,
          host,
          ...(port ? { port } : {}),
          user: body.user ?? existing.user,
          remoteDir,
          ...(minifyHtml ? { minifyHtml: true } : {}),
          ...(demo ? { demo: true } : {}),
          ...(useRsync ? { useRsync: true } : {}),
          ...((body.rsyncDelete ?? existing.rsyncDelete) === undefined ? {} : { rsyncDelete: body.rsyncDelete ?? existing.rsyncDelete }),
          ...((body.rsyncRootDeleteAck ?? existing.rsyncRootDeleteAck) ? { rsyncRootDeleteAck: true } : {}),
          ...(hostFingerprint ? { hostFingerprint } : {}),
          ...(protocol === 'ftps' && (body.ftpsMode ?? existing.ftpsMode) ? { ftpsMode: body.ftpsMode ?? existing.ftpsMode } : {}),
          // Re-pinning is just sending a new fingerprint; UNpinning needs the explicit flag, because a
          // blank field means "keep" everywhere else in this form and must not silently drop the pin.
          ...(protocol === 'ftps' && !body.clearCertFingerprint && (body.certFingerprint ?? existing.certFingerprint)
            ? { certFingerprint: body.certFingerprint ?? existing.certFingerprint }
            : {}),
          secret: encodeCreds(merged, encryptionKey),
        };
      }
      const parsed = DeployTargetSchema.parse(target);
      // When the target was last deployed survives an edit that leaves it receiving the same site (a rename, a new
      // password): dropping it made a renamed target read as never deployed, which would let the demo check above be
      // skipped. An edit that changes the destination or what is shipped drops it, so the editor shows changes to
      // deploy until the target has the site it is now set up for.
      const next = existing.lastDeployedAt && sameDeployedSite(existing, parsed) ? { ...parsed, lastDeployedAt: existing.lastDeployedAt } : parsed;
      const saved = (await contentRepo.put(ctx, 'deploy_target', existing.id, next)) as DeployTarget;
      // Which site a target's deploys show changed: worth a line naming who did it.
      if (!!saved.demo !== !!existing.demo) {
        req.log.info({ userId: ctx.userId, project: ctx.projectId, target: existing.id, demo: !!saved.demo }, saved.demo ? 'deploy target switched to a demo copy' : 'deploy target switched back to live');
      }
      return reply.send({ target: sanitize(saved) });
    },
  );

  app.get<{ Params: { projectId: string } }>(
    '/projects/:projectId/deploy-targets',
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'deploy');
      // Targets expose infrastructure metadata (host/user) — writers only.
      if (!isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const items = (await contentRepo.list(ctx, 'deploy_target')) as DeployTarget[];
      return reply.send({ items: items.map(sanitize) });
    },
  );

  app.delete<{ Params: { projectId: string; id: string } }>(
    '/projects/:projectId/deploy-targets/:id',
    async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'deploy');
      if (!isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      // Read the target BEFORE removing it — its protocol decides whether there are served files to
      // clean up. This lookup is best-effort: `remove` below is what owns the response, and it throws
      // (→ 404) for a target that isn't there, so an unknown id never reaches the cleanup call.
      let target: DeployTarget | undefined;
      try {
        target = (await contentRepo.get(ctx, 'deploy_target', req.params.id)) as DeployTarget;
      } catch {
        /* already gone — nothing to remove, and nothing to clean up */
      }
      // Refuse while that same directory is being written. The cleanup below is an `rm -rf` of the
      // publish store's project dir, and `POST /publish` builds straight into it — racing the two
      // produces a half-written site rather than a clean removal. Checked BEFORE the record is
      // deleted so a refusal leaves everything as it was.
      if (target?.protocol === 'local' && (isPublishing(project.id) || activeDeploys.has(project.id))) {
        return reply.code(409).send({ error: 'a build is in progress for this project — try again once it finishes' });
      }
      await contentRepo.remove(ctx, 'deploy_target', req.params.id);
      // A LOCAL target is what makes `<slug>` served at all: drop it and the site is instantly
      // unreachable. The built artifact under the publish store used to stay on disk anyway — an
      // orphan nothing served, nothing reaped, and nothing would ever refresh. Worse, re-adding a
      // local target months later would put that STALE build straight back online, before any
      // republish. Removing the target therefore removes what it was serving.
      //
      // Only `local`: every remote protocol (ftp/ftps/sftp/git) builds into a throwaway temp dir and
      // uploads from there, so it owns nothing here — and files already delivered to someone else's
      // server are theirs, not ours to delete.
      //
      // ★ AND only when no other target remains. That directory is not solely the local-hosting
      // artifact: it also holds `release.json` (what `GET /publish` reports as the last release, and
      // what `dirty` is measured against) and is the source of the "download site .zip" archive. A
      // project that deploys over FTP *and* previewed locally would otherwise lose its release
      // history and its archive download the moment local hosting was switched off — while the
      // remote deployment it still has stayed live. With another target present the build stays as
      // that record; with none, nothing references it and it goes.
      if (target?.protocol === 'local') {
        const remaining = (await contentRepo.list(ctx, 'deploy_target')) as DeployTarget[];
        if (remaining.length === 0) await removeLocalSite(project.slug);
      }
      return reply.code(204).send();
    },
  );

  /**
   * Tests a deploy target's connection WITHOUT deploying: connect, secure, sign in, reach the remote
   * directory, write and remove one small file — reported step by step.
   *
   * ★ Why this is a route of its own rather than a dry-run of the deploy. A deploy first BUILDS the
   * site, which on a large project is minutes of work before the first packet is sent to the target;
   * an operator checking a password should not pay for that, and a build failure would mask the
   * connection answer they came for. It also has to be callable for a target that has not been SAVED
   * yet — see TestDeployTargetBody.
   *
   * Never 502s for a connection problem: a refused login is a successful test with a negative result.
   * Reserved for writers (it dials an arbitrary host with stored credentials) and rate-limited like
   * the SMTP test, which is the same shape of privilege.
   */
  app.post<{ Params: { projectId: string } }>(
    '/projects/:projectId/deploy-targets/test',
    { config: rl(10) }, // a real outbound connection per call
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'deploy');
      if (!isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = TestDeployTargetBody.parse(req.body ?? {});

      // An `id` supplies the stored values (including the credentials, which are never re-typed);
      // anything sent alongside overrides it, so the form can test what is ON SCREEN rather than what
      // was last saved — otherwise "Test" would keep passing against the old host after an edit.
      let stored: DeployTarget | undefined;
      if (body.id) stored = (await contentRepo.get(ctx, 'deploy_target', body.id)) as DeployTarget;
      const creds = stored?.secret ? decodeCreds(stored.secret, encryptionKey) : {};

      const protocol = body.protocol ?? stored?.protocol;

      // ── git ──
      // A different shape entirely (a repository + a branch, not a host + a directory), so it gets its
      // own tester rather than being bent into DeployConfig. Same result contract, so the UI is one panel.
      if (protocol === 'git') {
        const repoUrl = body.repoUrl ?? stored?.repoUrl;
        const branch = body.branch ?? stored?.branch;
        if (!repoUrl || !branch) return reply.code(400).send({ error: 'a repository URL and a branch are required to test a git target' });
        let repoHost: string;
        try {
          repoHost = gitRepoHost(repoUrl);
        } catch {
          return reply.code(400).send({ error: 'repoUrl must be a valid http(s) or ssh URL' });
        }
        assertDeployHostAllowed(repoHost);
        // The credential has to MATCH the remote's transport: an https remote takes a token, an ssh
        // remote a key. Sending the wrong one produces a confusing auth failure at the remote instead
        // of an answerable message here.
        const ssh = isSshRepoUrl(repoUrl);
        const token = body.token ?? creds.token;
        const privateKey = body.privateKey ?? creds.privateKey;
        if (ssh && !privateKey) return reply.code(400).send({ error: 'an SSH git remote needs a private key' });
        if (!ssh && !token) return reply.code(400).send({ error: 'an HTTPS git remote needs an access token' });
        const result = await testGitTarget({
          repoUrl,
          branch,
          ...(ssh ? { privateKey: privateKey! } : { token: token! }),
          ...(ssh && (body.passphrase ?? creds.passphrase) ? { passphrase: (body.passphrase ?? creds.passphrase)! } : {}),
          ...(ssh && (body.hostFingerprint ?? stored?.hostFingerprint) ? { hostKey: (body.hostFingerprint ?? stored?.hostFingerprint)! } : {}),
        });
        app.log.info({ host: repoHost, protocol: 'git', ok: result.ok, kind: result.failure?.kind }, 'deploy target connection test');
        return reply.send(result);
      }

      if (protocol !== 'ftp' && protocol !== 'ftps' && protocol !== 'sftp') {
        return reply.code(400).send({
          error:
            protocol === 'local'
              ? 'a Local Hosting target serves from this platform — there is no connection to test'
              : 'this target type has no connection to test',
        });
      }
      const host = body.host ?? stored?.host;
      const user = body.user ?? stored?.user;
      if (!host || !user) return reply.code(400).send({ error: 'host and user are required to test a connection' });
      assertDeployHostAllowed(host);

      // Assembled and re-validated through the SAME schema the deploy path uses, so a configuration
      // the test accepts is one the deploy will accept too — a test that validated more loosely than
      // the thing it predicts would be worse than no test.
      const cfg = DeployConfigSchema.parse({
        protocol,
        host,
        user,
        remoteDir: body.remoteDir ?? stored?.remoteDir ?? '/',
        ...(body.port ?? stored?.port ? { port: body.port ?? stored?.port } : {}),
        ...(body.password ?? creds.password ? { password: body.password ?? creds.password } : {}),
        ...(body.privateKey ?? creds.privateKey ? { privateKey: body.privateKey ?? creds.privateKey } : {}),
        ...(body.passphrase ?? creds.passphrase ? { passphrase: body.passphrase ?? creds.passphrase } : {}),
        ...(body.hostFingerprint ?? stored?.hostFingerprint ? { hostFingerprint: body.hostFingerprint ?? stored?.hostFingerprint } : {}),
        ...(protocol === 'ftps' && (body.ftpsMode ?? stored?.ftpsMode) ? { ftpsMode: body.ftpsMode ?? stored?.ftpsMode } : {}),
        ...(protocol === 'ftps' && (body.certFingerprint ?? stored?.certFingerprint)
          ? { certFingerprint: body.certFingerprint ?? stored?.certFingerprint }
          : {}),
        // ★ PRUNING IS FORCED OFF FOR A TEST, and this is the one place the test config deliberately
        // diverges from the deploy config.
        //
        // The schema refuses rsync + pruning + a ROOT remoteDir without an explicit acknowledgement,
        // because that combination deletes every remote file the build does not contain. Parsing the
        // test config with the user's `rsyncDelete` inherited that refusal — so the DEFAULT shape of a
        // new rsync target (remoteDir "/", pruning on, ack not yet ticked) could not be tested at all,
        // and the error it produced talked about deleting files, which is precisely the thing a test
        // does not do. A guard against a destructive deploy has no business blocking a read-only probe.
        //
        // `false` here is not a convenient lie to satisfy the validator: the rsync step really does run
        // with no `--delete`, an empty source, and `--dry-run`. What it costs is that a test can no
        // longer prove the target will SAVE — root + prune still needs its acknowledgement, which the
        // form asks for at the point the choice is made and the save re-validates.
        ...(body.useRsync ?? stored?.useRsync ? { useRsync: true, rsyncDelete: false } : {}),
      });

      const result = await testDeployTarget(cfg);
      app.log.info({ host, protocol, ok: result.ok, kind: result.failure?.kind }, 'deploy target connection test');
      return reply.send(result);
    },
  );

  // Deploy the published site using a saved target (decrypt password at use).
  app.post<{ Params: { projectId: string; id: string } }>(
    '/projects/:projectId/deploy-targets/:id/deploy',
    { config: rl(20) },
    async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'deploy');
      if (!isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      // Claim the per-project deploy slot before any async I/O to close the race.
      if (activeDeploys.has(project.id)) {
        return reply.code(409).send({ error: 'a deploy is already in progress for this project' });
      }
      activeDeploys.add(project.id);
      try {
        // Domain errors (404 missing target / 403 host not allowed) propagate to the
        // global handler — not the deploy 502 below.
        const target = (await contentRepo.get(ctx, 'deploy_target', req.params.id)) as DeployTarget;
        if (target.protocol === 'local') {
          return reply.code(400).send({ error: 'a Local Hosting target is published via the Publish action, not deployed here' });
        }
        // ★ The answer is SENT only after the temp build is removed (deployRemoteTarget removes it before it
        // returns). Sending first left the lock held for as long as that removal took, so a deploy started the
        // moment this one answered — an agent deploying to its next target — was refused as "already in progress".
        const outcome = await deployRemoteTarget(deps, ctx, project.id, target, app.log);
        // Released before the answer goes out (the outer `finally` would run only after it).
        activeDeploys.delete(project.id);
        if (outcome.ok) return reply.send({ deployed: outcome.deployed, release: outcome.release });
        return reply.code(outcome.status).send(outcome.failure ? { error: outcome.error, failure: outcome.failure } : { error: outcome.error });
      } finally {
        activeDeploys.delete(project.id);
      }
    },
  );

  // Streaming variant: same preflight as above, but streams live per-file progress as SSE so the
  // editor's Deploy modal can show a determinate progress bar + errors.
  app.post<{ Params: { projectId: string; id: string } }>(
    '/projects/:projectId/deploy-targets/:id/deploy/stream',
    { config: rl(20) },
    async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'deploy');
      if (!isWriter(ctx)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      if (activeDeploys.has(project.id)) {
        return reply.code(409).send({ error: 'a deploy is already in progress for this project' });
      }
      activeDeploys.add(project.id);
      try {
        // Preflight (these can still send a normal JSON error — we have not hijacked yet).
        const target = (await contentRepo.get(ctx, 'deploy_target', req.params.id)) as DeployTarget;
        if (target.protocol === 'local') {
          return reply.code(400).send({ error: 'a Local Hosting target is published via the Publish action, not deployed here' });
        }
        assertDeployHostAllowed(deployHostOf(target));
        // Build the site FRESH before hijacking, so a build error is a normal JSON 409 (not an SSE frame).
        let built: { dir: string; release: ReleaseManifest };
        try {
          built = await deps.buildForDeploy(ctx, project.id, { minify: !!target.minifyHtml, protocol: target.protocol, demo: !!target.demo });
        } catch (err) {
          if (err instanceof PublishError || err instanceof JsonDataError) {
            return reply.code(409).send({ error: err.message });
          }
          throw err;
        }
        const { dir } = built;
        // Stream the transport: a git push (over SSH or HTTPS), or an FTP/SFTP upload. Each forwards its
        // progress events.
        const run =
          target.protocol === 'git'
            ? isSshRepoUrl(target.repoUrl!)
              ? (onProgress: (e: unknown) => void) => deployGitSsh(dir, targetToGitSshConfig(target, encryptionKey), (p) => onProgress(p))
              : (onProgress: (e: unknown) => void) => deployGit(dir, targetToGitConfig(target, encryptionKey), (p) => onProgress(p))
            : target.useRsync
              ? (onProgress: (e: unknown) => void) => deployRsync(dir, targetToConfig(target, encryptionKey), (p) => onProgress(p))
              : (onProgress: (e: unknown) => void) => deploySite(dir, targetToConfig(target, encryptionKey), undefined, (p) => onProgress(p));
        try {
          // All checks passed → hijack + stream to completion (lock held until the stream ends).
          await streamDeploy(
            reply,
            run,
            deployEndpointOf(target),
            app.log,
            // Only on success — a failed upload must not mark the target current, nor change what
            // checkout charges.
            async () => {
              // Each on its own: a failed price-list save must not leave the target marked undeployed. A demo copy
              // takes no orders, so it never sets what checkout charges.
              if (!target.demo) {
                await deps.onDeployed(project.id, built.release).catch((err: unknown) => {
                  app.log.error({ errMsg: err instanceof Error ? err.message : String(err) }, 'saving the deployed price lists failed');
                });
              }
              await recordDeployed(contentRepo, ctx, target, built.release.publishedAt);
            },
          );
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      } finally {
        activeDeploys.delete(project.id);
      }
    },
  );
}
