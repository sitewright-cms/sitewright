import { SEARCH_PERFORMANCE_MAX } from '@sitewright/schema';
import type {
  ImageGenAdminInput,
  ImageGenAdminView,
  ImageGenModelsView,
  ImageGenProvider,
  ProjectImageGenView,
  CaptchaPublic,
  ProjectRankings,
  SearchPerformanceAvailability,
  SearchPerformanceDetails,
  SearchPerformancePeriod,
  SearchPerformanceView,
  RankingsQuery,
  RankKeywordsInput,
  RankLocationOption,
  RankPassReport,
  RankProjectSettingsInput,
  RankTrackingAdminInput,
  ApiProviderId,
  ApiProviderInput,
  ApiProviderTestResult,
  ApiProvidersAdminView,
  ProjectSocialFeeds,
  DataFeedChannel,
  SocialFeedInput,
  SocialFeedView,
  SocialFeedsAdminView,
  RankTrackingAdminView,
  WebmasterAccountsInput,
  WebmasterAccountsView,
  WebmasterService,
  WebmasterTestResult,
  SiteRegistrationActionResult,
  SiteRegistrationPrepareResult,
  SiteRegistrationToggle,
  SiteRegistrationToggleResult,
  SiteRegistrationVerifyResult,
  SiteRegistrationView,
  SiteStats,
  StatsQuery,
  CaptchaInput,
  CorporateIdentity,
  Dataset,
  DeployTargetView,
  Entry,
  Form,
  FormModes,
  FormSubmission,
  ImageMap,
  ImageMapTemplate,
  InstanceSettingsInput,
  InstanceSettingsPublic,
  MediaAsset,
  MediaFolderRecord,
  Page,
  PlatformBackground,
  PageTranslation,
  ProjectSettings,
  SmtpInput,
  SmtpPublic,
  PaymentGatewayPublic,
  PaymentKeysStatus,
  PaymentGatewayStored,
  PaymentBindingPublic,
  TransactionStatus,
  FulfilmentState,
  TransactionLine,
  TransactionAmounts,
  Snippet,
  StockKeyedProvider,
  StockProviderName,
  StockProvidersStatus,
  StockSearchProvider,
  StockSearchResult,
  Template,
  WebsiteSettings,
  AiConfigView,
  AiConfigInput,
  AiProviderKind,
  AgentNotes,
  BookingConfig,
} from '@sitewright/schema';
import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from '@simplewebauthn/browser';

/**
 * A custom domain claimed for a locally-hosted project. `dns` is the record the operator must publish —
 * built server-side so the panel never has to assemble it.
 */
export interface ProjectDomainView {
  id: string;
  host: string;
  isPrimary: boolean;
  verified: boolean;
  verificationToken: string;
  verifiedAt: string | null;
  createdAt: string;
  dns: { type: string; name: string; value: string };
}

/** A registered passkey as shown in the Security tab. */
export interface PasskeyView {
  id: string;
  name: string;
  /**
   * The hostname (WebAuthn rpID) this passkey was registered against, or null when it predates the
   * column. A browser only offers a passkey back on its own rpID, so one registered elsewhere cannot
   * be used on the current host — the section labels that rather than letting it fail silently.
   */
  rpId: string | null;
  createdAt: string;
  lastUsedAt: string | null;
}

/** The server's cap on one `deleteMediaBulk` call; a larger selection goes in several. */
export const MEDIA_BULK_DELETE_MAX = 200;

/** What `deleteMediaBulk` did: each requested id is in exactly one of `deleted` / `failed`. */
export interface MediaBulkDeleteResult {
  deleted: string[];
  failed: Array<{ id: string; error: string }>;
  requested: number;
}

/** Admin-panel branding from the public `/auth/config` boot (defaults applied server-side). */
export interface Branding {
  name: string;
  primary: string;
  secondary: string;
  /** A cache-busted URL to the uploaded logo, or null when none is set (use the default mark). */
  logoUrl: string | null;
}

export type {
  CaptchaPublic,
  CaptchaInput,
  CorporateIdentity,
  DeployTargetView,
  MediaAsset,
  Form,
  FormModes,
  FormSubmission,
  InstanceSettingsInput,
  InstanceSettingsPublic,
  PlatformBackground,
  ProjectSettings,
  SmtpInput,
  SmtpPublic,
  Snippet,
  StockKeyedProvider,
  StockProviderName,
  StockProvidersStatus,
  StockSearchProvider,
  StockSearchResult,
  WebsiteSettings,
  AiConfigView,
  AiConfigInput,
};

/** The project's settings singleton as read/written via the content API (the unified shape). */
export interface SettingsBundle {
  identity: CorporateIdentity;
  website?: WebsiteSettings;
  settings: ProjectSettings;
}

/** Base URL for the API. Empty = same origin (the API serves this SPA). */
const BASE = import.meta.env.VITE_API_BASE ?? '';

/**
 * Downloads the whole project as a portable export zip. Points a transient anchor
 * at the export route (which replies `Content-Disposition: attachment`), so the
 * browser STREAMS the archive straight to disk — no in-browser buffering, matching
 * the server's temp-file stream. Session auth rides the same-origin cookie.
 */
