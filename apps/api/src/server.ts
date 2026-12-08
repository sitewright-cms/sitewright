import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { createApp, initMemoryBudget, siteBuildReserveBytes } from './http/app.js';
import { seedInstance } from './seed.js';
import { migrateDatasetSlugsToUnderscore } from './migrate-content.js';
import { migrateMediaToFlatShortId } from './media/migrate-media.js';
import { MediaStorage } from './media/storage.js';
import { users } from './db/schema.js';
import { RenderPool } from './render/render-pool.js';
import { detectMemoryLimit, sharedMemoryBudget } from './runtime/memory-budget.js';
import { processSizing } from './runtime/process-sizing.js';
import { configureImagePipeline, imagePipelineLimitsFor } from '@sitewright/image-pipeline';
import { createDb, runMigrations } from './db/client.js';
import { backupBeforeMigrations, snapshotDatabase } from './db/backup.js';
import { checkUpgradePath, stampDataMigrationVersion } from './db/upgrade-guard.js';
import { buildUpgradeBlockedApp } from './http/upgrade-blocked.js';
import { InstanceSettingsRepository } from './repo/instance-settings.js';
import { runShutdown } from './shutdown.js';
import { createReleaseChecker } from './version/checker.js';
import { resolveRuntimeConfig } from './config.js';

import { WorkerBuildRunner } from './publish/worker-runner.js';
import { ThreadBuildRunner } from './publish/thread-runner.js';
import { InProcessBuildRunner } from './publish/runner.js';
import { sweepOrphanedTempDirs } from './publish/deploy-tmp.js';
import { AnthropicProvider } from './ai/provider.js';
import { AnthropicAgentProvider } from './ai/anthropic-agent.js';
import { OpenAiAgentProvider } from './ai/openai-agent.js';

// The editor SPA ships next to the compiled server (dist/server.js -> ../editor), so the path is DERIVED
// rather than configured — the same pattern the drizzle migrations, imagemap assets and worker entrypoints
// already use. EDITOR_DIST stays as an optional override for a non-standard layout; when neither resolves
// to a real directory the API simply runs without the SPA (an API-only deployment).
const DEFAULT_EDITOR_DIST = fileURLToPath(new URL('../editor', import.meta.url));

const RELEASE_REPO = 'sitewright-cms/sitewright';

// ONE place reads the environment: resolveRuntimeConfig validates + derives everything (see config.ts).
// The common case needs almost no env — SW_DATA_DIR (where data lives) and SW_PUBLIC_URL (where the
// instance is reached) drive the rest. A malformed SW_PUBLIC_URL / SW_ENCRYPTION_KEY throws here → the
// server fails fast at boot rather than misbehaving later.
const cfg = resolveRuntimeConfig(process.env);

