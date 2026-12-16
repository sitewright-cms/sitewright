import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { KeyRound, ShieldCheck } from 'lucide-react';
import {
  DEFAULT_AGENT_INSTRUCTIONS,
  DEFAULT_AGENT_SESSION_HOURS,
  DEFAULT_REVISION_COALESCE_MS,
  DEFAULT_REVISION_RETENTION_DAYS,
  DEFAULT_AUTH_MAX_FAILURES,
  DEFAULT_MEMBER_TOKEN_DAILY_PROJECTS,
  MAX_MEMBER_TOKEN_DAILY_PROJECTS,
  DEFAULT_NEW_PROJECT_LOCALE,
  DEFAULT_NEW_PROJECT_IMAGE_CAP,
  DEFAULT_PLATFORM_NAME,
  DEFAULT_BRAND_PRIMARY,
  DEFAULT_BRAND_SECONDARY,
  DEFAULT_HSTS,
  FrameAncestorOriginSchema,
  PlatformOriginSchema,
  DEFAULT_BACKUP_RETENTION,
  DEFAULT_FORM_MODES,
  DEFAULT_LOG_LEVEL,
  LOG_LEVELS,
  type LogLevel,
  LOGO_MIME_TYPES,
  MAX_LOGO_BASE64_LEN,
  MCP_TOOL_CATALOG,
  type PlatformLogo,
  type AiProviderKind,
  type AiAudience,
  type StockKeyedProvider,
  type StockKeysPublic,
} from '@sitewright/schema';
import { api, type InstanceSettingsInput, type InstanceSettingsPublic, type AiTestResult, type DataFolderUsage } from '../api';
import { defaultMaxTokens, modelPlaceholder } from './AiConfig';
import { glassCard, glassInput, primaryButton, ghostButton, toggleInput } from '../theme';
import { DeletedProjectsCard } from './DeletedProjectsCard';

/**
 * The stock providers that take an instance API key, in display order.
 *
 * One row per provider drives the state, the save payload and the markup — the three key fields are
 * otherwise identical, and hand-copying a fourth is how one of those three places gets missed.
 * `publicFlag` is the masked-settings field that reports whether a key is already stored.
 */
const STOCK_KEY_FIELDS: ReadonlyArray<{
  provider: StockKeyedProvider;
  label: string;
  publicFlag: keyof StockKeysPublic;
}> = [
  { provider: 'unsplash', label: 'Unsplash access key', publicFlag: 'hasUnsplash' },
  { provider: 'pexels', label: 'Pexels API key', publicFlag: 'hasPexels' },
  { provider: 'pixabay', label: 'Pixabay API key', publicFlag: 'hasPixabay' },
];

type StockKeyMap<T> = Record<StockKeyedProvider, T>;
const stockKeyMap = <T,>(value: T): StockKeyMap<T> =>
  Object.fromEntries(STOCK_KEY_FIELDS.map((f) => [f.provider, value])) as StockKeyMap<T>;
import { DatabaseIntegrityModal } from './settings/DatabaseIntegrityModal';
import { MemberTokensAdminModal } from './settings/MemberTokensAdminModal';
import { applyBranding } from '../lib/use-branding';
import { ColorField } from './ui/ColorPicker';
import { SkeletonList } from './ui/Skeleton';
import { SectionHelp } from './ui/SectionHelp';
import { Tabs } from './ui/Tabs';
import { LocalePickerModal } from './i18n/LocalePickerModal';
import { localeFlag, localeLabel } from './i18n/locale-catalog';
import { OidcProvidersField, nextOidcProviderKey, type OidcProviderDraft } from './settings/OidcProvidersField';
import { ShareFramingField } from './settings/ShareFramingField';
import { SitesNoindexField } from './settings/SitesNoindexField';
import { RankTrackingSettings, type RankTrackingSettingsHandle } from './settings/RankTrackingSettings';
import { ApiProvidersSettings } from './settings/ApiProvidersSettings';
import { SocialFeedsAdminSettings, type SocialFeedsAdminSettingsHandle } from './settings/SocialFeedsAdminSettings';
import { WebmasterAccountsSettings, type WebmasterAccountsSettingsHandle } from './settings/WebmasterAccountsSettings';
import { ImageGenerationSettings, type ImageGenerationSettingsHandle } from './settings/ImageGenerationSettings';
import { secretFieldProps } from '../lib/secret-field';
import { revealElement, SYSTEM_SETTINGS_SECTION_ID, type SystemSettingsSection } from '../lib/settings-links';
import { Tooltip } from './ui/Tooltip';

/** System-settings sections grouped into tabs (declared before the component so the id union is stable). */
const SETTINGS_TABS = [
  { id: 'general', label: 'General' },
  { id: 'integrations', label: 'Integrations' },
  { id: 'ai', label: 'AI Assistant' },
  { id: 'security', label: 'Security' },
  { id: 'ops', label: 'Ops' },
  { id: 'agents', label: 'Agents' },
] as const;
type SettingsTab = (typeof SETTINGS_TABS)[number]['id'];
/** A System Settings tab, for a link that opens System Settings on it (lib/settings-links.ts). */
export type SystemSettingsTab = SettingsTab;

const FORM_MODE_LABELS: Array<{ key: keyof InstanceSettingsPublic['formModes']; label: string; hint: string }> = [
  { key: 'globalSmtp', label: 'Global SMTP', hint: 'Platform sends form mail via the SMTP configured below.' },
  { key: 'userSmtp', label: 'Project SMTP', hint: 'Each project supplies its own SMTP, sent by the platform mailer.' },
  { key: 'contactPhp', label: 'contact.php', hint: 'Export a PHP contact.php that uses the host’s mail() function.' },
  {
    key: 'contactPhpSmtp',
    label: 'contact.php (SMTP)',
    hint: 'Same exported handler, but sending via the project’s own SMTP. ⚠ Writes that password onto the destination host in plaintext — SFTP/FTP only, never Git.',
  },
  { key: 'thirdParty', label: 'Third-party', hint: 'Forms post directly to an external endpoint URL.' },
  {
    key: 'whatsapp',
    label: 'WhatsApp',
    hint: 'The filled form opens in the visitor’s WhatsApp, pre-addressed to a number. Nothing is posted, stored or emailed — and the number is visible in the page source.',
  },
];

// The schema's own all-off default — imported rather than re-typed so adding a delivery mode
// can't leave this literal (or the FormsManager one) silently missing a key.
const EMPTY_MODES = DEFAULT_FORM_MODES;

/** Coerce the agent-session field to the server-accepted integer range [1, 720] (hours). */
const clampSessionHours = (n: number): number => Math.max(1, Math.min(720, Math.round(n)));
// Revision coalesce window shown in SECONDS (0 = every save a separate revision); stored in ms.
const clampCoalesceSeconds = (n: number): number => Math.max(0, Math.min(86_400, Math.round(n)));
const clampRetentionDays = (n: number): number => Math.max(1, Math.min(3650, Math.round(n)));
// An unreadable value falls back to the default; a readable one is clamped — 0 becomes 1, never 50.
const clampTokenProjectMax = (n: number): number =>
  Number.isFinite(n) ? Math.max(1, Math.min(MAX_MEMBER_TOKEN_DAILY_PROJECTS, Math.round(n))) : DEFAULT_MEMBER_TOKEN_DAILY_PROJECTS;
const DEFAULT_COALESCE_SECONDS = DEFAULT_REVISION_COALESCE_MS / 1000;
// New projects' image cap: the same px range a project's own `imageUploadCap` accepts.
const IMAGE_CAP_MIN = 200;
const IMAGE_CAP_MAX = 10_000;
const clampImageCap = (n: number): number =>
  Number.isFinite(n) ? Math.max(IMAGE_CAP_MIN, Math.min(IMAGE_CAP_MAX, Math.round(n))) : DEFAULT_NEW_PROJECT_IMAGE_CAP;
// HSTS max-age shown/entered in seconds; server caps at 2 years. 0 clears the policy.
const clampHstsMaxAge = (n: number): number => Math.max(0, Math.min(63_072_000, Math.round(n) || 0));
/** Human-readable byte size (e.g. "1.4 MB"). */
const formatBytes = (n: number): string => {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const k = 1024;
  if (n < k) return `${n} B`;
  if (n < k * k) return `${(n / k).toFixed(1)} KB`;
  if (n < k * k * k) return `${(n / (k * k)).toFixed(1)} MB`;
  return `${(n / (k * k * k)).toFixed(1)} GB`;
};

/**
 * Instance admin → settings: the global mail transport and which
 * web-form mail-delivery modes projects may use. Secrets are write-only here — the
 * API never returns them, so a blank password/secret field means "keep the current
 * one". Shown only to instance admins (gated in App).
 */