export function downloadProjectExport(projectId: string): void {
  const a = document.createElement('a');
  a.href = `${BASE}/projects/${encodeURIComponent(projectId)}/export.zip`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Downloads one table of the built-in statistics as CSV (the route replies `Content-Disposition: attachment`),
 * the same transient-anchor way as the project export.
 */
export function downloadStatsCsv(projectId: string, from: string, to: string, table: 'traffic' | 'pages' | 'sources' | 'goals'): void {
  const q = new URLSearchParams({ from, to, table });
  const a = document.createElement('a');
  a.href = `${BASE}/projects/${encodeURIComponent(projectId)}/stats.csv?${q.toString()}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

/**
 * Absolute URL of the sandboxed preview document for a token — loaded via the
 * preview iframe's `src` (not `srcDoc`), so the document is served under its own
 * `Content-Security-Policy: sandbox` rather than inheriting the editor's CSP.
 * Addressed by the project's (immutable) slug, matching the media + published-site URLs.
 */
export function previewDocUrl(slug: string, token: string): string {
  return `${BASE}/preview/${encodeURIComponent(slug)}/${encodeURIComponent(token)}`;
}

/** URL of the project's Server-Sent-Events change stream (for `EventSource`). */
export function eventsUrl(projectId: string): string {
  return `${BASE}/projects/${projectId}/events`;
}

/**
 * Absolute URL of a page within the live whole-site PREVIEW — the always-on DRAFT browse surface
 * (rebuilt on change, no publish required). `base` is the SIGNED preview base from the API
 * (`/preview/<id>/<sig>/`); `path` is a route slug (`about`, `de/leistungen`), '' for the home page.
 * A trailing slash is appended so the page's relative assets/links resolve against the right base.
 */
export function previewUrlFrom(base: string, path = ''): string {
  const clean = path.replace(/^\/+/, '');
  const suffix = clean === '' || clean.endsWith('/') ? '' : '/';
  return `${BASE}${base}${clean}${suffix}`;
}

/**
 * URL of a single snippet's server-rendered preview document — the snippet rendered with the
 * project's brand styling + resolvable partials, served under an opaque `sandbox` CSP. Loaded via
 * the hover-preview iframe's `src` (so it gets its own CSP, like {@link previewDocUrl}).
 */
export function snippetPreviewUrl(projectId: string, id: string, scope: 'project' | 'global'): string {
  return `${BASE}/projects/${projectId}/snippets/${encodeURIComponent(id)}/preview?scope=${scope}`;
}

/** The field/form messages a Zod validation failure carries (matches `ZodError.flatten()`). */
export interface ApiErrorDetails {
  fieldErrors?: Record<string, string[]>;
  formErrors?: string[];
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    /** Present for 400 validation failures — the per-field messages the server returned. */
    public readonly details?: ApiErrorDetails,
    /**
     * The server's `retry-after`, in seconds, when it sent one. A 429 always does; it is what turns a
     * refused bulk upload from a lost batch into a slower one.
     */
    public readonly retryAfterSeconds?: number,
    /**
     * A machine-readable discriminator, when the server sent one. `capacity` means the request was
     * SHED for lack of memory — the feature works, the instance is momentarily full. Status alone is
     * not enough: a 503 is also returned when a feature is genuinely unavailable (no headless browser
     * for an audit), and telling the author to "try again in a moment" would be a lie.
     */
    public readonly code?: string,
    /** For a `capacity` refusal: whether retrying soon is actually worth it. */
    public readonly transient?: boolean,
    /**
     * For a `capacity` refusal: WHICH resource is full, when the server said — `busy` (every
     * headless-render slot is held by other audits/screenshots) or `memory` (the memory ledger).
     * Absent means it did not say, and a caller must not guess.
     */
    public readonly reason?: string,
    /** The refusal's JSON body as sent, for a caller that reads more than the message (e.g. `account-in-use`). */
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = 'ApiError';
  }

  /** The instance was momentarily full — distinct from the feature being broken or unavailable. */
  get isCapacity(): boolean {
    return this.status === 503 && this.code === 'capacity';
  }
}

/** Joins a validation body's field + form messages into one readable sentence (de-duped). */
function validationMessage(details: ApiErrorDetails): string | undefined {
  const fieldMsgs = details.fieldErrors ? Object.values(details.fieldErrors).flat() : [];
  const all = [...fieldMsgs, ...(details.formErrors ?? [])].filter(
    (m): m is string => typeof m === 'string' && m.length > 0,
  );
  return all.length > 0 ? Array.from(new Set(all)).join(', ') : undefined;
}

// A 401 from ANY API call means the session / login token is no longer valid (expired or revoked).
// The app registers a handler here so it can drop the user back to the login screen instead of
// leaving them in a half-broken "logged in" UI whose every action fails. Module-level (no React
// context) to match this app's plain state-machine shell — see App.tsx.
let unauthorizedHandler: (() => void) | undefined;

/** Register (or clear, with `undefined`) the on-401 handler invoked when a request is unauthenticated. */
export function setUnauthorizedHandler(handler: (() => void) | undefined): void {
  unauthorizedHandler = handler;
}

/** Notify the app of a 401; the handler itself decides whether a redirect is warranted. */
function notifyIfUnauthorized(status: number): void {
  if (status === 401) unauthorizedHandler?.();
}

/** What the server answers, with a 403, to a session that has to replace its password first. */
const PASSWORD_CHANGE_REQUIRED = 'password-change-required';

// That answer can arrive in the MIDDLE of a working session: an admin issues this account a new
// password and every open session is held from its next request. Without telling the app, each action
// would just fail with that sentinel as its error text until the person thought to reload. The app
// registers a handler so it can re-read `/me` and put up the forced screen at once.
let passwordChangeRequiredHandler: (() => void) | undefined;

/** Register (or clear, with `undefined`) the handler invoked when a request is refused that way. */
export function setPasswordChangeRequiredHandler(handler: (() => void) | undefined): void {
  passwordChangeRequiredHandler = handler;
}

async function errorFromResponse(res: Response): Promise<ApiError> {
  let message = res.statusText;
  let details: ApiErrorDetails | undefined;
  let code: string | undefined;
  let transient: boolean | undefined;
  let reason: string | undefined;
  let body: unknown;
  try {
    const json = (await res.json()) as {
      error?: string;
      details?: ApiErrorDetails;
      code?: string;
      transient?: boolean;
      reason?: unknown;
    };
    body = json;
    if (json.error) message = json.error;
    if (json.code) code = json.code;
    if (typeof json.transient === 'boolean') transient = json.transient;
    if (typeof json.reason === 'string') reason = json.reason;
    if (json.details) {
      details = json.details;
      // The server's generic "invalid request" (a Zod failure) is opaque on its own — surface the
      // specific field messages instead (e.g. the failing password rules on signup / change-password).
      const specific = validationMessage(json.details);
      if (specific && message === 'invalid request') message = specific;
    }
  } catch {
    // non-JSON error body — keep statusText
  }
  notifyIfUnauthorized(res.status);
  if (res.status === 403 && message === PASSWORD_CHANGE_REQUIRED) passwordChangeRequiredHandler?.();
  // `retry-after` is seconds here (the limiter never sends the HTTP-date form).
  const after = Number(res.headers.get('retry-after'));
  return new ApiError(
    res.status,
    message,
    details,
    Number.isFinite(after) && after > 0 ? after : undefined,
    code,
    transient,
    reason,
    body,
  );
}

/**
 * OPTIMISTIC CONCURRENCY — the last version this SPA saw for each content entity.
 *
 * ★ The clobber this exists to stop: an operator leaves the editor open, an agent rewrites a page /
 * the settings singleton / a snippet, and the operator's next save — a FULL REPLACE built from the
 * buffer they loaded before the agent ran — silently overwrites it. No error, no diff; the only
 * recovery was revision history. Every content GET now returns a `version`; we remember it and send
 * it back as `If-Match`, so the server refuses that write with a 409 instead of losing the work.
 *
 * Keyed per (project, kind, entityId) and threaded automatically in {@link request}, so every
 * existing caller is covered without touching its call site.
 *
 * ⚠️ It is SHARED BY THE WHOLE TAB, which makes it a fallback, not a substitute for a view's own base.
 * A token is only meaningful for the buffer it describes; two views editing the same entity from
 * different bases cannot both be represented here. Any view holding a long-lived form MUST capture the
 * version it loaded and pass it explicitly on save (`WriteOpts.version`) — otherwise a sibling
 * surface's write re-points this map and its stale save sails through the check.
 */
const contentVersions = new Map<string, string>();
/**
 * `/projects/<id>/content/<kind>/<entityId>` — the one shape every content read/write uses.
 *
 * ANCHORED to end-of-string-or-query on purpose: unanchored it also matched sub-resources like
 * `…/content/page/home/revisions/<id>/restore`. That is harmless only by accident today (those are
 * POSTs and carry no `version`), but the day one of them gains a `version` field it would start
 * writing under a content entity's key and arm a wrong If-Match. Cheaper to close now.
 */
const CONTENT_PATH = /^\/projects\/([^/?]+)\/content\/([^/?]+)\/([^/?]+)(?:\?|$)/;
/**
 * The version-store key. It must carry an ENTRY's dataset: an entry id is only unique WITHIN its
 * dataset, so `products/row_1` and `team/row_1` are different rows — keyed on the id alone they would
 * share a version, and reading one then saving the other would 409 a write that loses nothing.
 *
 * Where the dataset lives differs by verb, exactly as it does server side: `?dataset=` on a GET/DELETE,
 * and the body on a PUT (which is why `body` is a parameter here).
 */
function contentKey(path: string, body?: unknown): string | null {
  const m = CONTENT_PATH.exec(path);
  if (!m?.[1] || !m[2] || !m[3]) return null;
  let scope = '';
  if (m[2] === 'entry') {
    const q = /[?&]dataset=([^&]*)/.exec(path);
    scope = q?.[1] !== undefined ? decodeURIComponent(q[1]) : String((body as { dataset?: unknown } | null | undefined)?.dataset ?? '');
  }
  return `${m[1]}:${m[2]}:${scope}:${decodeURIComponent(m[3])}`;
}
/**
 * Writes this SPA currently has in flight, per entity key (counted, so rapid saves nest).
 *
 * ★ Needed because the SSE echo can BEAT the HTTP response. The server emits the change event while
 * handling the PUT, so the event routinely arrives before `fetch` resolves and we record the new
 * version — leaving the client unable to recognise its own write. Every editor save then raised a
 * "someone changed this while you were editing" banner about the operator themselves. (Found by the
 * browser E2E suite: 25 specs failed on a banner appearing over their own save. Unit tests missed it
 * because they resolve the write before delivering the event, which is precisely the ordering that
 * does not hold in a real browser.)
 */
const inFlightWrites = new Map<string, number>();
function releaseInFlight(key: string): void {
  const n = (inFlightWrites.get(key) ?? 0) - 1;
  if (n > 0) inFlightWrites.set(key, n);
  else inFlightWrites.delete(key);
}

/**
 * Is this change OURS? True while our own write to that entity is still in flight, and true once we
 * hold the version it carries. Any other writer produces a version we have never seen with nothing in
 * flight — exactly the case a view must react to.
 */
export function isOwnContentChange(
  projectId: string,
  kind: string,
  entityId: string,
  version?: string,
  scope = '',
): boolean {
  const key = `${projectId}:${kind}:${scope}:${entityId}`;
  if ((inFlightWrites.get(key) ?? 0) > 0) return true;
  return version !== undefined && contentVersions.get(key) === version;
}

/**
 * Per-call optimistic-concurrency control.
 *
 * `version` is the base the CALLER's buffer was built from. A view that holds a long-lived form must
 * pass its own — see the store's caveat below for why the shared one is not good enough. `null` means
 * "deliberately unguarded"; omitted falls back to the shared store.
 */
interface WriteOpts {
  version?: string | null;
}

async function request<T>(method: string, path: string, body?: unknown, opts?: WriteOpts): Promise<T> {
  const key = contentKey(path, body);
  const headers: Record<string, string> = body === undefined ? {} : { 'content-type': 'application/json' };
  // Guard FULL REPLACES only. A `?merge=1` PATCH is deep-merged onto whatever is current server side,
  // so it is already concurrency-safe and applying it to a newer base is CORRECT — sending If-Match
  // there would 409 writes that lose nothing (and callers like the Critical CSS shortcut never read
  // the entity at all, so they hold no version to send).
  const isMerge = /[?&]merge=(1|true)\b/.test(path);
  if (key && method === 'PUT' && !isMerge) {
    // An explicit base wins over the shared store — including an explicit `null`, which disables the
    // guard for this one call.
    const explicit = opts?.version;
    const chosen = explicit === undefined ? contentVersions.get(key) : explicit;
    if (chosen) headers['if-match'] = chosen;
  }
  // Mark our own write as in flight BEFORE it goes out, so the change event it triggers is
  // recognisable as ours even if it beats the response back (see inFlightWrites).
  const tracked = key !== null && method === 'PUT';
  if (tracked) inFlightWrites.set(key, (inFlightWrites.get(key) ?? 0) + 1);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: 'include',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (err) {
    if (tracked) releaseInFlight(key);
    throw err;
  }
  if (!res.ok) {
    if (tracked) releaseInFlight(key);
    // A LOST-UPDATE refusal means our remembered version is provably stale. Drop it so the caller's
    // re-read (or the reload the conflict banner offers) re-arms from the server rather than
    // 409-looping on the same dead token.
    if (res.status === 409 && key) contentVersions.delete(key);
    throw await errorFromResponse(res);
  }
  if (res.status === 204) {
    if (key && method === 'DELETE') contentVersions.delete(key);
    if (tracked) releaseInFlight(key);
    return undefined as T;
  }
  const json = (await res.json()) as T;
  // Record the version from reads and FULL REPLACES only.
  //
  // ★ A `?merge=1` write must NOT re-arm the store. Its author never held the whole entity, so the
  // version it produces describes no full-replace buffer — and letting it in is what reverted a
  // customer's criticalCss: the Critical CSS shortcut merge-patched, the shared store jumped to the
  // new version, and the Settings form (still holding the PREVIOUS state) then passed the If-Match
  // check with a token that had nothing to do with what it was about to write. The guard rubber-
  // stamped the clobber it exists to stop. See use-external-edit for the matching notify half.
  if (key && !(method === 'PUT' && isMerge)) {
    const v = (json as { version?: unknown }).version;
    if (typeof v === 'string') contentVersions.set(key, v);
  }
  // Released only AFTER the new version is recorded, so there is never a gap where the write is
  // neither in flight nor recognisable by version.
  if (tracked) releaseInFlight(key);
  return json;
}

/**
 * POSTs to an SSE endpoint and dispatches its `event:`/`data:` frames to the handlers. A non-2xx
 * response (a preflight JSON error like 409/403/503) is surfaced via `onError`. Resolves when the
 * stream ends.
 */
async function streamSse<P, D>(
  url: string,
  handlers: {
    onProgress?: (e: P) => void;
    /** Receives the RAW parsed `done` payload (callers unwrap their own envelope, e.g. `.deployed`/`.report`). */
    onDone?: (raw: D) => void;
    /** `raw` is the whole parsed error frame — a caller that has a richer error shape (the deploy's
     *  `failure`) reads it from there; everyone else keeps using `message` alone. */
    onError?: (message: string, raw?: unknown) => void;
  },
  opts?: { signal?: AbortSignal; init?: Pick<RequestInit, 'headers' | 'body'> },
): Promise<void> {
  // Merge only headers/body — method/credentials/signal are fixed here so a caller's init can't drop them.
  const res = await fetch(url, { method: 'POST', credentials: 'include', signal: opts?.signal, headers: opts?.init?.headers, body: opts?.init?.body });
  if (!res.ok || !res.body) {
    let message = res.statusText || 'request failed';
    try {
      const j = (await res.json()) as { error?: unknown };
      if (typeof j.error === 'string') message = j.error;
    } catch {
      /* non-JSON error body */
    }
    notifyIfUnauthorized(res.status); // a 401 mid-stream (expired session) also returns to login
    handlers.onError?.(message);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch (err) {
      // An AbortController abort (modal closed mid-stream) rejects read() — end quietly.
      if (err instanceof DOMException && err.name === 'AbortError') return;
      throw err;
    }
    if (chunk.done) break;
    buf += decoder.decode(chunk.value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n\n')) !== -1) {
      const frame = buf.slice(0, nl);
      buf = buf.slice(nl + 2);
      let event = 'message';
      let data = '';
      for (const line of frame.split('\n')) {
        // SSE: strip one optional leading space after the colon; join multi-line data with \n.
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).replace(/^ /, '');
      }
      if (!data) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data);
      } catch {
        continue;
      }
      if (event === 'progress') handlers.onProgress?.(parsed as P);
      else if (event === 'done') handlers.onDone?.(parsed as D);
      else if (event === 'error') {
        const msg = (parsed as { message?: unknown }).message;
        handlers.onError?.(typeof msg === 'string' ? msg : 'request failed', parsed);
      }
    }
  }
}

/** A chat attachment (image or PDF) sent with a message so the agent can see it. `data` is base64. */
export interface AgentAttachment {
  kind: 'image' | 'document';
  mimeType: string;
  data: string;
  name?: string;
}

/** The data folder's size in bytes (System Settings → Storage & backups). Mirrors apps/api/src/db/data-usage.ts. */
export interface DataFolderUsage {
  totalBytes: number;
  mediaBytes: number;
  buildsBytes: number;
  /** The walk stopped at its limit: each figure is at least what it says. */
  partial: boolean;
}

// ---- Database integrity (System Settings → Ops → "Check database integrity"). Mirrors
// apps/api/src/repo/integrity.ts; see it for what each code means and why repairs are opt-in.

export type IntegritySeverity = 'error' | 'warning' | 'info';

export type IntegrityActionId =
  | 'recreate_dataset'
  | 'reassign_entries'
  | 'fix_entry_scope'
  | 'delete_orphan_entries'
  | 'delete_orphan_history'
  | 'reparent_pages'
  | 'restore_template'
  | 'delete_orphan_translations'
  | 'delete_orphan_variants'
  | 'release_domains';

export interface IntegrityAction {
  id: IntegrityActionId;
  label: string;
  /** Removes rows — the UI must confirm before running it. */
  destructive: boolean;
  /** "Fix all issues" may apply it without the operator choosing it (see the server's ACTIONS). */
  unattended: boolean;
  /** For a destructive action: whether what it removes can be restored from History. */
  reversible: boolean;
  detail: string;
}

export interface IntegrityIssue {
  code: string;
  severity: IntegritySeverity;
  projectId: string | null;
  projectSlug: string | null;
  /** The grouping key — usually the dataset slug the rows point at. */
  subject: string;
  count: number;
  sample: string[];
  detail: string;
  actions: IntegrityAction[];
}

export interface IntegrityCheckResult {
  id: string;
  label: string;
  status: 'ok' | 'issues';
  scanned: number;
  issueCount: number;
}

export interface DatabaseIntegrityReport {
  ok: boolean;
  durationMs: number;
  projectsScanned: number;
  checks: IntegrityCheckResult[];
  issues: IntegrityIssue[];
}

export interface IntegrityProgress {
  step: number;
  total: number;
  label: string;
  project?: string;
}

export interface IntegrityActionInput {
  action: IntegrityActionId;
  projectId: string;
  subject: string;
  targetDataset?: string;
}

export interface IntegrityActionResult {
  action: IntegrityActionId;
  changed: number;
  message: string;
}

/** Most repairs one "Fix all" request may carry — mirrors the server's INTEGRITY_REPAIR_BATCH_MAX. */
export const INTEGRITY_REPAIR_BATCH_MAX = 200;

export type IntegrityBatchResult = { action: IntegrityActionId; projectId: string; subject: string } & (
  | { ok: true; changed: number; message: string }
  | { ok: false; error: string }
);

/** The result of an AI provider connectivity check (verify credentials + model). */
export interface AiTestResult {
  ok: boolean;
  /** The model the probe ran against (echoed so the UI confirms the selection). */
  model: string;
  /** Present on failure — the provider's error (auth, unknown model, unreachable endpoint, …). */
  error?: string;
}

/** Provider-neutral status events from the on-page assistant's chat stream. */
export interface AgentChatHandlers {
  onStart?: (e: { conversationId: string; model: string }) => void;
  onText?: (delta: string) => void;
  onTool?: (e: { id: string; name: string; input: unknown }) => void;
  onToolResult?: (e: { id: string; name: string; ok: boolean; summary: string }) => void;
  onUsage?: (e: { inputTokens: number; outputTokens: number; projectMonthToDate: number }) => void;
  onDone?: (message: string) => void;
  onError?: (message: string) => void;
}

/**
 * Consume the assistant's SSE chat stream. Unlike {@link streamSse} (progress/done/error), the agent
 * emits richer named events — start / text / tool / tool_result / usage / done / error — dispatched to
 * typed handlers here. Aborting `signal` (drawer closed / user stops) ends the read quietly.
 */
async function streamAgentChat(url: string, body: unknown, handlers: AgentChatHandlers, signal?: AbortSignal): Promise<void> {
  const res = await fetch(url, { method: 'POST', credentials: 'include', signal, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok || !res.body) {
    let message = res.statusText || 'request failed';
    try {
      const j = (await res.json()) as { error?: unknown };
      if (typeof j.error === 'string') message = j.error;
    } catch {
      /* non-JSON error body */
    }
    notifyIfUnauthorized(res.status);
    handlers.onError?.(message);
    return;
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    let chunk: ReadableStreamReadResult<Uint8Array>;
    try {
      chunk = await reader.read();
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return; // aborted → quiet end
      throw err;
    }
    if (chunk.done) {
      // No flush: a frame still in `buf` lacks its blank-line terminator, so it is incomplete and dropped.
      break;
    }
    buf += decoder.decode(chunk.value, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf('\n\n')) !== -1) {
      const frame = buf.slice(0, nl);
      buf = buf.slice(nl + 2);
      let event = 'message';
      let data = '';
      for (const line of frame.split('\n')) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        else if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).replace(/^ /, '');
      }
      if (!data) continue;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(data) as Record<string, unknown>;
      } catch {
        continue;
      }
      switch (event) {
        case 'start': handlers.onStart?.(parsed as { conversationId: string; model: string }); break;
        case 'text': handlers.onText?.(String(parsed.delta ?? '')); break;
        case 'tool': handlers.onTool?.(parsed as { id: string; name: string; input: unknown }); break;
        case 'tool_result': handlers.onToolResult?.(parsed as { id: string; name: string; ok: boolean; summary: string }); break;
        case 'usage': handlers.onUsage?.(parsed as { inputTokens: number; outputTokens: number; projectMonthToDate: number }); break;
        case 'done': handlers.onDone?.(String(parsed.message ?? '')); break;
        case 'error': handlers.onError?.(typeof parsed.message === 'string' ? parsed.message : 'agent error'); break;
      }
    }
  }
}

/** The user's consent grant for the assistant on a project (from GET/PUT /agent/grant). */
export interface AgentGrantView {
  configured: boolean;
  capabilities: ApiKeyCapability[];
  autonomy: 'full' | 'ask';
}

/** A project the user can reach, with their role in it (the flat surface). */
export interface Project {
  id: string;
  name: string;
  slug: string;
  role: ProjectRole;
  /** The site's favicon (`identity.icon`) — a `/media/…` ref or absolute https URL — for the selector. */
  iconUrl?: string;
  /** The site's production/live URL (`website.siteUrl`), shown in the selector when set. */
  siteUrl?: string;
}
/** A soft-deleted project awaiting restore or permanent reap (the admin "deleted projects" list). */
export interface DeletedProject {
  id: string;
  name: string;
  slug: string;
  deletedAt: string | null;
  deletedBy: string | null;
}
/** A user's role within a single project. */
export type ProjectRole = 'owner' | 'member';
/** The platform-staff role for a user (developer/admin), or null for a pure client. */
export type PlatformRole = 'admin' | 'developer' | null;
/** The role an invite/membership can carry: a project tier (owner|member) or a platform tier (admin|developer). */
export type Role = 'owner' | 'member' | 'admin' | 'developer';

/** One entry in a content entity's revision history (metadata only — no snapshot blob). */
export interface RevisionMeta {
  id: string;
  /** `create` = the write that made the item, `put` = an update of it. Rows recorded before `create`
   *  existed stay `put`. */
  op: 'create' | 'put' | 'delete' | 'restore';
  actor: 'user' | 'agent';
  note: string | null;
  /** ISO timestamp. */
  revisionAt: string;
  author: { userId: string; email: string | null; isYou: boolean; /** A time set on the item came: the scheduler made this version, no member. */ scheduled?: boolean };
}
/** A row in the project-wide History feed — a RevisionMeta plus which entity it belongs to. */
export interface ProjectRevisionRow extends RevisionMeta {
  kind: string;
  entityId: string;
  /** The entity's dataset scope ('' for non-entries) — passed to restoreRevision so a repeated entry id
   *  is restored in the RIGHT dataset. */
  dataset: string;
  /** A short title for the entity (from the snapshot: title → name → id). */
  label: string;
}
/** Filters + position for one page of the project-wide History feed. */
export interface ProjectRevisionQuery {
  kind?: string;
  op?: string;
  /** Substring of the row's name (its `label`); the server caps it at 200 characters. */
  q?: string;
  limit?: number;
  /** The previous page's `nextCursor`. */
  cursor?: string;
}
export interface ProjectRevisionPage {
  items: ProjectRevisionRow[];
  /** Where the next page starts, or null when this page reached the end of the filtered feed. */
  nextCursor: string | null;
  /**
   * Sent with a FIRST page under the Created filter or a search: when this project's history first
   * marked a creation (ISO), or null if it never has. Every change before it shows as Updated —
   * creations included, because history recorded before then did not tell them apart.
   */
  createdSince?: string | null;
}
/**
 * A member returned by a management list. Shared by two surfaces: `/admin/users` (platform staff —
 * role `admin`|`developer`) and `/projects/:id/members` (the project team — role `owner`|`member`).
 */
export interface OrgMember {
  userId: string;
  email: string;
  role: Role;
  /** Platform role (admin/developer = agency staff) — null/absent for a plain client. Project-member
   *  lists always include it; staff members are hidden in the Clients modal and can't be removed. */
  platformRole?: PlatformRole | null;
  createdAt: string;
}
/** A pending invite (the management list never returns the token). */
export interface Invite {
  id: string;
  email: string;
  role: Role;
  projectId: string | null;
  expiresAt: string;
  acceptedAt: string | null;
  createdAt: string;
}
/** Public context shown on the accept screen to an invite-token holder. */
export interface InvitePeek {
  email: string;
  role: Role;
  projectName: string | null;
  expired: boolean;
  accepted: boolean;
  /** Whether the invited email already has an account (→ sign in instead of setting a password). */
  hasAccount: boolean;
}
/** What the platform SHIPS for a built-in gateway id — the trustworthy reference for its addresses. */
export interface ShippedGateway {
  name: string;
  apiBase: PaymentGatewayStored['apiBase'];
  allowedOrigins: string[];
}
export type ApiKeyCapability = 'content:read' | 'content:write' | 'content:delete' | 'publish' | 'deploy' | 'payments:provider:write';
/** Redacted view of a project API key (the management list never returns the token). */
export interface ApiKeyView {
  id: string;
  name: string;
  role: ProjectRole;
  capabilities: ApiKeyCapability[];
  tokenPrefix: string;
  expiresAt: string | null;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
  /** `pat` = a user-minted token; `oauth` = an MCP/agent OAuth session. */
  source: 'pat' | 'oauth';
}
export interface CreateApiKeyBody {
  name: string;
  role: ProjectRole;
  capabilities: ApiKeyCapability[];
  expiresInDays: number;
}
/**
 * Capabilities only a MEMBER token can carry. They act on the account's reach rather than inside one
 * project, and each is opt-in when the token is minted.
 */
export type MemberTokenAdminCapability =
  | 'projects:create'
  | 'projects:rename'
  | 'projects:delete'
  | 'members:manage'
  | 'members:invite';
export type MemberTokenCapability = ApiKeyCapability | MemberTokenAdminCapability;
/** Redacted view of a member token (the management list never returns the token). It has no role:
 *  the token acts at whatever role its owner holds on the project it addresses. */
export interface MemberTokenView {
  id: string;
  name: string;
  capabilities: MemberTokenCapability[];
  tokenPrefix: string;
  /** The token's own cap on new projects per day, or null for "the instance maximum". */
  dailyProjectLimit: number | null;
  expiresAt: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}
/** A passkey assertion confirming "it is me": the handle from `passkeyConfirmOptions` + the response. */
export interface PasskeyProof {
  handle: string;
  response: AuthenticationResponseJSON;
}
export interface CreateMemberTokenBody {
  /** Minting re-authenticates — a member token outlives the session that made it. Exactly one of
   *  `currentPassword` and `passkey`. */
  currentPassword?: string;
  passkey?: PasskeyProof;
  name: string;
  capabilities: MemberTokenCapability[];
  expiresInDays: number;
  /** New projects per day; omitted → the instance maximum. */
  dailyProjectLimit?: number;
}
/** Why a member token does or does not work right now (`suspended`: its owner is no longer staff). */
export type MemberTokenStatus = 'active' | 'expired' | 'revoked' | 'suspended';
/**
 * A password the server generated for somebody else's account, returned exactly once.
 *
 * It is TEMPORARY: whoever asked for it has seen it, so its owner has to choose their own the first
 * time they sign in (they can do nothing else until then), and it stops working at `passwordExpiresAt`
 * if they have not. Signing in through single sign-on instead discards it.
 */
export interface IssuedPassword {
  password: string;
  /** ISO timestamp. */
  passwordExpiresAt: string;
}

/** One row of the instance-wide member-token list (System settings → Security). */
export interface MemberTokenAdminView extends MemberTokenView {
  owner: { userId: string; email: string; role: 'admin' | 'developer' | null };
  status: MemberTokenStatus;
  projectsUsed: number;
  projectsCreatedToday: number;
}
/**
 * A live agent connection (the "AI agent details" modal + header indicator): a project token (`pat`),
 * an OAuth/MCP agent session (`oauth`, shown for its whole session window), or a MEMBER token that has
 * acted on this project (`member`). `id` is an opaque disconnect handle (`oauth:<userId>` for a
 * session, `member:<tokenId>` for a member token). No secrets are ever included.
 */
export interface AgentConnection {
  id: string;
  kind: 'pat' | 'oauth' | 'member';
  name: string;
  role: ProjectRole;
  capabilities: MemberTokenCapability[];
  /** `member` only: whose token it is (sent to the project's owner, not to client members). */
  owner?: string;
  /** `member` only: whether THIS viewer may revoke it (its owner, or an instance admin). Revoking is
   *  account-wide — a member token is not bound to the project it is listed under. */
  canRevoke?: boolean;
  connectedAt: string;
  expiresAt: string | null;
  lastUsedAt: string | null;
}
export type { PageSummary } from './page-summary';
export { hasOwnSource } from './page-summary';

export interface Release {
  publishedAt: string;
  routes: number;
  bytes: number;
}
export interface DeployConfig {
  protocol: 'ftp' | 'ftps' | 'sftp';
  host: string;
  port?: number;
  user: string;
  /** Password auth (required for FTP/FTPS; optional for SFTP when a private key is given). */
  password?: string;
  /** SFTP key auth: the PRIVATE KEY CONTENTS (PEM/OpenSSH) + an optional passphrase. */
  privateKey?: string;
  passphrase?: string;
  remoteDir?: string;
  /** Optional SFTP host-key fingerprint (SHA-256), OR a `known_hosts` line to pin the server. */
  hostFingerprint?: string;
  /** FTPS only: `explicit` = AUTH TLS on the normal port (the default), `implicit` = TLS from the
   *  first byte (usually port 990). A plain `ftp` target upgrades opportunistically instead. */
  ftpsMode?: 'explicit' | 'implicit';
  /** FTPS only: a pinned server certificate (SHA-256 of the leaf), trusted instead of a public CA. */
  certFingerprint?: string;
  /** Minify each page's HTML at build — a serve option available for EVERY target type. */
  minifyHtml?: boolean;
  /** A demo copy: forms, checkout and booking work in the browser and send nothing (remote targets only). */
  demo?: boolean;
  /** SFTP-only: transfer with rsync-over-SSH (delta + compression) instead of per-file SFTP. */
  useRsync?: boolean;
  /** rsync `--delete` — prune remote files absent from the build. Default true. */
  rsyncDelete?: boolean;
  /** Acknowledges rsync + prune + a ROOT remote directory (the API refuses it otherwise). */
  rsyncRootDeleteAck?: boolean;
}

/** Config for saving a `git` deploy target (commit the built site to a branch). HTTPS remote → a
 *  token; SSH remote → a private key (+ optional passphrase and pinned `known_hosts` host key). */
export type GitTargetConfig = { protocol: 'git'; repoUrl: string; branch: string; minifyHtml?: boolean; demo?: boolean } & (
  | { token: string }
  | { privateKey: string; passphrase?: string; hostFingerprint?: string }
);

/** Config for saving a `local` Local Hosting target (serve the built site on this platform at
 *  `/sites/<slug>/`). `previewToken` gates it behind `?token=` (an unlisted preview link). */
export interface LocalTargetConfig {
  protocol: 'local';
  previewToken?: string;
  minifyHtml?: boolean;
}

/** Fields for editing a saved target in place (PUT). The protocol is immutable (omit it). A credential
 *  left undefined keeps the existing encrypted secret. `clearPreviewToken` removes a local target's
 *  unlisted-link gate (a bare `previewToken` omission means "keep"). */
export interface UpdateDeployTargetConfig {
  name?: string;
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  remoteDir?: string;
  hostFingerprint?: string;
  ftpsMode?: 'explicit' | 'implicit';
  certFingerprint?: string;
  /** Removes the pinned certificate (an omitted `certFingerprint` means "keep it"). */
  clearCertFingerprint?: boolean;
  previewToken?: string;
  clearPreviewToken?: boolean;
  minifyHtml?: boolean;
  /** A demo copy (remote targets only); an omitted value keeps the current one. */
  demo?: boolean;
  /** Confirms turning a target that has already been deployed into a demo copy (the API refuses otherwise). */
  demoAck?: boolean;
  useRsync?: boolean;
  /** rsync `--delete` — prune remote files absent from the build. Default true. */
  rsyncDelete?: boolean;
  /** Acknowledges rsync + prune + a ROOT remote directory (the API refuses it otherwise). */
  rsyncRootDeleteAck?: boolean;
  repoUrl?: string;
  branch?: string;
  token?: string;
}

/** How a deploy's connection is protected. `none` is the one worth reacting to: a plain FTP target
 *  whose server offered no way to encrypt, so credentials and files crossed the network in the clear. */
export type DeploySecurity = 'none' | 'opportunistic' | 'explicit' | 'implicit' | 'ssh' | 'https';

/** What went wrong, as a tag the UI branches on (mirrors DeployFailureKind on the server). */
export type DeployFailureKind =
  | 'dns' | 'refused' | 'unreachable' | 'timeout' | 'reset' | 'rate-limit'
  | 'tls-required' | 'tls-unsupported' | 'tls-protocol' | 'tls-cert' | 'tls-cert-pin'
  | 'auth' | 'key' | 'host-key' | 'permission' | 'quota' | 'path' | 'data-connection' | 'rsync' | 'unknown';

/** A certificate a server offered, reported so it can be reviewed and (if recognised) pinned. */
export interface OfferedCertificate {
  subject: string;
  issuer: string;
  validFrom: string;
  validTo: string;
  fingerprint256: string;
  altNames: string[];
  expired: boolean;
  selfSigned: boolean;
}

/** A described deploy failure: one actionable sentence, plus the raw truth underneath it. */
export interface DeployFailure {
  kind: DeployFailureKind;
  message: string;
  hint?: string;
  detail?: string;
  replyCode?: number;
  certificate?: OfferedCertificate;
  /** The tail of the FTP control-channel conversation before it broke, passwords redacted. */
  transcript?: string[];
}

/** One step of a connection test. Which step failed is usually the whole diagnosis. */
export interface DeployTestStep {
  key: 'connect' | 'tls' | 'auth' | 'directory' | 'write' | 'rsync' | 'branch';
  label: string;
  status: 'ok' | 'failed' | 'skipped';
  detail?: string;
  ms?: number;
}

/** The result of testing a deploy target's connection. `ok: false` is a RESULT, not an error. */
export interface DeployTestResult {
  ok: boolean;
  protocol: string;
  host: string;
  port: number;
  steps: DeployTestStep[];
  security?: DeploySecurity;
  tls?: { protocol: string; cipher: string; certificate: OfferedCertificate; pinned: boolean; unverified: boolean };
  hostKeyFingerprint?: string;
  /** A git-SSH remote's `known_hosts` line — what a git target pins (it takes a line, not a hash). */
  hostKeyLine?: string;
  /** Present exactly when the UI should offer to pin a certificate. */
  offeredCertificate?: OfferedCertificate;
  features?: string[];
  welcome?: string;
  /** The control-channel conversation, passwords redacted (FTP/FTPS only). */
  transcript?: string[];
  failure?: DeployFailure;
  elapsedMs: number;
}

/** Body for a connection test: a whole config, and/or an `id` supplying whatever is omitted. */
export interface DeployTestRequest {
  id?: string;
  protocol?: 'ftp' | 'ftps' | 'sftp' | 'git';
  host?: string;
  port?: number;
  user?: string;
  password?: string;
  privateKey?: string;
  passphrase?: string;
  remoteDir?: string;
  hostFingerprint?: string;
  ftpsMode?: 'explicit' | 'implicit';
  certFingerprint?: string;
  useRsync?: boolean;
  repoUrl?: string;
  branch?: string;
  token?: string;
}

/** A streamed deploy progress event. FTP/SFTP report per-file (`connecting`/`uploading` + index/total).
 *  git reports `preparing` (files staged, index/total), `committing`, `packing`, `uploading` and
 *  `confirming` (the pack is sent; the remote is checking it): over HTTPS the upload is `bytes` of
 *  `bytesTotal`, over SSH git's own objects written (index/total) with `bytes` so far. (`pushing` is what
 *  an older server sent instead.) FTP/SFTP also report the transfer diagnostics — `strategy` (per-file,
 *  or standalone rsync), `bytes`, `elapsedMs` (for throughput), and `skipped` (unchanged files served
 *  from the manifest). */
export interface DeployProgressEvent {
  phase: 'connecting' | 'checking' | 'uploading' | 'preparing' | 'committing' | 'packing' | 'pushing' | 'confirming' | 'done';
  total?: number;
  index?: number;
  /** git over HTTPS, `uploading`/`confirming`: the size of the whole pack. */
  bytesTotal?: number;
  /** git `uploading`: the upload's measured speed, once it is known (not bytes over time: the first MB only fill a buffer). */
  bytesPerSec?: number;
  file?: string;
  skipped?: number;
  removed?: number;
  strategy?: 'files' | 'rsync';
  bytes?: number;
  elapsedMs?: number;
  /** `preparing` on an FTP/SFTP deploy: remote directories created so far, and how many there are. */
  dirs?: number;
  dirTotal?: number;
  /** How the connection is protected. Present from `checking` onward, once the handshake is done. */
  security?: DeploySecurity;
}

/** The `done` payload of a streamed deploy — FTP/SFTP report `files` + transfer diagnostics
 *  (`uploaded`/`skipped`/`removed`/`strategy`/`bytes`/`elapsedMs`); git reports `branch`/`commit`, and
 *  `bytes`/`elapsedMs` for what it sent. */
export interface StreamDoneResult {
  protocol: string;
  files?: number;
  uploaded?: number;
  skipped?: number;
  removed?: number;
  strategy?: 'files' | 'rsync';
  bytes?: number;
  elapsedMs?: number;
  branch?: string;
  commit?: string;
  security?: DeploySecurity;
}

/** A streamed website-import progress event (crawl / transform / host-media / assemble phases). */
export interface ImportProgressEvent {
  phase: string;
  detail?: string;
  done?: number;
  total?: number;
  fetched?: number;
  queued?: number;
  url?: string;
}

/** The `done` report of a project-zip import (a brand-new project was created). */
export interface ProjectImportReport {
  projectId: string;
  slug: string;
  name: string;
  imported: number;
  media: number;
}

/** A system Widget descriptor from GET /authoring/widgets — the slim catalog the Widgets rail browses
 *  (the body + manifest stay server-side; dropping {{> name}} provisions `datasets` on save). */
export interface WidgetCatalogEntry {
  name: string;
  label: string;
  description: string;
  component: string;
  datasets: Array<{ slug: string; name: string }>;
}

/** A "fork existing effect" snippet (GET /authoring/effect-forks) — a built-in effect as ready-to-run
 *  custom code the editor inserts into a "None / Custom Code" slot. */
export interface EffectFork {
  name: string;
  label: string;
  code: string;
}
export interface EffectForks {
  nav: EffectFork[];
  button: EffectFork[];
  preloader: EffectFork[];
}

/** Lighthouse category scores 0–100 (null when a category could not be scored). */
export interface PagespeedScores {
  performance: number | null;
  accessibility: number | null;
  bestPractices: number | null;
  seo: number | null;
}
/** One concrete resource/element a finding points at (a file to fix, or a DOM node). */
export interface PagespeedResourceItem {
  /** Origin-relative for the site's own assets; absolute for third-party. */
  url?: string;
  /** A short label when the item is a DOM node / source location rather than a plain URL. */
  label?: string;
  totalBytes?: number;
  wastedBytes?: number;
  wastedMs?: number;
}
/** One actionable, non-passing audit the author can fix. */
export interface PagespeedFinding {
  id: string;
  title: string;
  category: keyof PagespeedScores;
  score: number | null;
  displayValue?: string;
  /** Lighthouse's what-it-means + how-to-fix text (markdown; shown as the finding's advice tooltip). */
  description?: string;
  /** Estimated page-load time saved by fixing this (opportunity audits), in ms. */
  overallSavingsMs?: number;
  /** Estimated transfer saved by fixing this (opportunity audits), in bytes. */
  overallSavingsBytes?: number;
  /** The specific resources/elements this finding points at — worst-first, capped. */
  items?: PagespeedResourceItem[];
  /** How many further items exist beyond the capped `items` (so the UI can say "+N more"). */
  moreItems?: number;
}
/** One long (≥ 50 ms) main-thread task. */
export interface PagespeedLongTask {
  /** The script/page it is attributed to (origin-relative for the site's own files). */
  url?: string;
  /** Lighthouse's attribution when there is no URL ("Unattributable", "Browser GC"). */
  label?: string;
  durationMs: number;
  startMs?: number;
}
/** One element whose animation runs on the main thread instead of the compositor. */
export interface PagespeedAnimationIssue {
  label?: string;
  /** CSS animation names involved. */
  animations?: string[];
  /** The animated properties the compositor refused. */
  properties?: string[];
  reasons: string[];
}
/** What blocked the main thread — present only when blocking time or the performance score is poor. */
export interface PagespeedMainThread {
  longTasks: PagespeedLongTask[];
  moreLongTasks?: number;
  nonCompositedAnimations: PagespeedAnimationIssue[];
  moreNonCompositedAnimations?: number;
}
/** One heading in the page's structure outline. */
export interface HeadingNode {
  /** Heading level, 1 (H1) … 6 (H6). */
  level: number;
  text: string;
  /** A recommendation attached to this heading (a skipped level, or empty text). */
  issue?: string;
}
/** The page's heading (h1–h6) outline plus SEO/accessibility recommendations. */
export interface HeadingOutline {
  headings: HeadingNode[];
  /** Document-level recommendations (missing / duplicate H1, no headings). */
  issues: string[];
  /** How many headings were dropped past the render cap. */
  truncated?: number;
}
/** Lighthouse page-speed + SEO audit of a page (GET /projects/:id/pagespeed-audit/:pageId). Lab-only. */
/**
 * Both devices from ONE audit run. The server builds and serves the site once and drives Lighthouse
 * per device against it, so a pair costs barely more than a single result — and the panel no longer
 * has to throw the numbers away and rebuild everything when the author switches device.
 */
export interface PagespeedAuditPair {
  mobile?: PagespeedAuditResult;
  desktop?: PagespeedAuditResult;
  /** A device that could not be audited (a crashed tab, no memory for its browser, a timeout) and why —
   *  present only then, so the other device's result is still shown. */
  errors?: Partial<Record<"mobile" | "desktop", PagespeedDeviceFailure>>;
}

/** Why one device of a both-devices audit is missing. */
export interface PagespeedDeviceFailure {
  code: string;
  error: string;
  /** Running the audit again can succeed (the browser failed, not the page). */
  retryable: boolean;
}

/** One image served larger than it can possibly need. */
export interface ImageSizingFinding {
  file: string;
  /** A CSS background, or an `<img>` carrying no srcset. */
  via: 'background' | 'img';
  size: string;
  /** The rung's width in px — a CEILING; the server never upscales, so a small source clamps below it. */
  rungWidth: number;
  /** What the visitor actually downloads, when the audit could read it from the build. */
  bytes?: number;
  count: number;
  recommendation: string;
}
/** The page's oversized-image report. */
export interface ImageSizingReport {
  findings: ImageSizingFinding[];
  scanned: number;
  /** How many references were already fine — a smaller rung, or an `<img>` with a srcset. */
  ok: number;
  truncated?: number;
}

export interface PagespeedAuditResult {
  url: string;
  formFactor: 'mobile' | 'desktop';
  scores: PagespeedScores;
  metrics: {
    firstContentfulPaintMs?: number;
    largestContentfulPaintMs?: number;
    totalBlockingTimeMs?: number;
    cumulativeLayoutShift?: number;
    speedIndexMs?: number;
  };
  findings: PagespeedFinding[];
  /** Long tasks + non-composited animations — only when blocking time or the performance score is poor. */
  mainThread?: PagespeedMainThread;
  /** Lighthouse environment notices (e.g. a slow-CPU warning) — explain a host-constrained lab score. */
  runWarnings?: string[];
  /** Chrome's CPU benchmark for the audit host; a low value means the container CPU throttled the run. */
  benchmarkIndex?: number;
  /** The page's heading (h1–h6) outline with recommendations — absent when the HTML could not be read. */
  outline?: HeadingOutline;
  /**
   * Images served at the largest rung through a path that cannot adapt — absent when there are none.
   * Not a Lighthouse finding: its image audits read element boxes, so a CSS background is invisible to
   * them however oversized it is.
   */
  imageSizing?: ImageSizingReport;
  lighthouseVersion: string;
  fetchedAt: string;
}

/**
 * One order as the inbox reads it.
 *
 * Shaped from the API rather than imported from the server repo: the editor must not depend on the
 * server's internal row type, and the two differ (dates arrive as strings over JSON).
 */
/**
 * An outside calendar a booking resource's busy times are read from (an iCalendar feed). Its address is a secret
 * and never comes back: only its host. Times are instants (ms).
 */
export interface BookingCalendar {
  id: string;
  resourceId: string;
  /** `ics`: an iCalendar feed's address. `caldav`: a calendar on a CalDAV server. `google`: a shared Google calendar. */
  kind: 'ics' | 'caldav' | 'google';
  name: string;
  host: string;
  lastOkAt: number | null;
  lastError: string | null;
  lastEvents: number | null;
  /** CalDAV only: the bookings are also put into it. */
  writes?: boolean;
  /** Why the last booking could not be written into it. */
  writeError?: string | null;
  createdAt: number;
}
/** What came of reading a calendar just now. */
export interface BookingCalendarReading {
  calendar: BookingCalendar;
  reading: { ok: boolean; error?: string };
}

/**
 * The business's bookings as a calendar feed its own calendar subscribes to. The address is a secret (it lists
 * customers' details): writers only.
 */
export interface BookingFeed {
  url: string;
  /** The same address for a calendar that subscribes on a click (Apple Calendar, desktop Outlook). */
  webcalUrl: string;
  createdAt: number;
  /** When a calendar last fetched it, or null if none has yet. */
  lastFetchedAt: number | null;
}

/** One booking or request, as the Bookings tab lists it. Times are instants; `timeZone` is the resource's clock. */
export interface BookingItem {
  id: string;
  state: 'booked' | 'pending' | 'hold';
  offering: { id: string; name: string; mode: 'duration' | 'slots' | 'range' | 'days' | null; unit?: 'night' | 'day' };
  resource: { id: string; name: string };
  timeZone: string;
  start: number;
  end: number;
  quantity: number;
  customer: { name?: string; email?: string; phone?: string; note?: string };
  /** A request's deadline: when it lapses unanswered (an accepted paid request's: when it lapses unpaid). */
  expiresAt: number | null;
  createdAt: number;
  /** Paid for: a request accepted is paid by the customer before it is booked. */
  priced?: boolean;
  /** An accepted paid request waiting for the customer's payment. */
  awaitingPayment?: boolean;
}

export interface BookingList {
  bookings: BookingItem[];
  total: number;
  /** Requests waiting for an answer, whatever view was asked for. */
  requests: number;
  /** Booking mails that have not gone out. */
  undelivered: { failed: number; retrying: number; lastError?: string };
}

export interface ShopTransaction {
  id: string;
  channelKey: string;
  gatewayId: string;
  mode: 'test' | 'live';
  preview: boolean;
  status: TransactionStatus;
  fulfilment: FulfilmentState;
  currency: string;
  /** The shop market the order was placed in, and the country it ships to — null without markets. */
  market?: string | null;
  shipCountry?: string | null;
  amounts: TransactionAmounts;
  refundedMinor: number;
  lines: TransactionLine[];
  buyer: Record<string, string>;
  customerEmail: string | null;
  createdAt: string;
  paidAt: string | null;
}

/**
 * A scheduled moment still to come. `at` is UTC. A page or dataset entry goes live / comes down; an element
 * (`data-sw-show-from` / `-until`) shows / hides — its `scope` is the kind of content it is written in and its
 * `label` says which element and where; `rebuild` is the next daily rebuild.
 */
export interface ScheduleUpcoming {
  kind: 'page' | 'entry' | 'element' | 'rebuild';
  /** The dataset of an entry; the content kind holding an element; '' otherwise. */
  scope: string;
  entityId: string;
  label: string;
  action: 'publish' | 'unpublish' | 'show' | 'hide' | 'rebuild';
  at: string;
}

/** An element whose show-from/until time cannot be read: the build leaves it out until it is fixed. */
export interface ScheduleProblem {
  sourceKind: string;
  sourceId: string;
  label: string;
  message: string;
}

/** One deploy that scheduled moments started, and how each deploy target answered. */
export interface ScheduleRunView {
  id: string;
  state: 'pending' | 'running' | 'done' | 'failed';
  items: ScheduleUpcoming[];
  targets: Array<{ id: string; name: string; protocol: string; ok: boolean; error?: string; at: string }>;
  attempts: number;
  /** When a waiting run is tried next (pending), in UTC; null once it has ended. */
  nextAt: string | null;
  lastError: string | null;
  createdAt: string;
  finishedAt: string | null;
  /** A failed run's email to the project's people: waiting to go, sent, or not sent (no mail server, switched off). */
  notified?: 'pending' | 'sent' | 'unsent' | null;
}

export interface ScheduleView {
  /** The site's own time zone (Website settings), or null — then times read in the browser's. */
  timeZone: string | null;
  upcoming: ScheduleUpcoming[];
  /** Elements whose time cannot be read (older servers: absent). */
  problems?: ScheduleProblem[];
  /** The daily rebuild's time of day on the site's clock, or null when it is off. */
  dailyRebuild?: { at: string } | null;
  /** Whether the project's people are mailed when a scheduled deploy fails for good. */
  failureMails?: boolean;
  runs: ScheduleRunView[];
}

export const api = {
  register: (email: string, password: string) =>
    request<{ userId: string }>('POST', '/auth/register', { email, password }),
  // Login returns the user when no second factor is set, OR a one-time `ticket` (no session yet) when
  // the account has TOTP — the caller then redeems it via loginTotp() with the code.
  login: (email: string, password: string) =>
    request<{ userId: string } | { mfaRequired: true; ticket: string }>('POST', '/auth/login', { email, password }),
  // Login step 2: redeem the ticket with a 6-digit TOTP code OR a recovery code.
  loginTotp: (ticket: string, code: string) =>
    request<{ userId: string }>('POST', '/auth/login/totp', { ticket, code }),
  logout: () => request<void>('POST', '/auth/logout'),
  // Public login-screen config — unauthenticated, no secrets: the enabled OIDC providers and the
  // admin-panel branding (so the pre-auth screen skins itself).
  loginConfig: () =>
    request<{ oidcProviders: { id: string; label: string }[]; branding: Branding; platformBackground: PlatformBackground | null }>('GET', '/auth/config'),
  // The (full) URL to begin an OIDC login — the browser navigates here (a redirect to the IdP).
  oidcStartUrl: (id: string) => `${BASE}/auth/oidc/${encodeURIComponent(id)}/start`,
  me: () =>
    request<{
      userId: string;
      email: string;
      platformRole: PlatformRole;
      isInstanceAdmin: boolean;
      totpEnabled: boolean;
      recoveryCodesRemaining: number;
      /** Whether the account has a password set (false for an OIDC-provisioned user who hasn't set one). */
      hasPassword: boolean;
      /** When true, the user must set a new password before doing anything else: the seeded admin still
       *  on the default password, or an account on a temporary one. `projects` is empty while it is. */
      mustChangePassword: boolean;
      /** The password is a TEMPORARY one somebody else generated (an approved invite, or one an admin
       *  issued). It has to be replaced at first sign-in and expires after a week. */
      temporaryPassword: boolean;
      projects: Project[];
      /** Base domain for subdomain-hosted sites (`SW_SITES_DOMAIN`). Set → a locally-hosted site is
       *  canonically at `<slug>.<sitesDomain>`; unset → subdomain routing is off and `/sites/<slug>/`
       *  is the real address. Drives every "where will this serve" label in the deploy UI. */
      sitesDomain?: string;
    }>('GET', '/me'),
  // Self-service account management (the header user menu). Both re-authenticate with the
  // current password server-side; a wrong password surfaces as a 403 ApiError (not a logout).
  updateEmail: (email: string, currentPassword: string) =>
    request<{ email: string }>('PUT', '/account/email', { email, currentPassword }),
  // `currentPassword` is omitted to SET an initial password for an account that has none (OIDC users).
  // `revokeMemberTokens` is the member's answer to "should your member tokens go with the old
  // password?" — omitted, the server takes the cautious reading and revokes.
  changePassword: (currentPassword: string | undefined, newPassword: string, revokeMemberTokens?: boolean) =>
    request<void>('PUT', '/account/password', {
      currentPassword,
      newPassword,
      ...(revokeMemberTokens !== undefined ? { revokeMemberTokens } : {}),
    }),
  // Two-factor (TOTP). setup → begin enrolment (secret + otpauth URI for the QR); confirm → enable +
  // get recovery codes once; disable / regenerate are password-confirmed.
  mfaSetupTotp: () =>
    request<{ secret: string; otpauthUri: string }>('POST', '/account/mfa/totp/setup'),
  mfaConfirmTotp: (code: string) =>
    request<{ recoveryCodes: string[] }>('POST', '/account/mfa/totp/confirm', { code }),
  mfaDisableTotp: (currentPassword: string) =>
    request<void>('DELETE', '/account/mfa/totp', { currentPassword }),
  mfaRegenerateRecoveryCodes: (currentPassword: string) =>
    request<{ recoveryCodes: string[] }>('POST', '/account/mfa/recovery-codes', { currentPassword }),
  // Passkeys (WebAuthn). The `options`/`response` are the structured WebAuthn JSON; `handle` is the
  // opaque challenge token threaded from options → verify.
  // Adding a passkey is confirmed with the password or an existing passkey, when the account has
  // either; `proof` is omitted only for an account with nothing to confirm with.
  passkeyRegisterOptions: (proof?: { currentPassword?: string; passkey?: PasskeyProof }) =>
    request<{ options: PublicKeyCredentialCreationOptionsJSON; handle: string }>('POST', '/account/passkeys/register/options', proof),
  passkeyRegisterVerify: (handle: string, response: RegistrationResponseJSON, name: string) =>
    request<{ id: string; name: string }>('POST', '/account/passkeys/register/verify', { handle, response, name }),
  listPasskeys: () => request<{ items: PasskeyView[] }>('GET', '/account/passkeys'),
  renamePasskey: (id: string, name: string) =>
    request<void>('PATCH', `/account/passkeys/${encodeURIComponent(id)}`, { name }),
  deletePasskey: (id: string) => request<void>('DELETE', `/account/passkeys/${encodeURIComponent(id)}`),
  /** Begin confirming "it is me" with one of my own passkeys (not a sign-in). */
  passkeyConfirmOptions: () =>
    request<{ options: PublicKeyCredentialRequestOptionsJSON; handle: string }>('POST', '/account/passkeys/confirm/options'),
  passkeyLoginOptions: () =>
    request<{ options: PublicKeyCredentialRequestOptionsJSON; handle: string }>('POST', '/auth/passkey/options'),
  passkeyLoginVerify: (handle: string, response: AuthenticationResponseJSON) =>
    request<{ userId: string } | { mfaRequired: true; ticket: string }>('POST', '/auth/passkey/verify', { handle, response }),
  version: () =>
    request<{ current: string; latest: string | null; updateAvailable: boolean; releaseUrl: string | null; build: string | null }>(
      'GET',
      '/version',
    ),
  projects: () => request<{ projects: Project[] }>('GET', '/projects'),
  // Platform staff (instance-wide developers/admins) live under /admin/users.
  listMembers: () => request<{ members: OrgMember[] }>('GET', '/admin/users'),
  removeMember: (userId: string) =>
    request<void>('DELETE', `/admin/users/${encodeURIComponent(userId)}`),
  // Invites: a platform-staff (developer) invite and a project-scoped (client) invite.
  // The raw token is returned ONCE; the UI builds an invite link from it.
  inviteDeveloper: (email: string, role?: string) =>
    request<{ invite: Invite; token: string }>('POST', '/admin/invites', {
      email,
      ...(role ? { role } : {}),
    }),
  inviteClient: (projectId: string, email: string) =>
    request<{ invite: Invite; token: string }>('POST', `/projects/${projectId}/invites`, { email }),
  /** Platform-staff invites (instance-wide). */
  listInvites: () => request<{ invites: Invite[] }>('GET', '/admin/invites'),
  /** Approve a pending STAFF invite without the link. `password` (temporary — see
   *  {@link IssuedPassword}) only when the account was created. */
  approveStaffInvite: (inviteId: string) =>
    request<{ email: string; userId: string; created: boolean } & Partial<IssuedPassword>>(
      'POST',
      `/admin/invites/${encodeURIComponent(inviteId)}/approve`,
    ),
  /** Issue a fresh, temporary password for another staff account. Returned once — only the hash is stored. */
  resetStaffPassword: (userId: string, revokeMemberTokens?: boolean) =>
    request<{ email: string | null; revokedMemberTokens: number } & IssuedPassword>(
      'POST',
      `/admin/users/${encodeURIComponent(userId)}/password`,
      revokeMemberTokens !== undefined ? { revokeMemberTokens } : undefined,
    ),
  /** A project's pending (client) invites. */
  listProjectInvites: (projectId: string) =>
    request<{ invites: Invite[] }>('GET', `/projects/${projectId}/invites`),
  revokeInvite: (id: string) =>
    request<void>('DELETE', `/invites/${encodeURIComponent(id)}`),
  peekInvite: (token: string) =>
    request<{ invite: InvitePeek }>('GET', `/invites/peek?token=${encodeURIComponent(token)}`),
  acceptInvite: (token: string) =>
    // `projectId` is null for a platform-staff invite (which sets the user's platform role).
    request<{ projectId: string | null; role: Role }>('POST', '/invites/accept', { token }),
  // Project clients (project-scoped members).
  listProjectMembers: (projectId: string) =>
    request<{ members: OrgMember[] }>('GET', `/projects/${projectId}/members`),
  removeProjectMember: (projectId: string, userId: string) =>
    request<void>('DELETE', `/projects/${projectId}/members/${encodeURIComponent(userId)}`),
  /** Approve a pending invite WITHOUT the link. `password` comes back only when the account was created
   *  by this call — an existing account is granted access and keeps its own credential. Shown once. */
  approveProjectInvite: (projectId: string, inviteId: string) =>
    request<{ email: string; userId: string; created: boolean } & Partial<IssuedPassword>>(
      'POST',
      `/projects/${projectId}/invites/${encodeURIComponent(inviteId)}/approve`,
    ),
  /** Issue a fresh, temporary password for a project member. Returned once — only the hash is stored. */
  resetProjectMemberPassword: (projectId: string, userId: string) =>
    request<{ email: string | null } & IssuedPassword>(
      'POST',
      `/projects/${projectId}/members/${encodeURIComponent(userId)}/password`,
    ),
  createProject: (name: string, slug: string) =>
    request<{ project: Project }>('POST', '/projects', { name, slug }),
  /** Rename a project's display NAME and/or its SLUG (owner-only). A slug change rewrites media refs + moves
   *  media on the server; the callers refresh the project list afterwards (the id is unchanged). */
  updateProject: (id: string, patch: { name?: string; slug?: string }) =>
    request<{ project: Project }>('PATCH', `/projects/${id}`, patch),
  /** SOFT-delete (recoverable): hides the project everywhere; an admin can restore or permanently reap it. */
  deleteProject: (id: string) => request<void>('DELETE', `/projects/${id}`),
  /** Admin: every soft-deleted project (for the "deleted projects" management surface). */
  listDeletedProjects: () => request<{ projects: DeletedProject[] }>('GET', '/admin/deleted-projects'),
  /** Admin: un-delete a soft-deleted project (its rows + artifacts were retained). */
  restoreProject: (id: string) =>
    request<void>('POST', `/admin/deleted-projects/${encodeURIComponent(id)}/restore`),
  /** Admin: PERMANENTLY delete a soft-deleted project — rows, files, and orphaned client accounts. */
  reapProject: (id: string) => request<void>('DELETE', `/admin/deleted-projects/${encodeURIComponent(id)}`),
  /** Admin: permanently delete EVERY soft-deleted project. Returns how many were reaped. */
  reapAllDeletedProjects: () => request<{ reaped: number }>('DELETE', '/admin/deleted-projects'),
  listPages: (projectId: string) =>
    request<{ items: Page[] }>('GET', `/projects/${projectId}/content/page`),
  /** Run a Lighthouse page-speed + SEO audit of one page (deploy-equivalent build). Defaults to mobile. */
  /**
   * Audit a page. With no `formFactor` the server runs BOTH devices inside ONE build + serve and
   * returns them keyed by device — the build is the expensive half, so asking for both costs barely
   * more than asking for one, and the author gets both numbers without a second wait.
   */
  pagespeedAudit: (projectId: string, pageId: string) =>
    request<PagespeedAuditPair>(
      'GET',
      `/projects/${projectId}/pagespeed-audit/${encodeURIComponent(pageId)}`,
    ),
  getPage: (projectId: string, id: string) =>
    request<{ item: Page; version?: string }>('GET', `/projects/${projectId}/content/page/${encodeURIComponent(id)}`),
  /** `baseVersion` is the version the caller's buffer was built from — pass it from a long-lived editor
   *  so a sibling surface's write cannot make a stale save look current. */
  putPage: (projectId: string, page: Page, baseVersion?: string | null) =>
    request<{ item: Page; version?: string }>('PUT', `/projects/${projectId}/content/page/${page.id}`, page, { version: baseVersion }),
  deletePage: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/content/page/${id}`),

  // --- multilingual locale management (see docs/i18n-content-model.md) ---
  // Add a translation target: scaffolds an inherit-mode variant of every default-language page.
  addLocale: (projectId: string, locale: string) =>
    request<{ locale: string; created: number; pages: Page[] }>('POST', `/projects/${projectId}/locales`, { locale }),
  // Remove a translation target: cascade-deletes every page in that language.
  // Set one project-translation cell (website.translations[key][locale]) — the inline data-sw-translate
  // editor. An empty value clears the cell (reverting to the default-language string).
  setTranslation: (projectId: string, key: string, locale: string, value: string) =>
    request<{ key: string; locale: string; value: string }>(
      'PUT',
      `/projects/${projectId}/translations`,
      { key, locale, value },
    ),
  // Set one website.data leaf (a dotted path WITHIN website.data) — the inline {{sw-control
  // target="website.data.<path>"}} editor. A GLOBAL store, so the edit applies site-wide.
  setWebsiteData: (projectId: string, key: string, value: string) =>
    request<{ key: string; value: string }>('PUT', `/projects/${projectId}/website-data`, { key, value }),
  removeLocale: (projectId: string, locale: string) =>
    request<{ locale: string; removed: number }>('DELETE', `/projects/${projectId}/locales/${encodeURIComponent(locale)}`),
  // Change the MAIN (default) language by re-labelling it to a NOT-yet-active locale code (the old
  // default is replaced in the locales list). Relabel only — no content is translated/migrated.
  setDefaultLocale: (projectId: string, locale: string) =>
    request<{ defaultLocale: string; locales: string[] }>('PUT', `/projects/${projectId}/locales/default`, { locale }),
  // Make an existing default-language page available in all (or the given) languages.
  translatePage: (projectId: string, pageId: string, locales?: string[]) =>
    request<{ created: number; pages: Page[] }>(
      'POST',
      `/projects/${projectId}/pages/${encodeURIComponent(pageId)}/translate`,
      locales ? { locales } : {},
    ),
  // Delete a page across the languages that INHERIT its code (forked/template variants are kept).
  deletePageGroup: (projectId: string, pageId: string) =>
    request<{ removed: string[]; kept: string[] }>(
      'POST',
      `/projects/${projectId}/pages/${encodeURIComponent(pageId)}/delete-group`,
    ),

  // Full-parity live preview: POST the (draft) page; the server renders it through the
  // isolated worker WITH the project skeleton slots, website head/critical CSS, and the
  // page's {{edit}} content — the same document publish produces. `token` loads the doc
  // via an iframe `src` (opaque-origin sandbox CSP), never `srcDoc`.
  // `slots` overrides the SAVED chrome for this render — how the skeleton-slot editor previews the
  // markup being typed (without it a slot editor could only ever show what was last written). The
  // server validates an override with the same gate a settings save uses.
  preview: (projectId: string, page: Page, slots?: Record<string, string>) =>
    request<{ html: string; token: string; slug: string }>(
      'POST',
      `/projects/${projectId}/preview`,
      slots ? { ...page, slots } : page,
    ),

  // --- templates (reusable code-first page layouts; globals ship in @sitewright/core) ---
  listTemplates: (projectId: string) =>
    request<{ items: Template[] }>('GET', `/projects/${projectId}/content/template`),
  getTemplate: (projectId: string, id: string) =>
    request<{ item: Template }>('GET', `/projects/${projectId}/content/template/${encodeURIComponent(id)}`),
  putTemplate: (projectId: string, template: Template) =>
    request<{ item: Template }>('PUT', `/projects/${projectId}/content/template/${encodeURIComponent(template.id)}`, template),
  deleteTemplate: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/content/template/${encodeURIComponent(id)}`),

  // --- image maps (interactive hotspot maps; embedded with {{sw-imagemap "id"}}) ---
  /** URL of the map-only preview document — the map alone, no site chrome (iframe `src`). */
  imageMapPreviewUrl: (projectId: string, ref: { map: string } | { template: string }): string => {
    const q = 'map' in ref ? `map=${encodeURIComponent(ref.map)}` : `template=${encodeURIComponent(ref.template)}`;
    return `${BASE}/projects/${projectId}/imagemaps/preview?${q}`;
  },
  listImageMaps: (projectId: string) =>
    request<{ items: ImageMap[] }>('GET', `/projects/${projectId}/content/imagemap`),
  getImageMap: (projectId: string, id: string) =>
    request<{ item: ImageMap }>('GET', `/projects/${projectId}/content/imagemap/${encodeURIComponent(id)}`),
  putImageMap: (projectId: string, map: ImageMap) =>
    request<{ item: ImageMap }>('PUT', `/projects/${projectId}/content/imagemap/${encodeURIComponent(map.id)}`, map),
  deleteImageMap: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/content/imagemap/${encodeURIComponent(id)}`),
  /** The bundled starter templates (metadata only — platform data, not project-scoped). */
  listImageMapTemplates: () => request<{ templates: ImageMapTemplate[] }>('GET', '/authoring/imagemaps'),
  /** Materialise a template INTO a project: its images are copied into the project's own media
   *  library and the config rewritten, so the new map references nothing on the platform. */

  // --- snippets (code-first reusable Handlebars partials, included via {{> name}}) ---
  listSnippets: (projectId: string) =>
    request<{ items: Snippet[] }>('GET', `/projects/${projectId}/content/snippet`),
  putSnippet: (projectId: string, snippet: Snippet) =>
    request<{ item: Snippet }>('PUT', `/projects/${projectId}/content/snippet/${encodeURIComponent(snippet.id)}`, snippet),
  deleteSnippet: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/content/snippet/${encodeURIComponent(id)}`),

  // --- GLOBAL library (instance-wide; read by everyone, written only by an instance admin) ---
  listGlobalSnippets: () => request<{ items: Snippet[] }>('GET', '/global/snippet'),
  putGlobalSnippet: (snippet: Snippet) =>
    request<{ item: Snippet }>('PUT', `/admin/global/snippet/${encodeURIComponent(snippet.id)}`, snippet),
  deleteGlobalSnippet: (id: string) => request<void>('DELETE', `/admin/global/snippet/${encodeURIComponent(id)}`),
  // --- system Widgets (managed, data-backed drop-ins; the catalog the Widgets rail browses) ---
  listWidgets: () => request<{ widgets: WidgetCatalogEntry[] }>('GET', '/authoring/widgets'),
  /** The "fork existing effect" snippets for the Website-settings custom-code editors. */
  listEffectForks: () => request<EffectForks>('GET', '/authoring/effect-forks'),
  /** The compiled button-preview stylesheet (.btn baseline + all effect/shape/accent utilities) for the Button-effects modal. */
  buttonPreviewCss: () => request<{ css: string }>('GET', '/authoring/button-preview-css'),
  /** Same-origin URL of the Library "Parallax" builder's live preview DOCUMENT, used as the iframe
   *  `src` (NOT srcDoc) so it loads under the route's `sandbox allow-scripts` CSP and the runtime
   *  actually runs. `query` is a pre-built, encoded query string (the channel knobs). */
  parallaxPreviewUrl: (query: string) => `${BASE}/authoring/parallax-preview${query ? `?${query}` : ''}`,

  /** The SVG-animation builder preview doc URL (same sandbox-CSP route pattern as the parallax preview;
   *  loaded via iframe `src`). Config is pushed live via postMessage, so no query is needed. */
  svgAnimPreviewUrl: (query: string) => `${BASE}/authoring/svg-preview${query ? `?${query}` : ''}`,

  /** The SVG Animation Studio's live canvas doc URL (same sandbox-CSP route; content pushed via postMessage). */
  svgStudioPreviewUrl: () => `${BASE}/authoring/svg-studio-preview`,

  listGlobalTemplates: () => request<{ items: Template[] }>('GET', '/global/template'),
  putGlobalTemplate: (template: Template) =>
    request<{ item: Template }>('PUT', `/admin/global/template/${encodeURIComponent(template.id)}`, template),
  deleteGlobalTemplate: (id: string) => request<void>('DELETE', `/admin/global/template/${encodeURIComponent(id)}`),

  // --- the booking set-up singleton (resources + offerings); absent until first written ---
  getBooking: (projectId: string) =>
    request<{ item: BookingConfig; version?: string }>('GET', `/projects/${projectId}/content/booking/booking`),
  // --- the project's notes for agents (a singleton; absent until first written) ---
  getAgentNotes: (projectId: string) =>
    request<{ item: AgentNotes; version?: string }>('GET', `/projects/${projectId}/content/agent_notes/agent_notes`),
  /** A full replace. `baseVersion` is the version the text was read at, so a note an agent wrote meanwhile is refused, not lost. */
  putAgentNotes: (projectId: string, notes: AgentNotes, baseVersion?: string | null) =>
    request<{ item: AgentNotes; version?: string }>('PUT', `/projects/${projectId}/content/agent_notes/agent_notes`, notes, { version: baseVersion }),
  /** The Bookings tab: upcoming bookings and requests, the requests alone, or the past ones still kept. */
  listBookings: (projectId: string, view: 'upcoming' | 'requests' | 'past' = 'upcoming') =>
    request<BookingList>('GET', `/projects/${projectId}/bookings?view=${view}`),
  /**
   * The business's answers. Each sends the customer's mail, and the calendars' where the booking is in them. A paid
   * booking cancelled is refunded: `refund` says whether it was, or is the business's to do (`manual`).
   */
  answerBooking: (projectId: string, id: string, answer: 'accept' | 'decline' | 'cancel') =>
    request<{ ok: true; booking: BookingItem | null; refund?: 'refunded' | 'manual' }>('POST', `/projects/${projectId}/bookings/${encodeURIComponent(id)}/${answer}`),
  /** A full replace. `baseVersion` is the version the form was built from, so a concurrent edit is refused, not lost. */
  putBooking: (projectId: string, config: BookingConfig, baseVersion?: string | null) =>
    request<{ item: BookingConfig; version?: string }>('PUT', `/projects/${projectId}/content/booking/booking`, config, { version: baseVersion }),
  /** The resources' outside calendars. Writers only (a 403 for anyone else). */
  listBookingCalendars: (projectId: string) => request<{ calendars: BookingCalendar[] }>('GET', `/projects/${projectId}/booking/calendars`),
  /** Connects a calendar to a resource of the SAVED set-up, and reads it at once. */
  connectBookingCalendar: (
    projectId: string,
    body:
      | { resourceId: string; name: string; url: string }
      | { kind: 'caldav'; resourceId: string; name: string; url: string; username: string; password: string; writes?: boolean }
      | { kind: 'google'; resourceId: string; name: string; calendarId: string; writes?: boolean },
  ) =>
    request<BookingCalendarReading>('POST', `/projects/${projectId}/booking/calendars`, body),
  /** A CalDAV account's calendars, to pick one to connect. Nothing is stored. */
  discoverBookingCalDav: (projectId: string, body: { url: string; username: string; password: string }) =>
    request<{ calendars: Array<{ url: string; name: string }> }>('POST', `/projects/${projectId}/booking/calendars/discover`, body),
  /**
   * The address a Google calendar is shared with (the platform's service account), or null without one; and the
   * project's proof code, which goes into the calendar's description to prove the calendar is the project's own.
   */
  getBookingGoogle: (projectId: string) => request<{ serviceAccount: string | null; proofCode: string | null }>('GET', `/projects/${projectId}/booking/google`),
  /** A CalDAV calendar takes the bookings, or stops taking them (what is in it stays). */
  setBookingCalendarWrites: (projectId: string, id: string, writes: boolean) =>
    request<{ calendar: BookingCalendar }>('PATCH', `/projects/${projectId}/booking/calendars/${encodeURIComponent(id)}`, { writes }),
  /** Reads a calendar again now, whatever is cached. */
  testBookingCalendar: (projectId: string, id: string) =>
    request<BookingCalendarReading>('POST', `/projects/${projectId}/booking/calendars/${encodeURIComponent(id)}/test`, {}),
  removeBookingCalendar: (projectId: string, id: string) => request<{ ok: true }>('DELETE', `/projects/${projectId}/booking/calendars/${encodeURIComponent(id)}`),
  /** The bookings feed's address, or null while it is off. */
  getBookingFeed: (projectId: string) => request<{ feed: BookingFeed | null }>('GET', `/projects/${projectId}/booking/feed`),
  /** Switches the feed on, or gives it a new address: the previous one stops working. */
  renewBookingFeed: (projectId: string) => request<{ feed: BookingFeed }>('POST', `/projects/${projectId}/booking/feed`, {}),
  disableBookingFeed: (projectId: string) => request<{ ok: true }>('DELETE', `/projects/${projectId}/booking/feed`),

  // --- project settings singleton (Corporate Identity + website + locales) ---
  getSettings: (projectId: string) =>
    request<{ item: SettingsBundle; version?: string }>('GET', `/projects/${projectId}/content/settings/settings`),
  /** `baseVersion` is the version the settings FORM was built from. Passing it is what stops the
   *  Critical CSS shortcut's merge write from re-arming the guard under this form. */
  putSettings: (projectId: string, bundle: SettingsBundle, baseVersion?: string | null) =>
    request<{ item: SettingsBundle; version?: string }>(
      'PUT',
      `/projects/${projectId}/content/settings/settings`,
      bundle,
      { version: baseVersion },
    ),
  /**
   * PATCH a few `website.*` fields, leaving every other setting alone (`?merge=1`, deep-merged server
   * side). For a caller that owns ONE field and never loaded the rest — the Critical CSS shortcut, say.
   * `putSettings` REPLACES the whole singleton, so using it from such a caller would silently wipe
   * whatever it didn't happen to be holding.
   */
  patchWebsiteSettings: (projectId: string, patch: Partial<WebsiteSettings>) =>
    request<{ item: SettingsBundle }>(
      'PUT',
      `/projects/${projectId}/content/settings/settings?merge=1`,
      { website: patch },
    ),

  // --- content revision history (any revisioned kind: page/template/snippet/translation/dataset/entry/form/settings) ---
  listRevisions: (projectId: string, kind: string, id: string, dataset?: string) =>
    request<{ items: RevisionMeta[] }>(
      'GET',
      `/projects/${projectId}/content/${kind}/${encodeURIComponent(id)}/revisions${dataset ? `?dataset=${encodeURIComponent(dataset)}` : ''}`,
    ),
  getRevision: (projectId: string, kind: string, id: string, revId: string) =>
    request<{ revision: RevisionMeta & { data: unknown } }>(
      'GET',
      `/projects/${projectId}/content/${kind}/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revId)}`,
    ),
  // For kind 'entry', `dataset` (its owning slug) is REQUIRED — an entry id repeats across datasets, so
  // restore must address the right one. Other kinds are project-global and ignore it.
  restoreRevision: (projectId: string, kind: string, id: string, revId: string, dataset?: string) =>
    request<{ item: unknown }>(
      'POST',
      `/projects/${projectId}/content/${kind}/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revId)}/restore${dataset ? `?dataset=${encodeURIComponent(dataset)}` : ''}`,
    ),
  /** The built-in statistics for a range of UTC days, optionally narrowed to a device and/or country. */
  getStats: (projectId: string, q: StatsQuery) => {
    const params = new URLSearchParams({ from: q.from, to: q.to });
    if (q.device) params.set('device', q.device);
    if (q.country) params.set('country', q.country);
    return request<SiteStats>('GET', `/projects/${projectId}/stats?${params.toString()}`);
  },
  // --- keyword rank tracking: anyone on the project reads; agency staff manage (the server enforces it) ---
  /** Which search engines have numbers for the project's site (verified in the Search engines tile). Asks none of them. */
  getSearchPerformanceAvailability: (projectId: string) => request<SearchPerformanceAvailability>('GET', `/projects/${projectId}/search-performance/available`),
  /** The site's search numbers at one search engine for the last `days` days (kept by the server for an hour), with every row it read. */
  getSearchPerformance: (projectId: string, service: WebmasterService, days: SearchPerformancePeriod) =>
    request<SearchPerformanceView>('GET', `/projects/${projectId}/search-performance?service=${service}&days=${days}&limit=${SEARCH_PERFORMANCE_MAX}`),
  /** One page's or one search's numbers over the same days. */
  getSearchPerformanceDetails: (projectId: string, service: WebmasterService, days: SearchPerformancePeriod, subject: { by: 'page' | 'query'; key: string }) =>
    request<SearchPerformanceDetails>(
      'GET',
      `/projects/${projectId}/search-performance/details?${new URLSearchParams({ service, days: String(days), limit: String(SEARCH_PERFORMANCE_MAX), [subject.by]: subject.key }).toString()}`,
    ),
  getRankings: (projectId: string, q: RankingsQuery = {}) => {
    const params = new URLSearchParams();
    if (q.from) params.set('from', q.from);
    if (q.to) params.set('to', q.to);
    const qs = params.toString();
    return request<ProjectRankings>('GET', `/projects/${projectId}/rankings${qs ? `?${qs}` : ''}`);
  },
  putRankSettings: (projectId: string, body: RankProjectSettingsInput) =>
    request<{ tracking: ProjectRankings['tracking'] }>('PUT', `/projects/${projectId}/rankings/settings`, body),
  addRankKeywords: (projectId: string, body: RankKeywordsInput) =>
    request<{ added: number; existing: number }>('POST', `/projects/${projectId}/rankings/keywords`, body),
  setRankKeywordPaused: (projectId: string, keywordId: string, paused: boolean) =>
    request<{ ok: true }>('PATCH', `/projects/${projectId}/rankings/keywords/${encodeURIComponent(keywordId)}`, { paused }),
  removeRankKeyword: (projectId: string, keywordId: string) =>
    request<{ ok: true }>('DELETE', `/projects/${projectId}/rankings/keywords/${encodeURIComponent(keywordId)}`),
  checkRankingsNow: (projectId: string) => request<RankPassReport>('POST', `/projects/${projectId}/rankings/check`),
  searchRankLocations: (country: string, q: string) =>
    request<{ locations: RankLocationOption[] }>(
      'GET',
      `/rank-tracking/locations?${new URLSearchParams({ country, q }).toString()}`,
    ),
  /**
   * The project-wide activity feed (History view), newest first. `kind` / `op` / `q` (a search of the
   * row's name) filter it together; `cursor` is the previous page's `nextCursor` (null = the end).
   */
  listProjectRevisions: (projectId: string, opts: ProjectRevisionQuery = {}) => {
    const q = new URLSearchParams();
    if (opts.kind) q.set('kind', opts.kind);
    if (opts.op) q.set('op', opts.op);
    if (opts.q) q.set('q', opts.q);
    if (opts.limit) q.set('limit', String(opts.limit));
    if (opts.cursor) q.set('cursor', opts.cursor);
    const qs = q.toString();
    return request<ProjectRevisionPage>(
      'GET',
      `/projects/${projectId}/revisions${qs ? `?${qs}` : ''}`,
    );
  },

  // --- Google fonts: download a family's weights → self-host as a kind:'font' library asset ---
  selectFont: (projectId: string, family: string, weights: number[], folder = '') =>
    request<{ item: MediaAsset }>('POST', `/projects/${projectId}/fonts/select`, { family, weights, folder }),

  // --- Local font upload: a font file (magic-byte validated) → a kind:'font' library asset ---
  uploadFont: async (
    projectId: string,
    file: File,
    meta: { family: string; weight: number; style: 'normal' | 'italic'; fallback: string; folder?: string },
  ): Promise<{ item: MediaAsset }> => {
    const form = new FormData();
    form.append('file', file);
    // Font metadata + folder ride as query params (the multipart config admits no extra fields).
    const qs = new URLSearchParams({ family: meta.family, weight: String(meta.weight), style: meta.style, fallback: meta.fallback });
    if (meta.folder) qs.set('folder', meta.folder);
    const res = await fetch(`${BASE}/projects/${projectId}/media?${qs.toString()}`, {
      method: 'POST',
      credentials: 'include',
      body: form, // the browser sets multipart/form-data with the boundary
    });
    if (!res.ok) throw await errorFromResponse(res);
    return (await res.json()) as { item: MediaAsset };
  },

  // --- page translations (per-locale content overrides) ---
  listTranslations: (projectId: string) =>
    request<{ items: PageTranslation[] }>('GET', `/projects/${projectId}/content/translation`),
  putTranslation: (projectId: string, translation: PageTranslation) =>
    request<{ item: PageTranslation }>(
      'PUT',
      `/projects/${projectId}/content/translation/${encodeURIComponent(translation.id)}`,
      translation,
    ),
  deleteTranslation: (projectId: string, id: string) =>
    request<void>(
      'DELETE',
      `/projects/${projectId}/content/translation/${encodeURIComponent(id)}`,
    ),

  // --- project API keys (bearer tokens for the CLI / MCP bridge) ---
  listApiKeys: (projectId: string) =>
    request<{ items: ApiKeyView[] }>('GET', `/projects/${projectId}/api-keys`),
  /** Active agent connections (PATs + live OAuth/MCP sessions) — the AI agent details modal + indicator. */
  listAgentConnections: (projectId: string) =>
    request<{ items: AgentConnection[] }>('GET', `/projects/${projectId}/agent-connections`),
  /** Disconnect one connection (revokes a PAT, or fully severs an OAuth session for the project). */
  disconnectAgent: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/agent-connections/${encodeURIComponent(id)}`),
  /**
   * Resolve a changed page entity (a content id from the SSE stream) to its preview ROUTE, so the
   * live-preview surface can auto-navigate to the page an agent just created/edited. `{ path: null }`
   * for a non-page entity or a routeless page (the surface then just reloads the current page).
   */
  previewLocate: (projectId: string, entity: string) =>
    request<{ path: string | null }>('GET', `/projects/${projectId}/preview-locate?entity=${encodeURIComponent(entity)}`),
  /**
   * The SIGNED, share-able preview base (`/preview/<id>/<sig>/`) — members-only to mint. With `asOf` (UTC ISO):
   * the preview AS OF that moment (scheduled pages, entries and elements as they will be then), its own base.
   *
   * Also reports any page the draft build could not render. Those pages still SERVE (an error
   * document naming the problem, in place of the page), so the preview is never stale — this is how
   * the shell can say so while the author is looking at a page that is perfectly fine.
   */
  previewBase: (projectId: string, asOf?: string) =>
    request<{ base: string; asOf?: string; failed?: string; pageFailures?: Array<{ page: string; path: string; message: string }> }>(
      'GET',
      `/projects/${projectId}/preview-url${asOf ? `?asOf=${encodeURIComponent(asOf)}` : ''}`,
    ),
  /** What the in-flight draft build is doing, for the preview shell's loading pill. Non-blocking —
   *  `previewBase` itself waits for the whole build, so this is the only way to narrate that wait. */
  previewProgress: (projectId: string) =>
    request<{ building: boolean; phase?: string; done?: number; total?: number }>(
      'GET',
      `/projects/${projectId}/preview-progress`,
    ),
  /** Revocable, stable SHARE links for the draft preview (viewable by UNAUTHENTICATED clients). */
  listPreviewShares: (projectId: string) =>
    request<{ defaultExpiryDays: number; items: Array<{ id: string; label: string; createdAt: number; url: string; expiresAt?: number; expired?: boolean }> }>(
      'GET',
      `/projects/${projectId}/preview-shares`,
    ),
  createPreviewShare: (projectId: string, label: string, expiry: { expiryDays?: number; expiresAt?: number } = {}) =>
    request<{ id: string; label: string; createdAt: number; url: string; expiresAt?: number }>('POST', `/projects/${projectId}/preview-shares`, { label, ...expiry }),
  deletePreviewShare: (projectId: string, shareId: string) =>
    request<{ ok: boolean }>('DELETE', `/projects/${projectId}/preview-shares/${shareId}`),
  /** Member-safe agent presence COUNT for the preview surface's pill (no connection details). */
  agentPresence: (projectId: string) =>
    request<{ connected: number }>('GET', `/projects/${projectId}/agent-presence`),
  createApiKey: (projectId: string, body: CreateApiKeyBody) =>
    request<{ token: string; key: ApiKeyView }>('POST', `/projects/${projectId}/api-keys`, body),
  deleteApiKey: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/api-keys/${encodeURIComponent(id)}`),
  /** The signed-in member's own member tokens, plus the most projects any one token may create a day. */
  listMemberTokens: () =>
    request<{ items: MemberTokenView[]; dailyProjectMax: number }>('GET', '/account/member-tokens'),
  createMemberToken: (body: CreateMemberTokenBody) =>
    request<{ token: string; key: MemberTokenView }>('POST', '/account/member-tokens', body),
  deleteMemberToken: (id: string) =>
    request<void>('DELETE', `/account/member-tokens/${encodeURIComponent(id)}`),
  /** Every member token on the instance, with its owner. Instance admins only. */
  listAllMemberTokens: () =>
    request<{ items: MemberTokenAdminView[]; dailyProjectMax: number }>('GET', '/admin/member-tokens'),
  /** Revoke anyone's member token. Instance admins only. */
  revokeMemberTokenAsAdmin: (id: string) =>
    request<void>('DELETE', `/admin/member-tokens/${encodeURIComponent(id)}`),

  // --- datasets ---
  listDatasets: (projectId: string) =>
    request<{ items: Dataset[] }>('GET', `/projects/${projectId}/content/dataset`),
  getDataset: (projectId: string, id: string) =>
    request<{ item: Dataset }>('GET', `/projects/${projectId}/content/dataset/${encodeURIComponent(id)}`),
  putDataset: (projectId: string, dataset: Dataset) =>
    request<{ item: Dataset }>('PUT', `/projects/${projectId}/content/dataset/${encodeURIComponent(dataset.id)}`, dataset),
  deleteDataset: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/content/dataset/${encodeURIComponent(id)}`),
  /**
   * Rename a dataset's slug. Its entries always move. `cascade` also rewrites every reference to it — page,
   * template, snippet and header/footer sources, reference fields, data files, values picked in a dataset
   * dropdown — and renames its language copies (`<slug>_<locale>`). 409 (nothing changed) when a resulting
   * slug is taken, a language would switch to an existing `<new>_<locale>`, or a widget / shared library
   * template the site uses reads the dataset by name.
   */
  renameDataset: (projectId: string, id: string, slug: string, cascade: boolean) =>
    request<{
      oldSlug: string;
      newSlug: string;
      cascaded: boolean;
      entriesUpdated: number;
      pagesUpdated: number;
      templatesUpdated: number;
      snippetsUpdated: number;
      /** The website settings (a header/footer slot, a data file, a picked value) named the dataset. */
      settingsUpdated: boolean;
      /** Datasets OTHER than the renamed ones whose reference fields were repointed. */
      referencesUpdated: number;
      localeCopiesRenamed: Array<{ oldSlug: string; newSlug: string }>;
      /** `<old>_<x>` datasets that kept their name (a language the site lacks, or every copy without cascade). */
      localeCopiesNotRenamed: string[];
    }>(
      'POST',
      `/projects/${projectId}/datasets/${encodeURIComponent(id)}/rename`,
      { slug, cascade },
    ),

  // --- entries ---
  /**
   * Entries — SCOPE THIS. Unscoped it returns every dataset's rows with their full values: measured at
   * 1.85 MB on a project with 886 entries, fetched again on every reload of the screen. Pass the dataset
   * slug whenever the caller only cares about one collection (the usual case).
   */
  listEntries: (projectId: string, dataset?: string) =>
    request<{ items: Entry[] }>(
      'GET',
      `/projects/${projectId}/content/entry${dataset ? `?dataset=${encodeURIComponent(dataset)}` : ''}`,
    ),
  /**
   * Rewrite the sibling order of many entities in ONE request.
   *
   * ★ Only for a RE-SPACE. The ordinary move takes the midpoint between its neighbours and is a single
   * putPage/putEntry; this exists because a re-space touches the whole group, and doing that as N
   * individual PUTs meets the content route's 60/min limit and leaves the group half-moved.
   */
  reorderContent: (projectId: string, kind: 'page' | 'entry', items: Array<{ id: string; order: number }>, dataset?: string) =>
    request<{ updated: number }>('POST', `/projects/${projectId}/content/${kind}/reorder`, {
      items,
      ...(dataset ? { dataset } : {}),
    }),
  /** How many entries a dataset holds, without materialising any of them (reads `total` off one row). */
  countEntries: async (projectId: string, dataset: string): Promise<number> => {
    const res = await request<{ items: Entry[]; total: number }>(
      'GET',
      `/projects/${projectId}/content/entry?dataset=${encodeURIComponent(dataset)}&limit=1&summary=1`,
    );
    return res.total;
  },
  // An entry id is only unique WITHIN its dataset, so read/delete carry the owning dataset slug as
  // `?dataset=`; put derives it from the entry body (entry.dataset).
  getEntry: (projectId: string, id: string, dataset: string) =>
    request<{ item: Entry; version?: string }>('GET', `/projects/${projectId}/content/entry/${encodeURIComponent(id)}?dataset=${encodeURIComponent(dataset)}`),
  /** `baseVersion` — the version this row was loaded at; see putSettings. */
  putEntry: (projectId: string, entry: Entry, baseVersion?: string | null) =>
    request<{ item: Entry; version?: string }>('PUT', `/projects/${projectId}/content/entry/${encodeURIComponent(entry.id)}`, entry, { version: baseVersion }),
  deleteEntry: (projectId: string, id: string, dataset: string) =>
    request<void>('DELETE', `/projects/${projectId}/content/entry/${encodeURIComponent(id)}?dataset=${encodeURIComponent(dataset)}`),

  // --- media ---
  listMedia: (projectId: string, kind?: 'image' | 'file' | 'font') =>
    request<{ items: MediaAsset[] }>('GET', `/projects/${projectId}/media${kind ? `?kind=${kind}` : ''}`),
  uploadMedia: async (projectId: string, file: File, folder = ''): Promise<{ item: MediaAsset }> => {
    const form = new FormData();
    form.append('file', file);
    // The virtual folder rides as a query param (the multipart config admits no extra fields).
    const qs = folder ? `?folder=${encodeURIComponent(folder)}` : '';
    const res = await fetch(`${BASE}/projects/${projectId}/media${qs}`, {
      method: 'POST',
      credentials: 'include',
      body: form, // the browser sets multipart/form-data with the boundary
    });
    if (!res.ok) throw await errorFromResponse(res);
    return (await res.json()) as { item: MediaAsset };
  },
  /**
   * REPLACE an asset's bytes in place — the id, the stored name and every URL referencing it survive,
   * so nothing has to be repointed. The receipt carries `previous` (what it was) so the caller can warn
   * about an aspect-ratio change, and `snapshotId` — the outgoing bytes, binned and restorable.
   *
   * NOT to be confused with the "Replace image" picker, which repoints an <img> at a DIFFERENT asset
   * and leaves this one alone. This one changes the file behind the asset.
   */
  replaceMediaContent: async (
    projectId: string,
    id: string,
    file: File,
  ): Promise<{ item: MediaAsset; previous: { bytes: number; width?: number; height?: number }; snapshotId: string }> => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${BASE}/projects/${projectId}/media/${encodeURIComponent(id)}/content`, {
      method: 'PUT',
      credentials: 'include',
      body: form, // the browser sets multipart/form-data with the boundary
    });
    if (!res.ok) throw await errorFromResponse(res);
    return (await res.json()) as { item: MediaAsset; previous: { bytes: number; width?: number; height?: number }; snapshotId: string };
  },
  /** Download a remote URL into the library (self-host) — returns the new asset. */
  importMediaUrl: (projectId: string, url: string, folder = '') =>
    request<{ item: MediaAsset }>('POST', `/projects/${projectId}/media/import-url`, { url, folder }),
  /**
   * Rotate and/or crop an image asset. Rotation applies FIRST, so `crop` is in the coordinates of the
   * image AS TURNED. Without `saveAs` the stored original is replaced IN PLACE (id, stored name and
   * URL unchanged, every reference keeps working); with it a NEW asset is written and the source is
   * left alone.
   */
  transformMedia: (
    projectId: string,
    id: string,
    body: {
      rotate?: 90 | 180 | 270;
      crop?: { left: number; top: number; width: number; height: number };
      format?: 'webp' | 'jpeg' | 'png';
      saveAs?: { filename: string; folder?: string };
    },
  ) => request<{ item: MediaAsset }>('POST', `/projects/${projectId}/media/${encodeURIComponent(id)}/transform`, body),
  /** Overwrite an existing SVG asset's content in place (Studio "save to the same file"); id-stable. */
  overwriteSvgMedia: (projectId: string, id: string, svg: string) =>
    request<{ item: MediaAsset }>('PUT', `/projects/${projectId}/media/${id}/svg`, { svg }),
  deleteMedia: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/media/${id}`),
  /** Move up to {@link MEDIA_BULK_DELETE_MAX} assets to the Recycle Bin in one call; what did not go is listed in `failed`. */
  deleteMediaBulk: (projectId: string, ids: string[]) =>
    request<MediaBulkDeleteResult>('POST', `/projects/${projectId}/media/bulk-delete`, { ids }),
  /** Clear the project's on-demand thumbnail cache (keeps every original; regenerated on next view). */
  pruneThumbnails: (projectId: string) =>
    request<{ removed: number }>('POST', `/projects/${projectId}/media/prune-thumbnails`, {}),
  /** Media nothing in the project refers to, with what the scan actually covered. */
  unusedMedia: (projectId: string) =>
    request<{ items: Array<MediaAsset & { onlyInHistory?: boolean }>; scanned: { assets: number; contentRows: number; globalRows: number; revisionRows: number } }>(
      'GET',
      `/projects/${projectId}/media/unused`,
    ),
  /** What this project occupies on disk, per store (reporting only — nothing enforces a quota). */
  projectStorage: (projectId: string) =>
    request<{ media: number; build: number; preview: number; sourceRefs: number; total: number; derived: number }>(
      'GET',
      `/projects/${projectId}/storage`,
    ),
  // --- media Recycle Bin (soft-delete → restore / purge) ---
  listDeletedMedia: (projectId: string) =>
    request<{ items: Array<MediaAsset & { deletedAt: number }> }>('GET', `/projects/${projectId}/media/deleted`),
  restoreMedia: (projectId: string, id: string) =>
    request<void>('POST', `/projects/${projectId}/media/${id}/restore`),
  purgeMedia: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/media/${id}/purge`),
  /** Empty the Recycle Bin — permanently purge EVERY soft-deleted asset. Returns how many were removed. */
  emptyRecycleBin: (projectId: string) =>
    request<{ purged: number }>('DELETE', `/projects/${projectId}/media/deleted`),
  /** Move (`folder`) and/or rename (`filename`) a single asset. */
  // `alt` sets the asset's alt text; '' REMOVES it (the server then falls back to the file name).
  patchMedia: (projectId: string, id: string, patch: { folder?: string; filename?: string; alt?: string }) =>
    request<{ item: MediaAsset }>('PATCH', `/projects/${projectId}/media/${id}`, patch),
  /** Duplicate an asset (optionally into another folder). */
  copyMedia: (projectId: string, id: string, folder?: string) =>
    request<{ item: MediaAsset }>('POST', `/projects/${projectId}/media/${id}/copy`, folder !== undefined ? { folder } : {}),

  // --- media folders (first-class; empty folders persist) ---
  listMediaFolders: (projectId: string) =>
    request<{ items: MediaFolderRecord[] }>('GET', `/projects/${projectId}/media/folders`),
  createMediaFolder: (projectId: string, path: string) =>
    request<{ ok: true }>('POST', `/projects/${projectId}/media/folders`, { path }),
  /**
   * Rename or move a folder (re-roots its subtree + re-files its assets one by one). `ok` is false when
   * some assets could not be re-filed — they are in `failed` and still sit under the OLD folder name.
   * (`moved`/`failed` are absent from an API older than this editor.)
   */
  renameMediaFolder: (projectId: string, from: string, to: string) =>
    request<{ ok: boolean; moved?: string[]; failed?: Array<{ id: string; error: string }> }>(
      'POST',
      `/projects/${projectId}/media/folders/rename`,
      { from, to },
    ),
  /** Copy a folder subtree (records + duplicated assets) to a new path. */
  copyMediaFolder: (projectId: string, from: string, to: string) =>
    request<{ ok: true }>('POST', `/projects/${projectId}/media/folders/copy`, { from, to }),
  /** Delete a folder recursively (its subfolders + assets + binaries). */
  deleteMediaFolder: (projectId: string, path: string) =>
    request<void>('DELETE', `/projects/${projectId}/media/folders`, { path }),

  // --- stock images (search provider-hosted photos; import = download+optimize+self-host) ---
  stockProviders: (projectId: string) =>
    request<StockProvidersStatus>('GET', `/projects/${projectId}/stock/providers`),
  /** `provider` may be a single provider or 'all' to fan out across every available one. */
  searchStock: (projectId: string, provider: StockSearchProvider, q: string, page = 1) => {
    const params = new URLSearchParams({ provider, q, page: String(page) });
    return request<StockSearchResult>('GET', `/projects/${projectId}/stock/search?${params.toString()}`);
  },
  importStock: (projectId: string, provider: StockProviderName, id: string, alt?: string, folder?: string) =>
    request<{ item: MediaAsset }>('POST', `/projects/${projectId}/stock/import`, {
      provider,
      id,
      ...(alt ? { alt } : {}),
      ...(folder ? { folder } : {}),
    }),

  // --- publishing ---
  publish: (projectId: string) =>
    request<{ release: Release; url: string | null; dirty: boolean }>('POST', `/projects/${projectId}/publish`),
  publishStatus: (projectId: string) =>
    // `dirty` = some deploy target lacks saved changes; `localHosting` = a Local Hosting deploy target exists;
    // `previewToken` = that target's soft preview-token gate (the View-live link carries it).
    // `url` is NULL unless this app is the thing serving the site (Local Hosting) — a remote FTP/SFTP/Git
    // target uploads to an origin we can't name, and with no target at all nothing serves it. `previewUrl`
    // (signed draft preview) is always present.
    request<{
      status: 'published' | 'unpublished';
      release: Release | null;
      url: string | null;
      previewUrl: string;
      dirty: boolean;
    /** When the project's content last changed — compared against each target's `lastDeployedAt`. */
    latestContentAt?: string | null;
      localHosting?: boolean;
      /** Present (true) when search engines are asked not to index `url` — a platform address, no custom domain. */
      searchHidden?: boolean;
      deployTargets?: number;
      previewToken?: string;
    }>('GET', `/projects/${projectId}/publish`),
  /** Scheduled go-live / take-down moments still to come, and the deploys past moments started. */
  getSchedule: (projectId: string) => request<ScheduleView>('GET', `/projects/${projectId}/schedule`),
  /** Try a FAILED scheduled deploy again (its failed targets only). Needs the deploy permission. */
  retryScheduleRun: (projectId: string, runId: string) =>
    request<{ ok: true }>('POST', `/projects/${projectId}/schedule/runs/${encodeURIComponent(runId)}/retry`),
  /** URL of the zip artifact (used as an <a href download> — sends the session cookie). */
  archiveUrl: (projectId: string) => `${BASE}/projects/${projectId}/publish/archive`,
  deploy: (projectId: string, config: DeployConfig) =>
    request<{ deployed: { protocol: string; files: number } }>(
      'POST',
      `/projects/${projectId}/publish/deploy`,
      config,
    ),

  // --- custom domains (Local Hosting) ---
  listProjectDomains: (projectId: string) =>
    request<{ items: ProjectDomainView[] }>('GET', `/projects/${encodeURIComponent(projectId)}/domains`),
  claimProjectDomain: (projectId: string, host: string) =>
    request<{ domain: ProjectDomainView }>('POST', `/projects/${encodeURIComponent(projectId)}/domains`, { host }),
  /** Re-check DNS. `verified: false` with a `state` is the normal "not published yet" answer, not an error. */
  verifyProjectDomain: (projectId: string, id: string) =>
    request<{ verified: boolean; state?: 'pending' | 'failed'; detail?: string; domain: ProjectDomainView }>(
      'POST',
      `/projects/${encodeURIComponent(projectId)}/domains/${encodeURIComponent(id)}/verify`,
    ),
  /** Agency staff only: mark verified without a DNS check. */
  forceVerifyProjectDomain: (projectId: string, id: string) =>
    request<{ verified: boolean; domain: ProjectDomainView }>(
      'POST',
      `/projects/${encodeURIComponent(projectId)}/domains/${encodeURIComponent(id)}/force-verify`,
    ),
  setPrimaryProjectDomain: (projectId: string, id: string) =>
    request<{ items: ProjectDomainView[] }>('PUT', `/projects/${encodeURIComponent(projectId)}/domains/${encodeURIComponent(id)}/primary`),
  releaseProjectDomain: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${encodeURIComponent(projectId)}/domains/${encodeURIComponent(id)}`),

  // --- saved deploy targets ---
  listDeployTargets: (projectId: string) =>
    request<{ items: DeployTargetView[] }>('GET', `/projects/${projectId}/deploy-targets`),
  createDeployTarget: (projectId: string, config: (DeployConfig | GitTargetConfig | LocalTargetConfig) & { name: string }) =>
    request<{ target: DeployTargetView }>('POST', `/projects/${projectId}/deploy-targets`, config),
  /** Edit a saved target in place. Protocol is immutable; omitted credentials keep the stored secret. */
  updateDeployTarget: (projectId: string, id: string, config: UpdateDeployTargetConfig) =>
    request<{ target: DeployTargetView }>('PUT', `/projects/${projectId}/deploy-targets/${id}`, config),
  /** Test a target's connection WITHOUT deploying — connect, secure, sign in, reach the directory,
   *  write and remove one small file. Works for an unsaved config, or for a saved `id` whose stored
   *  credentials fill in whatever the form left blank. */
  testDeployTarget: (projectId: string, body: DeployTestRequest) =>
    request<DeployTestResult>('POST', `/projects/${projectId}/deploy-targets/test`, body),
  deleteDeployTarget: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/deploy-targets/${id}`),
  deployToTarget: (projectId: string, id: string) =>
    request<{ deployed: { protocol: string; files: number } }>(
      'POST',
      `/projects/${projectId}/deploy-targets/${id}/deploy`,
    ),
  /**
   * Deploy a saved target while STREAMING live progress. POSTs to the SSE endpoint and parses the
   * `event:`/`data:` frames, invoking the handlers. Resolves when the stream ends. `signal` can abort.
   */
  deployTargetStream: (
    projectId: string,
    id: string,
    handlers: {
      onProgress?: (e: DeployProgressEvent) => void;
      onDone?: (deployed: StreamDoneResult) => void;
      /** `failure` carries the described cause when the server sent one — the whole point of the
       *  error frame now being more than a sentence. */
      onError?: (message: string, failure?: DeployFailure) => void;
    },
    signal?: AbortSignal,
  ): Promise<void> =>
    streamSse<DeployProgressEvent, { deployed: StreamDoneResult }>(
      `${BASE}/projects/${projectId}/deploy-targets/${id}/deploy/stream`,
      {
        onProgress: handlers.onProgress,
        onDone: handlers.onDone ? (raw) => handlers.onDone!(raw.deployed) : undefined,
        onError: handlers.onError
          ? (message, raw) => handlers.onError!(message, (raw as { failure?: DeployFailure } | undefined)?.failure)
          : undefined,
      },
      { signal },
    ),

  /**
   * Import a whole-project export ZIP as a BRAND-NEW project (staff-only), streaming progress over SSE.
   * `onDone` receives the report (new project id/slug/name + counts).
   */
  importProjectZipStream: (
    file: File,
    handlers: { onProgress?: (e: ImportProgressEvent) => void; onDone?: (report: ProjectImportReport) => void; onError?: (message: string) => void },
    signal?: AbortSignal,
  ): Promise<void> => {
    const form = new FormData();
    form.append('file', file);
    return streamSse<ImportProgressEvent, { report: ProjectImportReport }>(
      `${BASE}/projects/import/zip`,
      {
        onProgress: handlers.onProgress,
        onDone: handlers.onDone ? (raw) => handlers.onDone!(raw.report) : undefined,
        onError: handlers.onError,
      },
      { signal, init: { body: form } },
    );
  },

  /** Duplicate a project in-instance (staff-only); returns the new project. */
  duplicateProject: (projectId: string): Promise<{ project: Project }> =>
    request<{ project: Project }>('POST', `/projects/${projectId}/duplicate`),

  // --- instance admin settings (global mail / hCaptcha / enabled form modes) ---
  getInstanceSettings: () =>
    // `cookieSecretPinned` = the session-signing key is fixed via the COOKIE_SECRET env (rotation off).
    request<{ settings: InstanceSettingsPublic; cookieSecretPinned?: boolean }>('GET', '/admin/settings'),
  putInstanceSettings: (body: InstanceSettingsInput) =>
    request<{ settings: InstanceSettingsPublic }>('PUT', '/admin/settings', body),
  /** Instance-wide count of submissions still owed an email (a broken global SMTP hits every project). */
  undeliveredInstanceSubmissions: () =>
    request<{ count: number; lastError: string | null }>('GET', '/admin/submissions/undelivered'),
  /** Open a real session to the saved instance SMTP and authenticate, sending nothing. */
  testInstanceSmtp: () => request<{ ok: boolean; error?: string }>('POST', '/admin/settings/smtp/test'),
  /** Send a REAL test message through the instance SMTP. `to` is honoured for agency staff only;
   *  anyone else is served their own account address regardless of what is sent. */
  sendInstanceSmtpTest: (to?: string) =>
    request<{ ok: boolean; error?: string; to?: string }>('POST', '/admin/settings/smtp/send-test', to ? { to } : {}),
  /** Verify the platform AI provider (connectivity + model). A blank apiKey tests the stored one. */
  testInstanceAi: (body: { provider: AiProviderKind; model?: string; baseUrl?: string; apiKey?: string }) =>
    request<AiTestResult>('POST', '/admin/settings/ai/test', body),
  /** Verify a stock-image provider key with a minimal search. A blank key tests the stored one. */
  testStockKey: (body: { provider: StockKeyedProvider; key?: string }) =>
    request<{ ok: boolean; error?: string }>('POST', '/admin/settings/stock/test', body),
  /** Keyword rank tracking: which API provider runs it, the budget and what was spent. */
  getRankTracking: () => request<RankTrackingAdminView>('GET', '/admin/rank-tracking'),
  putRankTracking: (body: RankTrackingAdminInput) => request<RankTrackingAdminView>('PUT', '/admin/rank-tracking', body),
  /** API providers (DataForSEO, Apify, Bright Data): credentials (secrets as set/unset only) and allowed purposes. */
  getApiProviders: () => request<ApiProvidersAdminView>('GET', '/admin/api-providers'),
  putApiProvider: (provider: ApiProviderId, body: ApiProviderInput) => request<ApiProvidersAdminView>('PUT', `/admin/api-providers/${provider}`, body),
  deleteApiProvider: (provider: ApiProviderId) => request<ApiProvidersAdminView>('DELETE', `/admin/api-providers/${provider}`),
  /** Try a provider's STORED credentials, once per allowed purpose. */
  testApiProvider: (provider: ApiProviderId) => request<ApiProviderTestResult>('POST', `/admin/api-providers/${provider}/test`, {}),
  /** Social feeds across the instance: the monthly budget and what was spent. */
  getSocialFeedsAdmin: () => request<SocialFeedsAdminView>('GET', '/admin/social-feeds'),
  putSocialFeedsAdmin: (body: { monthlyBudgetUsd: number }) => request<SocialFeedsAdminView>('PUT', '/admin/social-feeds', body),
  /** A project's social feeds and their state (providers and spending for staff only). */
  getSocialFeeds: (projectId: string) => request<ProjectSocialFeeds>('GET', `/projects/${projectId}/social-feeds`),
  putSocialFeed: (projectId: string, channel: DataFeedChannel, body: SocialFeedInput) =>
    request<{ feed: SocialFeedView }>('PUT', `/projects/${projectId}/social-feeds/${channel}`, body),
  deleteSocialFeed: (projectId: string, channel: DataFeedChannel) => request<{ ok: true }>('DELETE', `/projects/${projectId}/social-feeds/${channel}`),
  fetchSocialFeed: (projectId: string, channel: DataFeedChannel) => request<{ feed: SocialFeedView }>('POST', `/projects/${projectId}/social-feeds/${channel}/fetch`, {}),
  /** The platform's Google service account and Bing Webmaster account: who the key belongs to, never a secret. */
  getWebmasterAccounts: () => request<WebmasterAccountsView>('GET', '/admin/webmaster-accounts'),
  /** Store, replace (`{google: {keyFile}}`, `{bing: {apiKey}}`) or remove (null); a service left out is kept. */
  putWebmasterAccounts: (body: WebmasterAccountsInput) => request<WebmasterAccountsView>('PUT', '/admin/webmaster-accounts', body),
  /** Try a STORED account, reading only. */
  testWebmasterAccount: (service: WebmasterService) => request<WebmasterTestResult>('POST', '/admin/webmaster-accounts/test', { service }),
  /** Whether a project's site is registered with the platform's Google and Bing accounts (agency staff). */
  getSiteRegistration: (projectId: string) => request<SiteRegistrationView>('GET', `/projects/${projectId}/search-engines`),
  /** Switch search engines on or off for the project; off removes the site from that account (agency staff). */
  setSiteRegistration: (projectId: string, body: SiteRegistrationToggle) =>
    request<SiteRegistrationToggleResult>('PUT', `/projects/${projectId}/search-engines`, body),
  /** The verification's first step: each switched-on search engine's tag, before the deploy that carries it. */
  prepareSiteRegistration: (projectId: string) => request<SiteRegistrationPrepareResult>('POST', `/projects/${projectId}/search-engines/prepare`),
  /** The verification's last step: one search engine confirms the tag on the live site. */
  verifySiteRegistration: (projectId: string, service: WebmasterService) =>
    request<SiteRegistrationVerifyResult>('POST', `/projects/${projectId}/search-engines/${service}/verify`),
  /** Hand the site's sitemap to a search engine that verified it (after a verification, and again on demand). */
  submitSitemap: (projectId: string, service: WebmasterService) =>
    request<SiteRegistrationActionResult>('POST', `/projects/${projectId}/search-engines/${service}/sitemap`),
  /** The Google accounts that own the site in Search Console beside the platform's service account (the whole list). */
  setSearchConsoleOwners: (projectId: string, owners: string[]) =>
    request<SiteRegistrationActionResult>('PUT', `/projects/${projectId}/search-engines/google/owners`, { owners }),
  /** Rotate the session-cookie signing key — logs EVERYONE out (incl. the caller). 409 if env-pinned. */
  rotateCookieSecret: () =>
    request<{ ok: true }>('POST', '/admin/cookie-secret/rotate'),
  /** Live storage usage: the DB size (incl. WAL sidecars) + pre-migration snapshot count/size. */
  getStorage: () =>
    request<{ dbBytes: number; statsBytes?: number; backups: { count: number; bytes: number } }>('GET', '/admin/storage'),
  /**
   * The data folder's size: all of it, the uploaded media, and the builds and previews made again when needed. A walk
   * of every file, so it can take seconds; `partial` when it stopped at its limit. `usage` is null with no data folder.
   */
  getDataFolderUsage: () =>
    request<{ usage: DataFolderUsage | null }>('GET', '/admin/storage/data-folder'),
  /** Reap pre-migration DB snapshots, keeping the newest `keepLast` (≥1). Never touches the DB itself. */
  purgeBackups: (keepLast: number) =>
    request<{ removed: number; count: number; bytes: number }>('POST', '/admin/backups/purge', { keepLast }),

  /**
   * Sweep the whole database for rows that exist but cannot be reached. READ-ONLY — it never repairs.
   * Streams one `progress` frame per check (a full sweep visits every content row of every project),
   * then `done` with the report. Pass a signal so closing the modal aborts the scan.
   */
  checkDatabaseIntegrity: (
    handlers: {
      onProgress?: (p: IntegrityProgress) => void;
      onDone?: (report: DatabaseIntegrityReport) => void;
      onError?: (message: string) => void;
    },
    signal?: AbortSignal,
  ) => streamSse<IntegrityProgress, DatabaseIntegrityReport>('/admin/integrity/stream', handlers, { signal }),

  /** Apply ONE repair from an integrity report. The server re-derives the target set before acting. */
  repairIntegrity: (input: IntegrityActionInput) =>
    request<IntegrityActionResult>('POST', '/admin/integrity/repair', input),
  /** Apply many repairs in one request ("Fix all issues"); each succeeds or fails on its own. */
  repairIntegrityBatch: (repairs: IntegrityActionInput[]) =>
    request<{ results: IntegrityBatchResult[] }>('POST', '/admin/integrity/repair-batch', { repairs }),

  // --- web forms (definitions live as `form` content) ---
  listForms: (projectId: string) =>
    request<{ items: Form[] }>('GET', `/projects/${projectId}/content/form`),
  putForm: (projectId: string, form: Form) =>
    request<{ item: Form }>(
      'PUT',
      `/projects/${projectId}/content/form/${encodeURIComponent(form.id)}`,
      form,
    ),
  deleteForm: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/content/form/${encodeURIComponent(id)}`),
  /** Which mail-delivery modes the instance admin permits (for the form-mode selector). */
  formModes: (projectId: string) =>
    request<{ formModes: FormModes }>('GET', `/projects/${projectId}/form-modes`),

  // --- per-project CAPTCHA (provider + credentials; replaced the instance-wide hCaptcha) ---
  getProjectCaptcha: (projectId: string) =>
    request<{ captcha: CaptchaPublic | null }>('GET', `/projects/${projectId}/captcha`),
  putProjectCaptcha: (projectId: string, body: CaptchaInput) =>
    request<{ captcha: CaptchaPublic }>('PUT', `/projects/${projectId}/captcha`, body),
  deleteProjectCaptcha: (projectId: string) =>
    request<void>('DELETE', `/projects/${projectId}/captcha`),
  /** Asks the provider whether the STORED secret is one it issued (a site key alone proves nothing). */
  testProjectCaptcha: (projectId: string) =>
    request<{ ok: boolean; error?: string }>('POST', `/projects/${projectId}/captcha/test`),

  // --- per-project SMTP (for the userSmtp form mode) ---
  getProjectSmtp: (projectId: string) =>
    request<{ smtp: SmtpPublic | null }>('GET', `/projects/${projectId}/smtp`),
  putProjectSmtp: (projectId: string, body: SmtpInput) =>
    request<{ smtp: SmtpPublic }>('PUT', `/projects/${projectId}/smtp`, body),
  deleteProjectSmtp: (projectId: string) =>
    request<void>('DELETE', `/projects/${projectId}/smtp`),

  // ---- PAYMENTS -----------------------------------------------------------------------------
  //
  // ★ These are SESSION-ONLY on the server, deliberately: an agent that can mint a live payment key
  // into a project can redirect that project's revenue. Nothing here is reachable with an API token.

  /** Gateways this project may bind to — enabled AND proven. Public metadata only. */
  projectPaymentGateways: (projectId: string) =>
    request<{ gateways: Array<PaymentGatewayPublic & { keys?: PaymentKeysStatus | null }> }>('GET', `/projects/${projectId}/payment-gateways`),

  /** INSTANCE ADMINS ONLY (403 for anyone else): every gateway definition in full. */
  listGatewayDefinitions: () =>
    request<{ gateways: Array<PaymentGatewayStored & { builtin: boolean; shipped?: ShippedGateway }> }>('GET', '/admin/payment-gateways'),
  /** Every provider the project holds keys for: which fields have values, per mode. Never a secret.
   *  `binding`/`webhookUrl` are the first one, for callers that predate several providers. */
  getProjectPayment: (projectId: string) =>
    request<{
      bindings: Array<PaymentBindingPublic & { webhookUrl?: string }>;
      binding: PaymentBindingPublic | null;
      webhookUrl?: string;
    }>('GET', `/projects/${projectId}/payment`),
  /** Saves ONE mode's values. An omitted field keeps what is stored; a blank one clears it. */
  putProjectPayment: (projectId: string, body: { gatewayId: string; mode: 'test' | 'live'; values: Record<string, string | boolean> }) =>
    request<{ binding: PaymentBindingPublic }>('PUT', `/projects/${projectId}/payment`, body),
  /** Switches ONE provider between test and live. Refused while the target mode is incomplete. */
  putProjectPaymentMode: (projectId: string, mode: 'test' | 'live', gatewayId: string) =>
    request<{ mode: string; gatewayId: string }>('PUT', `/projects/${projectId}/payment/mode`, { mode, gatewayId }),
  /** Removes one provider's keys. Refused (409) while a checkout channel still charges through it. */
  deleteProjectPayment: (projectId: string, gatewayId: string) =>
    request<void>('DELETE', `/projects/${projectId}/payment/${encodeURIComponent(gatewayId)}`),

  /** The dry run: a REAL test-mode checkout with this project's own stored credentials. ★ Requires
   *  both a writer session here and gateway-author rights, which is why it is not on an agent path. */
  verifyProjectPayment: (projectId: string, gatewayId: string) =>
    request<{ verified: boolean; redirectUrl?: string; reason?: string; message?: string }>(
      'POST',
      `/projects/${projectId}/payment/verify`,
      { gatewayId, mode: 'test' },
    ),

  /** The orders inbox. */
  listTransactions: (projectId: string, q: { limit?: number; offset?: number; status?: string } = {}) =>
    request<{ items: ShopTransaction[]; total: number }>(
      'GET',
      `/projects/${projectId}/transactions?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)])).toString()}`,
    ),
  getTransaction: (projectId: string, id: string) =>
    request<{ transaction: ShopTransaction }>('GET', `/projects/${projectId}/transactions/${id}`),
  /** How many orders are still owed a mail — surfaced as a banner, because mailing about broken mail is circular. */
  transactionsUndelivered: (projectId: string) =>
    request<{ notify: number; receipt: number; lastError?: string }>('GET', `/projects/${projectId}/transactions-undelivered`),
  resendOrderMail: (projectId: string, id: string, kind: 'notify' | 'receipt') =>
    request<{ queued: boolean }>('POST', `/projects/${projectId}/transactions/${id}/resend`, { kind }),
  setOrderFulfilment: (projectId: string, id: string, to: string, note?: string) =>
    request<{ transaction: ShopTransaction }>('PATCH', `/projects/${projectId}/transactions/${id}/fulfilment`, { to, ...(note ? { note } : {}) }),

  /**
   * Refunds part or all of a paid order.
   *
   * ★ `amountMinor` omitted means everything still outstanding. `restock` is explicit because a
   * refund says money went back, not that a sellable item did — see the server's `uncommit`.
   */
  refundTransaction: (projectId: string, id: string, body: { amountMinor?: number; restock?: boolean } = {}) =>
    request<{ transaction: ShopTransaction; refundedMinor: number; refunded: string; restocked: boolean }>(
      'POST',
      `/projects/${projectId}/transactions/${id}/refund`,
      body,
    ),
  /** Opens a real session to the saved SMTP and authenticates, sending nothing. */
  testProjectSmtp: (projectId: string) =>
    request<{ ok: boolean; error?: string }>('POST', `/projects/${projectId}/smtp/test`),
  /** Send a REAL test message through the project SMTP. See sendInstanceSmtpTest for who may pick `to`. */
  sendProjectSmtpTest: (projectId: string, to?: string) =>
    request<{ ok: boolean; error?: string; to?: string }>('POST', `/projects/${projectId}/smtp/send-test`, to ? { to } : {}),

  // --- per-project AI assistant config ("bring your own agent") ---
  /** The project's own agent (secret masked), and whether THIS viewer may flip "Use Built-In Agent" (staff). */
  /** AI image generation: the instance's services and models (admin), and a project's switch. */
  getImageGenAdmin: () => request<ImageGenAdminView>('GET', '/admin/image-generation'),
  putImageGenAdmin: (body: ImageGenAdminInput) => request<ImageGenAdminView>('PUT', '/admin/image-generation', body),
  getImageGenModels: () => request<ImageGenModelsView>('GET', '/admin/image-generation/models'),
  testImageGen: (provider: ImageGenProvider) => request<{ ok: boolean; error?: string }>('POST', '/admin/image-generation/test', { provider }),
  getProjectImageGen: (projectId: string) => request<ProjectImageGenView>('GET', `/projects/${projectId}/image-generation`),
  /** Only a member in the editor may switch it (the server refuses every token). */
  setProjectImageGen: (projectId: string, enabled: boolean) => request<ProjectImageGenView>('PUT', `/projects/${projectId}/image-generation`, { enabled }),
  getAiConfig: (projectId: string) =>
    request<{ aiConfig: AiConfigView | null; canSetBuiltIn?: boolean }>('GET', `/projects/${projectId}/ai-config`),
  /** "Use Built-In Agent": the platform's assistant on this project. Agency staff only (the server refuses others). */
  setAiBuiltIn: (projectId: string, useBuiltIn: boolean) =>
    request<{ aiConfig: AiConfigView }>('PUT', `/projects/${projectId}/ai-config/built-in`, { useBuiltIn }),
  putAiConfig: (projectId: string, body: AiConfigInput) =>
    request<{ aiConfig: AiConfigView }>('PUT', `/projects/${projectId}/ai-config`, body),
  deleteAiConfig: (projectId: string) =>
    request<void>('DELETE', `/projects/${projectId}/ai-config`),
  /** Verify this project's BYO AI provider (connectivity + model). A blank apiKey tests the stored one. */
  testAiConfig: (projectId: string, body: { provider: AiProviderKind; model?: string; baseUrl?: string; apiKey?: string }) =>
    request<AiTestResult>('POST', `/projects/${projectId}/ai-config/test`, body),

  // --- on-page AI assistant (chat + consent grant + availability) ---
  /** Whether the assistant is available for this project (configured + the user can write). */
  agentStatus: (projectId: string) =>
    request<{
      enabled: boolean;
      /** Which configuration currently answers: the project's own key, the platform's, or the env
       *  fallback. Null when none is configured. */
      source: 'project' | 'instance' | 'env' | null;
      /** What exists, and whether THIS user may switch between them (staff only, and only when a
       *  project key and a platform key both exist). */
      sources: { project: boolean; instance: boolean; canChoose: boolean };
    }>('GET', `/projects/${projectId}/agent/status`),
  /** The user's consent grant (capabilities + autonomy); `configured:false` → show the consent panel. */
  getAgentGrant: (projectId: string) =>
    request<AgentGrantView>('GET', `/projects/${projectId}/agent/grant`),
  putAgentGrant: (projectId: string, body: { capabilities: ApiKeyCapability[]; autonomy: 'full' | 'ask' }) =>
    request<AgentGrantView>('PUT', `/projects/${projectId}/agent/grant`, body),
  /** Stream one chat turn; the server drives the agent + edits the DRAFT (the preview auto-reloads). */
  streamAgentMessage: (
    projectId: string,
    body: {
      conversationId?: string;
      message: string;
      attachments?: AgentAttachment[];
      context?: { pageId?: string; path?: string; selection?: string };
      /** Answer with a specific configuration. Honoured only for staff (the server re-checks). */
      agentSource?: 'project' | 'instance';
    },
    handlers: AgentChatHandlers,
    signal?: AbortSignal,
  ) => streamAgentChat(`${BASE}/projects/${projectId}/agent/messages`, body, handlers, signal),

  // --- form submissions (inbox) ---
  /** `forms` carries each form's display name + its field labels, so the inbox can show what the
   *  author called a field instead of the input `name` the submission is keyed by. */
  listSubmissions: (projectId: string, formId?: string) =>
    request<{ items: FormSubmission[]; total: number; forms?: Record<string, { name: string; labels: Record<string, string> }> }>(
      'GET',
      `/projects/${projectId}/submissions${formId ? `?formId=${encodeURIComponent(formId)}` : ''}`,
    ),
  /** How many submissions are still owed an email, and why the last one failed. */
  /** What the bot traps filtered, per form + reason. The inbox can only ever show what got THROUGH. */
  filteredSubmissions: (projectId: string, formId?: string) =>
    request<{ total: number; items: Array<{ formId: string; reason: string; count: number; lastAt: number }> }>(
      'GET',
      `/projects/${projectId}/submissions/filtered${formId ? `?formId=${encodeURIComponent(formId)}` : ''}`,
    ),
  undeliveredSubmissions: (projectId: string, formId?: string) =>
    request<{ count: number; lastError: string | null }>(
      'GET',
      `/projects/${projectId}/submissions/undelivered${formId ? `?formId=${encodeURIComponent(formId)}` : ''}`,
    ),
  /** Put one back in the queue after fixing SMTP — the next retry pass carries it. */
  resendSubmission: (projectId: string, id: string) =>
    request<{ queued: boolean }>('POST', `/projects/${projectId}/submissions/${id}/resend`),
  deleteSubmission: (projectId: string, id: string) =>
    request<void>('DELETE', `/projects/${projectId}/submissions/${encodeURIComponent(id)}`),
};