// Surface the resolved trust-proxy mode at boot so an operator can confirm the rate-limit key (req.ip)
// reflects the real client rather than the proxy.
process.stdout.write(
  `[sitewright/api] TRUST_PROXY=${process.env.TRUST_PROXY ?? '(unset)'} → ${
    cfg.trustProxy === true
      ? 'trusting all proxies'
      : cfg.trustProxy === false
        ? 'no proxy trusted (direct socket IP)'
        : `trusting [${cfg.trustProxy.join(', ')}]`
  }\n`,
);
// TRUST_PROXY=true (or a CIDR/comma list) when running behind a reverse proxy, so per-IP rate limits key
// on the real client IP instead of collapsing every client onto the proxy's IP.
if (cfg.isProduction && cfg.trustProxy === false) {
  process.stderr.write(
    '[sitewright/api] WARNING: TRUST_PROXY is not set; behind a proxy, per-IP rate limits key on the proxy IP\n',
  );
}
// Secure cookies are ON automatically for an https SW_PUBLIC_URL. If a production instance is served over
// plain HTTP (no https public URL, COOKIE_SECURE not forced), session cookies lack the Secure flag — warn.
if (cfg.isProduction && !cfg.secureCookies) {
  process.stderr.write(
    '[sitewright/api] WARNING: session cookies are NOT Secure — set SW_PUBLIC_URL to your https URL ' +
      '(or COOKIE_SECURE=true) when serving behind TLS\n',
  );
}
// ★ SELF-CAPTURE: a Host inside `<label>.<SW_SITES_DOMAIN>` is rewritten BEFORE routing into the site
// namespace, so if the app's own public host sits there, EVERY request to it — the admin panel included —
// is served as a (probably nonexistent) client site. Setting `SW_PUBLIC_URL=https://cms.agency.com` with
// `SW_SITES_DOMAIN=agency.com` is enough to do it. The admin settings form refuses this shape for the
// additional-hostname list, but the env pair is read before any of that exists, so warn loudly here
// rather than let the instance come up unreachable with nothing explaining why.
if (cfg.publicUrl && cfg.sitesDomain) {
  const appHost = new URL(cfg.publicUrl).hostname.toLowerCase();
  const sitesDomain = cfg.sitesDomain.replace(/^\.+|\.+$/g, '').toLowerCase();
  if (sitesDomain && appHost.endsWith(`.${sitesDomain}`)) {
    process.stderr.write(
      `[sitewright/api] WARNING: SW_PUBLIC_URL host "${appHost}" is inside SW_SITES_DOMAIN ".${sitesDomain}" — ` +
        'requests to it are routed as a hosted client site, so the editor and API will NOT be reachable there. ' +
        'Move the app to a host outside the sites domain (or point SW_SITES_DOMAIN at a dedicated subdomain).\n',
    );
  }
}
// In development the forced default-password change is OFF (admin@sitewright.example / 123456 just works);
// say so loudly so a dev instance is never left internet-reachable on the default credentials.
if (!cfg.isProduction) {
  process.stderr.write(
    `[sitewright/api] NOTE: NODE_ENV=${cfg.nodeEnv} (not production) — the forced default-password ` +
      'change is DISABLED; do not expose this instance publicly on the default credentials.\n',
  );
}

// Opt-in isolated build worker (multi-tenant SaaS / once builds run untrusted
// code). Default: builds on worker threads (below). Requires the docker CLI +
// DOCKER_HOST, and the API image available as the worker image.
const containerBuildRunner =
  process.env.SW_BUILD_WORKER === 'true'
    ? new WorkerBuildRunner({
        image: process.env.SW_BUILD_WORKER_IMAGE ?? 'sitewright-api',
        memory: process.env.SW_BUILD_WORKER_MEMORY,
        cpus: process.env.SW_BUILD_WORKER_CPUS,
      })
    : undefined;

// Online AI (agency-funded). Enabled only when a single global agency API key is
// set; the platform meters all usage against it and enforces monthly per-org /
// per-user token quotas so no one client drains the budget.
const aiProvider = process.env.SW_AI_API_KEY
  ? new AnthropicProvider(process.env.SW_AI_API_KEY, process.env.SW_AI_MODEL)
  : undefined;
// Validate an operator-set OpenAI-compatible base URL early — a typo (missing scheme) should fail at
// boot with a clear message, not at the first assistant request.
if (process.env.SW_AI_BASE_URL) {
  let u: URL | null;
  try {
    u = new URL(process.env.SW_AI_BASE_URL);
  } catch {
    u = null;
  }
  if (!u || (u.protocol !== 'https:' && u.protocol !== 'http:')) {
    throw new Error(`SW_AI_BASE_URL="${process.env.SW_AI_BASE_URL}" is not a valid http(s) URL`);
  }
}
// The on-page AI assistant's streaming, tool-using provider. Universal by design:
// `SW_AI_PROVIDER=openai` targets any OpenAI-compatible endpoint (SW_AI_BASE_URL), else
// native Anthropic. Shares SW_AI_API_KEY / SW_AI_MODEL with the one-shot provider above.
const agentProvider = process.env.SW_AI_API_KEY
  ? process.env.SW_AI_PROVIDER === 'openai'
    ? new OpenAiAgentProvider(process.env.SW_AI_API_KEY, process.env.SW_AI_MODEL, process.env.SW_AI_BASE_URL)
    : new AnthropicAgentProvider(process.env.SW_AI_API_KEY, process.env.SW_AI_MODEL)
  : undefined;