export function InstanceSettings({ initialTab = 'general', focusSection }: { initialTab?: SettingsTab; focusSection?: SystemSettingsSection } = {}) {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  // A tab panel: visible only when active. Hidden panels stay MOUNTED so the single form save always
  // submits every section's state regardless of which tab is showing.
  const panelCls = (id: SettingsTab) => (tab === id ? 'flex flex-col gap-6' : 'hidden');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  // The agent (MCP) instructions textarea — pre-filled with the override or the built-in default.
  const [agentInstructions, setAgentInstructions] = useState(DEFAULT_AGENT_INSTRUCTIONS);
  // The hydrated value, so save only sends agentInstructions when the admin actually edited it
  // (an unrelated save must never touch the stored override).
  const initialInstructionsRef = useRef(DEFAULT_AGENT_INSTRUCTIONS);
  // The agent session cap (hours) — how long an MCP/OAuth connection lasts before re-consent.
  const [agentSessionHours, setAgentSessionHours] = useState(DEFAULT_AGENT_SESSION_HOURS);
  const initialSessionHoursRef = useRef(DEFAULT_AGENT_SESSION_HOURS);
  // Revision history: coalesce window (seconds; 0 = every save distinct) + retention (days).
  const [coalesceSeconds, setCoalesceSeconds] = useState(DEFAULT_COALESCE_SECONDS);
  const initialCoalesceSecondsRef = useRef(DEFAULT_COALESCE_SECONDS);
  const [retentionDays, setRetentionDays] = useState(DEFAULT_REVISION_RETENTION_DAYS);
  const initialRetentionDaysRef = useRef(DEFAULT_REVISION_RETENTION_DAYS);
  // The default locale new projects start in (their defaultLocale + sole initial locale).
  const [newProjectLocale, setNewProjectLocale] = useState(DEFAULT_NEW_PROJECT_LOCALE);
  const initialLocaleRef = useRef(DEFAULT_NEW_PROJECT_LOCALE);
  // Site-wide default image delivery format for {{sw-image}} (projects can override).
  const [defaultImageFormat, setDefaultImageFormat] = useState<'webp' | 'avif'>('webp');
  // The image upload cap new projects start with (px width), or none at all. Stored as one number
  // (0 = uncapped); shown as a width plus a checkbox so "no cap" is a visible choice, not a magic 0.
  const [newProjectImageCap, setNewProjectImageCap] = useState(DEFAULT_NEW_PROJECT_IMAGE_CAP);
  const [newProjectUncapped, setNewProjectUncapped] = useState(false);
  const initialImageCapRef = useRef(DEFAULT_NEW_PROJECT_IMAGE_CAP);
  const [localePickerOpen, setLocalePickerOpen] = useState(false);

  const [modes, setModes] = useState<InstanceSettingsPublic['formModes']>(EMPTY_MODES);

  const [smtpEnabled, setSmtpEnabled] = useState(false);
  /**
   * Whether SMTP is SAVED on the server — which is not the same as `smtpEnabled`, the toggle on
   * screen. Both test actions run against the stored settings, so they are meaningless (and their
   * failure misleading) until a save has happened.
   */
  const [smtpSaved, setSmtpSaved] = useState(false);
  const [host, setHost] = useState('');
  const [port, setPort] = useState(587);
  const [secure, setSecure] = useState(false);
  const [user, setUser] = useState('');
  const [fromEmail, setFromEmail] = useState('');
  const [fromName, setFromName] = useState('');
  const [password, setPassword] = useState('');
  const [hasPassword, setHasPassword] = useState(false);

  const [stockEnabled, setStockEnabled] = useState(false);
  // Typed per provider rather than one useState each: see STOCK_KEY_FIELDS.
  const [stockKeys, setStockKeys] = useState<StockKeyMap<string>>(() => stockKeyMap(''));
  const [stockStored, setStockStored] = useState<StockKeyMap<boolean>>(() => stockKeyMap(false));

  // Platform-wide AI assistant config (the key is write-only; a presence flag comes back).
  const [aiEnabled, setAiEnabled] = useState(false);
  const [aiProvider, setAiProvider] = useState<AiProviderKind>('anthropic');
  const [aiModel, setAiModel] = useState('');
  const [aiBaseUrl, setAiBaseUrl] = useState('');
  const [aiKey, setAiKey] = useState('');
  const [aiHasKey, setAiHasKey] = useState(false);
  const [aiProjectLimit, setAiProjectLimit] = useState('');
  const [aiMaxTokens, setAiMaxTokens] = useState('');
  const [aiAdminsUnlimited, setAiAdminsUnlimited] = useState(true);
  const [aiAudience, setAiAudience] = useState<AiAudience>('all');
  const [aiTest, setAiTest] = useState<AiTestResult | null>(null);
  const [aiTesting, setAiTesting] = useState(false);
  const [smtpTest, setSmtpTest] = useState<{ ok: boolean; error?: string; to?: string } | null>(null);
  const [smtpTesting, setSmtpTesting] = useState(false);
  // Staff may aim the test message anywhere; the server enforces that, and prefilling their own
  // address keeps the common case one click.
  const [smtpTestTo, setSmtpTestTo] = useState('');
  const [smtpSending, setSmtpSending] = useState(false);
  // A broken GLOBAL SMTP breaks every project at once, so the backlog is shown to the person who
  // can actually fix it, beside the settings that caused it.
  const [owed, setOwed] = useState<{ count: number; lastError: string | null }>({ count: 0, lastError: null });
  const [stockTests, setStockTests] = useState<StockKeyMap<{ ok: boolean; error?: string } | null>>(() =>
    stockKeyMap(null),
  );
  const [stockTesting, setStockTesting] = useState<StockKeyedProvider | null>(null);

  // HSTS (HTTP Strict-Transport-Security) — admin opt-in, OFF by default (sticky + dangerous, so gated).
  const [hstsEnabled, setHstsEnabled] = useState(false);
  const [hstsMaxAge, setHstsMaxAge] = useState(DEFAULT_HSTS.maxAgeSeconds);
  const [hstsIncludeSub, setHstsIncludeSub] = useState(false);
  const [hstsPreload, setHstsPreload] = useState(false);
  const [hstsApplySites, setHstsApplySites] = useState(false);
  const [embedEnabled, setEmbedEnabled] = useState(false);
  const [embedAllowSelf, setEmbedAllowSelf] = useState(false);
  const [embedOrigins, setEmbedOrigins] = useState<string[]>([]);
  const [embedDraft, setEmbedDraft] = useState('');
  const [embedError, setEmbedError] = useState<string | null>(null);
  const [shareExpiryDays, setShareExpiryDays] = useState<number>(30);
  const [shareFrameOrigins, setShareFrameOrigins] = useState<string[]>([]);
  const [sitesNoindex, setSitesNoindex] = useState(false);
  const [extraOrigins, setExtraOrigins] = useState<string[]>([]);
  const [originDraft, setOriginDraft] = useState('');
  const [originError, setOriginError] = useState<string | null>(null);

  // Ops: server log verbosity + DB backup management (retention + live storage usage + purge).
  const [logLevel, setLogLevel] = useState<LogLevel>(DEFAULT_LOG_LEVEL);
  const [backupRetention, setBackupRetention] = useState(DEFAULT_BACKUP_RETENTION);
  const [storage, setStorage] = useState<{ dbBytes: number; statsBytes?: number; backups: { count: number; bytes: number } } | null>(null);
  const [integrityOpen, setIntegrityOpen] = useState(false);
  const [purgeKeep, setPurgeKeep] = useState(1);
  const [purging, setPurging] = useState(false);
  const [purgeMsg, setPurgeMsg] = useState<string | null>(null);
  // The data folder's size comes separately: the server walks every file, which takes seconds on a large instance,
  // and the figures above should not wait for it. A reload keeps the last figures until the new ones arrive.
  const [folder, setFolder] = useState<{ state: 'counting' } | { state: 'done'; usage: DataFolderUsage | null } | { state: 'failed' }>({ state: 'counting' });
  const folderSeq = useRef(0);
  const loadFolder = useCallback(async () => {
    const mine = ++folderSeq.current;
    try {
      const { usage } = await api.getDataFolderUsage();
      if (mine === folderSeq.current) setFolder({ state: 'done', usage });
    } catch {
      if (mine === folderSeq.current) setFolder((f) => (f.state === 'done' ? f : { state: 'failed' }));
    }
  }, []);
  const folderFigure = (pick: (u: DataFolderUsage) => number): string => {
    if (folder.state === 'counting') return 'Counting…';
    if (folder.state === 'failed' || !folder.usage) return '—';
    return `${folder.usage.partial ? 'at least ' : ''}${formatBytes(pick(folder.usage))}`;
  };
  useEffect(() => {
    void (async () => {
      try {
        setStorage(await api.getStorage());
      } catch {
        /* non-fatal — the panel just shows nothing */
      }
    })();
    void loadFolder();
  }, [loadFolder]);
  async function reloadStorage() {
    void loadFolder();
    try {
      setStorage(await api.getStorage());
    } catch {
      /* non-fatal */
    }
  }
  async function purgeOldBackups() {
    setPurging(true);
    setPurgeMsg(null);
    try {
      const r = await api.purgeBackups(Math.max(1, Math.round(purgeKeep) || 1));
      await reloadStorage();
      setPurgeMsg(`Removed ${r.removed} snapshot${r.removed === 1 ? '' : 's'} — ${r.count} kept.`);
    } catch (e) {
      setPurgeMsg(e instanceof Error ? e.message : 'purge failed');
    } finally {
      setPurging(false);
    }
  }

  async function sendSmtpTest() {
    setSmtpSending(true);
    setSmtpTest(null);
    try {
      setSmtpTest(await api.sendInstanceSmtpTest(smtpTestTo.trim() || undefined));
    } catch (e) {
      setSmtpTest({ ok: false, error: e instanceof Error ? e.message : 'send failed' });
    } finally {
      setSmtpSending(false);
    }
  }

  useEffect(() => {
    let active = true;
    void api
      .undeliveredInstanceSubmissions()
      .then((r) => {
        if (active) setOwed(r);
      })
      .catch(() => {
        /* a count that cannot load must never block the settings screen */
      });
    return () => {
      active = false;
    };
  }, []);

  async function testSmtp() {
    setSmtpTesting(true);
    setSmtpTest(null);
    try {
      setSmtpTest(await api.testInstanceSmtp());
    } catch (e) {
      // A 404 here means "save first" — the route tests what is STORED, not what is on screen.
      setSmtpTest({ ok: false, error: e instanceof Error ? e.message : 'test failed' });
    } finally {
      setSmtpTesting(false);
    }
  }

  async function testAi() {
    setAiTesting(true);
    setAiTest(null);
    try {
      setAiTest(
        await api.testInstanceAi({
          provider: aiProvider,
          ...(aiModel.trim() ? { model: aiModel.trim() } : {}),
          ...(aiProvider === 'openai' && aiBaseUrl.trim() ? { baseUrl: aiBaseUrl.trim() } : {}),
          ...(aiKey ? { apiKey: aiKey } : {}),
        }),
      );
    } catch (e) {
      setAiTest({ ok: false, model: aiModel.trim(), error: e instanceof Error ? e.message : 'test failed' });
    } finally {
      setAiTesting(false);
    }
  }

  async function testStock(provider: StockKeyedProvider, key: string) {
    const set = (result: { ok: boolean; error?: string } | null) =>
      setStockTests((prev) => ({ ...prev, [provider]: result }));
    setStockTesting(provider);
    set(null);
    try {
      set(await api.testStockKey({ provider, ...(key ? { key } : {}) }));
    } catch (e) {
      set({ ok: false, error: e instanceof Error ? e.message : 'test failed' });
    } finally {
      setStockTesting(null);
    }
  }

  const [oidcProviders, setOidcProviders] = useState<OidcProviderDraft[]>([]);

  // Max failed login/2FA attempts per IP per minute before throttling (brute-force protection).
  const [authMaxFailures, setAuthMaxFailures] = useState(DEFAULT_AUTH_MAX_FAILURES);
  const initialAuthMaxFailuresRef = useRef(DEFAULT_AUTH_MAX_FAILURES);
  // The most new projects one member token may create per day (a token may be minted with less).
  const [tokenProjectMax, setTokenProjectMax] = useState(DEFAULT_MEMBER_TOKEN_DAILY_PROJECTS);
  const initialTokenProjectMaxRef = useRef(DEFAULT_MEMBER_TOKEN_DAILY_PROJECTS);
  const [memberTokensOpen, setMemberTokensOpen] = useState(false);

  // Session-cookie signing key: whether it's env-pinned (rotation disabled), + the rotate action's state.
  const [cookieSecretPinned, setCookieSecretPinned] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [rotateMsg, setRotateMsg] = useState<string | null>(null);

  async function rotateSessionKey() {
    if (!window.confirm('Rotate the session signing key? This signs everyone out immediately (you will need to log in again) and invalidates existing preview share-links.')) return;
    setRotating(true);
    setRotateMsg(null);
    try {
      await api.rotateCookieSecret();
      // The current session cookie is now invalid → send the admin to log in again.
      window.location.reload();
    } catch (err) {
      setRotateMsg(err instanceof Error ? err.message : 'Could not rotate the key.');
      setRotating(false);
    }
  }

  // Admin-panel branding (white-label). Name/colors are sent only when changed (refs track the
  // hydrated value); the logo is `undefined` = keep, `null` = remove, or a fresh `{mime,data}` upload.
  const [platformName, setPlatformName] = useState(DEFAULT_PLATFORM_NAME);
  const initialNameRef = useRef(DEFAULT_PLATFORM_NAME);
  const [brandPrimary, setBrandPrimary] = useState(DEFAULT_BRAND_PRIMARY);
  const initialPrimaryRef = useRef(DEFAULT_BRAND_PRIMARY);
  const [brandSecondary, setBrandSecondary] = useState(DEFAULT_BRAND_SECONDARY);
  const initialSecondaryRef = useRef(DEFAULT_BRAND_SECONDARY);
  const [hasLogo, setHasLogo] = useState(false);
  const [logoDraft, setLogoDraft] = useState<PlatformLogo | null | undefined>(undefined);
  const [logoError, setLogoError] = useState<string | null>(null);
  // Cache-buster for the current-logo <img> preview — bumped after a save so a replaced logo refreshes.
  const [logoBust, setLogoBust] = useState(0);

  function hydrate(s: InstanceSettingsPublic) {
    setModes(s.formModes);
    const maxFail = s.authMaxFailures ?? DEFAULT_AUTH_MAX_FAILURES;
    setAuthMaxFailures(maxFail);
    initialAuthMaxFailuresRef.current = maxFail;
    const tokenMax = s.memberTokenDailyProjectMax ?? DEFAULT_MEMBER_TOKEN_DAILY_PROJECTS;
    setTokenProjectMax(tokenMax);
    initialTokenProjectMaxRef.current = tokenMax;
    setSmtpEnabled(Boolean(s.smtp));
    setSmtpSaved(Boolean(s.smtp));
    setHost(s.smtp?.host ?? '');
    setPort(s.smtp?.port ?? 587);
    setSecure(s.smtp?.secure ?? false);
    setUser(s.smtp?.user ?? '');
    setFromEmail(s.smtp?.fromEmail ?? '');
    setFromName(s.smtp?.fromName ?? '');
    setHasPassword(s.smtp?.hasPassword ?? false);
    setPassword('');
    setStockEnabled(Boolean(s.stock));
    setStockStored(
      Object.fromEntries(
        STOCK_KEY_FIELDS.map((f) => [f.provider, s.stock?.[f.publicFlag] ?? false]),
      ) as StockKeyMap<boolean>,
    );
    setStockKeys(stockKeyMap(''));
    setAiEnabled(s.ai?.enabled ?? false);
    setAiProvider(s.ai?.provider ?? 'anthropic');
    setAiModel(s.ai?.model ?? '');
    setAiBaseUrl(s.ai?.baseUrl ?? '');
    setAiHasKey(s.ai?.hasApiKey ?? false);
    setAiKey('');
    setAiProjectLimit(s.ai?.defaultProjectMonthlyTokens != null ? String(s.ai.defaultProjectMonthlyTokens) : '');
    setAiMaxTokens(s.ai?.maxOutputTokens != null ? String(s.ai.maxOutputTokens) : '');
    setAiAdminsUnlimited(s.ai?.adminsUnlimited ?? true);
    setAiAudience(s.ai?.audience ?? 'all');
    setOidcProviders(
      (s.oidcProviders ?? []).map((p) => ({
        _key: nextOidcProviderKey(),
        id: p.id,
        label: p.label,
        issuer: p.issuer,
        clientId: p.clientId,
        scopes: p.scopes.join(' '),
        enabled: p.enabled,
        hasClientSecret: p.hasClientSecret,
        secret: '',
        usePkce: p.usePkce,
      })),
    );
    const instr = s.agentInstructions ?? DEFAULT_AGENT_INSTRUCTIONS;
    setAgentInstructions(instr);
    initialInstructionsRef.current = instr;
    const hours = s.agentSessionHours ?? DEFAULT_AGENT_SESSION_HOURS;
    setAgentSessionHours(hours);
    initialSessionHoursRef.current = hours;
    const coalesceSec = Math.round((s.revisionCoalesceMs ?? DEFAULT_REVISION_COALESCE_MS) / 1000);
    setCoalesceSeconds(coalesceSec);
    initialCoalesceSecondsRef.current = coalesceSec;
    const retention = s.revisionRetentionDays ?? DEFAULT_REVISION_RETENTION_DAYS;
    setRetentionDays(retention);
    initialRetentionDaysRef.current = retention;
    const locale = s.defaultLocale ?? DEFAULT_NEW_PROJECT_LOCALE;
    setNewProjectLocale(locale);
    initialLocaleRef.current = locale;
    setDefaultImageFormat(s.defaultImageFormat ?? 'webp');
    const imageCap = s.defaultImageUploadCap ?? DEFAULT_NEW_PROJECT_IMAGE_CAP;
    setNewProjectUncapped(imageCap === 0);
    setNewProjectImageCap(imageCap === 0 ? DEFAULT_NEW_PROJECT_IMAGE_CAP : imageCap);
    initialImageCapRef.current = imageCap;
    setHstsEnabled(s.hsts?.enabled ?? false);
    setHstsMaxAge(s.hsts?.maxAgeSeconds ?? DEFAULT_HSTS.maxAgeSeconds);
    setHstsIncludeSub(s.hsts?.includeSubDomains ?? false);
    setHstsPreload(s.hsts?.preload ?? false);
    setHstsApplySites(s.hsts?.applyToServedSites ?? false);
    setEmbedEnabled(s.embedding?.enabled ?? false);
    setEmbedAllowSelf(s.embedding?.allowSelf ?? false);
    setEmbedOrigins(s.embedding?.origins ?? []);
    setShareFrameOrigins(s.shareEmbedding?.origins ?? []);
    setSitesNoindex(s.sitesDomainNoindex === true); // an older server omits it
    setExtraOrigins(s.additionalOrigins ?? []);
    setShareExpiryDays(s.shareExpiryDays ?? 30);
    setEmbedDraft('');
    setEmbedError(null);
    setLogLevel(s.logLevel ?? DEFAULT_LOG_LEVEL);
    setBackupRetention(s.backupRetention ?? DEFAULT_BACKUP_RETENTION);
    // Trim on hydrate so the "changed?" guard compares like-for-like (the save sends the trimmed value);
    // otherwise a stored name with stray whitespace would look dirty on an untouched save.
    const name = (s.platformName ?? DEFAULT_PLATFORM_NAME).trim();
    setPlatformName(name);
    initialNameRef.current = name;
    const primary = s.brandPrimary ?? DEFAULT_BRAND_PRIMARY;
    setBrandPrimary(primary);
    initialPrimaryRef.current = primary;
    const secondary = s.brandSecondary ?? DEFAULT_BRAND_SECONDARY;
    setBrandSecondary(secondary);
    initialSecondaryRef.current = secondary;
    setHasLogo(s.hasLogo ?? false);
    setLogoDraft(undefined); // a fresh load discards any un-saved logo pick
    setLogoError(null);
  }

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await api.getInstanceSettings();
        if (active) {
          hydrate(res.settings);
          setCookieSecretPinned(res.cookieSecretPinned ?? false);
        }
      } catch (err) {
        // A failed load must NOT fall through to an editable form: saving from a
        // default/empty form would clobber the real settings. Show an error instead.
        if (active) setLoadError(err instanceof Error ? err.message : 'failed to load settings');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const rankRef = useRef<RankTrackingSettingsHandle>(null);
  const webmasterRef = useRef<WebmasterAccountsSettingsHandle>(null);
  const socialRef = useRef<SocialFeedsAdminSettingsHandle>(null);
  const imageGenRef = useRef<ImageGenerationSettingsHandle>(null);

  // A link may open System Settings at one of the Integrations sections. Both read their own data after the form has
  // loaded, and rank tracking sits ABOVE the accounts: scroll only once everything above the section has its height,
  // or a late answer pushes the section back down out of view.
  const [sectionsReady, setSectionsReady] = useState({ rank: false, webmaster: false });
  const markRankReady = useCallback(() => setSectionsReady((r) => (r.rank ? r : { ...r, rank: true })), []);
  const markWebmasterReady = useCallback(() => setSectionsReady((r) => (r.webmaster ? r : { ...r, webmaster: true })), []);
  const revealed = useRef(false);
  useEffect(() => {
    if (!focusSection || loading || revealed.current) return;
    // Someone who went to another tab meanwhile has taken over: no jump later.
    if (tab !== initialTab) {
      revealed.current = true;
      return;
    }
    const ready = focusSection === 'rank-tracking' ? sectionsReady.rank : sectionsReady.rank && sectionsReady.webmaster;
    if (!ready) return;
    // eslint-disable-next-line security/detect-object-injection -- focusSection is a SystemSettingsSection literal
    const el = document.getElementById(SYSTEM_SETTINGS_SECTION_ID[focusSection]);
    if (!el) return;
    revealed.current = true;
    revealElement(el, 'start');
  }, [focusSection, loading, sectionsReady, tab, initialTab]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(false);
    setSmtpTest(null); // what was tested is no longer what is stored
    // Validate the AI output-token cap inline (mirrors the per-project form) so an out-of-range
    // value shows a clear message instead of a generic server 400.
    if (aiEnabled && aiMaxTokens.trim() !== '') {
      const n = Number(aiMaxTokens);
      if (!Number.isInteger(n) || n < 1024 || n > 32000) {
        setError('Max output tokens must be a whole number between 1024 and 32000.');
        return;
      }
    }
    const input: InstanceSettingsInput = { formModes: modes };
    input.smtp = smtpEnabled
      ? {
          host,
          port,
          secure,
          fromEmail,
          ...(user ? { user } : {}),
          ...(fromName ? { fromName } : {}),
          ...(password ? { password } : {}), // blank = keep current
        }
      : null;
    input.stock = stockEnabled
      ? Object.fromEntries(
          STOCK_KEY_FIELDS.filter((f) => stockKeys[f.provider]).map((f) => [f.provider, stockKeys[f.provider]]),
        )
      : null; // disabling clears every key
    input.ai = aiEnabled
      ? {
          enabled: true,
          provider: aiProvider,
          adminsUnlimited: aiAdminsUnlimited,
          audience: aiAudience,
          ...(aiModel.trim() ? { model: aiModel.trim() } : {}),
          ...(aiProvider === 'openai' && aiBaseUrl.trim() ? { baseUrl: aiBaseUrl.trim() } : {}),
          ...(aiKey ? { apiKey: aiKey } : {}), // blank = keep current
          ...(aiProjectLimit.trim() !== '' ? { defaultProjectMonthlyTokens: Number(aiProjectLimit) } : {}),
          ...(aiMaxTokens.trim() !== '' ? { maxOutputTokens: Number(aiMaxTokens) } : {}),
        }
      : null; // disabling clears the platform assistant (and its key)
    // HSTS: send the full policy (no secrets). enabled=false stores an OFF policy (preserves the other
    // fields for when it's re-enabled) rather than clearing the section.
    input.embedding = { enabled: embedEnabled, origins: embedOrigins, allowSelf: embedAllowSelf };
    // An empty list CLEARS it (share links back to same-origin only), like additionalOrigins below.
    input.shareEmbedding = shareFrameOrigins.length > 0 ? { origins: shareFrameOrigins } : null;
    input.sitesDomainNoindex = sitesNoindex;
    // An empty list CLEARS the setting (back to single-origin) rather than storing `[]`, matching how
    // every other optional setting reverts to its default.
    input.additionalOrigins = extraOrigins.length > 0 ? extraOrigins : null;
    input.shareExpiryDays = shareExpiryDays;
    const hstsMaxAgeClamped = clampHstsMaxAge(hstsMaxAge);
    input.hsts = {
      enabled: hstsEnabled,
      maxAgeSeconds: hstsMaxAgeClamped,
      includeSubDomains: hstsIncludeSub,
      // `preload` is only valid with includeSubDomains + a 1-year+ max-age — never store an invalid combo.
      preload: hstsPreload && hstsIncludeSub && hstsMaxAgeClamped >= 31_536_000,
      applyToServedSites: hstsApplySites,
    };
    input.logLevel = logLevel;
    input.backupRetention = Math.max(1, Math.min(100, Math.round(backupRetention) || DEFAULT_BACKUP_RETENTION));
    // Only touch agentInstructions when the admin actually edited the textarea — an unrelated save
    // must leave the stored override alone. When edited: store an override unless it's empty or equals
    // the default (then send null → revert), so we never persist the whole default as an override.
    if (agentInstructions !== initialInstructionsRef.current) {
      const trimmedInstructions = agentInstructions.trim();
      input.agentInstructions =
        trimmedInstructions === '' || trimmedInstructions === DEFAULT_AGENT_INSTRUCTIONS.trim() ? null : agentInstructions;
    }
    // Only touch the session cap when changed: clamp to the valid range, then the default value
    // sends null (revert) and any other value sends the number.
    const clampedHours = clampSessionHours(agentSessionHours);
    if (clampedHours !== initialSessionHoursRef.current) {
      input.agentSessionHours = clampedHours === DEFAULT_AGENT_SESSION_HOURS ? null : clampedHours;
    }
    // Revisions: coalesce (seconds→ms) + retention (days). Default value sends null (revert), else the number.
    const clampedCoalesce = clampCoalesceSeconds(coalesceSeconds);
    if (clampedCoalesce !== initialCoalesceSecondsRef.current) {
      input.revisionCoalesceMs = clampedCoalesce === DEFAULT_COALESCE_SECONDS ? null : clampedCoalesce * 1000;
    }
    const clampedRetention = clampRetentionDays(retentionDays);
    if (clampedRetention !== initialRetentionDaysRef.current) {
      input.revisionRetentionDays = clampedRetention === DEFAULT_REVISION_RETENTION_DAYS ? null : clampedRetention;
    }
    // Failed-login throttle threshold: default sends null (revert), else the clamped number (1..10000).
    const clampedMaxFail = Math.min(10_000, Math.max(1, Math.round(authMaxFailures) || DEFAULT_AUTH_MAX_FAILURES));
    if (clampedMaxFail !== initialAuthMaxFailuresRef.current) {
      input.authMaxFailures = clampedMaxFail === DEFAULT_AUTH_MAX_FAILURES ? null : clampedMaxFail;
    }
    // Member-token daily project maximum: default sends null (revert), else the clamped number.
    const clampedTokenMax = clampTokenProjectMax(tokenProjectMax);
    if (clampedTokenMax !== initialTokenProjectMaxRef.current) {
      input.memberTokenDailyProjectMax = clampedTokenMax === DEFAULT_MEMBER_TOKEN_DAILY_PROJECTS ? null : clampedTokenMax;
    }
    // Default locale for new projects: only touch it when changed; the built-in default sends
    // null (revert), any other tag sends the value.
    if (newProjectLocale !== initialLocaleRef.current) {
      input.defaultLocale = newProjectLocale === DEFAULT_NEW_PROJECT_LOCALE ? null : newProjectLocale;
    }
    // Default image delivery format: 'webp' (the built-in default) sends null; 'avif' sets it.
    input.defaultImageFormat = defaultImageFormat === 'webp' ? null : 'avif';
    // New projects' image cap: only touch it when changed; the built-in default sends null (revert),
    // "no cap" sends 0, anything else the clamped width.
    const imageCap = newProjectUncapped ? 0 : clampImageCap(newProjectImageCap);
    if (imageCap !== initialImageCapRef.current) {
      input.defaultImageUploadCap = imageCap === DEFAULT_NEW_PROJECT_IMAGE_CAP ? null : imageCap;
    }
    // OIDC providers (replace-semantics; the server preserves each secret by id when omitted). Drop
    // fully-blank "Add" rows; a secret is sent only when freshly typed.
    input.oidcProviders = oidcProviders
      .filter((p) => p.id.trim() || p.label.trim() || p.issuer.trim() || p.clientId.trim())
      .map((p) => ({
        id: p.id.trim(),
        label: p.label.trim(),
        issuer: p.issuer.trim(),
        clientId: p.clientId.trim(),
        ...(p.scopes.trim() ? { scopes: p.scopes.trim().split(/[\s,]+/).filter(Boolean) } : {}),
        enabled: p.enabled,
        usePkce: p.usePkce,
        ...(p.secret ? { clientSecret: p.secret } : {}),
      }));
    // Branding (white-label). Name/colors are sent only when changed: the built-in default sends null
    // (revert), any other value sends it. The logo sends its draft (`{mime,data}` to set, `null` to
    // remove, `undefined` to leave unchanged).
    if (platformName.trim() !== initialNameRef.current) {
      input.platformName = platformName.trim() === '' || platformName.trim() === DEFAULT_PLATFORM_NAME ? null : platformName.trim();
    }
    if (brandPrimary !== initialPrimaryRef.current) {
      input.brandPrimary = brandPrimary === DEFAULT_BRAND_PRIMARY ? null : brandPrimary;
    }
    if (brandSecondary !== initialSecondaryRef.current) {
      input.brandSecondary = brandSecondary === DEFAULT_BRAND_SECONDARY ? null : brandSecondary;
    }
    if (logoDraft !== undefined) input.platformLogo = logoDraft; // {mime,data} to set, null to remove
    // Rank tracking and the search engine accounts keep their own stores and routes. Their forms are checked
    // FIRST, so a mistake there stops the save before anything is stored rather than after the rest already was.
    const sectionInvalid =
      rankRef.current?.validate() ?? socialRef.current?.validate() ?? webmasterRef.current?.validate() ?? imageGenRef.current?.validate() ?? null;
    if (sectionInvalid) {
      setError(sectionInvalid);
      return;
    }
    try {
      const res = await api.putInstanceSettings(input);
      // Each section saves on its own, so one refusing does not stop the other.
      const unsaved: string[] = [];
      for (const [label, section] of [
        ['rank tracking was not', rankRef],
        ['the social feeds budget was not', socialRef],
        ['the search engine accounts were not', webmasterRef],
        ['the AI image settings were not', imageGenRef],
      ] as const) {
        try {
          await section.current?.save();
        } catch (err) {
          unsaved.push(`${label}: ${err instanceof Error ? err.message : 'failed to save'}`);
        }
      }
      if (unsaved.length > 0) {
        hydrate(res.settings);
        setError(`The other settings were saved, but ${unsaved.join('; ')}`);
        return;
      }
      hydrate(res.settings);
      // Re-skin the live chrome immediately so the admin sees the change without a reload.
      const bust = logoBust + 1;
      setLogoBust(bust);
      applyBranding({
        name: res.settings.platformName ?? DEFAULT_PLATFORM_NAME,
        primary: res.settings.brandPrimary ?? DEFAULT_BRAND_PRIMARY,
        secondary: res.settings.brandSecondary ?? DEFAULT_BRAND_SECONDARY,
        logoUrl: res.settings.hasLogo ? `/branding/logo?v=${bust}` : null,
      });
      setSmtpSaved(Boolean(res.settings.smtp));
      setSaved(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to save settings');
    }
  }

  // Read a selected logo file → validate type + size → stage it as a base64 `PlatformLogo` draft.
  function onLogoFile(file: File | undefined): void {
    setLogoError(null);
    if (!file) return;
    if (!(LOGO_MIME_TYPES as readonly string[]).includes(file.type)) {
      setLogoError('Logo must be a PNG, JPEG, or WebP image.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.slice(result.indexOf(',') + 1); // strip the `data:<mime>;base64,` prefix
      if (base64.length > MAX_LOGO_BASE64_LEN) {
        setLogoError('Logo is too large (max ~512 KB).');
        return;
      }
      setLogoDraft({ mime: file.type as PlatformLogo['mime'], data: base64 });
    };
    reader.onerror = () => setLogoError('Could not read the file.');
    reader.readAsDataURL(file);
  }

  if (loading) return <SkeletonList rows={5} className="mx-auto max-w-2xl p-8" label="Loading settings…" />;
  if (loadError) return <div className="p-8 text-red-600 dark:text-red-400">{loadError}</div>;

  const field = glassInput;

  const origin = window.location.origin;

  // The logo preview: a freshly-picked upload, the stored logo (cache-busted), or none (removed/unset).
  const logoPreview =
    logoDraft ? `data:${logoDraft.mime};base64,${logoDraft.data}` : logoDraft === undefined && hasLogo ? `/branding/logo?v=${logoBust}` : null;

  /**
   * Validates a typed origin with the SAME schema the server enforces (imported, not re-derived — a
   * second regex here would drift and reject or accept the wrong thing) and appends it. Duplicates are
   * ignored rather than erroring: adding one twice is a no-op, not a mistake worth a message.
   */
  function addExtraOrigin() {
    const value = originDraft.trim();
    if (!value) return;
    const parsed = PlatformOriginSchema.safeParse(value);
    if (!parsed.success) {
      setOriginError(parsed.error.issues[0]?.message ?? 'not a valid origin');
      return;
    }
    setExtraOrigins((prev) => (prev.includes(parsed.data) ? prev : [...prev, parsed.data]));
    setOriginDraft('');
    setOriginError(null);
  }

  function addEmbedOrigin() {
    const value = embedDraft.trim();
    if (!value) return;
    const parsed = FrameAncestorOriginSchema.safeParse(value);
    if (!parsed.success) {
      setEmbedError(parsed.error.issues[0]?.message ?? 'not a valid origin');
      return;
    }
    setEmbedOrigins((prev) => (prev.includes(parsed.data) ? prev : [...prev, parsed.data]));
    setEmbedDraft('');
    setEmbedError(null);
  }

  return (
    <>
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-6">
    <Tabs ariaLabel="System settings sections" active={tab} onSelect={setTab} tabs={SETTINGS_TABS} />
    {integrityOpen && <DatabaseIntegrityModal onClose={() => setIntegrityOpen(false)} />}
    {memberTokensOpen && <MemberTokensAdminModal onClose={() => setMemberTokensOpen(false)} />}
    <form onSubmit={save} className="flex flex-col gap-6">
    <div className={panelCls('general')}>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Branding
          <SectionHelp tip="White-label the admin panel — the name, accent gradient, and logo shown across the editor and the sign-in screen." />
        </legend>
        <label className="mb-3 block">
          <span className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">Platform name</span>
          <input
            className={field}
            aria-label="Platform name"
            value={platformName}
            maxLength={60}
            placeholder={DEFAULT_PLATFORM_NAME}
            onChange={(e) => setPlatformName(e.target.value)}
          />
        </label>
        <div className="mb-3 flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <ColorField value={brandPrimary} onChange={setBrandPrimary} label="Primary color" />
            <span className="text-xs text-slate-600 dark:text-slate-300">Primary</span>
          </div>
          <div className="flex items-center gap-2">
            <ColorField value={brandSecondary} onChange={setBrandSecondary} label="Secondary color" />
            <span className="text-xs text-slate-600 dark:text-slate-300">Secondary</span>
          </div>
          {/* Live gradient preview (the same `.sw-brand-gradient` surface used across the chrome). */}
          <span
            aria-hidden
            className="h-7 min-w-24 flex-1 rounded-lg shadow-inner"
            style={{ backgroundImage: `linear-gradient(to bottom right, ${brandPrimary}, ${brandSecondary})` }}
          />
        </div>
        <div className="flex items-center gap-3">
          {logoPreview ? (
            <img src={logoPreview} alt="Current logo" className="sw-zoom-thumb h-9 w-9 rounded-md bg-white object-contain ring-1 ring-slate-200 dark:ring-white/10" />
          ) : (
            <span className="flex h-9 w-12 shrink-0 items-center justify-center rounded-md text-[10px] text-slate-500 dark:text-slate-400 ring-1 ring-slate-200 dark:ring-white/10">none</span>
          )}
          <label className="cursor-pointer text-xs font-medium text-indigo-700 dark:text-indigo-400 hover:underline">
            {/* "Replace" only when a logo is actually present (a pending remove → logoDraft===null → "Upload"). */}
            {logoDraft !== null && (hasLogo || logoDraft) ? 'Replace logo' : 'Upload logo'}
            <input
              type="file"
              accept={LOGO_MIME_TYPES.join(',')}
              aria-label="Upload logo"
              className="sr-only"
              onChange={(e) => onLogoFile(e.target.files?.[0])}
            />
          </label>
          {(hasLogo || logoDraft) && (
            <button type="button" className="text-xs font-medium text-rose-600 dark:text-rose-400 hover:underline" onClick={() => setLogoDraft(null)}>
              Remove
            </button>
          )}
          <span className="text-[11px] text-slate-500 dark:text-slate-400">PNG, JPEG, or WebP · ≤ ~512 KB</span>
        </div>
        {logoError && <p className="mt-2 text-xs text-rose-600 dark:text-rose-400">{logoError}</p>}
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Web-form mail modes
          <SectionHelp tip="Choose which delivery modes projects may use for their forms." />
        </legend>
        <div className="flex flex-col gap-2">
          {FORM_MODE_LABELS.map(({ key, label, hint }) => {
            // eslint-disable-next-line security/detect-object-injection -- key is a typed FormModes literal from a constant list
            const checked = modes[key];
            return (
              <label key={key} className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className={toggleInput}
                  aria-label={label}
                  checked={checked}
                  onChange={(e) => setModes((m) => ({ ...m, [key]: e.target.checked }))}
                />
                <span>
                  <span className="font-medium">{label}</span>
                  <span className="block text-xs text-slate-500 dark:text-slate-400">{hint}</span>
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          New projects
          <SectionHelp tip="What a newly created project starts with. Existing projects are unaffected." />
        </legend>
        <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
          Default locale for new projects
          <button
            type="button"
            aria-label="Default locale for new projects"
            className={`mt-1 flex items-center gap-2 text-left ${glassInput}`}
            onClick={() => setLocalePickerOpen(true)}
          >
            <span aria-hidden className="text-lg">{localeFlag(newProjectLocale)}</span>
            <span className="font-medium text-slate-800 dark:text-slate-100">{localeLabel(newProjectLocale)}</span>
            <span className="font-mono text-xs uppercase text-slate-500 dark:text-slate-400">{newProjectLocale}</span>
            <span className="ml-auto text-xs text-indigo-600 dark:text-indigo-400">Change</span>
          </button>
        </label>
        <label className="mt-3 flex flex-col text-xs text-slate-500 dark:text-slate-400">
          Default image delivery format ({'{{sw-image}}'})
          <select
            aria-label="Default image delivery format"
            className={`mt-1 ${glassInput}`}
            value={defaultImageFormat}
            onChange={(e) => setDefaultImageFormat(e.target.value as 'webp' | 'avif')}
          >
            <option value="webp">WebP</option>
            <option value="avif">AVIF + WebP</option>
          </select>
          <span className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            AVIF is smaller on supporting browsers, at ~2× the generated files. Projects can override this in Website settings.
          </span>
        </label>
        <div className="mt-3 flex flex-col text-xs text-slate-500 dark:text-slate-400">
          <label htmlFor="new-project-image-cap">Default image size cap (px width)</label>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <input
              id="new-project-image-cap"
              type="number"
              min={IMAGE_CAP_MIN}
              max={IMAGE_CAP_MAX}
              step={100}
              aria-label="Default image size cap in pixels"
              className={`${glassInput} w-28`}
              disabled={newProjectUncapped}
              value={newProjectImageCap}
              onChange={(e) => {
                const n = e.target.valueAsNumber;
                if (!Number.isNaN(n)) setNewProjectImageCap(n);
              }}
              onBlur={() => setNewProjectImageCap((v) => clampImageCap(v))}
            />
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                className={toggleInput}
                checked={newProjectUncapped}
                onChange={(e) => setNewProjectUncapped(e.target.checked)}
              />
              No cap
            </label>
          </div>
          <span className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Uploaded images wider than this are scaled down when they are stored. {DEFAULT_NEW_PROJECT_IMAGE_CAP}px (the default) is
            the widest size a site ever serves, so it costs no visible quality. Projects can change it in Website settings.
          </span>
        </div>
      </fieldset>

      </div>

      <div className={panelCls('integrations')}>
      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Single sign-on (OIDC)
          <SectionHelp
            tip="Let users sign in via an external identity provider. Each provider shows the exact redirect URL to register with it. Only users who already exist or hold a pending invite can sign in; the client secret is stored encrypted."
          />
        </legend>
        <OidcProvidersField providers={oidcProviders} onChange={setOidcProviders} origin={origin} />
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="px-1 text-sm font-bold">Global SMTP</legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className={toggleInput}
            aria-label="Configure global SMTP"
            checked={smtpEnabled}
            onChange={(e) => setSmtpEnabled(e.target.checked)}
          />
          Configure a global SMTP server
        </label>
        {/* OUTSIDE the `smtpEnabled` block on purpose: a backlog is most likely precisely when SMTP
            is unconfigured or switched off, which is the case that would otherwise hide it. */}
        {owed.count > 0 && (
          <p className="mt-2 text-sm text-amber-700 dark:text-amber-400" role="status">
            ⚠ {owed.count} form submission{owed.count === 1 ? '' : 's'} across all projects could not be emailed
            {owed.lastError ? ` — ${owed.lastError}` : '.'}
          </p>
        )}
        {smtpEnabled && (
          /* Any edit invalidates the last test: the endpoint checks what is STORED, so a leftover
             ✓ would assert something nobody has verified. */
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" onChange={() => setSmtpTest(null)}>
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              Host
              <input className={field} aria-label="SMTP host" value={host} onChange={(e) => setHost(e.target.value)} required />
            </label>
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              Port
              <input
                className={field}
                aria-label="SMTP port"
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => {
                  const v = parseInt(e.target.value, 10);
                  if (!Number.isNaN(v)) setPort(v);
                }}
                required
              />
            </label>
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              Username
              <input className={field} aria-label="SMTP username" value={user} onChange={(e) => setUser(e.target.value)} />
            </label>
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              Password
              <input
                className={field}
                aria-label="SMTP password"
                type="password"
                {...secretFieldProps}
                value={password}
                placeholder={hasPassword ? '•••••• (leave blank to keep)' : ''}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              From email
              <input
                className={field}
                aria-label="SMTP from email"
                type="email"
                value={fromEmail}
                onChange={(e) => setFromEmail(e.target.value)}
                required
              />
            </label>
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              From name
              <input className={field} aria-label="SMTP from name" value={fromName} onChange={(e) => setFromName(e.target.value)} />
            </label>
            <label className="col-span-2 flex items-center gap-2 text-sm">
              <input type="checkbox" className={toggleInput} aria-label="Use implicit TLS" checked={secure} onChange={(e) => setSecure(e.target.checked)} />
              Use implicit TLS (port 465); otherwise STARTTLS
            </label>
            {/* Form delivery is best-effort — the visitor is thanked whether or not the mail leaves
                — so a broken SMTP is otherwise invisible until someone notices leads stopped. This
                tests the SAVED settings (it authenticates but sends nothing). */}
            <div className="col-span-2 flex items-center gap-3">
              <button
                type="button"
                className={`${ghostButton} px-2 py-1 text-xs`}
                onClick={() => void testSmtp()}
                disabled={smtpTesting || smtpSending}
              >
                {smtpTesting ? 'Testing…' : 'Test connection'}
              </button>
              {/* Only once SMTP is SAVED: this sends real mail through the STORED settings, so
                  before a save it can only fail — and it fails in a way that reads as "my server
                  details are wrong" rather than "I have not saved yet". */}
              {smtpSaved && (
                <>
                  <button
                    type="button"
                    className={`${ghostButton} px-2 py-1 text-xs`}
                    onClick={() => void sendSmtpTest()}
                    disabled={smtpTesting || smtpSending}
                  >
                    {smtpSending ? 'Sending…' : 'Send test message'}
                  </button>
                  <input
                    className={`${field} max-w-xs`}
                    aria-label="Test message recipient"
                    type="email"
                    value={smtpTestTo}
                    placeholder="your address"
                    onChange={(e) => setSmtpTestTo(e.target.value)}
                  />
                </>
              )}
              {smtpTest &&
                (smtpTest.ok ? (
                  <span className="text-sm text-green-600 dark:text-green-400">
                    ✓ {smtpTest.to ? `Sent to ${smtpTest.to}` : 'Connected'}
                  </span>
                ) : (
                  <span className="text-sm text-red-600 dark:text-red-400">✗ {smtpTest.error}</span>
                ))}
            </div>
          </div>
        )}
      </fieldset>

      

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Stock image providers
          <SectionHelp tip="Openverse needs no key. Add an Unsplash, Pexels and/or Pixabay API key to enable those providers in the media stock picker. Keys are encrypted at rest and never leave the server." />
        </legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className={toggleInput}
            aria-label="Configure stock provider keys"
            checked={stockEnabled}
            onChange={(e) => setStockEnabled(e.target.checked)}
          />
          Configure Unsplash / Pexels / Pixabay API keys
        </label>
        {stockEnabled && (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            {STOCK_KEY_FIELDS.map(({ provider, label }) => {
              const result = stockTests[provider];
              return (
                <label key={provider} className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
                  {label}
                  <input
                    className={field}
                    aria-label={label}
                    type="password"
                    {...secretFieldProps}
                    value={stockKeys[provider]}
                    placeholder={stockStored[provider] ? '•••••• (leave blank to keep)' : ''}
                    onChange={(e) => setStockKeys((prev) => ({ ...prev, [provider]: e.target.value }))}
                  />
                  <span className="mt-1 flex items-center gap-2">
                    <button
                      type="button"
                      className={`${ghostButton} px-2 py-1 text-xs`}
                      onClick={() => void testStock(provider, stockKeys[provider])}
                      disabled={stockTesting === provider || (!stockKeys[provider] && !stockStored[provider])}
                    >
                      {stockTesting === provider ? 'Testing…' : 'Test'}
                    </button>
                    {result &&
                      (result.ok ? (
                        <span className="text-xs text-green-600 dark:text-green-400">✓ Connected</span>
                      ) : (
                        <Tooltip tip={result.error}>
                          <span className="text-xs text-red-600 dark:text-red-400">✗ {result.error}</span>
                        </Tooltip>
                      ))}
                  </span>
                </label>
              );
            })}
          </div>
        )}
      </fieldset>

      <SitesNoindexField checked={sitesNoindex} onChange={setSitesNoindex} />

      <ApiProvidersSettings onChange={() => rankRef.current?.reload()} />

      <div id={SYSTEM_SETTINGS_SECTION_ID['rank-tracking']} className="scroll-mt-4 rounded-2xl">
        <RankTrackingSettings ref={rankRef} onReady={markRankReady} />
      </div>

      <SocialFeedsAdminSettings ref={socialRef} />

      <div id={SYSTEM_SETTINGS_SECTION_ID['search-engine-accounts']} className="scroll-mt-4 rounded-2xl">
        <WebmasterAccountsSettings ref={webmasterRef} onReady={markWebmasterReady} />
      </div>

      </div>

      <div className={panelCls('ai')}>
      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          AI Assistant
          <SectionHelp tip="The on-page AI assistant edits sites on request. Set a provider + API key to enable it platform-wide; projects can bring their own key (Website Settings → AI Agent), and staff can switch the platform agent on for one project even when it is off or staff-only here. The key is encrypted at rest and never leaves the server." />
        </legend>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className={toggleInput}
            aria-label="Enable the AI assistant platform-wide"
            checked={aiEnabled}
            onChange={(e) => setAiEnabled(e.target.checked)}
          />
          Enable the AI assistant platform-wide
        </label>
        {aiEnabled && (
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              Provider
              <select className={field} aria-label="AI provider" value={aiProvider} onChange={(e) => setAiProvider(e.target.value as AiProviderKind)}>
                <option value="anthropic">Anthropic</option>
                <option value="openrouter">OpenRouter</option>
                <option value="openai">OpenAI-compatible (custom endpoint)</option>
              </select>
            </label>
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              Model
              <input className={field} aria-label="AI model" value={aiModel} onChange={(e) => setAiModel(e.target.value)} placeholder={modelPlaceholder(aiProvider)} />
            </label>
            {aiProvider === 'openrouter' && (
              <p className="col-span-2 -mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                Uses openrouter.ai — pick a model that supports tool/function calling (and vision if you want the agent to see screenshots).
              </p>
            )}
            {aiProvider === 'openai' && (
              <label className="col-span-2 flex flex-col text-xs text-slate-500 dark:text-slate-400">
                Base URL <span className="text-slate-500 dark:text-slate-400">(public host only; use SW_AI_BASE_URL env for a local endpoint)</span>
                <input className={field} aria-label="AI base URL" type="url" value={aiBaseUrl} onChange={(e) => setAiBaseUrl(e.target.value)} placeholder="https://api.openai.com/v1" />
              </label>
            )}
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              API key
              <input className={field} aria-label="AI API key" type="password"
                {...secretFieldProps} value={aiKey} placeholder={aiHasKey ? '•••••• (leave blank to keep)' : ''} onChange={(e) => setAiKey(e.target.value)} />
            </label>
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              Default per-project monthly token cap <span className="text-slate-500 dark:text-slate-400">(0 = unlimited)</span>
              <input className={field} aria-label="Default per-project monthly token cap" type="number" min={0} value={aiProjectLimit} onChange={(e) => setAiProjectLimit(e.target.value)} />
            </label>
            <label className="flex flex-col text-xs text-slate-500 dark:text-slate-400">
              Max output tokens / reply <span className="text-slate-500 dark:text-slate-400">(blank = default {defaultMaxTokens(aiProvider)})</span>
              <input
                className={field}
                aria-label="Max output tokens per reply"
                type="number"
                min={1024}
                max={32000}
                value={aiMaxTokens}
                onChange={(e) => setAiMaxTokens(e.target.value)}
                placeholder={String(defaultMaxTokens(aiProvider))}
              />
            </label>
            <label className="col-span-2 flex items-center gap-2 text-sm">
              <input type="checkbox" className={toggleInput} aria-label="Admins bypass token caps" checked={aiAdminsUnlimited} onChange={(e) => setAiAdminsUnlimited(e.target.checked)} />
              Platform admins bypass token caps
            </label>
            <label className="col-span-2 flex flex-col text-xs text-slate-500 dark:text-slate-400">
              <span className="flex items-center gap-1.5">
                Offer this assistant to
                <SectionHelp tip="This key is yours, and so is the bill. Restrict it to staff when clients have logins on your projects — a project that should give its clients an assistant can configure its own key instead, which is billed to that project and is never affected by this setting." />
              </span>
              <select
                className={field}
                aria-label="Offer this assistant to"
                value={aiAudience}
                onChange={(e) => setAiAudience(e.target.value as AiAudience)}
              >
                <option value="all">Everyone with access to a project</option>
                <option value="staff">Admins and developers only</option>
              </select>
            </label>
            <div className="col-span-2 flex flex-wrap items-center gap-3">
              <button type="button" className={ghostButton} onClick={() => void testAi()} disabled={aiTesting}>
                {aiTesting ? 'Testing…' : 'Test connection'}
              </button>
              {aiTest &&
                (aiTest.ok ? (
                  <span className="text-sm text-green-600 dark:text-green-400">✓ Connected{aiTest.model ? ` (${aiTest.model})` : ''}</span>
                ) : (
                  <Tooltip tip={aiTest.error}>
                    <span className="text-sm text-red-600 dark:text-red-400">✗ {aiTest.error}</span>
                  </Tooltip>
                ))}
            </div>
          </div>
        )}
      </fieldset>

      <ImageGenerationSettings ref={imageGenRef} />

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Agent (MCP) instructions
          <SectionHelp tip="The system instructions served to AI agents that connect over MCP. Edit to customize how agents build sites on this instance; Reset to default (or clear) reverts to the built-in instructions." />
        </legend>
        <textarea
          aria-label="Agent instructions"
          className={`${glassInput} h-64 w-full font-mono text-xs`}
          value={agentInstructions}
          onChange={(e) => setAgentInstructions(e.target.value)}
        />
        <button
          type="button"
          className="mt-2 text-xs text-slate-500 dark:text-slate-400 underline hover:text-slate-700 dark:hover:text-slate-200"
          onClick={() => setAgentInstructions(DEFAULT_AGENT_INSTRUCTIONS)}
        >
          Reset to default
        </button>
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Agent session length
          <SectionHelp
            tip={`How long an agent connection (MCP / OAuth) stays valid before the user must re-approve — the absolute refresh-token cap. Default ${DEFAULT_AGENT_SESSION_HOURS}h. Raise it for agents that work across days; lower it to tighten the window. Refresh tokens still rotate and are theft-detected regardless.`}
          />
        </legend>
        <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
          Session length (hours)
          <input
            type="number"
            min={1}
            max={720}
            aria-label="Agent session hours"
            className={`${glassInput} w-28`}
            value={agentSessionHours}
            // Accept what's typed (including transient values mid-edit); save() clamps to [1, 720].
            // An empty/non-numeric field keeps the current value rather than snapping to the default.
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              if (!Number.isNaN(n)) setAgentSessionHours(n);
            }}
            onBlur={() => setAgentSessionHours((h) => clampSessionHours(h))}
          />
        </label>
      </fieldset>

      </div>

      <div className={panelCls('security')}>
      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Revision history
          <SectionHelp
            tip={`Every content save is versioned. "Coalesce window" merges a rapid burst of edits by the same person to one item into a single revision — 0 (the default) keeps every save as its own revision. "Keep for" is how long history is retained before old revisions are swept. Applies to new saves; existing history is unaffected.`}
          />
        </legend>
        <div className="flex flex-wrap items-center gap-6">
          <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
            Coalesce window (seconds)
            <input
              type="number"
              min={0}
              max={86400}
              aria-label="Revision coalesce window in seconds"
              className={`${glassInput} w-28`}
              value={coalesceSeconds}
              onChange={(e) => {
                const n = e.target.valueAsNumber;
                if (!Number.isNaN(n)) setCoalesceSeconds(n);
              }}
              onBlur={() => setCoalesceSeconds((s) => clampCoalesceSeconds(s))}
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-600 dark:text-slate-300">
            Keep history for (days)
            <input
              type="number"
              min={1}
              max={3650}
              aria-label="Revision retention in days"
              className={`${glassInput} w-28`}
              value={retentionDays}
              onChange={(e) => {
                const n = e.target.valueAsNumber;
                if (!Number.isNaN(n)) setRetentionDays(n);
              }}
              onBlur={() => setRetentionDays((d) => clampRetentionDays(d))}
            />
          </label>
        </div>
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="px-1 text-sm font-bold">Accounts</legend>
        <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
          Registration is invite-only — new users join by accepting an invitation. There is no public
          self-registration.
        </p>
        <label className="block text-sm">
          <span className="font-medium">Failed sign-in attempts before throttling</span>
          <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
            Per IP per minute. After this many FAILED login or 2FA attempts, further tries from that IP are
            blocked for a minute (a successful sign-in never counts). Default {DEFAULT_AUTH_MAX_FAILURES}.
          </span>
          <input
            type="number"
            min={1}
            max={10000}
            className={`${glassInput} w-28`}
            aria-label="Failed sign-in attempts before throttling"
            value={authMaxFailures}
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              if (!Number.isNaN(n)) setAuthMaxFailures(n);
            }}
            onBlur={() => setAuthMaxFailures((v) => Math.min(10000, Math.max(1, Math.round(v) || DEFAULT_AUTH_MAX_FAILURES)))}
          />
        </label>
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Member tokens
          <SectionHelp tip="A member token belongs to a staff member and reaches every project they can open — an admin's reaches every project on this instance. Staff create their own under Account → Access keys; this is where you see all of them and can revoke any." />
        </legend>
        <label className="block text-sm">
          <span className="font-medium">New projects per token per day (maximum)</span>
          <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
            The most projects any one member token may create in 24 hours. A token can be created with a lower limit, never
            a higher one, and lowering this applies to existing tokens at once. Default {DEFAULT_MEMBER_TOKEN_DAILY_PROJECTS}.
          </span>
          <input
            type="number"
            min={1}
            max={MAX_MEMBER_TOKEN_DAILY_PROJECTS}
            className={`${glassInput} w-28`}
            aria-label="Maximum new projects per member token per day"
            value={tokenProjectMax}
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              if (!Number.isNaN(n)) setTokenProjectMax(n);
            }}
            onBlur={() => setTokenProjectMax((v) => clampTokenProjectMax(v))}
          />
          <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">(saved with “Save settings”)</span>
        </label>
        <div className="mt-3">
          <button type="button" className={primaryButton} onClick={() => setMemberTokensOpen(true)}>
            <KeyRound className="h-4 w-4" aria-hidden /> View all member tokens
          </button>
        </div>
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="px-1 text-sm font-bold">Security</legend>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm">
            <span className="font-medium">Session signing key</span>
            <span className="block text-xs text-slate-500 dark:text-slate-400">
              {cookieSecretPinned
                ? 'Pinned via the COOKIE_SECRET environment variable — rotate it there.'
                : 'Rotate to invalidate every active session (e.g. after a suspected leak). Everyone, including you, is signed out and must log in again.'}
            </span>
          </div>
          <button
            type="button"
            className={`${glassCard} px-3 py-1.5 text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 disabled:opacity-50`}
            disabled={cookieSecretPinned || rotating}
            onClick={() => void rotateSessionKey()}
          >
            {rotating ? 'Rotating…' : 'Rotate session key'}
          </button>
        </div>
        {rotateMsg && <p className="mt-2 text-sm text-rose-600 dark:text-rose-400">{rotateMsg}</p>}
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Preview share links
          <SectionHelp tip="How long a NEW preview share link lasts. A share link lets an unauthenticated client view a project's draft — it is a credential in a URL, so it expires by default. Existing links keep whatever expiry they were created with; this only sets the starting choice for new ones." />
        </legend>
        <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
          The default lifetime offered when someone creates a share link. They can still pick another value
          (or a custom date) per link. <strong>Unlimited</strong> makes a link a permanent credential — it keeps
          working until somebody revokes it.
        </p>
        <label className="block max-w-xs">
          <span className="mb-1 block text-sm font-medium">Default expiry for new share links</span>
          <select
            aria-label="Default expiry for new share links"
            className={glassInput}
            value={String(shareExpiryDays)}
            onChange={(e) => setShareExpiryDays(Number(e.target.value))}
          >
            <option value="1">1 day</option>
            <option value="7">1 week</option>
            <option value="30">30 days</option>
            <option value="365">1 year</option>
            <option value="0">Unlimited (never expires)</option>
          </select>
        </label>
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Additional hostnames
          <SectionHelp tip="Other hostnames this platform answers on, besides its configured public URL. Sign-in with a passkey, OIDC sign-in and connected agents all work on an approved hostname; a hostname that is not listed falls back to the public URL. Each hostname is a separate login, because the session cookie is host-only." />
        </legend>
        <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
          The public URL stays the canonical address — it is what published contact forms post back to. Add an
          origin here to let the platform also answer on it:{' '}
          <code className="rounded bg-slate-100 dark:bg-white/10 px-1 py-0.5">https://edit.clientbrand.com</code>. No paths, no
          wildcards, and all hostnames must use the same scheme as the public URL.
        </p>
        <div className="flex flex-col gap-3">
          <div>
            <span className="mb-1 block text-sm font-medium">Approved hostnames</span>
            {extraOrigins.length === 0 ? (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                None — the platform answers only on its public URL.
              </p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {extraOrigins.map((o) => (
                  <li key={o} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white/80 px-2.5 py-1.5 text-sm dark:border-white/10 dark:bg-white/5">
                    <code className="truncate">{o}</code>
                    <button
                      type="button"
                      className={`${ghostButton} px-2 py-0.5 text-xs`}
                      aria-label={`Remove ${o}`}
                      onClick={() => setExtraOrigins((prev) => prev.filter((x) => x !== o))}
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-wrap items-start gap-2">
            <input
              className={`${glassInput} min-w-[16rem] flex-1`}
              aria-label="Hostname to approve"
              placeholder="https://edit.clientbrand.com"
              value={originDraft}
              onChange={(e) => {
                setOriginDraft(e.target.value);
                setOriginError(null);
              }}
              onKeyDown={(e) => {
                // Enter adds the hostname rather than submitting the whole settings form.
                if (e.key === 'Enter') {
                  e.preventDefault();
                  addExtraOrigin();
                }
              }}
            />
            <button type="button" className={ghostButton} onClick={addExtraOrigin} disabled={!originDraft.trim()}>
              Add hostname
            </button>
          </div>
          {originError && <p className="text-xs text-rose-600 dark:text-rose-400">{originError}</p>}
          <p className="text-xs text-slate-500 dark:text-slate-400">
            DNS for each hostname must point here and your reverse proxy must hold a certificate for it. A passkey is
            bound to the hostname it was created on, so it will not sign you in on a different one — the Security tab
            names the hostname of each passkey. For OIDC, register each hostname&apos;s callback URL with your provider.
          </p>
        </div>
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Embedding (iframe)
          <SectionHelp tip="By default no site may put this admin panel in an iframe (frame-ancestors 'none' + X-Frame-Options: DENY). Add the origins of the portals or intranets you want to embed it in. Only the admin panel is affected — your clients' published sites keep their own strict policy." />
        </legend>
        <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
          Off by default. Each entry is an origin —{' '}
          <code className="rounded bg-slate-100 dark:bg-white/10 px-1 py-0.5">https://portal.example.com</code> — optionally with a{' '}
          <code className="rounded bg-slate-100 dark:bg-white/10 px-1 py-0.5">*.</code> wildcard for subdomains. No paths.
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className={toggleInput}
            aria-label="Allow embedding"
            checked={embedEnabled}
            onChange={(e) => setEmbedEnabled(e.target.checked)}
          />
          <span className="font-medium">Allow this admin panel to be embedded in an iframe</span>
        </label>
        {embedEnabled && (
          <div className="mt-3 flex flex-col gap-3">
            <div>
              <span className="mb-1 block text-sm font-medium">Allowed origins</span>
              {embedOrigins.length === 0 ? (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  No origins yet — embedding stays denied until you add one (or allow same-origin below).
                </p>
              ) : (
                <ul className="flex flex-col gap-1.5">
                  {embedOrigins.map((o) => (
                    <li key={o} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white/80 px-2.5 py-1.5 text-sm dark:border-white/10 dark:bg-white/5">
                      <code className="truncate">{o}</code>
                      <button
                        type="button"
                        className={`${ghostButton} px-2 py-0.5 text-xs`}
                        aria-label={`Remove ${o}`}
                        onClick={() => setEmbedOrigins((prev) => prev.filter((x) => x !== o))}
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="flex flex-wrap items-start gap-2">
              <input
                className={`${glassInput} min-w-[16rem] flex-1`}
                aria-label="Origin to allow"
                placeholder="https://portal.example.com"
                value={embedDraft}
                onChange={(e) => {
                  setEmbedDraft(e.target.value);
                  setEmbedError(null);
                }}
                onKeyDown={(e) => {
                  // Enter adds the origin rather than submitting the whole settings form — typing an
                  // origin and pressing Enter must not save a half-entered allowlist.
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addEmbedOrigin();
                  }
                }}
              />
              <button type="button" className={ghostButton} onClick={addEmbedOrigin} disabled={!embedDraft.trim()}>
                Add origin
              </button>
            </div>
            {embedError && <p className="text-xs text-rose-600 dark:text-rose-400">{embedError}</p>}
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className={toggleInput}
                aria-label="Allow same-origin framing"
                checked={embedAllowSelf}
                onChange={(e) => setEmbedAllowSelf(e.target.checked)}
              />
              <span>
                Also allow same-origin framing (<code className="rounded bg-slate-100 dark:bg-white/10 px-1 py-0.5">&apos;self&apos;</code>)
                <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">not needed by the editor itself</span>
              </span>
            </label>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              While an allowlist is active the panel sends{' '}
              <code className="rounded bg-slate-100 dark:bg-white/10 px-1 py-0.5">frame-ancestors</code> and drops{' '}
              <code className="rounded bg-slate-100 dark:bg-white/10 px-1 py-0.5">X-Frame-Options</code>, which cannot express a
              list. Browsers too old for <code className="rounded bg-slate-100 dark:bg-white/10 px-1 py-0.5">frame-ancestors</code>{' '}
              lose framing protection.
            </p>
          </div>
        )}
      </fieldset>

      <ShareFramingField origins={shareFrameOrigins} onChange={setShareFrameOrigins} />

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          HTTP Strict Transport Security (HSTS)
          <SectionHelp tip="Tells browsers to only ever reach this platform origin over HTTPS. Only has effect when the instance is actually served over TLS. HSTS is STICKY — once a browser has seen it, it refuses plain HTTP for the whole max-age — so enable it only when you're sure the origin stays on HTTPS." />
        </legend>
        <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
          Off by default. Sends the{' '}
          <code className="rounded bg-slate-100 dark:bg-white/10 px-1 py-0.5">Strict-Transport-Security</code> header on platform
          responses. Locally-hosted client sites (<code className="rounded bg-slate-100 dark:bg-white/10 px-1 py-0.5">&lt;slug&gt;.your-domain</code>{' '}
          / <code className="rounded bg-slate-100 dark:bg-white/10 px-1 py-0.5">/sites/…</code>) are excluded unless you opt in below.
        </p>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className={toggleInput}
            aria-label="Enable HSTS"
            checked={hstsEnabled}
            onChange={(e) => setHstsEnabled(e.target.checked)}
          />
          <span className="font-medium">Send Strict-Transport-Security on platform responses</span>
        </label>
        {hstsEnabled && (
          <div className="mt-3 flex flex-col gap-3">
            <label className="block text-sm">
              <span className="font-medium">max-age (seconds)</span>
              <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
                How long browsers keep enforcing HTTPS after each visit. Common: 31536000 (1 year). 0 tells browsers to forget the policy.
              </span>
              <input
                type="number"
                min={0}
                max={63_072_000}
                className={`${glassInput} w-40`}
                aria-label="HSTS max-age seconds"
                value={hstsMaxAge}
                onChange={(e) => {
                  const n = e.target.valueAsNumber;
                  if (!Number.isNaN(n)) setHstsMaxAge(n);
                }}
                onBlur={() => setHstsMaxAge((v) => clampHstsMaxAge(v))}
              />
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className={toggleInput}
                aria-label="includeSubDomains"
                checked={hstsIncludeSub}
                onChange={(e) => setHstsIncludeSub(e.target.checked)}
              />
              <span>
                includeSubDomains
                <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">only if EVERY subdomain is served over HTTPS</span>
              </span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className={toggleInput}
                aria-label="preload"
                disabled={!(hstsIncludeSub && hstsMaxAge >= 31_536_000)}
                checked={hstsPreload && hstsIncludeSub && hstsMaxAge >= 31_536_000}
                onChange={(e) => setHstsPreload(e.target.checked)}
              />
              <span className={hstsIncludeSub && hstsMaxAge >= 31_536_000 ? '' : 'opacity-50'}>
                preload
                <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">near-irreversible; requires includeSubDomains + a 1-year+ max-age</span>
              </span>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className={toggleInput}
                aria-label="Apply to served client sites"
                checked={hstsApplySites}
                onChange={(e) => setHstsApplySites(e.target.checked)}
              />
              <span>
                Also apply to served client sites
                <span className="ml-2 text-xs text-amber-600 dark:text-amber-400">only with a valid (e.g. wildcard) cert for your site subdomains</span>
              </span>
            </label>
          </div>
        )}
      </fieldset>

      </div>

      <div className={panelCls('ops')}>
      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Logging
          <SectionHelp tip="Server log verbosity. Logs go to the container's stdout — retention/rotation is your container runtime's job, not an app setting. A change takes effect immediately (no restart). In development the logger is off entirely." />
        </legend>
        <label className="block text-sm">
          <span className="font-medium">Log level</span>
          <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
            debug/trace are useful for diagnosis but noisy — keep it at info in normal operation.
          </span>
          <select
            className={`${glassInput} w-40`}
            aria-label="Log level"
            value={logLevel}
            onChange={(e) => setLogLevel(e.target.value as LogLevel)}
          >
            {LOG_LEVELS.map((lvl) => (
              <option key={lvl} value={lvl}>
                {lvl}
              </option>
            ))}
          </select>
        </label>
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Storage &amp; backups
          <SectionHelp tip="Before applying a pending schema migration on startup, the app writes a WAL-safe snapshot of the DATABASE only (media isn't touched by migrations) so a bad migration can be rolled back. Restore: stop the app, copy a .bak over sitewright.db, remove the -wal/-shm sidecars, restart. The data folder total adds up every file the instance keeps: the databases, the snapshots, uploaded media, and the site builds and previews it makes again when needed." />
        </legend>
        <dl className="mb-3 grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
          <dt className="text-slate-500 dark:text-slate-400">Database size</dt>
          <dd className="text-right font-medium">{storage ? formatBytes(storage.dbBytes) : '—'}</dd>
          <dt className="text-slate-500 dark:text-slate-400">Statistics</dt>
          <dd className="text-right font-medium">{storage ? formatBytes(storage.statsBytes ?? 0) : '—'}</dd>
          <dt className="text-slate-500 dark:text-slate-400">Pre-migration snapshots</dt>
          <dd className="text-right font-medium">
            {storage ? `${storage.backups.count} · ${formatBytes(storage.backups.bytes)}` : '—'}
          </dd>
          <dt className="text-slate-500 dark:text-slate-400">Media files</dt>
          <dd className="text-right font-medium">{folderFigure((u) => u.mediaBytes)}</dd>
          <dt className="text-slate-500 dark:text-slate-400">Site builds &amp; previews</dt>
          <dd className="text-right font-medium">{folderFigure((u) => u.buildsBytes)}</dd>
          <dt className="mt-1 border-t border-slate-200/70 pt-1 font-medium text-slate-700 dark:border-white/10 dark:text-slate-200">Data folder total</dt>
          <dd className="-ml-4 mt-1 border-t border-slate-200/70 pl-4 pt-1 text-right font-bold dark:border-white/10">{folderFigure((u) => u.totalBytes)}</dd>
        </dl>
        <label className="block text-sm">
          <span className="font-medium">Snapshots to keep automatically</span>
          <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">
            How many pre-migration snapshots to retain; older ones are pruned after each new one. Default {DEFAULT_BACKUP_RETENTION}.
          </span>
          <input
            type="number"
            min={1}
            max={100}
            className={`${glassInput} w-28`}
            aria-label="Snapshots to keep automatically"
            value={backupRetention}
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              if (!Number.isNaN(n)) setBackupRetention(n);
            }}
            onBlur={() => setBackupRetention((v) => Math.max(1, Math.min(100, Math.round(v) || DEFAULT_BACKUP_RETENTION)))}
          />
          <span className="ml-2 text-xs text-slate-500 dark:text-slate-400">(saved with “Save settings”)</span>
        </label>
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm">
            <span className="mb-1 block text-xs text-slate-500 dark:text-slate-400">Purge now — keep newest</span>
            <input
              type="number"
              min={1}
              max={100}
              className={`${glassInput} w-24`}
              aria-label="Keep newest snapshots on purge"
              value={purgeKeep}
              onChange={(e) => {
                const n = e.target.valueAsNumber;
                if (!Number.isNaN(n)) setPurgeKeep(n);
              }}
              onBlur={() => setPurgeKeep((v) => Math.max(1, Math.min(100, Math.round(v) || 1)))}
            />
          </label>
          <button
            type="button"
            className={`${glassCard} px-3 py-1.5 text-sm font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-500/10 disabled:opacity-50`}
            disabled={purging || storage?.backups.count === 0}
            onClick={() => void purgeOldBackups()}
          >
            {purging ? 'Purging…' : 'Purge snapshots'}
          </button>
          {purgeMsg && <span className="text-sm text-slate-600 dark:text-slate-300">{purgeMsg}</span>}
        </div>
      </fieldset>

      <fieldset className={`${glassCard} p-4`}>
        <legend className="flex items-center gap-1.5 px-1 text-sm font-bold">
          Database integrity
          <SectionHelp tip="Sweeps every project for rows that exist but cannot be reached — dataset entries whose dataset is gone, storage scopes that disagree with their own record, version history stranded under a deleted dataset, broken page/template/collection references — plus SQLite's own structural check and any dangling foreign key. The scan only READS. Anything it can repair is offered as an explicit action, never applied automatically." />
        </legend>
        <p className="mb-3 text-xs text-slate-500 dark:text-slate-400">
          An on-demand check. Nothing runs on a schedule and nothing is repaired without you asking — unreachable
          rows are often recoverable content, so the decision stays yours.
        </p>
        <button type="button" className={primaryButton} onClick={() => setIntegrityOpen(true)}>
          <ShieldCheck className="h-4 w-4" aria-hidden /> Check database integrity
        </button>
      </fieldset>

      <DeletedProjectsCard />
      </div>

      {tab !== 'agents' && (
      <div className="flex items-center gap-3">
        <button type="submit" className={primaryButton}>
          Save settings
        </button>
        {saved && <span className="text-sm text-green-600 dark:text-green-400">Saved.</span>}
        {error && <span className="text-sm text-red-600 dark:text-red-400">{error}</span>}
      </div>
      )}
    </form>

    <div className={tab === 'agents' ? 'flex flex-col gap-6' : 'hidden'}>
      <section className={`${glassCard} p-4`}>
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          MCP endpoints
          <SectionHelp tip="Tools the MCP bridge exposes to a connected agent. Each is gated by the connection’s capabilities — a connection that lacks a tool’s capability can still see it listed, but calling it returns a clear “needs <capability>” error (the API enforces it server-side). Deletes require the separate content:delete capability, so an agent can create and edit without the power to remove." />
        </h2>
        <ul className="flex flex-col gap-1.5 text-sm">
          {MCP_TOOL_CATALOG.map((t) => (
            <li key={t.name} className="flex flex-wrap items-baseline gap-2">
              <code className="rounded bg-slate-100 dark:bg-white/10 px-1.5 py-0.5 text-[12px] font-bold">{t.name}</code>
              <span className="text-xs text-slate-500 dark:text-slate-400">{t.description}</span>
              <span className="ml-auto rounded-full border border-white/60 dark:border-white/10 bg-white/80 dark:bg-slate-900/80 px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:text-slate-400">
                {t.capability ?? 'always'}
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section className={`${glassCard} p-4`}>
        <h2 className="flex items-center gap-1.5 text-sm font-bold">
          Connect an agent
          <SectionHelp tip="Point any MCP-capable agent at this instance's remote MCP endpoint. Nothing to install — the agent connects over HTTP and signs in through the browser on its first call." />
        </h2>
        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm text-slate-600 dark:text-slate-300">
          <li>
            Register <code className="rounded bg-slate-100 dark:bg-white/10 px-1.5 py-0.5 text-xs">{origin}/mcp</code> as a
            remote (Streamable HTTP) MCP server in your agent. Claude Code:{' '}
            <code className="rounded bg-slate-100 dark:bg-white/10 px-1.5 py-0.5 text-xs">claude mcp add --transport http sitewright {origin}/mcp</code>
          </li>
          <li>
            On the first call the endpoint answers <code className="rounded bg-slate-100 dark:bg-white/10 px-1.5 py-0.5 text-xs">401</code> and the
            agent opens the browser to sign in (OAuth 2.1 + PKCE). Pick the project, approve — and keep that tab open to
            watch the agent’s changes live. The project is fixed for that connection: to move the agent to another
            project, disconnect and reconnect it in the agent, then pick the other project.
          </li>
          <li>
            Headless, or no browser available? Create a project token under Account Settings → Access keys and send it
            as a bearer token instead:{' '}
            <code className="rounded bg-slate-100 dark:bg-white/10 px-1.5 py-0.5 text-xs">-H &quot;Authorization: Bearer swk_…&quot;</code>
          </li>
        </ol>
      </section>
    </div>
    </div>
    {localePickerOpen && (
      <LocalePickerModal
        title="Default locale for new projects"
        description="Pick the language new projects start in. This sets a new project's default locale and its first language."
        actionLabel="Use this locale"
        busy={false}
        onPick={(locale) => {
          setNewProjectLocale(locale);
          setLocalePickerOpen(false);
        }}
        onClose={() => setLocalePickerOpen(false)}
      />
    )}
    </>
  );
}