// Parse a positive-integer token cap. A set-but-invalid value (0, negative,
// non-numeric) yields `undefined` — which means UNLIMITED — so warn loudly:
// an operator who sets "0" to block AI spend must not silently get no cap.
const aiNumber = (v: string | undefined, name: string): number | undefined => {
  if (!v) return undefined;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) {
    process.stderr.write(
      `[sitewright/api] WARNING: ${name}="${v}" is not a positive integer; AI quota is UNLIMITED\n`,
    );
    return undefined;
  }
  return n;
};
const aiQuota = {
  orgMonthlyTokens: aiNumber(process.env.SW_AI_ORG_MONTHLY_TOKENS, 'SW_AI_ORG_MONTHLY_TOKENS'),
  userMonthlyTokens: aiNumber(process.env.SW_AI_USER_MONTHLY_TOKENS, 'SW_AI_USER_MONTHLY_TOKENS'),
  projectMonthlyTokens: aiNumber(process.env.SW_AI_PROJECT_MONTHLY_TOKENS, 'SW_AI_PROJECT_MONTHLY_TOKENS'),
};

// Isolated template render pool: warm child-process workers inside this container, each
// with a hard V8 heap ceiling. Tunable for k8s resource limits.
/**
 * `> 0` used to be the validity test, which meant `SW_RENDER_WORKERS=0` was treated as invalid and
 * silently became the default 2 — the exact opposite of what an operator shrinking an instance
 * asked for. Zero is a legitimate answer now that workers spawn on demand.
 */
const renderEnvInt = (v: string | undefined, fallback: number, allowZero = false): number => {
  if (v === undefined || v.trim() === '') return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return n > 0 || (allowZero && n === 0) ? n : fallback;
};

const { limitBytes: detectedMemoryLimit, derivedFromHost } = await detectMemoryLimit();
// The byte ledger every heavy path admits against. Must run before the first request.
await initMemoryBudget();
const sizing = processSizing(detectedMemoryLimit);
// Whole-site builds at once (SW_SITE_BUILDS overrides the size derived from the memory limit).
const siteBuildSlots = Math.max(1, Math.min(64, Math.floor(renderEnvInt(process.env.SW_SITE_BUILDS, sizing.siteBuilds))));
// Whole-site builds run on WORKER THREADS, off the main thread every request waits for (see
// thread-runner.ts).
// A build a thread cannot take — none free, no memory for a new one, a thread that cannot start or dies —
// is built on the main thread as before.
// On by default from 2 GiB (processSizing.buildThreads); SW_BUILD_THREADS=0 / 1 forces it off / on.
const threadsSetting = process.env.SW_BUILD_THREADS?.trim().toLowerCase();
const threadsOn = threadsSetting === '0' || threadsSetting === 'false' ? false : threadsSetting === '1' || threadsSetting === 'true' ? true : sizing.buildThreads;
// One thread fewer than the memory tier's build slots (at least one), and with threads on, ONLY that many
// builds at once: the main thread no longer builds beside them. MEASURED on a 1.5 GiB, 6-CPU container:
// a thread per slot was OOM-killed; one thread plus a main-thread build saturated the CPU quota under the
// heaviest load and was OOM-killed too; one warm thread, building one at a time, was faster than two
// interleaved on the main thread.
const buildThreads = threadsOn && !containerBuildRunner ? Math.max(1, siteBuildSlots - 1) : 0;
const siteBuilds = buildThreads > 0 && !process.env.SW_SITE_BUILDS?.trim() ? buildThreads : siteBuildSlots;
const buildRunner =
  containerBuildRunner ??
  (buildThreads > 0
    ? new ThreadBuildRunner({
        size: buildThreads,
        // The main heap's ceiling, SPLIT between the threads: each thread's heap is extra memory, and
        // ceilings that each reach the main heap's would sum past the container. A build that outgrows its
        // share is re-run on the main thread, whose ceiling is larger (with one thread there is no split,
        // and such a build fails as a build instead — see thread-runner.ts).
        heapMb: Math.max(256, Math.floor(sizing.mainHeapMb / buildThreads)),
        retryOutOfHeap: Math.max(256, Math.floor(sizing.mainHeapMb / buildThreads)) < sizing.mainHeapMb,
        fallback: new InProcessBuildRunner(),
        // A NEW thread only while the ledger has room for two builds' bookings; a warm one is always reused.
        mayStartThread: async () => (await sharedMemoryBudget.snapshot()).availableBytes >= 2 * siteBuildReserveBytes(detectedMemoryLimit),
        onFallback: (reason, err) => {
          // Expected, not news: the audit's extra build, and builds deferred to the main thread under pressure.
          if (reason === 'every build thread is busy' || reason === 'memory is tight') return;
          process.stderr.write(
            `[sitewright/api] building on the main thread — ${reason}${err instanceof Error ? `: ${err.message}` : ''}\n`,
          );
        },
      })
    : undefined);
// Say which memory ceiling everything below was sized from, and whether it was actually ENFORCED.
// `derivedFromHost` means no cgroup limit was set, so the figure is a conservative guess from host
// RAM — an operator seeing an unexpected pool size or heap ceiling needs to know which it was.
process.stdout.write(
  `[sitewright/api] memory ceiling ${Math.round(detectedMemoryLimit / 1024 / 1024)}MB` +
    `${derivedFromHost ? ' (no container limit set — derived from host RAM)' : ' (container limit)'}` +
    ` → render workers max ${sizing.poolSize} × ${sizing.workerHeapMb}MB, warm ${sizing.poolMinSize}` +
    ` · site builds ${siteBuilds} at once${buildThreads > 0 ? ' on worker threads' : ''}` +
    // The main heap ceiling is part of the SAME division of the cgroup; printing it next to the pool
    // is what makes an over-subscribed container visible at boot instead of at the OOM kill. Only
    // reported when a real limit is ENFORCED: with none, the entrypoint sets no --max-old-space-size
    // and V8 keeps its own default, so naming a figure here would describe a ceiling nothing applied.
    `${derivedFromHost ? '' : ` · main heap ${sizing.mainHeapMb}MB`}\n`,
);
// libvips keeps a 50MB operation cache by default and never gave it back; size it to the
// container instead. The on-disk thumbnail cache already covers the real access pattern. Its threads
// per operation are bounded too (one per HOST core otherwise); SW_IMAGE_THREADS overrides that.
const imageLimits = imagePipelineLimitsFor(detectedMemoryLimit);
configureImagePipeline({
  ...imageLimits,
  threads: Math.max(1, Math.min(64, Math.floor(renderEnvInt(process.env.SW_IMAGE_THREADS, imageLimits.threads ?? 1)))),
});
const renderPool = new RenderPool({
  // The CEILING must never be 0. `size` is what the lazy-spawn check compares against, so 0 means
  // `slots.length < 0` is never true: no worker is ever created, and a queued job has no timer
  // attached (timers are set in assign()), so every render would hang forever instead of failing.
  // Zero is only meaningful for the WARM FLOOR below, which is the knob an operator shrinking an
  // instance actually wants.
  size: Math.max(1, renderEnvInt(process.env.SW_RENDER_WORKERS, sizing.poolSize)),
  minSize: renderEnvInt(process.env.SW_RENDER_MIN_WORKERS, sizing.poolMinSize, true),
  memoryLimitMb: renderEnvInt(process.env.SW_RENDER_MEMORY_MB, sizing.workerHeapMb),
  renderTimeoutMs: renderEnvInt(process.env.SW_RENDER_TIMEOUT_MS, 5000),
  maxRendersPerWorker: renderEnvInt(process.env.SW_RENDER_MAX_RENDERS, 500),
  idleMs: renderEnvInt(process.env.SW_RENDER_IDLE_MS, 60_000, true),
});

// Ensure the data directory + its sub-roots exist before opening the DB (the DB file lives directly in
// the data dir). All roots are derived from SW_DATA_DIR — mount a single volume there to persist.
// eslint-disable-next-line security/detect-non-literal-fs-filename -- trusted startup env path
await mkdir(cfg.dataDir, { recursive: true });
const { db, client } = await createDb(cfg.databaseUrl);
// Admin ops settings boot needs: the snapshot RETENTION (prune keep) + the LOG LEVEL. Best-effort — on a
// brand-new DB the instance_settings table doesn't exist yet, so fall back to the config/built-in defaults.
const bootSettings = new InstanceSettingsRepository(db, cfg.encryptionKey);
let backupKeep: number | undefined;
let logLevel = cfg.logLevel;
try {
  backupKeep = await bootSettings.getBackupRetention();
  logLevel = await bootSettings.getLogLevel(cfg.logLevel);
} catch {
  /* fresh DB / no settings row — defaults apply */
}
// Safety net before a schema change: snapshot the DB (WAL-safe, DB-only) IFF migrations are pending, so a
// bad migration can be rolled back. Best-effort — a snapshot failure is logged but must not block boot
// (the migrations themselves are forward-only + data-preserving; the snapshot is defense-in-depth).
try {
  await backupBeforeMigrations({
    client,
    databaseUrl: cfg.databaseUrl,
    dataDir: cfg.dataDir,
    now: new Date(),
    keep: backupKeep,
    log: (m) => process.stderr.write(`[sitewright/backup] ${m}\n`),
  });
} catch (err) {
  process.stderr.write(
    `[sitewright/backup] WARNING: pre-migration DB snapshot failed — ${err instanceof Error ? err.message : String(err)}\n` +
      '[sitewright/backup] proceeding with migrations WITHOUT a fresh snapshot.\n',
  );
}
await runMigrations(db);
// eslint-disable-next-line security/detect-non-literal-fs-filename -- trusted startup env path
await mkdir(cfg.mediaRoot, { recursive: true });
// eslint-disable-next-line security/detect-non-literal-fs-filename -- trusted startup env path
await mkdir(cfg.publishRoot, { recursive: true });
// eslint-disable-next-line security/detect-non-literal-fs-filename -- trusted startup env path
await mkdir(cfg.previewRoot, { recursive: true });
// eslint-disable-next-line security/detect-non-literal-fs-filename -- trusted startup env path
await mkdir(cfg.sourceRefRoot, { recursive: true });

// Upgrade-path guard: refuse to boot (leaving data untouched) if this instance is OLDER than the oldest
// data migration this build still ships — i.e. a required one-time migration was removed in a newer
// build and jumping straight here would silently skip it. No-op while all data migrations are present
// (MIN_UPGRADE_FROM=0). When blocked we DON'T exit — we serve a maintenance page (console + browser)
// on the same port so the operator sees exactly what to do, and we never run the destructive migrations.
const upgradeGuard = await checkUpgradePath(db);
if (upgradeGuard.blocked) {
  process.stderr.write(`[sitewright/upgrade] BLOCKED — refusing to boot: ${upgradeGuard.message}\n`);
  const blockedApp = buildUpgradeBlockedApp(upgradeGuard.message, cfg.version);
  await blockedApp.listen({ host: '0.0.0.0', port: cfg.port });
  process.stdout.write(`[sitewright/api] UPGRADE BLOCKED — serving the maintenance page on :${cfg.port}\n`);
  // Serve the error indefinitely; never fall through to the real app / migrations / listen below.
  await new Promise<never>(() => {});
}

const app = await createApp({
  db,
  // Storage introspection (DB + backups sizes, purge action) needs the data dir + DB URL.
  dataDir: cfg.dataDir,
  databaseUrl: cfg.databaseUrl,
  // Initial log verbosity (admin `logLevel` setting, else LOG_LEVEL env, else 'info'); live-updated on save.
  logLevel,
  // The raw LOG_LEVEL env — the fallback when an admin CLEARS the logLevel setting live (reverts there).
  envLogLevel: cfg.logLevel,
  cookieSecret: cfg.cookieSecret,
  // Secure cookies + `__Host-` prefix are ON automatically for an https SW_PUBLIC_URL (or an explicit
  // COOKIE_SECURE=true); OFF over plain HTTP so the HTTP DinD preview keeps working. (HSTS is a SEPARATE
  // admin opt-in — the `hsts` instance setting, default off — not derived from this.)
  secureCookies: cfg.secureCookies,
  mediaRoot: cfg.mediaRoot,
  publishRoot: cfg.publishRoot,
  previewRoot: cfg.previewRoot,
  sourceRefRoot: cfg.sourceRefRoot,
  trustProxy: cfg.trustProxy,
  encryptionKey: cfg.encryptionKey,
  // WebAuthn RP: derived from SW_PUBLIC_URL when set (else the request host); SW_WEBAUTHN_* override.
  webauthnRpId: cfg.webauthnRpId,
  webauthnOrigin: cfg.webauthnOrigin,
  deployAllowedHosts: cfg.deployAllowedHosts,
  smtpAllowedHosts: cfg.smtpAllowedHosts,
  // Force the seeded default-password admin to change it in production (NODE_ENV defaults to production).
  // A local dev run (NODE_ENV=development/test) skips the gate so admin@sitewright.example / 123456 works.
  forcePasswordChange: cfg.isProduction,
  // Brute-force protection is a per-IP FAILED-login throttle (admin setting `authMaxFailures`, default
  // 10), not an env var. Flood protection for all routes is the global 200/min limiter.
  renderPool,
  // Public base URL baked into exported forms (so static sites post submissions
  // back to this platform). Validated in config.ts; trailing slash normalized.
  publicUrl: cfg.publicUrl,
  // Who fields a vulnerability report about THIS instance (`/.well-known/security.txt`).
  securityContacts: cfg.securityContacts,
  // Subdomain routing for locally-hosted sites: `<slug>.<SW_SITES_DOMAIN>` serves that site at root
  // (needs wildcard DNS `*.<domain>` → this host). Unset → off; the `/sites/<slug>/` path form always works.
  sitesDomain: cfg.sitesDomain,
  // The built-in statistics' country database (`SW_GEOIP_DB`); unset → the bundled DB-IP Lite file.
  geoipDb: cfg.geoipDb,
  buildRunner,
  siteBuildConcurrency: siteBuilds,
  aiProvider,
  agentProvider,
  aiQuota,
  version: cfg.version,
  // Pull-based release check (disable for air-gapped installs).
  latestVersion: cfg.disableUpdateCheck ? undefined : createReleaseChecker({ repo: RELEASE_REPO }),
  releaseUrl: `https://github.com/${RELEASE_REPO}/releases/latest`,
  logger: cfg.isProduction,
  // Only enable SPA serving if the dist actually exists (avoids a startup crash
  // for API-only deployments that don't bake in the editor).
  editorDist: ((dir: string) =>
    // eslint-disable-next-line security/detect-non-literal-fs-filename -- trusted startup path
    (existsSync(dir) ? dir : undefined))(process.env.EDITOR_DIST ?? DEFAULT_EDITOR_DIST),
});

// First-boot bootstrap: seed the super-admin + the example project (the SiteWright website) when the
// instance is empty. Registration is invite-only, so this is the only path to the first admin. The identity
// defaults to the well-known admin@sitewright.example / 123456 (SW_ADMIN_EMAIL/SW_ADMIN_PASSWORD
// override; the seed warns when the default password is in use). The seed is a convenience, NOT a
// correctness invariant — a transient failure (DB blip, etc.) must not crash the container into a
// restart loop, so swallow-and-warn rather than letting the reject propagate.
try {
  await seedInstance({
    db,
    adminEmail: cfg.seedAdminEmail,
    adminPassword: cfg.seedAdminPassword,
    // Generate the demo's local imagery into the same media root the app serves from.
    mediaRoot: cfg.mediaRoot,
    // Self-host the demo's Google heading font into the same font cache the app serves from.
    // Bootstrap notices are operational diagnostics. Emit on stderr so log pipelines
    // treat them as diagnostics (not indexed app output).
    log: (m) => process.stderr.write(`${m}\n`),
  });
} catch (err) {
  process.stderr.write(
    `[sitewright/seed] WARNING: bootstrap seed failed — ${err instanceof Error ? err.message : String(err)}\n` +
      '[sitewright/seed] the server will still start; re-deploy to retry the seed.\n',
  );
}

// Idempotent boot DATA migrations (each detects legacy data by shape + no-ops once done). We track
// which SUCCEEDED so we stamp only the highest CONTIGUOUS generation actually applied — a failed
// migration must NOT be recorded as done, else a future build that removed it would sail through the
// upgrade guard on a false stamp instead of blocking. Each is best-effort (a failure warns + continues:
// the dual-support paths keep legacy data working, and the next boot retries).
let datasetOk = false;
let mediaOk = false;

// gen 1 — legacy HYPHENATED dataset slugs (locale twins like `services-de`, multi-word user slugs) →
// underscore identifiers so their `dataset.<slug>` loops resolve.
try {
  await migrateDatasetSlugsToUnderscore(db, (m) => process.stderr.write(`[sitewright/migrate] ${m}\n`));
  datasetOk = true;
} catch (err) {
  process.stderr.write(`[sitewright/migrate] WARNING: dataset-slug migration failed — ${err instanceof Error ? err.message : String(err)}\n`);
}

// gen 2 — convert EXISTING media assets to the flat short-id scheme, rewriting every reference across
// live content + revision history and moving on-disk binaries. Snapshots the DB before its first rewrite.
try {
  await migrateMediaToFlatShortId(db, new MediaStorage(cfg.mediaRoot), {
    snapshot: async () => {
      await snapshotDatabase({
        client,
        databaseUrl: cfg.databaseUrl,
        dataDir: cfg.dataDir,
        now: new Date(),
        keep: backupKeep, // honour the operator's configured retention (the shared backups/ dir is pruned)
        log: (m) => process.stderr.write(`[sitewright/backup] ${m}\n`),
      });
    },
    log: (m) => process.stderr.write(`[sitewright/migrate] ${m}\n`),
  });
  mediaOk = true;
} catch (err) {
  process.stderr.write(`[sitewright/migrate] WARNING: media-flat migration failed — ${err instanceof Error ? err.message : String(err)}\n`);
}

// Clear the temp directories a previous run left behind: deploy payloads (a plaintext SMTP password), deploy
// SSH private keys, built sites, uploads. Every job removes its own in a `finally`, but a `finally` does not
// run through a SIGKILL. Boot is the safe moment: this process has no job in flight yet.
// Best-effort by construction — the sweep never throws.
try {
  const { removed } = await sweepOrphanedTempDirs({ log: (m) => process.stderr.write(`[sitewright/tmp] ${m}\n`) });
  if (removed > 0) process.stderr.write(`[sitewright/tmp] swept ${removed} orphaned temp director${removed === 1 ? 'y' : 'ies'}\n`);
} catch (err) {
  process.stderr.write(`[sitewright/tmp] WARNING: temp sweep failed — ${err instanceof Error ? err.message : String(err)}\n`);
}

// Stamp the highest CONTIGUOUS generation that succeeded this boot (SQLite PRAGMA user_version, monotonic
// — it never lowers an already-higher stamp). gen 1 failing pins the stamp there regardless of gen 2, so
// a since-removed migration can never be falsely recorded as applied. The upgrade guard reads it on future
// boots. Best-effort — a stamp failure must not block boot (a future upgrade just sees a lower generation).
const reachedGeneration = datasetOk ? (mediaOk ? 2 : 1) : 0;
try {
  await stampDataMigrationVersion(db, reachedGeneration);
} catch (err) {
  process.stderr.write(`[sitewright/migrate] WARNING: could not stamp data-migration version — ${err instanceof Error ? err.message : String(err)}\n`);
}

// Refuse to boot into a permanently-locked state: registration is CLOSED by default (self-signup is an
// in-app admin opt-in), so NO users means nobody can ever sign in. The first-boot seed creates the
// admin, so an empty users table means that seed failed — fail fast rather than serve an unusable
// instance. (Checked against the DB, so a normal restart with an existing admin proceeds cleanly.)
const anyUser = await db.select({ id: users.id }).from(users).limit(1);
if (anyUser.length === 0) {
  throw new Error(
    'The instance has no users — nobody could sign in. The first-boot admin seed must have failed ' +
      '(check the "[sitewright/seed]" entries on stderr); fix the cause and re-deploy.',
  );
}

await app.listen({ host: '0.0.0.0', port: cfg.port });
process.stdout.write(`[sitewright/api] listening on :${cfg.port}\n`);

// Retry form notifications that did not go out. THE ONLY PLACE AN INTERVAL IS STARTED: createApp is
// constructed by roughly two hundred test files, and a timer in each of them would be a flakiness
// generator — so the app exposes a single pass and the schedule lives here.
//
// A minute is the resolution the backoff needs (its shortest step is one minute); anything finer
// just wakes the process up to find nothing due. `unref` so a pending timer never holds the process
// open during shutdown, and every pass is wrapped: a retry failure must never take the server down.
const MAIL_RETRY_INTERVAL_MS = 60_000;
// ★ A pass must never overlap itself. Each attempt is bounded only by the transport's own timeouts,
// so against a slow-but-alive SMTP server a pass can run far longer than the interval — and two
// passes walking the same backlog is how one lead gets emailed twice. A plain flag is the right
// tool: this process is the only scheduler (single-container by design, like the login throttle and
// the render pool), so there is nothing to coordinate with beyond itself.
let mailRetryRunning = false;
const mailRetryTimer = setInterval(() => {
  if (mailRetryRunning) return; // still working through the last one
  mailRetryRunning = true;
  void app
    .runDueFormDeliveries()
    .catch((err: unknown) => {
      process.stderr.write(
        `[sitewright/api] WARNING: form notification retry pass failed — ${err instanceof Error ? err.message : String(err)}\n`,
      );
    })
    .finally(() => {
      mailRetryRunning = false;
    });
}, MAIL_RETRY_INTERVAL_MS);
mailRetryTimer.unref();

// Graceful shutdown for k8s: on SIGTERM/SIGINT drain Fastify (which terminates the render workers via its
// onClose hooks), close the DB, then exit — with a force-exit failsafe if close() hangs (so the container
// never waits for the orchestrator's SIGKILL). 10s < the usual 30s termination grace.
const SHUTDOWN_TIMEOUT_MS = 10_000;
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => {
    clearInterval(mailRetryTimer);
    void runShutdown({
      close: () => app.close(),
      closeDb: () => client.close(),
      timeoutMs: SHUTDOWN_TIMEOUT_MS,
      log: (m) => process.stderr.write(`[sitewright/api] ${m}\n`),
      exit: (code) => process.exit(code),
    });
  });
}
