import { timingSafeEqual, createHmac, createHash, randomUUID } from 'node:crypto';
import { gzip as gzipCb } from 'node:zlib';
import { promisify } from 'node:util';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, mkdir, open, rm, readFile, readdir, stat } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { newId, isShortAssetId } from '../id.js';
import { readTemplateConfig, readTemplateImage } from '../imagemap-assets.js';
import { readTexture } from '../textures.js';
import { mintAssetId as mintUniqueAssetId } from '../media/mint-id.js';
import { and, eq, sql } from 'drizzle-orm';
import { dbFilePath, dbSizeBytes, backupsSummary, purgeBackups, backupsDir } from '../db/backup.js';
import { DATA_FOLDER_REUSE_MS, dataFolderUsage, type DataFolderUsage } from '../db/data-usage.js';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest, type FastifyBaseLogger } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import { parse as secureJsonParse } from 'secure-json-parse';
import { z } from 'zod';
import {
  type CaptchaProvider,
  type CaptchaRenderConfig,
  MediaFolderSchema,
  MediaAltSchema,
  targetsPrivateHost,
  ImageAssetSchema,
  FileAssetSchema,
  VideoAssetSchema,
  VIDEO_CONTENT_TYPES,
  isVideoExt,
  StylesheetAssetSchema,
  ScriptAssetSchema,
  FontWeightSchema,
  FontFamilyNameSchema,
  FontFallbackSchema,
  FontFileNameSchema,
  FONT_WEIGHTS,
  PageSchema,
  InstanceSettingsInputSchema,
  maskInstanceSettings,
  DEFAULT_HSTS,
  frameAncestorsFor,
  shareFrameAncestorsFor,
  type LogLevel,
  DEFAULT_NEW_PROJECT_LOCALE,
  DEFAULT_PLATFORM_NAME,
  DEFAULT_BRAND_PRIMARY,
  DEFAULT_BRAND_SECONDARY,
  passwordSchema,
  websiteEffectsClasses,
  websiteEffectsCustomCode,
  stickyHeaderUsesRuntime,
  isLinkPage,
  type StickyHeaderSetting,
  type CorporateIdentity,
  type Dataset,
  type Entry,
  type FileAsset,
  type VideoAsset,
  type StylesheetAsset,
  type ScriptAsset,
  type MediaFolderRecord,
  type Form,
  type ImageMap,
  IMAGE_MAP_TEMPLATES,
  isImageMapTemplateId,
  toPublicForm,
  type ImageAsset,
  type MediaAsset,
  type Snippet,
  type DeployTarget,
  type Page,
  type PageTranslation,
  type Template,
  COMPONENT_CATALOG,
  isScreenshotViewportName,
  DEFAULT_SCREENSHOT_VIEWPORTS,
  PREVIEW_DEFAULT_VIEWPORTS,
  siteCspHeaderFromHtml,
  DatasetSlugSchema,
  OrderSchema,
  AiConfigSchema,
  type AiConfig,
  PREVIEW_SANDBOX_CSP,
  SLOT_MAX,
  StockKeyedProviderSchema,
  declaredFontFamilies,
  unservedFontWarnings,
  mergeLegacyTranslations,
} from '@sitewright/schema';
import { downloadGoogleFont, FontFetchError, googleFaces } from '../fonts/service.js';
import { detectFontFormat, MAX_FONT_BYTES } from '../fonts/upload.js';
import { createFontAsset as storeFontAsset, mergeFontFaces, correctFontMetadata } from '../fonts/asset.js';
import {
  renderDocument,
  componentTypesInSource,
  componentAssets,
  renderImageMapMarkup,
  systemI18nData,
  usesParallax,
  usesFixedBackground,
  FIXED_BG_PREVIEW_CSS,
  FIXED_BG_PREVIEW_JS,
  parallaxPreviewDoc,
  svgAnimPreviewDoc,
  svgStudioPreviewDoc,
  usesScrollSpy,
  usesThemeToggle,
  THEME_TOGGLE_CSS,
  THEME_TOGGLE_JS,
  resolveShopChannels,
  bookingRenderContext,
  resolveFormEndpoints,
  validateTemplate,
  findUnknownHelpers,
  findSkeletonLandmark,
  TemplateError,
  mediaForRender,
  decorateNav,
  searchIcons,
  renderIconSvg,
  PHOSPHOR_NAMES,
  PHOSPHOR_WEIGHTS,
  searchTextures,
  TEXTURE_NAMES,
  RICH_CONTENT_SAFELIST,
  ciRichClasses,
  escapeHtml,
} from '@sitewright/blocks';
import { previewChromeScripts } from '../publish/chrome-runtimes.js';
import { compileUtilityCss, brandToTailwindTheme } from '@sitewright/tailwind';
import {
  storeOriginal,
  generateThumbnail,
  isThumbnailable,
  isSvgFile,
  transformImage,
  renderPlaceholder,
  isSizeToken,
  isThumbFormat,
  sanitizeSvg,
  svgIntrinsicSize,
  MAX_SVG_BYTES,
  thumbFileName,
  THUMB_SIZES,
  DEFAULT_SIZE,
  type SizeToken,
  type ThumbFormat,
} from '@sitewright/image-pipeline';
import {
  buildNav,
  extractClassNames,
  isGlobalTemplate,
  publishedPages,
  settleSchedule,
  type Schedulable,
  resolveTemplateSource,
  resolveCodeRef,
  resolveLocaleEntries,
  resolveDatasetPageRefs,
  compareEntryOrder,
  keyedDatasets,
  translationsOf,
  resolveTranslations,
  localeOf,
  pagesInLocale,
  pagePath,
  pagesById,
  pathToSlug,
  childrenView,
  parentPageView,
  pagesContext,
  pageUrlsContext,
  reachablePartials,
  referencesChildren,
  referencesParentPage,
  widgetDatasetsForSources,
  WIDGET_PARTIALS,
  GLOBAL_WIDGETS,
  nextOrderAfter,
  spacedOrders,
  GLOBAL_SNIPPET_PARTIALS,
  GLOBAL_TEMPLATE_PREFIX,
  type ProjectBundle,
} from '@sitewright/core';
import type { Database } from '../db/client.js';
import {
  seedGlobalLibrary,
  globalSnippetPartials,
  listGlobalTemplates,
  globalTemplateMap,
  globalCtx,
  GLOBAL_SCOPE_ID,
} from '../repo/global-library.js';
import { MediaStorage } from '../media/storage.js';
import { buildProjectExportZip, collectExportMedia, ExportSizeLimitError } from '../export/build-zip.js';
import { buildExportManifest, exportBundleOverCap } from '../export/manifest.js';
import { buildThumbSkipMap } from '../export/thumb-skip.js';
import {
  readProjectZip,
  extractProjectMedia,
  DEFAULT_PROJECT_ZIP_LIMITS,
} from '../import/unpack-project-zip.js';
import { rewriteMediaSlug } from '../import/rewrite-slug.js';
import { pinnedFetchDetailed, type PinnedResult } from '../import/pinned-fetch.js';
import { UploadError } from '../import/upload.js';
import { MediaValidationError } from '../media/errors.js';
import { ancestorPaths, isUnderFolder, reparentPath, validateFolderMove } from '../media/folders.js';
import {
  PublishError,
  slotHint,
  replacePreviewPdfEmbeds,
  replacePreviewStorageEmbeds,
  type PageBuildFailure,
  type BuildProgress,
  type ReleaseManifest,
} from '../publish/build.js';
import { bodyEffectStyles, previewBodyEffectScripts } from '../publish/effect-runtimes.js';
import { fetchJsonData, JsonDataError } from '../publish/json-data.js';
import { JsonDataCache } from './json-data-cache.js';
import { InProcessBuildRunner, type BuildRunner } from '../publish/runner.js';
import { AiProviderError, type AiProvider } from '../ai/provider.js';
import type { AgentProvider } from '../ai/agent-provider.js';
import { abortOnClose } from './abort-on-close.js';
import { createShutdownNotice } from './shutdown-notice.js';
import { registerAiAgentRoutes, type ResolvedAgent, type AgentSource } from './ai-agent-routes.js';
import { registerAiConfigRoutes, AiTestBodySchema } from './ai-config-routes.js';
import { buildAgentProvider } from '../ai/build-provider.js';
import { isActiveAgentToken } from '../ai/agent-token.js';
import { testAiProvider } from '../ai/connectivity.js';
import { decryptSecret, encryptSecret } from '../crypto/secret.js';
import { PublishStore, PDF_MEDIA_CSP, SVG_MEDIA_CSP } from '../publish/store.js';
import { PREVIEW_SITE_RUNTIME_JS, PREVIEW_SCROLL_BRIDGE_JS } from './preview-site-runtime.js';
import { draftPageForPath, draftPageNotice } from './preview-draft-page.js';
import { isPreviewAssetPath } from './preview-asset-path.js';
import { signPreview, verifyPreview, signShare, verifyShare, shareIdOf, signPreviewAsOf, verifyPreviewAsOf, isAsOfSig } from './preview-token.js';
import { AsOfPreviews, AsOfTooManyMomentsError, removeDir } from './preview-asof.js';
import { PreviewStore } from './preview-store.js';
import { UploadTicketStore, type UploadTicketFont } from './upload-ticket-store.js';
import { credentialRequiredBeforeBody, requestCarriesBody } from './credential-gate.js';
import { PREVIEW_BRIDGE_JS } from './preview-bridge.js';
import { PREVIEW_IMAGE_RETRY_JS } from './preview-image-retry.js';
import { PreviewEncodeLane } from './preview-encode-lane.js';
import { archiveSite, deploySite, DeployConfigSchema, SiteArchiveSizeError } from '../publish/adapters.js';
import { MAX_PROJECT_ARCHIVE_BYTES, DiskSpaceError, assertDiskHeadroom } from '../limits.js';
import { deployRsync } from '../publish/rsync-deploy.js';
import { assertRemoteFormEndpointsReachable } from '../publish/form-guard.js';
import { writePhpSmtpConfig } from '../publish/php-smtp.js';
import { isNewer } from '../version/checker.js';
import { registerDeployTargetRoutes, recordDeployed, deployRemoteTarget } from './deploy-targets.js';
import { registerLocaleRoutes } from './locales.js';
import { registerWebsiteDataRoutes } from './website-data.js';
import { buildEffectForks } from './effect-forks.js';
import { buttonPreviewCss } from './button-preview.js';
import { tailwindReferencePayload } from './tailwind-reference.js';
import { registerFormRoutes } from './form-routes.js';
import { registerPaymentRoutes } from './payment-routes.js';
import { registerPaymentAdminRoutes } from './payment-admin-routes.js';

/**
 * How long an unresolved payment waits before the platform asks the provider about it.
 *
 * Long enough that an ordinary buyer is still on the provider's page (so reconciliation does not
 * race the webhook for every normal checkout), short enough that a merchant is not left unaware of a
 * real payment for long.
 */
const PAYMENT_RECONCILE_AFTER_MS = 10 * 60 * 1000;
import { GatewayRepository } from '../payments/gateways.js';
import { ShopTransactionRepository } from '../repo/shop-transactions.js';
import { ShopStockRepository } from '../repo/shop-stock.js';
import { shopCatalog as shopCatalogTable } from '../db/schema.js';
import { projectsHoldingKeys } from '../payments/gateway-usage.js';
import { mergeCatalogStock, reconcileStock } from '../publish/shop-catalog.js';
import { fetchProviderStatus, type FetchLike } from '../payments/executor.js';
import { makeProviderFetch, providerFetch } from '../payments/provider-fetch.js';
import { makeOrderChannelResolver, runOrderMail, type OrderChannelSettings } from '../payments/notify-runner.js';
import { agentNotesText, BookingConfigSchema, type BookingConfig, fromMinorUnits, DEFAULT_MEMBER_TOKEN_DAILY_PROJECTS, MAX_MEMBER_TOKEN_DAILY_PROJECTS, type Shop as ShopSettings } from '@sitewright/schema';
import { DatasetSchema as SocialDatasetSchema, SOCIAL_CHANNEL_DATASETS, SOCIAL_CHANNEL_LABELS, SOCIAL_DATASET_FIELDS, SOCIAL_VIDEO_MAX_BYTES } from '@sitewright/schema';
import type { ShopCatalog } from '@sitewright/blocks';
import { runDueDeliveries } from '../mail/delivery-runner.js';
import { makeDeliveryResolver } from '../mail/delivery-resolver.js';
import type { DeliveryRunResult } from '../mail/delivery-runner.js';
import { registerProjectSmtpRoutes, SmtpSendTestBodySchema } from './project-smtp-routes.js';
import { registerStockRoutes, type StockServiceLike } from './stock-routes.js';
import { registerImportRoutes, streamImport } from './import-routes.js';
import { StockService } from '../stock/service.js';
import { defaultStockProviders } from '../stock/providers.js';
import { SubmissionRepository } from '../repo/submissions.js';
import { BookingClaimsRepository } from '../booking/claims.js';
import { BookingCalendarRepository, CalendarReader, type FetchFeed } from '../booking/calendars.js';
import { ICS_LIMITS } from '../booking/ics-read.js';
import { registerBookingCalendarRoutes } from './booking-calendar-routes.js';
import { registerBookingFeedRoutes } from './booking-feed-routes.js';
import { discoverCalendars, readCalendar, type DavTransport } from '../booking/caldav.js';
import { BookingCalendarWriteRepository, CALENDAR_WRITE_LIMITS, CalendarWriter, runCalendarWrites } from '../booking/calendar-writes.js';
import { BookingPayments } from '../booking/payments.js';
import { makeSettlement, owesOrderMail } from '../payments/settle.js';
import { checkGoogleCalendar, googleProofCode, readGoogleCalendar } from '../booking/google-calendar.js';
import type { GoogleServiceAccountKey } from '../webmaster/google.js';
import { logRequest } from './log-redact.js';
import { BookingFeedRepository, FEED_LIMITS } from '../booking/feed.js';
import { BookingMailRepository, runBookingMail } from '../booking/outbox.js';
import { BookingNotifier, notifyLapsed, type NotifierSettings } from '../booking/notify.js';
import { runReminders } from '../booking/reminders.js';
import { registerBookingAdminRoutes } from './booking-admin-routes.js';
import { signBookingRef } from '../booking/reference.js';
import { BookingService } from '../booking/service.js';
import { registerBookingRoutes } from './booking-routes.js';
import { BookingCancelLock } from '../booking/cancel-lock.js';
import { GlobalSmtpMailer, ProjectSmtpMailer, loadProjectSmtp, makeProjectMailSender, verifySmtpConnection, sendSmtpTestMessage, type SubmissionMailer, type ProjectMailer, type TransportConfig } from '../mail/mailer.js';
import { HttpCaptchaVerifier, type CaptchaVerifier } from '../mail/captcha.js';
import { registerProjectCaptchaRoutes, loadProjectCaptchaById } from './project-captcha-routes.js';
import { migrateInstanceHcaptchaToProjects } from '../repo/captcha-migration.js';
import { repairMediaOrientation } from '../repo/media-orientation.js';
import { ReleaseRepository } from '../repo/releases.js';
import { sweepDerivedStorage, projectStorage } from '../repo/storage-reaper.js';
import { findUnusedMedia } from '../repo/media-usage.js';
import { createSession, resolveSession, revokeOtherSessions, revokeSession, type ResolvedSession } from '../auth/sessions.js';
import { LoginThrottle } from '../auth/login-throttle.js';
import {
  changeEmail,
  changePassword,
  discardTemporaryPassword,
  TemporaryPasswordExpiredError,
  getPlatformRole,
  getUserEmail,
  listPlatformUsers,
  listProjectAccessForUser,
  listProjectClientUserIds,
  listProjectMembers,
  projectCardsFor,
  login,
  reapOrphanedClients,
  registerAccount,
  removeProjectMember,
  resolveProjectRole,
  setPlatformRole,
  verifyUserPassword,
  userHasPassword,
  resolveOidcUser,
  hasAccessBeyondProject,
  setPasswordAsAdmin,
} from '../repo/accounts.js';
import { MfaError, MfaRepository } from '../repo/mfa.js';
import { sweepExpiredAuthRows, reapDeletedMedia, reapUnusedOAuthClients, reapDeadPats } from '../repo/maintenance.js';
import { PasskeyRepository } from '../repo/passkeys.js';
import { ProjectDomainRepository } from '../repo/project-domains.js';
import { registerProjectDomainRoutes } from './project-domain-routes.js';
import type { TxtLookup } from '../net/dns-verify.js';
import { OidcRepository } from '../repo/oidc.js';
import { completeOidcAuth, startOidcAuth, OidcError } from '../auth/oidc.js';
import {
  authenticationOptions,
  encodePublicKey,
  firstForwardedValue,
  registrationOptions,
  resolveRp,
  verifyAuthentication,
  verifyRegistration,
  type RpConfig,
} from '../auth/webauthn.js';
import {
  normalizePlatformOrigin,
  requestOriginOf,
  resolvePlatformOrigin,
  allPlatformOrigins,
  validateAdditionalOrigins,
  dedupeAdditionalOrigins,
  type PlatformOriginSet,
} from './platform-origins.js';
import { ownMediaRequest, ownMediaResult, type OwnMediaRequest } from './own-media.js';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import {
  acceptInvite,
  approveInvite,
  createInvite,
  getInvite,
  hasPendingInvite,
  listInvites,
  peekInvite,
  revokeInvite,
} from '../repo/invites.js';
import { generatePassword, hashPassword } from '../auth/password.js';
import { InstanceSettingsRepository, EncryptionUnavailableError, InvalidOidcConfigError } from '../repo/instance-settings.js';
import { ProjectRepository } from '../repo/projects.js';
import { checkProjectIntegrity, checkDatabaseIntegrity, runIntegrityAction, INTEGRITY_ACTION_IDS } from '../repo/integrity.js';
import { AiUsageRepository } from '../repo/ai-usage.js';
import { AgentGrantsRepository } from '../repo/agent-grants.js';
import { ApiKeyRepository, type ResolvedApiKey } from '../repo/api-keys.js';
import { MemberTokenRepository, type ResolvedMemberToken } from '../repo/member-tokens.js';
import { sharedMemoryBudget, type Reservation } from '../runtime/memory-budget.js';
import { BuildEncodeGate, type BuildEncodeCount } from '../publish/build-encode-gate.js';
import { collectThumbRefs } from '../publish/media-thumbs.js';
import { FairGate, GateFullError, TenantShareError } from '../runtime/fair-gate.js';
import { SiteBuildSlots } from '../runtime/site-build-slots.js';
import { hashApiToken, isMemberTokenFormat } from '../auth/api-keys.js';
import { OAuthRepository } from '../repo/oauth.js';
import { OAuthClientRepository } from '../repo/oauth-clients.js';
import { registerOAuthRoutes, htmlPage, DEFAULT_CONSENT_CHROME } from './oauth-routes.js';
import { renderPlatformSecurityTxt } from './security-txt.js';
import { PLATFORM_ROBOTS_TXT } from './platform-robots.js';
import { registerMcpRoutes } from './mcp-routes.js';
import { registerRevisionRoutes } from './revisions-routes.js';
import { registerScheduleRoutes } from './schedule-routes.js';
import { entryScope } from './content-scope.js';
import { ProjectEventBus } from '../events/bus.js';
import {
  ContentRepository,
  CONTENT_KINDS,
  MAX_SEARCH_QUERY,
  SETTINGS_ENTITY_ID,
  contentVersion,
  VersionConflictError,
  type ImportBundleOptions,
  type ScheduledItem,
  type Settings,
} from '../repo/content.js';
import { ScheduleRunsRepository } from '../schedule/runs.js';
import { Scheduler, settleNote } from '../schedule/scheduler.js';
import { SCHEDULE_USER_ID } from '../schedule/identity.js';
import { SCHEDULE_NEEDS_DEPLOY, SCHEDULABLE_KINDS, bundleSchedules, introducesSchedule } from '../schedule/guard.js';
import { ElementMomentIndexer, ElementMomentsRepository } from '../schedule/element-moments.js';
import { DailyRebuildSource } from '../schedule/daily-rebuild.js';
import { ScheduleFailureMailer } from '../schedule/failure-mail.js';
import { ensureShopOrderForms } from '../repo/shop-order-forms.js';
import { deepMerge } from '../repo/merge.js';
import { applyCriticalCssPatch, listCriticalCssBlocks, CSS_BLOCK_NAME } from '../repo/critical-css.js';
import { applyTextEdits, readTextField, writeTextField, TEXT_PATCH_FIELDS } from '../repo/text-patch.js';
import { headerReport, HEADER_MEASURE_WIDTHS, HeaderPageNotRendered, HeaderMeasureAborted, type HeaderSample } from '../render/header-measure.js';
import { normalizeEntryValues } from '../repo/entry-values.js';
import { summarizeContentList } from '../repo/content-summary.js';
import { writeReceipt } from '../repo/write-receipt.js';
import { RevisionsRepository } from '../repo/revisions.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  type ProjectContext,
} from '../repo/context.js';
import { RenderPool, RenderUnavailableError } from '../render/render-pool.js';
import {
  capturePreview,
  captureScreenshots,
  closeScreenshotBrowser,
  releaseIdleBrowser,
  screenshotReserveBytes,
  withRenderSlot,
  type ViewportName,
  type Shot,
} from '../render/screenshot.js';
import type { CaptureNote, CaptureRequest, PreviewCapture } from '../render/preview-capture.js';
import { RenderQueueBusyError, createSlotPool } from '../render/render-slots.js';
import { captureUrlShots, captureUrlElements, captureUrlRegions, captureUrlInspect, captureBehaviour, measureHeaderAt, scoreFidelity, DEFAULT_COMPARE_REGIONS, compareTargets, type ComparePageInput, type RegionShot, captureIssue
} from '../render/compare.js';
import { INSPECT_LIMITS } from '../render/inspect-probe.js';
import { structuralChecks, behaviouralChecks, visualChecks, assembleAudit, type AuditCheck } from '../render/clone-audit.js';
import { VISUAL_AUDIT_RUBRIC, VISUAL_DEFECT_CATEGORIES, VISUAL_DEFECT_SEVERITIES } from '../render/visual-audit.js';
import {
  runPagespeedAudit,
  redactOrigin,
  rebaseFindingUrls,
  rebaseMainThread,
  runWithDeadline,
  PagespeedUnavailableError,
  PagespeedRunError,
  type FormFactor,
} from '../render/pagespeed-audit.js';
import { extractHeadings, analyzeHeadingOutline, type HeadingOutline } from '../render/heading-outline.js';
import { extractImageRefs, analyzeImageSizing, type ImageSizingReport } from '../render/image-sizing.js';
import { serveBuiltSite, mimeTypeForFilename } from '../render/serve-built-site.js';
import { checkNativeMarkers } from '../ai/clone-orchestrator.js';
import { SourceRefStore, captureSourceRefs, type ReferencePage } from '../render/source-ref.js';
import { StatsStore } from '../analytics/store.js';
import { StatsEngine } from '../analytics/engine.js';
import { createGeoLookup, bundledGeoDbPath, type GeoLookup } from '../analytics/geo.js';
import { registerStatsRoutes, bareHost, type StatsSiteConfig } from '../analytics/routes.js';
import { RANK_PROVIDERS } from '../rank/providers/index.js';
import { RankRepository } from '../rank/repo.js';
import { WebmasterRepository } from '../webmaster/repo.js';
import { registerSiteRegistrationRoutes, registerWebmasterRoutes } from '../webmaster/routes.js';
import { registerSearchPerformanceRoutes } from '../webmaster/performance-routes.js';
import { SearchPerformance } from '../webmaster/performance.js';
import { AccessTokens } from '../webmaster/request.js';
import { SiteRegistrar } from '../webmaster/sites.js';
import { registerRankRoutes } from '../rank/routes.js';
import { SocialFeedRepository } from '../social/repo.js';
import { SocialFeedService, publicSourceUrl, type SocialContentOps } from '../social/service.js';
import { dataFeedChannels, exportDataFeeds, importDataFeeds } from '../social/transfer.js';
import { JsonSnapshotCache } from '../social/json-snapshot-cache.js';
import { isPostChannel } from '@sitewright/schema';
import { registerSocialRoutes } from '../social/routes.js';
import { registerImageGenRoutes } from '../imagegen/routes.js';
import { ImageGenRepository } from '../imagegen/repo.js';
import { ImageGenService } from '../imagegen/service.js';
import { CloudflareImageClient } from '../imagegen/providers/cloudflare.js';
import { OpenRouterImageClient } from '../imagegen/providers/openrouter.js';
import { SOCIAL_PROVIDERS } from '../social/providers/index.js';
import { ApiProviderStore } from '../providers/store.js';
import { apiProviderCatalog } from '../providers/catalog.js';
import { registerApiProviderRoutes } from '../providers/routes.js';
import { RankTracker } from '../rank/tracker.js';
import { statsRouteOf } from '../analytics/token.js';
import {
  API_KEY_CAPABILITIES,
  BOOKING_ENTITY_ID,
  MEMBER_TOKEN_CAPABILITIES,
  type ApiKeyCapability,
  type ContentKind,
  type MemberTokenCapability,
  type ScheduleRunTarget,
  users,
} from '../db/schema.js';

const SESSION_COOKIE = 'sw_session';
const RL_WINDOW = '1 minute';
/** Cap concurrent live-preview (SSE) connections per project (bounds sockets + listeners). */
const MAX_EVENT_SUBSCRIBERS_PER_PROJECT = 20;
/** Per-route rate-limit config for an expensive/sensitive endpoint. */
const rl = (max: number) => ({ rateLimit: { max, timeWindow: RL_WINDOW } });
// Static-asset + signed-preview serving fans out into MANY sub-requests per page view (fonts, CSS,
// images/thumbnails, JS). On the shared GLOBAL cap that fan-out can exhaust it and 429 the HTML document
// itself — a blank preview until reload, and intermittently missing CSS/images. @fastify/rate-limit gives
// each route with its own `config.rateLimit` an ISOLATED counter store, so we give these routes their own
// generous per-client buckets: heavy assets can't starve the document/API, yet each keeps a finite ceiling
// (NOT an exemption). The one expensive path — on-demand thumbnail GENERATION — stays bounded independently
// by the `?size`/`?format` allow-list clamp (finite, immutably-cached outputs) + ensureThumb's optimize queue.
const MEDIA_ASSET_RL_MAX = 1000;
// Global-bucket ceiling for API-KEY (bearer) traffic — the agent-fleet lane. See the rate-limit
// registration for why this has to exceed the `/mcp` cap rather than sit under it.
const API_KEY_RL_MAX = 1500;
// Per-route ceiling for API-KEY traffic on the hot-loop AUTHORING routes (see `rlAgent`). Matches the
// `/mcp` cap: every one of those calls lands on a content route, so a lower number here would just move
// the wall inward and surface as a TOOL failure instead of a clean, retry-able 429 at the MCP boundary.
const AGENT_RL_MAX = 600;
// The signed whole-site preview route serves the (version-cached, coalesced) HTML doc AND its per-page
// assets under one route; its own bucket keeps that fan-out off the shared global cap.
const PREVIEW_SITE_RL_MAX = 600;
const IMPORT_BODY_LIMIT = 4 * 1024 * 1024; // 4 MiB for a full project import
const PREVIEW_BODY_LIMIT = 2 * 1024 * 1024; // 2 MiB for a single draft page
// A content write can carry a full settings object: 5 chrome slots at SLOT_MAX (256 KiB each, e.g. a
// nativized site-wide `bottom` of deduped modals) + head/criticalCss + JSON envelope ~= 1.7 MiB, above
// Fastify's 1 MiB default. 4 MiB gives headroom so a nativized settings save doesn't 413 in the editor/MCP.
const CONTENT_BODY_LIMIT = 4 * 1024 * 1024;
// 15 MiB was sized for an IMAGE and quietly became the ceiling for every upload — a real background
// video is tens of megabytes, so the media library simply could not hold one. The limit now matches the
// project-zip path (200 MiB), which the same disk already accepts.
const MAX_UPLOAD_BYTES = 200 * 1024 * 1024;
/** Images still go through sharp, which must not be handed an arbitrarily huge buffer. */
const MAX_IMAGE_UPLOAD_BYTES = 15 * 1024 * 1024;
/** See limits.ts — ONE ceiling for the export zip, the site zip and the import that reads one back. */
const PROJECT_EXPORT_MAX_BYTES = MAX_PROJECT_ARCHIVE_BYTES;
const MAX_CONCURRENT_EXPORTS = 2; // whole-instance ceiling on simultaneous export builds (disk/CPU guard)
/** Must MATCH the export ceiling: a backup you can take and never restore is not a backup. */
const PROJECT_IMPORT_UPLOAD_MAX_BYTES = MAX_PROJECT_ARCHIVE_BYTES;
const MAX_CONCURRENT_PROJECT_IMPORTS = 2; // whole-instance ceiling on simultaneous project imports/duplicates
const IMPORT_TIMEOUT_MS = 10_000; // import-url: per-socket INACTIVITY timeout + the deadline for a normal import
/**
 * Whole-operation deadline for a LARGE (playable-media) import.
 *
 * The deadline has to scale with the CAP or the cap is a lie: at 10s a 200MB allowance needs 20MB/s
 * sustained, so a real video answered `400 could not fetch the URL` no matter how high the byte
 * ceiling went. Measured against a deployed container: an 83MB import aborted at exactly 10.0s.
 * (Unit tests could not see this — they inject a fetcher, so no clock runs.)
 *
 * 180s over the 200MB ceiling is a ~1.1MB/s floor. This does NOT reopen the slow-loris hole the
 * deadline exists for: `timeoutMs` above is still a per-socket inactivity timeout, so a server that
 * stops sending dies in 10s regardless, and `largeImportGate` bounds how many of these can be
 * open at once.
 */
const LARGE_IMPORT_DEADLINE_MS = 180_000;
/** Never attempt a gated import for less than this; below it the path is not worth its reservation. */
const MIN_LARGE_IMPORT_BYTES = 8 * 1024 * 1024;
/** Share of free headroom one import may claim, so it cannot take every last byte for itself. */
const LARGE_IMPORT_HEADROOM = 0.75;
// Cap the time to RECEIVE a full request (headers + body) — a slow-loris mitigation. This bounds the
// request side only; it does NOT limit how long a handler runs, so streaming responses (AI assistant,
// import SSE) and large-but-steady uploads (project zips) are unaffected. Generous so a genuinely slow
// upload still completes.
const REQUEST_TIMEOUT_MS = 5 * 60_000; // 5 minutes
const MAX_IMPORT_REDIRECTS = 4; // import-url: follow this many redirects (each re-checked vs the SSRF guard)
/**
 * URL extensions import-url gives the LARGE size class (200MB, behind the large-import gate): the files
 * an upload takes at that size and nothing decodes in-process — video, audio, documents, archives, 3D and
 * design files. An ALLOWLIST on purpose: everything else, including a URL with no extension and a dynamic
 * endpoint (`thumb.php?src=`, `GetImage.aspx`), stays in the ungated 15MB class, because those are mostly
 * images and the large gate has two slots for the whole instance — a clone of a site that serves its
 * images from a script would otherwise get mostly 503s.
 */
const LARGE_IMPORT_EXTS: ReadonlySet<string> = new Set([
  ...VIDEO_CONTENT_TYPES.keys(),
  'ogg', 'opus', 'aac', 'flac', 'mkv', 'avi', 'wmv', '3gp',
  'pdf', 'epub', 'txt', 'csv', 'json', 'xml', 'rtf',
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'key', 'pages', 'numbers',
  'zip', '7z', 'rar', 'tar', 'gz', 'tgz', 'bz2', 'xz',
  'psd', 'ai', 'eps', 'indd', 'sketch', 'fig', 'glb', 'gltf', 'stl', 'usdz',
]);
/**
 * Does this URL path name a file that may be as big as a LOCAL upload (200MB)? Upload accepted every such
 * file at that size while URL import held all but video/audio to the image cap — a 20MB brochure was
 * importable from disk and not from its URL.
 */
function isLargeImportPath(pathname: string): boolean {
  const ext = /\.([A-Za-z0-9]{1,12})$/.exec(pathname.split('/').pop() ?? '')?.[1]?.toLowerCase();
  return ext !== undefined && LARGE_IMPORT_EXTS.has(ext);
}
/**
 * ONE media type, nothing else. The fetcher cuts the header at `;`, so `video/x,text/html` would otherwise
 * pass a `startsWith('video/')` test — and a browser reads a comma list by its LAST valid type, so that
 * "video" renders as HTML on the platform origin.
 */
const SINGLE_PLAYABLE_TYPE = /^(video|audio)\/[a-z0-9][a-z0-9.+-]*$/;
/** Content types a font file may arrive with; anything else (text, JSON) is never sniffed as a font. */
const FONT_CARRIER_TYPE = /^(font\/[a-z0-9.+-]+|application\/(x-)?font(-[a-z0-9.+-]+)?|application\/vnd\.ms-fontobject|(application|binary)\/octet-stream)$/;
/** A filename stem as a valid font family (FontFamilyNameSchema), for a font imported without one. */
function familyFromStem(filename: string): string {
  const stem = filename.replace(/\.[^.]+$/, '').replace(/[^A-Za-z0-9 '-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return stem.replace(/^[^A-Za-z0-9]+/, '').slice(0, 100).trim() || 'Imported font';
}
/**
 * The extension a non-image asset gets when its URL had none. A stored asset's served URL must END in
 * one (the media schemas require it), so `https://cdn.example.com/v/8f3a` serving `video/mp4` used to be
 * refused as an "invalid import" after the whole download.
 */
const EXT_FOR_CONTENT_TYPE: ReadonlyMap<string, string> = new Map([
  ...[...VIDEO_CONTENT_TYPES].reverse().map(([ext, type]): [string, string] => [type, ext]),
  ['video/mp4', 'mp4'],
  ['audio/mp4', 'm4a'],
  ['audio/x-wav', 'wav'],
  ['audio/wave', 'wav'],
  ['audio/webm', 'webm'],
  ['application/pdf', 'pdf'],
  ['application/zip', 'zip'],
  ['application/json', 'json'],
  ['text/plain', 'txt'],
  ['text/csv', 'csv'],
  ['application/rtf', 'rtf'],
  ['application/msword', 'doc'],
  ['application/vnd.ms-excel', 'xls'],
  ['application/vnd.ms-powerpoint', 'ppt'],
  ['application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'docx'],
  ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'xlsx'],
  ['application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
]);

/** Font metadata accompanying an upload (query params) — sensible defaults for a generic drop. */
const FontUploadMeta = z.object({
  family: FontFamilyNameSchema, // CSS-safe at the boundary (matches the schema's downstream check)
  weight: z.coerce
    .number()
    .int()
    .refine((w) => (FONT_WEIGHTS as readonly number[]).includes(w), 'invalid weight')
    .default(400),
  style: z.enum(['normal', 'italic']).default('normal'),
  fallback: z.enum(['serif', 'sans-serif', 'monospace', 'cursive']).default('sans-serif'),
});
// In the flat tenancy model every project member (owner OR member) may write — the safe
// "content-only" surface is a UI default, not a hard gate (see PR1 security note). Bearer keys
// are additionally constrained by capabilities in resolveProject.
const WRITE_ROLES: ReadonlySet<string> = new Set(['owner', 'member']);
const API_PREFIXES = ['/auth', '/projects', '/me', '/health', '/admin', '/f', '/invites', '/ai', '/api-key', '/authoring'];

const MEDIA_CONTENT_TYPES = new Map<string, string>([
  ['avif', 'image/avif'],
  ['webp', 'image/webp'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['png', 'image/png'],
  ['gif', 'image/gif'],
  ['tiff', 'image/tiff'],
  ['tif', 'image/tiff'],
]);

/**
 * A `kind:'font'` asset's stored face file (`<family-slug>-<weight>[-italic].<ext>`, e.g.
 * `playfair-display-700.woff2`; the older `<weight>[-italic].<ext>` form also matches) — served
 * INLINE as font/*. Path-safe + font-extension only, FLAT (no nested quantifiers → no ReDoS).
 * Mirrors FontFileNameSchema.
 */
const FONT_FACE_FILE = /^[a-z0-9][a-z0-9-]{0,150}\.(woff2|woff|ttf|otf)$/;
const FONT_CONTENT_TYPES = new Map<string, string>([
  ['woff2', 'font/woff2'],
  ['woff', 'font/woff'],
  ['ttf', 'font/ttf'],
  ['otf', 'font/otf'],
]);

// Bound concurrent image optimization — each run spawns several sharp encoders, so unbounded
// parallel uploads could saturate CPU/memory on the single container. The queue is bounded too: the
// public on-demand thumbnail endpoint could otherwise pile up an unbounded backlog of pending
// encodes (each allocating its source image once its slot is granted).
//
// Fairness here is about ORDER, not refusal. This gate serves PUBLIC visitors, where a first visit to
// a gallery legitimately misses fifteen variants at once and a refusal is a broken image — so a busy
// project waits behind a quieter neighbour rather than being turned away. `queuePerTenant` keeps four
// places free so that neighbour can always get INTO the queue to be scheduled ahead.
const MAX_CONCURRENT_OPTIMIZE = 3;
const MAX_OPTIMIZE_QUEUE = 24;
const optimizeGate = new FairGate({
  label: 'image encodes',
  limit: MAX_CONCURRENT_OPTIMIZE,
  queue: MAX_OPTIMIZE_QUEUE,
  queuePerTenant: MAX_OPTIMIZE_QUEUE - 4,
});
/**
 * What one encode is assumed to cost while it runs.
 *
 * Measured: twenty distinct images served cold cost ~184 MB — roughly 9 MB each with the source
 * buffer, the decode and the encoded output all live at once. Rounded up, because under-reserving
 * is what an OOM looks like and over-reserving only costs a little throughput.
 */
const OPTIMIZE_RESERVE_BYTES = 12 * 1024 * 1024;

/**
 * Hard ceiling on a paginated page size. A caller asking for `?limit=100000` would defeat the point
 * of paginating, so the request is honoured up to this bound rather than refused.
 */
const CONTENT_PAGE_MAX = 500;

// A preview capture's reservation is `screenshotReserveBytes()` (render/screenshot.ts): the launch-sized
// figure only when the capture must LAUNCH the browser, the capture's own cost when it is already up.

/** Longest `shotSelector` a preview accepts — the MCP tool's own bound on its selector arguments. */
const SHOT_SELECTOR_MAX = 200;
/** Highest `segment` a preview accepts; past the real end the capture SAYS so, this only bounds the input. */
const SEGMENT_MAX = 1000;

/**
 * What an audit adds to the container at its peak, and the slack to keep under the hard limit. MEASURED
 * on a 768MB container (a heavy 13,000px page, the cgroup's anonymous memory sampled through each run):
 * +244-317MB per run — Lighthouse's Chrome plus the worker isolate Lighthouse runs in (pagespeed-audit.ts),
 * all of it given back when the run ends. The one larger figure, +419MB, was the first audit after a
 * restart, which also starts the on-demand render worker; it came from a ~215-250MB base, where it fits
 * too. The ledger reservation is derived from these (`reservationForPeak`), so an audit is admitted only
 * when its peak fits: at rest (~215-340MB) it is; beside a warm screenshot browser (~400MB+) it is not —
 * one such pairing, admitted under a looser figure, peaked at 701MB anonymous, 732MB in all. With the
 * full-page screenshot ON, desktop Chrome alone was 557-652MB: what OOM-killed the 768MB instance.
 */
const PAGESPEED_PEAK_BYTES = 352 * 1024 * 1024;
const PAGESPEED_SAFETY_BYTES = 32 * 1024 * 1024;
const PAGESPEED_MIN_RESERVE_BYTES = 64 * 1024 * 1024;

/**
 * ONE Lighthouse audit at a time, instance-wide. The memory ledger cannot keep two apart on its own: it
 * judges by max(used, reserved), and while the first run's Chrome is still starting, `used` has not moved
 * — so a second audit arriving in that window reads the same free memory and is admitted too. Two
 * Lighthouse Chromes is the shape that OOM-kills a small container. Taken BEFORE the render slot, so a
 * queued audit holds nothing a screenshot needs; a wait past a minute is a retryable 503, and with four
 * audits already queued a fifth gets that 503 at once rather than a minute's wait behind them.
 */
const lighthouseGate = createSlotPool({ max: 1, acquireTimeoutMs: 60_000, retryAfterSeconds: 30, maxWaiting: 4 });

/** Test seam: the audit gate's running/queued counts. */
export function _lighthouseGateForTest(): { active: number; waiting: number } {
  return { active: lighthouseGate.active, waiting: lighthouseGate.waiting };
}

/**
 * How long ONE Lighthouse run may take before it is stopped and reported as a retryable TIMEOUT. A
 * backstop well above a normal run (~6-40s measured, the high end on a loaded host): a both-devices audit
 * fits twice inside the MCP tool's own 420s budget, and the editor — whose request has no deadline of its
 * own — gets an answer instead of a spinner. `SW_PAGESPEED_RUN_TIMEOUT_MS` overrides it (read per run).
 */
const PAGESPEED_RUN_TIMEOUT_MS = 150_000;
function pagespeedRunTimeoutMs(): number {
  const raw = Number(process.env.SW_PAGESPEED_RUN_TIMEOUT_MS);
  return Number.isFinite(raw) && raw > 0 ? raw : PAGESPEED_RUN_TIMEOUT_MS;
}

/** A refusal from {@link admitMemory} (as opposed to any other 503). */
function isMemoryRefusal(err: unknown): err is Error & { retryable?: boolean; retryAfterSeconds?: number } {
  return err instanceof Error && (err as { capacityReason?: unknown }).capacityReason === 'memory';
}

/** What an author or agent is told when there is no memory for an audit: what it costs, and what to do. */
function pagespeedMemoryMessage(transient: boolean): string {
  return transient
    ? 'not enough memory to run Lighthouse right now — an audit runs a browser of its own (~300MB on a heavy page). This is temporary: retry in about a minute, audit one device at a time, and not while previews or other audits are running.'
    : 'not enough memory to run Lighthouse: this instance has been short of memory for a while, so retrying right away will not help — try again later.';
}

/**
 * Run an audit under a memory reservation for its peak. Lighthouse launches a Chrome of its OWN, which
 * nothing used to account for: MEASURED on a 768MB container, a preview followed by a both-devices audit
 * was OOM-killed mid-desktop, taking every in-flight request with it — which the proxy in front answered
 * as a bare 502. So: hand back the screenshot browser if it is idle, then reserve, and refuse with a
 * retryable 503 rather than gamble on the kernel. ONE admission for the whole request, held across both
 * devices: they run one after the other, so the peak is one run's, and a second admission would read the
 * first run's memory before the kernel has taken it back and refuse a run that fits.
 */
async function withAuditMemory<T>(signal: AbortSignal, fn: () => Promise<T>): Promise<T> {
  // A caller that has gone must not close anyone's browser or hold memory for nobody.
  signal.throwIfAborted();
  // Released BEFORE admission on purpose: the warm browser's memory is usually what lets the audit be
  // admitted at all. If it is refused anyway, the next preview pays a browser relaunch (seconds) — the
  // cheaper side of the trade, against refusing nearly every audit that follows a preview.
  await releaseIdleBrowser().catch(() => false);
  signal.throwIfAborted();
  const reservation = await admitMemory(
    memoryBudget.reservationForPeak(PAGESPEED_PEAK_BYTES, PAGESPEED_SAFETY_BYTES, PAGESPEED_MIN_RESERVE_BYTES),
    'page-speed audit',
    signal,
  );
  try {
    return await fn();
  } finally {
    reservation.release();
  }
}

/** Why one device of a both-devices audit is missing — the same words a single-device answer would carry. */
function deviceAuditFailure(err: PagespeedRunError): { code: string; error: string; retryable: boolean } {
  return { code: err.code, error: `Lighthouse could not audit this page: ${err.message}`, retryable: err.retryable };
}

/** How long an admitted-or-refused decision may wait for memory to free up before shedding. */
const ADMISSION_WAIT_MS = 3_000;

/**
 * What a whole-site build is booked at in the memory ledger while it runs: a tenth of the container,
 * 96-256 MB. MEASURED: a build thread's heap held ~145-177 MB for the 270-route example site under load
 * on a 1.5 GiB container (where this books 154 MB).
 */
export function siteBuildReserveBytes(limitBytes: number): number {
  const MB = 1024 * 1024;
  return Math.min(256 * MB, Math.max(96 * MB, Math.round(limitBytes * 0.1)));
}

/**
 * What an unpaginated list actually costs, as a multiple of its stored bytes.
 *
 * Measured on a 61-page project: a 13MB payload peaked 37MB (~2.8x) because the rows, the normalised
 * copies and the serialised response body are all live at once. Rounded UP — under-reserving on the
 * everyday editing path is how three concurrent File Manager opens took a container to its cap.
 */
const LIST_AMPLIFICATION = 3;

/** Below this a list is not worth a ledger round-trip; the estimate costs more than the memory does. */
const LIST_ADMIT_FLOOR_BYTES = 2 * 1024 * 1024;

/**
 * Run an image encode under the optimize gate, then under the memory ledger.
 *
 * Two different limits, deliberately in this order. Counting slots bounds how MANY encodes run; it
 * cannot see how much memory is left. Take the slot first (so the queue still shapes the load), then
 * check we can actually afford the work — and if we cannot, the gate's `finally` gives the slot
 * straight back to the next waiter.
 */
async function withOptimizeSlot<T>(tenant: string, fn: () => Promise<T>): Promise<T> {
  return optimizeGate.run(tenant, async () => {
    const reservation = await admitMemory(OPTIMIZE_RESERVE_BYTES, 'image processing');
    try {
      return await fn();
    } finally {
      reservation.release();
    }
  });
}

/**
 * The ceiling on encodes BUILDS run at once, instance-wide — a CPU bound; free memory decides below it
 * (BuildEncodeGate). Every encode holds a libuv pool thread, and so do the public thumbnail encodes, so
 * it leaves room for those AND for file I/O. The entrypoint sizes the pool to the machine; with Node's
 * default of 4 this is 1, exactly what a build ran before.
 */
const UV_POOL_SIZE = Number(process.env.UV_THREADPOOL_SIZE) || 4;
const MAX_BUILD_ENCODES = Math.max(1, Math.min(availableParallelism(), UV_POOL_SIZE - 2 - MAX_CONCURRENT_OPTIMIZE));
const buildEncodeGate = new BuildEncodeGate(
  MAX_BUILD_ENCODES,
  async () => (memoryBudgetReady ? memoryBudget.snapshot() : undefined),
  (bytes) => memoryBudget.forceReserve(bytes, 'build image encode'),
);
/**
 * Longest a single-page preview's image waits for an encode slot before it is refused as busy, as every
 * other thumbnail request is at once (the preview's retry runtime then tries again).
 */
const PREVIEW_ENCODE_WAIT_MS = 30_000;
/** How many such images may wait at once, instance-wide (each is a held request polling the gates). */
const PREVIEW_ENCODE_MAX_WAITERS = 64;
/** One build's share of {@link buildEncodeGate} — a build with none running goes first. */
function buildEncodeAdmission(): <T>(reserveBytes: number, fn: () => Promise<T>) => Promise<T> {
  const encodes: BuildEncodeCount = { running: 0 };
  return (reserveBytes, fn) => buildEncodeGate.run(encodes, reserveBytes, fn);
}

/**
 * The instance memory ledger. Every gate below counts REQUESTS; this one counts BYTES, which is the
 * thing that actually runs out. Measured on a 1 GiB container: ten concurrent list calls rode to the
 * cap and survived, then three concurrent screenshots produced exit 137 — an OOM kill, so every
 * in-flight request died. Admission against real headroom turns that into a 503 the caller can retry.
 *
 * Initialised at boot (`initMemoryBudget`); until then `tryReserve` sees a zero limit and admits
 * nothing, so it is deliberately only consulted once init has run.
 */
const memoryBudget = sharedMemoryBudget;
let memoryBudgetReady = false;
export async function initMemoryBudget(): Promise<void> {
  await memoryBudget.init();
  memoryBudgetReady = true;
}

/**
 * Test seam: pretend a limit/usage so the DENIAL branch can be exercised over real HTTP.
 *
 * Without this, integration tests never set `memoryBudgetReady`, so `admitMemory` always took the
 * unconditional-admit fallback and no test could reach a 503 — which is exactly how a shed request
 * surfacing as an opaque 500 went unnoticed on the upload paths.
 */
/**
 * Test seam: how many encodes the optimize gate has admitted since boot.
 *
 * Lets a test assert that work was kept OUT of the gate. Without it, "an unknown project slug 404s"
 * proves nothing — a missing FILE also 404s, just after taking a slot and a queue place under an
 * invented tenant, which is the whole vulnerability.
 */
export function _optimizeGateAdmittedForTest(): number {
  return optimizeGate.admitted;
}

export function _setMemoryBudgetForTest(limitBytes: number, usedBytes: number): void {
  memoryBudget._setForTest(limitBytes, usedBytes);
  memoryBudgetReady = true;
}

/** How long admission must have been failing before we stop calling the condition transient. */
const ADMISSION_SUSTAINED_MS = 60_000;
/** Advertised in `Retry-After`. Short while it still looks like a spike, longer once it plainly isn't. */
const ADMISSION_RETRY_AFTER_S = 5;
const ADMISSION_RETRY_AFTER_SUSTAINED_S = 60;

/** When the current unbroken run of refusals began; null whenever admission last succeeded. */
let admissionFailingSince: number | null = null;

/**
 * The instance logger, published for the module-scope gates.
 *
 * `admitMemory` and its neighbours run outside the `buildApp` closure, so they cannot reach
 * `app.log`. Before this they logged NOTHING — an instance could refuse every image write for hours
 * with no trace but generic `{"statusCode":503}` completion lines. Assigned once in buildApp.
 */
let appLogger: FastifyBaseLogger | undefined;

/** Test seam + a place for /health to read the current state without a second ledger sample. */
export function _admissionFailingForMs(now = Date.now()): number {
  return admissionFailingSince === null ? 0 : now - admissionFailingSince;
}

/**
 * Test seam: the "this is no longer transient" branch is decided purely by elapsed time, so a test
 * needs to move the clock rather than sleep for a minute. Pass null to reset.
 */
export function _setAdmissionFailingSinceForTest(at: number | null): void {
  admissionFailingSince = at;
}

/**
 * Reserve `bytes` for a piece of work, or throw a RETRYABLE 503.
 *
 * The message matters as much as the status: an agent that reads a refusal as fatal abandons work
 * (a 413 with no way forward is exactly why a clone hotlinked an 83 MB video instead of uploading
 * it). Say plainly that this is transient and worth retrying.
 *
 * ...but only while that is TRUE. Measured: a bulk image import drove one instance to 98% of its
 * cgroup and every encode then 503'd for as long as the process lived, each response still promising
 * "retry shortly", carrying no `Retry-After`, and logging nothing above `info`. A well-behaved client
 * retries such a refusal forever. So: carry a retry interval, log the headroom at `warn`, and once
 * the refusals have run unbroken past ADMISSION_SUSTAINED_MS stop describing them as temporary.
 */
async function admitMemory(bytes: number, label: string, signal?: AbortSignal): Promise<Reservation> {
  signal?.throwIfAborted();
  if (!memoryBudgetReady) return memoryBudget.forceReserve(bytes, label);
  // Wait BRIEFLY for headroom before refusing: a transient spike is the common case, and a slower
  // success beats a 503. Bounded — the ledger caps both the wait and how many may queue, because a
  // queue is memory as surely as the work is, and a hang is worse for a caller than a retryable 503.
  const held = await memoryBudget.tryReserve(bytes, label, ADMISSION_WAIT_MS, signal);
  // The caller left while we waited: there is no one to reserve for, and it was not a refusal — do not
  // count it toward "this instance is out of memory".
  if (signal?.aborted) {
    held?.release();
    throw signal.reason;
  }
  if (held) {
    admissionFailingSince = null;
    return held;
  }

  const now = Date.now();
  admissionFailingSince ??= now;
  const failingMs = now - admissionFailingSince;
  const sustained = failingMs >= ADMISSION_SUSTAINED_MS;

  const snap = await memoryBudget.snapshot();
  const mb = (n: number): number => Math.round(n / 1024 / 1024);
  appLogger?.[sustained ? 'error' : 'warn'](
    {
      label,
      wantedMB: mb(bytes),
      availableMB: mb(snap.availableBytes),
      usedMB: mb(snap.usedBytes),
      limitMB: mb(snap.limitBytes),
      reservedMB: mb(snap.reservedBytes),
      failingForMs: failingMs,
    },
    sustained
      ? 'memory admission has been failing continuously — this instance is not shedding a spike, it is out of memory'
      : 'memory admission refused',
  );

  throw Object.assign(
    new Error(
      sustained
        ? `not enough memory for ${label}, and this instance has been refusing for ${Math.round(failingMs / 1000)}s — retrying will not help until it recovers`
        : `not enough memory for ${label} right now — this is temporary, retry shortly`,
    ),
    {
      statusCode: 503,
      retryable: !sustained,
      retryAfterSeconds: sustained ? ADMISSION_RETRY_AFTER_SUSTAINED_S : ADMISSION_RETRY_AFTER_S,
      // WHICH resource refused — the global error handler sends it as `reason` (see there).
      capacityReason: 'memory',
    },
  );
}

// Bound concurrent LARGE url-imports the same way, and for the same reason one level up: this route
// is an AMPLIFIER. A few hundred bytes of request makes the server fetch, fully buffer and store up
// to MAX_UPLOAD_BYTES from a third party — unlike the local-upload paths, which are self-limiting
// because the caller must actually transmit the bytes. The body is buffered several times over
// (chunks → Buffer.concat → Uint8Array → Buffer.from), so peak is a small multiple of the payload,
// and `rl(20)` alone would allow ~20 of those in flight at once. Only the LARGE path is gated:
// image-sized imports were never the problem and must not pay new latency for this.
const MAX_CONCURRENT_LARGE_IMPORT = 2;
// A short queue, not an unbounded one — a waiter costs nothing yet, but admitting it eventually
// allocates a full payload, so past this depth say "later" with a retryable 503 instead.
const MAX_LARGE_IMPORT_QUEUE = 6;
/**
 * Unlike the optimize gate, this one REFUSES a project that already has one in flight rather than
 * queueing it. The callers here are agents, and a slot is held for up to `LARGE_IMPORT_DEADLINE_MS`
 * — so queueing behind two of them means a three-minute wait dressed up as success, where a prompt
 * "retry shortly" lets the agent get on with other work.
 *
 * `queuePerTenant` is therefore unreachable while `maxInFlightPerTenant` is 1 (a project is refused
 * before it can queue at all). Kept as the backstop that still applies if that ever rises.
 */
const largeImportGate = new FairGate({
  label: 'large media imports',
  limit: MAX_CONCURRENT_LARGE_IMPORT,
  queue: MAX_LARGE_IMPORT_QUEUE,
  queuePerTenant: MAX_LARGE_IMPORT_QUEUE - 2,
  maxInFlightPerTenant: Math.max(1, Math.ceil(MAX_CONCURRENT_LARGE_IMPORT / 2)),
});

function isApiPath(url: string): boolean {
  const path = url.split('?')[0] ?? url;
  return API_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}
const CONTENT_KIND_SET: ReadonlySet<string> = new Set(CONTENT_KINDS);

function parseKind(kind: string): ContentKind {
  if (!CONTENT_KIND_SET.has(kind)) throw new NotFoundError(`unknown content kind: ${kind}`);
  return kind as ContentKind;
}

// Media binaries and deploy-target secrets are managed only through their
// dedicated endpoints — the generic content routes must not read OR write them
// (a generic read of `deploy_target` would otherwise leak the encrypted secret;
// a write could forge a media `url` or an attacker-chosen secret blob).
const DEDICATED_KINDS: ReadonlySet<ContentKind> = new Set([
  'media',
  'mediafolder',
  'deploy_target',
  'project_smtp',
  'project_captcha',
  'ai_config',
  // ★ Payments. `project_payment` holds a project's ENCRYPTED gateway credentials, and
  // `payment_gateway` is instance-wide admin-only infrastructure — neither may be reachable through
  // the generic, member-accessible content API. Without this, a project member could read a
  // credential envelope or write one, and `content:write` would silently become "configure
  // payments".
  'payment_gateway',
  'project_payment',
]);
function parseGenericKind(kind: string): ContentKind {
  const parsed = parseKind(kind);
  if (DEDICATED_KINDS.has(parsed)) {
    throw new ForbiddenError(`${parsed} must be accessed via its dedicated endpoints`);
  }
  return parsed;
}


/**
 * Save-time WIDGET provisioning. When a page is saved, ensure the dataset(s) any composed Widget
 * (`{{> name}}` with a `provides` manifest) declares exist for this project. Create-if-missing,
 * seed entries ONLY on a fresh create (so a user's edited slides are never overwritten on re-save),
 * and path-independent (typed / pasted / agent-authored all provision the same). The dataset/entry
 * writes go through the same content:write context that authorized the page save and are validated
 * by DatasetSchema/EntrySchema in `put`.
 */
async function ensureWidgetDatasets(repo: ContentRepository, ctx: ProjectContext, source: unknown, log: FastifyBaseLogger): Promise<void> {
  if (typeof source !== 'string') return;
  for (const ds of widgetDatasetsForSources([source])) {
    try {
      const exists = await repo.get(ctx, 'dataset', ds.slug).then(
        () => true,
        (err: unknown) => {
          if (err instanceof NotFoundError) return false;
          throw err;
        },
      );
      if (exists) {
        // RECONCILE (APPEND-ONLY, RACE-SAFE): a widget manifest can GAIN fields after a project already
        // provisioned its dataset (e.g. the hero widget's new `height`). Backfill any manifest field the
        // stored dataset is missing so the new control shows up in the entry editor for existing projects
        // — in ONE transaction so a concurrent dataset edit can't be lost, appending only (never removing/
        // reordering/overwriting an existing field or any entry). No-op when nothing is missing.
        await repo.reconcileDatasetFields(ctx, ds.slug, ds.fields);
        continue;
      }
      await repo.put(ctx, 'dataset', ds.slug, { id: ds.slug, name: ds.name, slug: ds.slug, fields: ds.fields });
      for (const e of ds.seed ?? []) {
        await repo.put(ctx, 'entry', e.id, { id: e.id, dataset: ds.slug, status: 'published', values: e.values });
      }
    } catch (err) {
      // BEST-EFFORT: provisioning is a side-effect of the save, never its gate. A concurrent
      // save of the same page (TOCTOU between the exists-check and the insert) or any transient
      // must not fail the user's page save — create-only means the winning save still provisions,
      // and the next save retries the rest.
      log.warn({ err, slug: ds.slug, project: ctx.projectId }, 'widget dataset provisioning skipped');
    }
  }
}

/** The two content kinds that have a GLOBAL (instance-wide, admin-managed) variant. */
function parseLibraryKind(kind: string): 'snippet' | 'template' {
  if (kind !== 'snippet' && kind !== 'template') {
    throw new ForbiddenError('only snippet and template have a global library');
  }
  return kind;
}

/** Kinds whose Handlebars `source` is checked at SAVE time, not just at render. */
const SOURCE_KINDS = new Set(['page', 'template', 'snippet']);

/**
 * Carry the importer's `data.swImport` provenance marker across a full page REPLACE.
 *
 * `put_page` is a total replace, so a legitimate partial write (e.g. `{id, path, title, nav}` to relabel a
 * nav entry) silently deleted the marker — and with it the page's ability to be audited at all, since every
 * fidelity tool refuses a page with no import source. The marker is importer-owned metadata the agent never
 * authors, so re-attaching it is a repair, not a policy: an author who genuinely wants it gone sends an
 * explicit `data.swImport: null`, which this leaves alone.
 */
export function carryImportMarker(current: unknown, next: unknown): unknown {
  const prev = (current as { data?: Record<string, unknown> } | null | undefined)?.data?.swImport;
  if (prev === undefined || !next || typeof next !== 'object' || Array.isArray(next)) return next;
  const body = next as { data?: unknown };
  const data = body.data;
  // An explicit key (including `null`) is the author speaking — respect it.
  if (data !== undefined && (!isPlainRecord(data) || Object.hasOwn(data, 'swImport'))) return next;
  return { ...body, data: { ...(isPlainRecord(data) ? data : {}), swImport: prev } };
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
/**
 * The HTML chrome slots on `settings.website` that the SKELETON wraps in a semantic landmark (so their
 * content must be landmark-free + template-safe, exactly like a page `source`). `head`/`scripts` are
 * excluded — they legitimately hold `<style>`/`<link>` and self-hosted `<script src>`; `criticalCss` is
 * CSS. Label is the editor's name for the slot, used in the error so the user/agent knows WHICH to fix.
 */
const CHROME_HTML_SLOTS: ReadonlyArray<readonly [slot: string, label: string]> = [
  ['mainNav', 'Main Navigation'],
  ['footer', 'Footer'],
  ['sidebarLeft', 'Left Sidebar'],
  ['sidebarRight', 'Right Sidebar'],
  ['bottom', 'Bottom'],
];
/**
 * Validate-on-save: reject an unsafe template `source` when it's written, so a broken page/template/
 * snippet fails fast with a precise, located message (TemplateError → 400) instead of being stored
 * and only caught at publish (409) — and so an MCP agent's put_page surfaces the error immediately.
 * Skipped when there's no own source (a template-based page) or the body is malformed (the kind's
 * Zod schema in contentRepo.put rejects that).
 *
 * For `settings`, the same safety check runs on each HTML CHROME SLOT — previously a landmark tag
 * (`<footer>`/`<nav>`/…) in a chrome slot was accepted silently and then dropped at render (the old
 * chrome kept showing), with no error to the user or agent. Now it fails LOUDLY (400) naming the slot.
 */
/**
 * Reject a call to a helper the engine doesn't have — at SAVE, where the author can still fix it.
 *
 * Render stays lenient on purpose (an unknown helper becomes an inert comment rather than 400ing the
 * page), but that marker is only *discoverable* in body text: inside an attribute
 * (`data-sw-delay="{{multiply @index 90}}"`) it is invisible garbage that nothing reports. So the write
 * is where this has to be caught. The message names the helper and points at it.
 */
function rejectUnknownHelpers(source: string, label?: string): void {
  const [first] = findUnknownHelpers(source);
  if (!first) return;
  const where = first.inAttribute ? ' (inside an attribute value, where it would render as invisible garbage)' : '';
  throw new TemplateError(
    `${label ? `the "${label}" ` : ''}template calls {{${first.name} …}}, which is not a helper${where}. ` +
      'Check the spelling against get_reference (or the Template reference in the editor). ' +
      'Arithmetic is {{sw-add}}/{{sw-sub}}/{{sw-mul}}/{{sw-div}}/{{sw-mod}} (not add/multiply), ' +
      'comparison is (sw-lt)/(sw-gt)/(eq); to stagger a loop use {{sw-stagger @index 90}}.',
    { line: first.line, column: first.column },
  );
}

/**
 * Reject a snippet whose `name` is a MANAGED WIDGET's name — at SAVE, where the author can still
 * choose another one.
 *
 * Widget bodies are spread LAST into the partials map in every render path
 * (`{ ...globals, ...projectSnippets, ...WIDGET_PARTIALS }` — preview, render-template, snippet
 * preview, clone audit and publish), so a widget name is effectively reserved. A snippet that takes
 * one is not overridden loudly: it stores fine, the snippet editor previews the NEW source (that
 * route reads the project map directly), and every PAGE keeps rendering the widget. The author sees
 * an edit that saves and changes nothing, with no error anywhere — so the write is the only place
 * this is catchable.
 *
 * Only user-facing writes reach this (the project + admin-global content routes, which is also how
 * MCP writes arrive). `seedGlobalLibrary` calls `contentRepo.put` directly and is deliberately NOT
 * gated — a system path must never fail boot on a name a future built-in happens to take. The one
 * built-in that DID collide (a global `logo-marquee` snippet, shadowed by the widget of the same
 * name) is now `logo-marquee-snippet`; drizzle migration 0027 renames the stored row on upgrade.
 */
function rejectReservedWidgetName(body: unknown): void {
  const name = (body as { name?: unknown } | null | undefined)?.name;
  if (typeof name !== 'string' || !Object.hasOwn(WIDGET_PARTIALS, name)) return;
  const alternatives = Object.keys(WIDGET_PARTIALS).sort().join(', ');
  throw new TemplateError(
    `"${name}" is the name of a built-in Widget, so a snippet cannot use it — the widget body wins in ` +
      'every render path, and your snippet would save successfully but never appear on a page. ' +
      `Choose a different name (reserved widget names: ${alternatives}), and update each {{> ${name}}} ` +
      'that should point at your snippet.',
  );
}

/**
 * How many times a server-side READ-MODIFY-WRITE is re-applied when another writer lands in between.
 *
 * `?merge=1`, the stylesheet patch and the text patch all read the stored entity, change part of it and
 * write the whole thing back. Unguarded, a write that landed between that read and that write was
 * silently reverted — every call returned 200 (one site lost a mega-menu, a CSS rule and enlarged
 * footer badges in one session that way). So each such write now carries the version it READ, and a
 * concurrent writer makes it lose; it is then re-applied to the newer value, which is correct because
 * the patch is a function of whatever is current. Only a caller-supplied `If-Match` turns a conflict
 * into a 409 — that caller asked to lose rather than re-apply.
 */
const PATCH_ATTEMPTS = 8;

/**
 * What an UNPINNED patch reports when every attempt lost a race. Deliberately not a
 * VersionConflictError: that one tells the caller its copy is stale and a retry of the same body will
 * be refused again — the opposite of the truth here, where nothing was pinned and the same call
 * re-reads and re-applies. A plain 409 that says so.
 */
function patchContended(): ConflictError {
  return new ConflictError(
    `the entity kept changing while this patch was applied (${PATCH_ATTEMPTS} concurrent writes in a row) — retry the same call; it re-reads and re-applies`,
  );
}

/**
 * A media edit refused on the asset as READ (a font field on an image, an impossible font correction):
 * thrown out of a guarded write so nothing is stored and the retry loop does not re-run it — answered 400.
 */
class MediaWriteRefusal extends Error {}

/**
 * The `alt` field an asset is born with: present only when there is something to say. '' (or none) leaves
 * the asset undescribed rather than storing an empty description — see the media PATCH's `withAlt`. The
 * ONE spelling every asset creator uses, so a new upload path cannot forget it.
 */
function altField(alt: string | undefined): { alt?: string } {
  return alt ? { alt } : {};
}

/** Run `attempt` until it doesn't lose a version race (at most {@link PATCH_ATTEMPTS} times). */
async function retryOnVersionConflict<T>(attempt: () => Promise<T>): Promise<T> {
  for (let n = 1; ; n += 1) {
    try {
      return await attempt();
    } catch (err) {
      if (!(err instanceof VersionConflictError)) throw err;
      if (n >= PATCH_ATTEMPTS) throw patchContended();
    }
  }
}

/** The version a caller pinned with `If-Match`, or undefined (absent, or `*` = any version). */
function ifMatchVersion(header: string | string[] | undefined): string | undefined {
  return typeof header === 'string' && header.trim() !== '' && header.trim() !== '*'
    ? header.trim().replace(/^W\//, '').replace(/^"|"$/g, '')
    : undefined;
}

function validateSourceOnSave(kind: string, body: unknown): void {
  if (kind === 'snippet') rejectReservedWidgetName(body);
  if (SOURCE_KINDS.has(kind)) {
    const source = (body as { source?: unknown } | null | undefined)?.source;
    if (typeof source === 'string' && source.trim() !== '') {
      validateTemplate(source);
      rejectUnknownHelpers(source);
    }
    return;
  }
  if (kind === 'settings') {
    const website = (body as { website?: Record<string, unknown> } | null | undefined)?.website;
    if (!website) return;
    // Reject a skeleton LANDMARK (<nav>/<footer>/<aside>/<main>) in a chrome slot LOUDLY at save — the
    // platform wraps each slot in that landmark, so a repeat was silently dropped at render (the old
    // chrome kept showing, with no error). Landmark-ONLY on purpose: other slot issues (e.g. a stray
    // <script>) keep the established lenient-preview / strict-publish flow rather than failing the save.
    for (const [slot, label] of CHROME_HTML_SLOTS) {
      // eslint-disable-next-line security/detect-object-injection -- `slot` is from the constant CHROME_HTML_SLOTS list
      const val = website[slot];
      if (typeof val !== 'string' || val.trim() === '') continue;
      const found = findSkeletonLandmark(val);
      if (found) {
        throw new TemplateError(`the "${label}" chrome slot can't contain a <${found.tag}> element — ${found.hint}.`);
      }
      // Full template-safety check on the slot — the SAME gate the publisher/renderer runs (unsafe
      // interpolation, a bare {{x}} in a URL attribute, {{{raw}}}, <script>, …). Run it at SAVE so a
      // broken chrome slot fails LOUDLY here with the offending slot named, instead of saving fine,
      // rendering the slot BLANK, and only 409ing at publish (which also made compare_to_source silently
      // fall back to the last good build). No content that publish accepts is newly rejected.
      try {
        validateTemplate(val);
      } catch (err) {
        if (err instanceof TemplateError) {
          throw new TemplateError(`the "${label}" chrome slot has an invalid template — ${err.message}`);
        }
        throw err;
      }
      rejectUnknownHelpers(val, label); // a typo'd helper in the chrome shows on EVERY page
    }
  }
}

const RegisterBody = z.object({
  email: z.string().email(),
  // The shared account-password policy (length + character classes); see @sitewright/schema.
  password: passwordSchema,
  // Accepted for backward compatibility with older clients but ignored — there is no org to name.
  orgName: z.string().min(1).max(120).optional(),
});
const LoginBody = z.object({
  // 254 = the RFC 5321 ceiling for a deliverable address. Bounded so an absurd value can't drive pointless
  // scrypt work, and so the failed-attempt throttle's per-account key has a bounded input.
  email: z.string().email().max(254),
  password: z.string().min(1).max(200),
});
// Self-service account changes. Both re-authenticate with the current password (a live session
// alone must not suffice to change a credential). New-password strength mirrors RegisterBody.
const ChangeEmailBody = z.object({
  email: z.string().email(),
  currentPassword: z.string().min(1).max(200),
});
const ChangePasswordBody = z.object({
  // Optional: required+verified when the account has a password; omitted to SET an initial password
  // for an OIDC-provisioned account that has none (the server enforces which applies).
  currentPassword: z.string().min(1).max(200).optional(),
  // The new password must satisfy the shared account-password policy (same as registration).
  newPassword: passwordSchema,
  // Whether the member's tokens go with the old password. The editor ASKS and always sends its answer;
  // a caller that says nothing gets the cautious reading (revoke).
  revokeMemberTokens: z.boolean().optional(),
});
// An admin issuing a new password for someone else: the same question, the same cautious default.
const ResetPasswordBody = z.object({ revokeMemberTokens: z.boolean().optional() });
// MFA. `code` is a 6-digit TOTP OR a recovery code (XXXXX-XXXXX) at login step 2; just a TOTP at
// enrolment-confirm. Kept loose (≤64) so the route logic — not zod — decides validity.
const LoginTotpBody = z.object({
  ticket: z.string().min(1).max(200),
  code: z.string().min(1).max(64),
});
const MfaCodeBody = z.object({ code: z.string().min(1).max(64) });
const MfaPasswordBody = z.object({ currentPassword: z.string().min(1).max(200) });
// WebAuthn. The browser-produced credential response is a structured JSON object; the server-side
// verify does the real cryptographic validation, so the body is accepted permissively and cast.
const WebAuthnResponse = z.object({ id: z.string().min(1) }).passthrough();
const PasskeyRegisterVerifyBody = z.object({ handle: z.string().min(1).max(200), response: WebAuthnResponse, name: z.string().trim().min(1).max(80) });
const PasskeyRenameBody = z.object({ name: z.string().trim().min(1).max(80) });
// A signed-in user confirming it is them with a passkey: the handle from /account/passkeys/confirm/options
// and the browser's assertion for it.
const PasskeyProof = z.object({ handle: z.string().min(1).max(200), response: WebAuthnResponse });
// Adding a passkey is confirmed with the password or an existing passkey (when the account has either).
const PasskeyRegisterOptionsBody = z.object({
  currentPassword: z.string().min(1).max(200).optional(),
  passkey: PasskeyProof.optional(),
});

/**
 * Creating a share link. `expiresAt` (an explicit date) wins over `expiryDays`; with neither, the
 * instance default applies. `expiryDays: 0` is the explicit "never expires" choice, which is why the
 * minimum is 0 rather than 1 — and why it must not be confused with "the field was omitted".
 */
/**
 * How long an EXPIRED share link's row is kept before it is reclaimed. Long enough to answer "why did
 * the link I sent stop working?" — which is the whole reason expired rows are not deleted on the spot —
 * and short enough that the rows cannot accumulate.
 */
const SHARE_EXPIRY_GRACE_MS = 30 * 86_400_000; // 30 days past expiry

/** Hard ceiling on share rows per project, live + within the grace window. A backstop, not the limit
 *  people are meant to feel: the 25-live cap is that. */
const MAX_SHARE_ROWS = 100;

const PreviewShareCreateBody = z.object({
  label: z.string().max(120).optional(),
  expiryDays: z.number().int().min(0).max(3650).optional(),
  expiresAt: z.number().int().positive().optional(),
});
const PasskeyAuthVerifyBody = z.object({ handle: z.string().min(1).max(200), response: WebAuthnResponse });
/** Upper bound on passkeys per user (prevents unbounded credential accumulation from one session). */
const MAX_PASSKEYS_PER_USER = 20;
const AiGenerateBody = z.object({
  instruction: z.string().min(1).max(4000),
  // No client-selectable model: the agency operator pins the funded model via
  // SW_AI_MODEL. Quotas meter tokens, not dollars, so letting a caller pick a
  // premium model would let it drain the budget faster within the same cap.
});

/** Start of the current UTC month — the window for monthly AI token quotas. */
function startOfMonthUTC(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/**
 * The project-wide skeleton shell around a source-page preview — the validated slots (already
 * rendered to HTML) plus the raw owner-only head/criticalCss/scripts. Gives the editor WYSIWYG
 * parity with publish: the author sees their page inside the shared header/footer/sidebars.
 */
interface PreviewShell {
  mainNav?: string;
  sidebarLeft?: string;
  sidebarRight?: string;
  footer?: string;
  bottom?: string;
  head?: string;
  criticalCss?: string;
  customScripts?: string;
  /** Site-wide content width → `--sw-container` (the `.sw-container` helper consumes it). */
  containerWidth?: string;
  /** Custom preloader overlay (the "None / Custom Code" preloader) — first body child. */
  preloader?: string;
  /** Emit the brand's text-on-brand tokens (custom effect code references them). */
  emitBrandContentTokens?: boolean;
  /**
   * `website.shop.platformCartStyles`. False drops the platform cart sheet entirely — the escape
   * hatch for a fully-forked drawer. Threaded through the shell so the EDITOR PREVIEW agrees with
   * publish: a drawer that looks right in the editor and wrong on the site is the worst of both.
   */
  platformCartStyles?: boolean;
  /** `<html lang>` for the preview — the previewed page's locale (publish parity). */
  lang?: string;
  /** Site-wide nav/button effect scheme classes for `<body>` (`sw-nav-*` / `sw-btn-*`). */
  bodyClass?: string;
  /**
   * Coordinates for the encoded submission-endpoint resolver (`window.__swf`). The preview is
   * SAME-ORIGIN, so its base is empty — but it still needs the blob, because a platform-routed form now
   * carries only its id and the runtime has nothing to submit to without it.
   */
  formApi?: { base: string; project: string; preview?: boolean };
  /**
   * Sticky/fixed top-header mode (`website.effects.stickyHeader`) — passed straight to renderDocument,
   * which normalizes it. Typed AS STORED, so a retired value read back off a project still flows
   * through instead of failing to typecheck at every call site.
   */
  stickyHeader?: StickyHeaderSetting;
  /** Opt-in light/dark color schemes (Website settings) — passed through to renderDocument. */
  theme?: { enabled: boolean; default?: 'auto' | 'light' | 'dark' };
  /** Locale-resolved translation catalog → the SYSTEM i18n dict for component runtimes (window.__SW_T__). */
  systemT?: Record<string, unknown>;
  /** Self-hosted FONT media + an ABSOLUTE url resolver, forwarded straight to renderDocument so the editor
   *  preview emits `@font-face`. Without them the preview sets the `--sw-font-*` vars but never declares the
   *  fonts → fallback typography in the editor canvas. The url is root-absolute (`/media/<slug>/…`) so it
   *  resolves inside the opaque-origin sandboxed preview iframe. See `previewFontShell`. */
  media?: readonly MediaAsset[];
  mediaUrl?: (asset: MediaAsset, file: string) => string;
}

/** The self-hosted FONT assets (from an already-loaded media list) + an absolute `/media/<slug>/…` url
 *  resolver, so a styledSourceDocument preview emits `@font-face` (the editor canvas otherwise falls back to
 *  system fonts). Pure — the caller loads media via its in-scope `contentRepo`. The url is root-absolute so
 *  it resolves inside the opaque-origin sandboxed preview iframe. */
function fontMediaShell(media: readonly MediaAsset[], slug: string): Pick<PreviewShell, 'media' | 'mediaUrl'> {
  // Per-face url in the shape matching the asset's id: flat `<id>-<face>` for short (new) ids, legacy
  // `<id>/<face>` for un-migrated uuid fonts — so it survives the legacy routes' removal in the migration.
  return {
    media: media.filter((m) => m.kind === 'font'),
    mediaUrl: (a, f) => (isShortAssetId(a.id) ? `/media/${slug}/${a.id}-${f}` : `/media/${slug}/${a.id}/${f}`),
  };
}

/**
 * Wrap a worker-rendered code-first body in the publish document shell (+ the skeleton `shell`)
 * and inline the body's + slots' own Tailwind utilities — the shared "styled document" used by
 * both the editor preview (render-template `document:true`) and the member-facing source-page
 * preview (`/preview`). `extractClassNames` dedupes + caps the candidate set, so an adversarial
 * class list cannot spike the Tailwind compiler.
 */
async function styledSourceDocument(
  page: Page,
  brand: CorporateIdentity,
  rawBody: string,
  shell: PreviewShell = {},
): Promise<string> {
  // Same two sandbox-imposed swaps the whole-site draft preview makes (build.ts), applied here so BOTH
  // preview surfaces agree: Chromium won't run its PDF viewer in a sandboxed frame, and a YouTube/Vimeo
  // player can't instantiate on the opaque origin the sandbox forces. Left alone, each paints a blank
  // box with nothing to say why; swapped, the author sees the real box plus a way to open the content.
  // Publish is untouched — build.ts gates its copies on previewMode, and this shell is preview-only.
  const body = replacePreviewStorageEmbeds(replacePreviewPdfEmbeds(rawBody));
  // The slots' Tailwind/DaisyUI classes must be in the inlined preview sheet too, else the shared
  // header/footer renders unstyled in the editor.
  const slotHtml = [shell.mainNav, shell.sidebarLeft, shell.sidebarRight, shell.footer, shell.bottom]
    .filter(Boolean)
    .join(' ');
  // Include the `<body>` effect classes in the scan so the preview sheet carries those schemes.
  const scanHtml = `${body} ${slotHtml} ${shell.bodyClass ?? ''}`;
  const classNames = extractClassNames(scanHtml);
  // `shell.bodyClass` is a BARE class string (not a `class="…"` attribute), so extractClassNames — which
  // only reads `class="…"` — never sees it. Extract its tokens explicitly + prepend, so the site-wide
  // nav / button effect + shape + accent schemes ALWAYS compile into the preview sheet (the publish path
  // adds them the same way via `themeClassNames`). Without this the selected global button configuration
  // is not applied in the page-editor preview.
  // The on-page `data-sw-html` WYSIWYG toolbar (preview-bridge) applies its utilities to the LIVE DOM of
  // this very document — long after this sheet was compiled. A scan of the rendered body therefore never
  // sees them: the author picked a colour, the class landed, and nothing changed on screen until a save
  // re-rendered the page and the class finally became a candidate. Compile the toolbar's whole BOUNDED
  // vocabulary (standard palettes + this project's CI colour/font classes) into the preview sheet up
  // front, so every control takes effect the moment it is clicked.
  //
  // This is an EDITING surface, so the full set ships unconditionally — unlike publish/build.ts, which
  // feeds only the classes a project's stored content actually uses, keeping a utility-free site
  // utility-free. Bounded either way: ~34 standard classes plus the project's own brand tokens.
  const compileCandidates = [
    ...new Set([
      ...(shell.bodyClass ?? '').split(/\s+/).filter(Boolean),
      ...classNames,
      ...RICH_CONTENT_SAFELIST,
      ...ciRichClasses(brand),
    ]),
  ];
  // Platform-runtime markers in the rendered body/slots → inline the first-party runtime(s) so they work
  // live in the sandboxed preview (its CSP allows scripts). The marker-gated BODY-effect runtimes
  // (animation, parallax, svg-anim, marquee, lazyload, ripple, cart, consent) are resolved from the
  // SHARED registry (effect-runtimes.ts) that the publish path also uses — so the preview can never again
  // drift behind deploy. cart/consent are 'style-only' there (CSS in, JS inert: their floating overlays +
  // click handlers would fight the click-to-edit bridge; the live behaviour runs on /sites/<slug>/).
  // The runtime CSS goes BEFORE the utility sheet, so Tailwind wins at equal specificity.
  const parallaxed = usesParallax(scanHtml); // also gates the preview scroll bridge below
  // Fixed backgrounds need re-creating in THIS shell only — it is the one the device modes scale.
  const fixedBg = usesFixedBackground(scanHtml);
  // Color-scheme toggle: style + run it live in the preview (unlike the cart, it's harmless — it only
  // flips <html data-sw-theme> + localStorage, so the author can preview light/dark by clicking it).
  const themeToggle = usesThemeToggle(scanHtml);
  // Interactive components (modal / tabs / carousel / lightbox / banner / form) authored in
  // CODE-FIRST source carry their `data-sw-component="…"` marker into the rendered body/slots — scan
  // for them here (the block tree is an empty stub for code-first), mirroring the publish path.
  const componentTypes = componentTypesInSource(scanHtml);
  const { css: componentCss, js: componentJs } = componentAssets(componentTypes);
  // The CHROME runtimes this page inlines (nav-link, nav-effects, nav-active, button-effects,
  // sticky-header, scrollspy) come from the SHARED registry the publish path uses — chrome-runtimes.ts
  // — so the canvas can't run a different set than the deployed page. The preloader overlay and the
  // back-to-top FAB are declared there with no preview gate: this shell never renders that chrome, so
  // it ships no runtime for it either.
  // STICKY top-header — the caller passes the validated mode via `shell.stickyHeader` (carried into
  // renderDocument by the `...shell` spread below, so the fixed `#main-nav` + offset token render in
  // the preview — WYSIWYG layout). Inline the scroll-state runtime for the JS-backed modes (hide/shrink).
  const stickyHeaderRuntime = stickyHeaderUsesRuntime();
  // SCROLLSPY — the marker `sw-scrollspy` is in scanHtml via either a per-element `data-sw-scrollspy`
  // attribute (rendered body/slots) or the site-wide `sw-scrollspy` body class (shell.bodyClass). Run it
  // live in the preview (harmless: it only toggles .active/aria-current, so it never fights the bridge).
  const scrollSpyRuntime = usesScrollSpy(scanHtml);
  // A RAW-HTML page (the explicit page setting) renders free-form: renderDocument omits the platform base
  // CSS, the linked utility sheet, and the platform JS. The editor canvas INLINES a per-page utility sheet
  // (renderDocument can't skip a linked one here), so we ALSO skip that compile + every platform
  // runtime/component style below for parity — the page brings its own CSS/JS. (Skipping the utility
  // compile also avoids foreign classes like Bootstrap `w-100` colliding with Tailwind utility NAMES.)
  const rawFidelity = page.rawHtml === true;
  const inlineStyles = rawFidelity
    ? []
    : [
        ...(componentCss ? [componentCss] : []),
        // Shared registry: every marker-gated body-effect runtime's CSS (animation, parallax, svg-anim,
        // marquee, lazyload, ripple, cart, consent) — same set + order as the publish path.
        ...bodyEffectStyles(scanHtml, { platformCartStyles: shell.platformCartStyles }),
        ...(fixedBg ? [FIXED_BG_PREVIEW_CSS] : []),
        ...(themeToggle ? [THEME_TOGGLE_CSS] : []),
      ];
  // ★ The compiled utilities travel in their OWN field, NOT as a trailing `inlineStyles` entry — the two
  // sit on opposite sides of the author's criticalCss (see RenderDocumentOptions.utilityCss). As an
  // `inlineStyles` entry this sheet landed BEFORE criticalCss, so every equal-specificity tie between an
  // author rule and a utility class resolved the opposite way here than on the built site: a header
  // classed `hidden lg:flex` over a criticalCss `.ph-tabs{display:flex}` collapsed in the whole-site
  // draft preview and on the published site, and never collapsed in this canvas. The publish path has
  // always LINKED the sheet (build.ts `stylesheets`), which is emitted after criticalCss — this is the
  // inline surface catching up to it, so both now agree by construction.
  const utilityCss =
    rawFidelity || compileCandidates.length === 0
      ? undefined
      : await compileUtilityCss([compileCandidates.join(' ')], brandToTailwindTheme(brand));
  const inlineScripts = rawFidelity
    ? // Raw-HTML page: only the editor↔preview bridge runs (no platform component/effect JS) — plus the
      // image retry, here at the end of <body> because a raw page carries no head scripts.
      [PREVIEW_IMAGE_RETRY_JS, PREVIEW_BRIDGE_JS]
    : [
        // The editor preview scrolls on <body> (styled scrollbar), so bridge body-scroll → window
        // FIRST, before any scroll-linked effect attaches its `window` scroll listener. Self-guarded,
        // so it no-ops if the viewport ever scrolls natively. Fixes sticky-header (.sw-scrolled),
        // parallax, scrollspy + back-to-top in this shell (the whole-site preview has its own bridge).
        ...(parallaxed || stickyHeaderRuntime || scrollSpyRuntime ? [PREVIEW_SCROLL_BRIDGE_JS] : []),
        // This canvas is SCALED by the responsive device modes, and a scaled iframe paints
        // `background-attachment: fixed` as `scroll` (Chromium — measured for transform, zoom and a
        // transformed iframe alike). Re-create the fixed paint with a viewport-fixed layer, which does
        // survive scaling. Marker-gated, so a page with no fixed background ships nothing.
        ...(fixedBg ? [FIXED_BG_PREVIEW_JS] : []),
        ...(componentJs ? [componentJs] : []),
        // Shared registry: the 'run' body-effect runtimes' JS (animation, parallax, svg-anim, lazyload,
        // ripple). cart/consent are 'style-only' (excluded) — styled but inert in the editor canvas.
        ...previewBodyEffectScripts(scanHtml),
        // Shared registry: every chrome runtime whose preview gate this page's rendered HTML trips,
        // in the same order the published page links them.
        ...previewChromeScripts(scanHtml),
        // The editor↔preview bridge (scroll preserve/restore + inline-edit). Preview-only — this shell
        // is never the publish path (build.ts calls renderDocument directly), so it can't leak.
        PREVIEW_BRIDGE_JS,
      ];
  return renderDocument(page, {
    brand,
    bodyHtml: body,
    // A still-faithful imported page renders as a raw replica (no platform base CSS) in preview too.
    rawFidelity,
    inlineStyles: inlineStyles.length > 0 ? inlineStyles : undefined,
    // Emitted AFTER criticalCss (renderDocument), exactly where the publish path's linked sheet goes.
    utilityCss,
    inlineScripts: inlineScripts.length > 0 ? inlineScripts : undefined,
    // The toggle's no-flash init, inlined SYNC in <head> (preview's sandboxed CSP allows inline JS) —
    // and the image retry, in <head> so its listener is up before the first image can fail.
    headInlineScripts: [...(themeToggle ? [THEME_TOGGLE_JS] : []), PREVIEW_IMAGE_RETRY_JS],
    // SYSTEM i18n dict for the component runtimes (only when a component ships).
    systemI18n: componentJs ? systemI18nData(shell.systemT) : undefined,
    // `...shell` carries `stickyHeader` straight through to renderDocument (fixed `#main-nav` + offset).
    ...shell,
  });
}

/** Why a requested screenshot is missing, so the caller can SAY so instead of silently omitting it. */
export interface ScreenshotUnavailable {
  /** `memory` / `busy` are transient backpressure (the memory ledger, every render slot in use);
   *  `failed` is this document/environment (no Chromium, a render error). */
  reason: 'memory' | 'busy' | 'failed';
  retryable: boolean;
  message: string;
}

/**
 * The capture a preview request asks for. `segment` (1-based) or `shotSelector` on the query opts into
 * the SEGMENTED contract (`captures`); a request with neither is an older client and gets the one
 * whole-page image per viewport it always got (`screenshots`). Exported for its unit test.
 */
export function previewCaptureRequest(
  q: { segment?: string; shotSelector?: string; images?: string } | undefined,
): CaptureRequest | undefined {
  const rawSegment = q?.segment;
  const selector = typeof q?.shotSelector === 'string' ? q.shotSelector.trim() : undefined;
  if (rawSegment === undefined && !selector) return undefined;
  const n = Number(rawSegment ?? 1);
  const segment = Number.isInteger(n) && n >= 1 ? Math.min(n, SEGMENT_MAX) : 1;
  // `images`: how many images per viewport (1 or 2). Anything else is ignored: the default stays.
  const images = q?.images === '1' ? 1 : q?.images === '2' ? 2 : undefined;
  return { segment, ...(selector ? { selector } : {}), ...(images ? { images } : {}) };
}

/**
 * Best-effort server-side screenshots of a preview document, taken only when the caller passes
 * `?screenshot=1` (the MCP preview_page tool does). Renders against the API's OWN loopback origin so the
 * page's self-hosted media resolves.
 *
 * Returns undefined when NO screenshot was asked for. When one was asked for and could not be taken it
 * returns a REASON rather than nothing: a shed request used to be indistinguishable from "this build has
 * no Chromium", so an agent got HTML with no picture and no explanation and had no way to know that
 * simply retrying would work. Same principle as `slotErrors` on this response.
 */
async function previewScreenshots(
  req: FastifyRequest,
  html: string,
): Promise<
  | { shots?: Partial<Record<ViewportName, Shot>>; captures?: PreviewCapture[]; notes?: CaptureNote[]; unavailable?: ScreenshotUnavailable }
  | undefined
> {
  const q = req.query as { screenshot?: string; viewports?: string; segment?: string; shotSelector?: string; images?: string } | undefined;
  const want = String(q?.screenshot ?? '').toLowerCase();
  if (want !== '1' && want !== 'true') return undefined;
  const port = req.socket.localPort ?? (Number(process.env.PORT) || 80);
  const viewports = (q?.viewports ?? '')
    .split(',')
    .map((v) => v.trim())
    .filter((v): v is ViewportName => isScreenshotViewportName(v));
  const request = previewCaptureRequest(q);
  if (request?.selector && request.selector.length > SHOT_SELECTOR_MAX) {
    return { unavailable: { reason: 'failed', retryable: false, message: `the screenshot selector is longer than ${SHOT_SELECTOR_MAX} characters` } };
  }
  // A capture costs a browser context, and one that must LAUNCH the browser also pays for that
  // (measured +123MB, five Chrome processes). Reserve accordingly so concurrent previews shed with a
  // retryable notice instead of taking the container out — which is exactly what happened under a 1GiB cap.
  let shotReservation: Reservation;
  try {
    shotReservation = await admitMemory(screenshotReserveBytes(), 'preview screenshot');
  } catch {
    // Still best-effort — the caller returns the HTML — but SAY that this one is worth retrying.
    return {
      unavailable: {
        reason: 'memory',
        retryable: true,
        message: 'the screenshot was skipped because the instance is temporarily out of memory — the HTML is complete; retry shortly for the image',
      },
    };
  }
  try {
    const opts = {
      originHostPort: `127.0.0.1:${port}`,
      // Default a plain preview to desktop + mobile (2), at half raster scale — a big cut in the
      // vision-token cost of design iteration. The agent can still request more viewports explicitly.
      viewports: viewports.length ? viewports : [...PREVIEW_DEFAULT_VIEWPORTS],
      scale: 0.5,
    };
    if (!request) return { shots: await captureScreenshots(html, opts) };
    const { captures, notes } = await capturePreview(html, { ...opts, request });
    return { captures, ...(notes.length ? { notes } : {}) };
  } catch (err) {
    // Every render slot stayed busy for the whole wait — backpressure, like the memory refusal above,
    // so say it is worth retrying rather than filing it with the permanent failures below.
    if (err instanceof RenderQueueBusyError) {
      return { unavailable: { reason: 'busy', retryable: true, message: `the screenshot was skipped: ${err.message}` } };
    }
    const message = err instanceof Error ? err.message : String(err);
    req.log?.warn({ err: message }, 'preview screenshot failed');
    // NOT retryable: a render error or a build with no Chromium will fail again immediately. Saying
    // so keeps an agent from looping on something that cannot succeed.
    return { unavailable: { reason: 'failed', retryable: false, message: `the screenshot could not be taken: ${message}` } };
  } finally {
    shotReservation.release();
  }
}

const InviteBody = z.object({
  email: z.string().email(),
  // Optional, platform invites only (admin|developer). Project invites always grant `member`.
  // Defaults to `developer` when omitted.
  role: z.enum(['admin', 'developer']).optional(),
});
const AcceptInviteBody = z.object({
  token: z.string().min(1).max(200),
});

const ProjectSlug = z
  .string()
  .max(64)
  // eslint-disable-next-line security/detect-unsafe-regex -- linear (hyphen separator), length-capped by .max()
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be lowercase alphanumeric with hyphens');
const CreateProjectBody = z.object({ name: z.string().min(1).max(200), slug: ProjectSlug });
// Rename a project: name and/or slug; at least one must be present.
const UpdateProjectBody = z
  .object({ name: z.string().min(1).max(200).optional(), slug: ProjectSlug.optional() })
  .refine((b) => b.name !== undefined || b.slug !== undefined, 'nothing to update');
// Content kinds whose serialized value can embed a `/media/<slug>/…` reference (credentials/folders can't).
const CreateApiKeyBody = z.object({
  name: z.string().min(1).max(120),
  // The token's base role; the repo refuses to mint above the creator's role.
  role: z.enum(['owner', 'member']).default('member'),
  capabilities: z
    .array(z.enum(API_KEY_CAPABILITIES as unknown as [ApiKeyCapability, ...ApiKeyCapability[]]))
    .min(1)
    .max(API_KEY_CAPABILITIES.length),
  // Expressed as a TTL in days (clearer for clients than an absolute timestamp;
  // the repo enforces the absolute max).
  expiresInDays: z.number().int().min(1).max(365),
});
// A member token has no `role`: it carries its owner's CURRENT role on whichever project it addresses.
const CreateMemberTokenBody = z
  .object({
    // Minting re-authenticates: a member token outlives the session that made it and reaches every
    // project its owner can, so a stolen session alone must not be able to mint one. The account's
    // password or one of its passkeys — exactly one, so there is never a question of which was checked.
    currentPassword: z.string().min(1).max(200).optional(),
    passkey: PasskeyProof.optional(),
    name: z.string().min(1).max(120),
    capabilities: z
      .array(z.enum(MEMBER_TOKEN_CAPABILITIES as unknown as [MemberTokenCapability, ...MemberTokenCapability[]]))
      .min(1)
      .max(MEMBER_TOKEN_CAPABILITIES.length),
    expiresInDays: z.number().int().min(1).max(365),
    // New projects per 24 hours. Omitted → the instance maximum. Checked against that maximum in the
    // route, which is the only place that knows it.
    dailyProjectLimit: z.number().int().min(1).max(MAX_MEMBER_TOKEN_DAILY_PROJECTS).optional(),
  })
  .refine((b) => (b.currentPassword !== undefined) !== (b.passkey !== undefined), {
    message: 'confirm with your password or with a passkey',
  });

/**
 * Parse a `Range:` header against a buffer. Returns the slice + its `Content-Range`, `'unsatisfiable'`
 * for a range past the end, or null when there is no (single, byte) range to honour.
 *
 * Shared because BOTH media routes need it and only one of them had it: advertising `accept-ranges`
 * while ignoring `Range` makes a browser believe it can seek, then silently drops it back to 0.
 */
export function partialContent(
  body: Buffer,
  header: string | string[] | undefined,
): { body: Buffer; contentRange: string } | 'unsatisfiable' | null {
  const raw = Array.isArray(header) ? header[0] : header;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(raw ?? ''));
  if (!m) return null;
  const size = body.length;
  const startRaw = m[1];
  const endRaw = m[2];
  // `bytes=-N` = the last N bytes; `bytes=N-` = N to the end.
  const start = startRaw ? Number(startRaw) : Math.max(0, size - Number(endRaw || 0));
  const end = startRaw ? (endRaw ? Math.min(Number(endRaw), size - 1) : size - 1) : size - 1;
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end || start >= size) return 'unsatisfiable';
  return { body: body.subarray(start, end + 1), contentRange: `bytes ${start}-${end}/${size}` };
}

declare module 'fastify' {
  interface FastifyInstance {
    /** Runs ONE retry pass over undelivered form notifications. The interval lives in server.ts —
     *  see the decoration site for why this is not scheduled inside createApp. */
    runDueFormDeliveries: (opts?: { now?: () => number; limit?: number }) => Promise<DeliveryRunResult>;
  }
}

/** A member token asked to create more projects than its daily cap allows (→ 429). */
class ProjectCapError extends Error {}

export interface AppOptions {
  db: Database;
  cookieSecret?: string;
  secureCookies?: boolean;
  logger?: boolean;
  /** Initial pino log level at boot (the admin `logLevel` setting, else env, else 'info'). Logger-on only. */
  logLevel?: LogLevel;
  /** The RAW LOG_LEVEL env (no stored setting baked in) — the fallback when an admin CLEARS logLevel live. */
  envLogLevel?: LogLevel;
  /** Data directory + DB URL — for storage introspection (DB / backups sizes) and the backup-purge action. */
  dataDir?: string;
  /**
   * BUILT-IN STATISTICS: the libsql URL of the statistics database. Defaults to `file:<dataDir>/analytics.db`,
   * or an in-memory database when no data dir is given (tests).
   */
  statsDbUrl?: string;
  /** A MaxMind-format country database for the statistics (`SW_GEOIP_DB`); default: the bundled DB-IP Lite. */
  geoipDb?: string;
  /** The statistics' IP → country lookup. Injectable for tests only; default: {@link geoipDb}. */
  statsGeo?: GeoLookup;
  databaseUrl?: string;
  /** Isolated template render pool (child-process workers). Absent → /render-template 503s. */
  renderPool?: RenderPool;
  /** Absolute path to the built editor SPA to serve at `/` (single-container mode). */
  editorDist?: string;
  /** Absolute path to the media storage root; enables media upload/serve (incl. fonts) when set. */
  mediaRoot?: string;
  /** Absolute path to the published-sites root; enables publish/serve when set. */
  publishRoot?: string;
  /**
   * Called once per registered route (Fastify's `onRoute`). Exists so the committed route contract
   * (`contract/http-routes.json`) can be generated EXACTLY — see the hook's registration for why
   * `printRoutes` cannot be trusted for this. Not set by the server; the contract test passes it.
   */
  onRoute?: (route: { method: string | string[]; url: string }) => void;
  /**
   * Absolute path to the live-PREVIEW draft-sites root; enables the always-on whole-site
   * preview (`/preview-site/:projectId/:sig/*`, minted member-only via `/projects/:id/preview-url`)
   * when set. Separate from `publishRoot`: these are ephemeral, rebuilt-on-change draft builds
   * (include drafts), never served as the canonical public site. Distinct dir so a draft build
   * never collides with the deployable artifact.
   */
  previewRoot?: string;
  /**
   * Root dir for cached source-reference screenshots (one JSON per imported page), captured at import
   * time and served by `compare_to_source`. Omit to disable caching (compare then always renders the
   * live source). Separate from previewRoot: references are long-lived snapshots, not rebuilt drafts.
   */
  sourceRefRoot?: string;
  /**
   * Trust `X-Forwarded-For` so `req.ip` is the real client IP behind a reverse
   * proxy (required for correct per-IP rate limiting). `true`, or a CIDR/list of
   * trusted proxy addresses. Leave unset for direct connections.
   */
  trustProxy?: boolean | string | string[];
  /** 32-byte key for encrypting stored secrets (saved deploy-target passwords). */
  encryptionKey?: Buffer;
  /**
   * WebAuthn Relying Party overrides. By default the rpID is the request host (without port) and the
   * origin is scheme + host — correct for direct connections. Behind a proxy where the public host
   * differs, set these explicitly (SW_WEBAUTHN_RP_ID / SW_WEBAUTHN_ORIGIN).
   */
  webauthnRpId?: string;
  webauthnOrigin?: string;
  /** When set, deploy targets are restricted to these exact hostnames (SaaS SSRF guard). */
  deployAllowedHosts?: string[];
  /**
   * How many projects ONE member token may create in any 24 hours when the admin has not set a
   * maximum in the instance settings (default 50). Nothing else bounds project creation — there is no
   * instance-wide project quota — so an unattended loop holding a token would otherwise be limited
   * only by the request rate.
   */
  memberTokenDailyProjectCap?: number;
  /** When set, per-project SMTP hosts are restricted to these exact hostnames (SaaS SSRF guard). */
  smtpAllowedHosts?: string[];
  /**
   * How often (ms) to sweep expired ephemeral auth rows (sessions, MFA tickets, WebAuthn
   * challenges). Default 1h. Set to 0 to disable the timer (e.g. in tests that don't want a
   * background timer); the sweep is also opportunistic at access time, so disabling only skips the
   * periodic pass.
   */
  maintenanceSweepMs?: number;
  /**
   * How often (ms) the keyword rank tracker sends due checks and collects results. Default 10 minutes; 0 disables
   * the timer (a "check now" still runs). The pass is a couple of queries when nothing is due.
   */
  rankTickMs?: number;
  /**
   * How often (ms) the booking reminder pass looks for customers to remind before their bookings. Default 5 minutes;
   * 0 disables the timer. A pass is one indexed query when nothing is due.
   */
  bookingReminderMs?: number;
  /**
   * How often (ms) the scheduler looks for scheduled go-live and take-down moments that have passed, and deploys
   * their projects. Default 30 seconds; 0 disables the timer. A pass is one indexed query when nothing is due.
   */
  scheduleTickMs?: number;
  /** @internal test seam — handed the scheduler, so a test can run a pass (`tick`) at the time it chooses. */
  onScheduler?: (scheduler: import('../schedule/scheduler.js').Scheduler) => void;
  /** @internal test seam — how long after a content change its project's element times are read again (default 2 s). */
  scheduleIndexDebounceMs?: number;
  /** @internal test seam — the element-time index and the failure mailer, so a test can scan and send when it chooses. */
  onScheduleParts?: (parts: { indexer: import('../schedule/element-moments.js').ElementMomentIndexer; failureMails: import('../schedule/failure-mail.js').ScheduleFailureMailer }) => void;
  /** @internal test seam — the transport rank providers are called through. */
  rankFetch?: import('../payments/executor.js').FetchLike;
  /**
   * How often (ms) the social feeds pass collects finished reads and starts due ones. Default 1 minute (a Bright Data
   * read takes 1–2.5 minutes); 0 disables the timer ("fetch now" still runs). A pass is one query when nothing is due.
   */
  socialTickMs?: number;
  /** @internal test seam — the transport social providers (Bright Data, Apify) are called through. */
  socialFetch?: import('../payments/executor.js').FetchLike;
  /** @internal test seam — handed the social feeds service, so a test can run a pass (`tick`) when it chooses. */
  onSocialService?: (service: import('../social/service.js').SocialFeedService) => void;
  /** @internal test seam — the pinned fetch RSS feeds and article pages are read through. */
  socialRssFetch?: (url: string, opts: import('../import/pinned-fetch.js').PinnedOptions) => Promise<import('../import/pinned-fetch.js').PinnedResult>;
  /** @internal test seam — the transport the image-generation services (Cloudflare, OpenRouter) are called through. */
  imageGenFetch?: import('../imagegen/providers/types.js').FetchFn;
  /** @internal test seam — the transport Google and Bing (search engine accounts) are called through. */
  webmasterFetch?: import('../payments/executor.js').FetchLike;
  /** How long an untouched preview build / source reference survives. Default 30 days; 0 disables. */
  derivedRetentionMs?: number;
  /**
   * Whether to ENFORCE the seeded default-password admin's forced password change (the
   * `must_change_password` flag → a 403 `password-change-required` guard + the editor's forced screen).
   * Default `true` (the embeddable factory + the test suite). The production entry point (`server.ts`)
   * passes `NODE_ENV === 'production'`, so a real deployment enforces it but a local DEV run does NOT —
   * the default `admin@sitewright.example` / `123456` just works while developing. The seed still RECORDS
   * the flag regardless (it's a fact about the password), so flipping to production re-enforces it.
   *
   * This switch covers the DEFAULT password only. A TEMPORARY password (an invite approved without its
   * link, a password an admin issued) must be replaced whatever this says.
   */
  forcePasswordChange?: boolean;
  /** Current running version (for the pull-based update check). */
  version?: string;
  /** Overrides the project-export archive size cap (bytes). Defaults to {@link PROJECT_EXPORT_MAX_BYTES}. */
  exportMaxBytes?: number;
  /** Provider of the latest released version tag (cached; null when unavailable). */
  latestVersion?: () => Promise<string | null>;
  /** URL shown in the update banner linking to the latest release. */
  releaseUrl?: string;
  /** Build executor (default: in-process). Swap for an isolated worker in SaaS. */
  buildRunner?: BuildRunner;
  /**
   * Whole-site builds (draft previews, publishes, deploys) run at once, instance-wide; the rest wait
   * their turn, publishes and deploys ahead of previews. server.ts sizes it from the container's memory.
   */
  siteBuildConcurrency?: number;
  /** Online AI completion provider (agency-funded). Omit to disable the AI endpoints. */
  aiProvider?: AiProvider;
  /** Streaming, tool-using provider for the on-page AI assistant. Omit to disable the assistant. */
  agentProvider?: AgentProvider;
  /** Form-submission mailer (Mode A). Defaults to the global-SMTP mailer; tests inject a fake. */
  mailer?: SubmissionMailer;
  /** Per-project SMTP mailer (Mode B / userSmtp). Defaults to ProjectSmtpMailer; tests inject a fake. */
  projectMailer?: ProjectMailer;
  /** Captcha verifier for form submissions. Defaults to the live siteverify client; tests inject a fake. */
  captcha?: CaptchaVerifier;
  /** Stock-image search/import service. Defaults to the live providers; tests inject a fake. */
  stockService?: StockServiceLike;
  /**
   * The outbound fetcher for `media/import-url`. Defaults to {@link pinnedFetchDetailed} — the
   * connect-pinned, SSRF-validated transport shared with the website importer. Tests inject a fake
   * (there is no global `fetch` to stub: pinning deliberately bypasses it to kill the DNS-rebinding
   * TOCTOU window that a resolve-then-fetch guard leaves open).
   */
  importUrlFetch?: typeof pinnedFetchDetailed;
  /** The outbound fetcher for booking calendar feeds. Defaults to the pinned, SSRF-guarded fetch. Tests only. */
  bookingFeedFetch?: FetchFeed;
  /** The WebDAV transport for CalDAV calendars. Defaults to the pinned, SSRF-guarded fetch. Tests only. */
  bookingDavFetch?: DavTransport;
  /**
   * The platform's public ORIGIN (e.g. `https://cms.agency.com`; origin-only, no path). Sourced from
   * `SW_PUBLIC_URL`. Uses: baked into exported `Form` blocks so the static site posts submissions back
   * here; the OIDC redirect base; and — when set — the canonical OAuth/MCP issuer + `resource` (see
   * `issuerOf`), which is how self-hosters behind a TLS-terminating proxy avoid `http://` metadata.
   * Unset → derived per-request (same-origin `/f/…`; request-derived issuer).
   */
  publicUrl?: string;
  /**
   * Outbound HTTP for PAYMENT GATEWAY calls only.
   *
   * ★ Injected so a suite can script a provider instead of reaching the network — the same seam
   * `StockProvider` uses, and for the same reason: a test that mocks the module under test proves
   * nothing about the exchange. Defaults to `providerFetch`, the pinned transport.
   */
  paymentFetch?: FetchLike;
  /**
   * `Contact` URIs for this instance's `/.well-known/security.txt`, most-preferred first
   * (`SW_SECURITY_CONTACT`). Empty/unset → the upstream advisory channel; see `security-txt.ts`.
   */
  securityContacts?: readonly string[];
  /**
   * Base domain for SUBDOMAIN routing of locally-hosted sites. When set (e.g. `agency.site`), a
   * request whose Host is `<slug>.<sitesDomain>` is served as that local site at the ROOT path
   * (the canonical "View live" URL); the path form `/sites/<slug>/` keeps working too. Requires
   * wildcard DNS `*.<sitesDomain>` → this host. Unset → subdomain routing off.
   */
  sitesDomain?: string;
  /** Monthly token quotas for agency-funded metering. Unset/0 = unlimited. */
  aiQuota?: { orgMonthlyTokens?: number; userMonthlyTokens?: number; projectMonthlyTokens?: number };
  /**
   * TXT lookup used to verify a custom domain. Defaults to a real DNS resolver; tests inject a fake.
   * (A DNS query, not an HTTP fetch — there is no SSRF surface to guard here.)
   */
  txtLookup?: TxtLookup;
}

/**
 * What the RENDERER is allowed to see of a project's captcha config: the provider and the public site
 * key, never the secret. A config with no usable site key yields `undefined`, which leaves a
 * captcha-flagged form INERT (no widget, no vendor script) rather than emitting a broken one.
 */
function captchaRenderConfig(stored: { provider: CaptchaProvider; siteKey: string } | null): CaptchaRenderConfig | undefined {
  if (!stored || !stored.siteKey) return undefined;
  return { provider: stored.provider, siteKey: stored.siteKey };
}

/** Whether a settings write turns the built-in statistics on (they were not on before, and are after). */
function statisticsSwitchedOn(prior: unknown, next: unknown): boolean {
  const on = (v: unknown): boolean =>
    (v as { website?: { statistics?: { enabled?: unknown } } } | null)?.website?.statistics?.enabled === true;
  return on(next) && !on(prior);
}

export async function createApp(opts: AppOptions): Promise<FastifyInstance> {
  const { db } = opts;
  // `__Host-` prefix (HTTPS/production only — the prefix REQUIRES `Secure`, which a dev/http instance
  // can't set, so browsers would reject the cookie) hardens the session against COOKIE-TOSSING from a
  // sibling site subdomain: it makes the browser refuse to set this name WITH a `Domain` attribute, so
  // a locally-hosted site at `<slug>.<sitesDomain>` (same registrable domain as the app, and now able
  // to run foreign JS) can't shadow or fixate the session cookie. The cookie is already host-only +
  // `path=/` (the prefix's other requirements). The bare name is kept where `secureCookies` is off.
  const sessionCookie = opts.secureCookies ? `__Host-${SESSION_COOKIE}` : SESSION_COOKIE;
  const projects = new ProjectRepository(db);
  // Social feeds' store: read by the media serving below (a feed's own images) as well as by the feed routes.
  const socialRepo = new SocialFeedRepository(db);
  /** A project's social feeds as a build needs them ({{#sw-feed}}): `live` lets pages refresh from the public JSON. */
  const socialBuildFeeds = async (projectId: string, live: boolean) =>
    (await socialRepo.listForProject(projectId)).flatMap((f) => {
      const channel = f.channel;
      return isPostChannel(channel) ? [{ channel, id: f.id, sourceUrl: publicSourceUrl(channel, f.sourceUrl), sourceName: f.sourceName, live }] : [];
    });
  /**
   * `{{ website.json_data }}` from the project's JSON feed: its stored document — or `null` when there is none (no JSON
   * feed, or one that has not fetched yet), and then the website settings' JSON data URL, if any, is read as before.
   * Cached in memory per fetch: the single-page preview asks on every keystroke.
   */
  const jsonSnapshots = new JsonSnapshotCache(socialRepo);
  const jsonFeedData = (projectId: string): Promise<{ data: unknown } | null> => jsonSnapshots.get(projectId);
  /** Downloads a feed's image or video into the media library, and deletes the ones it no longer holds (set with media storage). */
  let feedMediaOps: import('../social/service.js').SocialMediaOps | null = null;
  /** Serves one image or video of a project, for a feed's public media route (set with media storage; null without). */
  let serveFeedMedia: ((req: FastifyRequest<{ Querystring: { size?: string; format?: string } }>, reply: FastifyReply, projectId: string, file: string) => Promise<FastifyReply>) | null = null;
  // In-process change bus: content writes (from any channel) publish here; the
  // SSE endpoint below relays them to live-preview clients.
  const events = new ProjectEventBus();
  // Built before the content repo so the revision policy (coalesce window / retention) can read the
  // admin instance settings live (see further `instanceSettingsRepo` uses below — this is the one site).
  const instanceSettingsRepo = new InstanceSettingsRepository(db, opts.encryptionKey);
  // Per-IP failed-login throttle (in-memory, per-process) for the /auth/login(/totp) routes.
  const loginThrottle = new LoginThrottle();
  // The canonical origin (`SW_PUBLIC_URL`), normalized for comparison against request origins. The ONE
  // origin that must mean the same thing to every caller — see platform-origins.ts.
  const canonicalOrigin = normalizePlatformOrigin(opts.publicUrl) ?? undefined;
  // Session-cookie signing secret. An explicit `cookieSecret` (from `COOKIE_SECRET` env) PINS it;
  // otherwise it's auto-generated + persisted on first boot and live-rotatable from System Settings.
  // Held in a mutable ref so a rotation takes effect immediately — existing cookies stop verifying,
  // so everyone re-logs-in (the intended effect). It only signs the cookie WRAPPER: the real session
  // is a hashed token row, so the secret can't forge a session even if leaked.
  const cookieSecretPinned = opts.cookieSecret !== undefined;
  let currentCookieSecret = opts.cookieSecret ?? (await instanceSettingsRepo.getOrCreateCookieSecret());
  // Current HSTS policy (admin instance setting; OFF by default). Cached in a mutable ref — loaded once
  // at boot and refreshed after a settings PUT — so the per-response security hook doesn't hit the DB and
  // an admin change still takes effect without a restart.
  let hstsPolicy = await instanceSettingsRepo.getHstsPolicy();
  // Who may FRAME the admin panel (admin instance setting; denied by default). Cached in the same
  // mutable-ref style as hstsPolicy, and pre-resolved to the `frame-ancestors` source list (or null =
  // stay denied) so the per-response hook does no work beyond a null check.
  let frameAncestors = frameAncestorsFor(await instanceSettingsRepo.getEmbedding());
  // Who may FRAME a preview SHARE link (admin instance setting; same-origin only by default). The same
  // mutable-ref style, pre-resolved to the `frame-ancestors` source list or null. Read by the preview
  // route on each response, so a saved change applies to the next request without a restart.
  let shareFrameAncestors = shareFrameAncestorsFor(await instanceSettingsRepo.getShareEmbedding());
  // Whether hosted sites at the platform's own addresses ask search engines not to index them (admin instance
  // setting; off by default). The same mutable-ref style: read by the site route on every response.
  let sitesDomainNoindex = await instanceSettingsRepo.getSitesDomainNoindex();
  // Additional origins this instance answers on (admin instance setting; empty = single-origin). Same
  // mutable-ref style as hstsPolicy — loaded at boot, refreshed after a settings PUT — so the per-request
  // resolution below does no DB work and an admin change applies without a restart.
  let additionalOrigins = await instanceSettingsRepo.getAdditionalOrigins();
  /** The instance's origin set as of right now. Read through a function so every caller sees a rotation. */
  const platformOrigins = (): PlatformOriginSet => ({
    ...(canonicalOrigin ? { canonical: canonicalOrigin } : {}),
    additional: additionalOrigins,
  });
  // Custom HMAC sign/verify for the session cookie (NOT @fastify/cookie's `signed`, whose secret is
  // fixed at plugin-registration time) so a runtime rotation of `currentCookieSecret` applies live.
  const signSession = (token: string): string =>
    `${token}.${createHmac('sha256', currentCookieSecret).update(token).digest('base64url')}`;
  // NOTE: this is our own `<token>.<base64url-hmac>` format, distinct from @fastify/cookie's previous
  // `<token>.<base64-sig>` signing — so upgrading from an old COOKIE_SECRET-pinned deployment forces a
  // one-time re-login of existing sessions (acceptable: sessions are short-lived + this is a clean break).
  const unsignSession = (raw: string): string | undefined => {
    const dot = raw.lastIndexOf('.');
    if (dot <= 0) return undefined;
    const token = raw.slice(0, dot);
    const sig = Buffer.from(raw.slice(dot + 1));
    const expected = Buffer.from(createHmac('sha256', currentCookieSecret).update(token).digest('base64url'));
    return sig.length === expected.length && timingSafeEqual(sig, expected) ? token : undefined;
  };
  const revisionsRepo = new RevisionsRepository(db, { policy: () => instanceSettingsRepo.getRevisionPolicy() });
  const contentRepo = new ContentRepository(db, events, revisionsRepo);
  // Populate the editable global snippet/template library from the built-in constants on first boot
  // (idempotent — only fills an empty kind, so an admin's deletions aren't resurrected).
  await seedGlobalLibrary(db, contentRepo);
  // ONE-TIME: hand the legacy instance-wide hCaptcha to the projects that were actually using it.
  // Idempotent and self-clearing, so it costs one settings read per boot once it has run.
  await migrateInstanceHcaptchaToProjects(db, instanceSettingsRepo)
    .then((r) => {
      if (r.moved.length) app.log.info({ projects: r.moved }, 'migrated instance hCaptcha to per-project captcha config');
    })
    .catch((err: unknown) => app.log.error({ err }, 'instance hCaptcha migration failed; the legacy config is untouched'));
  const mediaStorage = opts.mediaRoot ? new MediaStorage(opts.mediaRoot) : undefined;
  const publishStore = opts.publishRoot ? new PublishStore(opts.publishRoot) : undefined;
  // The live-preview draft-site store: same on-disk layout as a published site (so the
  // proven path-safe serving logic is reused verbatim), but a separate root holding
  // ephemeral, rebuilt-on-change DRAFT builds served only to authenticated members.
  const previewSiteStore = opts.previewRoot ? new PublishStore(opts.previewRoot) : undefined;
  /** The signed DRAFT-preview base for a project, or null when this instance serves no draft previews.
   *  Handed out by the page endpoints + publish status as the reliable "where can I SEE this" answer.
   *  The `/preview-site/*` routes only exist when `previewRoot` is configured, so emitting the URL
   *  unconditionally would repeat the very bug it replaces — an address that 404s. Declared HERE, beside
   *  the store it depends on, so the guard can't drift away from the thing being guarded. */
  const draftPreviewBase = (projectId: string): string | null =>
    previewSiteStore ? `/preview-site/${projectId}/${signPreview(projectId, currentCookieSecret)}/` : null;
  /** A page's preview URL, or null when the row is not a renderable page. The route is the PARENT-CHAIN
   *  path (`pagePath`, what the publisher itself uses via allRoutes) — NOT the page's own `path` field,
   *  which is only the last segment: a child page would otherwise get a URL missing its parent's folder,
   *  i.e. exactly the kind of confidently-wrong address this whole change exists to stop emitting.
   *
   *  A `kind:"link"` row is a NAV ENTRY, not a page — it has no source and its `path` is empty, so it
   *  would resolve to the site ROOT. A real clone hit this: five `#anchor` nav placeholders each came
   *  back advertising the home page's URL, so following one renders the home page while claiming to be
   *  "About Us". Emitting nothing is the honest answer; there is no page to see.
   *
   *  A `draft` page is null for the same reason: the draft build no longer renders drafts, so the URL
   *  would be a confidently-wrong address that 404s. Drafts are previewed one page at a time instead,
   *  through `POST /projects/:id/preview` (the editor's Preview / Live Preview, and the agent's
   *  preview_page tool), which renders any page by id whatever its status. */
  const pagePreviewUrl = (base: string, page: Page, byId: ReadonlyMap<string, Page>): string | null =>
    page.kind === 'link' || page.status === 'draft' ? null : `${base}${pagePath(page, byId).replace(/^\//, '')}`;
  // Cached source-reference screenshots (captured at import) for compare_to_source.
  const sourceRefStore = opts.sourceRefRoot ? new SourceRefStore(opts.sourceRefRoot) : undefined;
  // `{{ website.json_data }}` for the PREVIEW surfaces. Publish fetches its own fresh copy and fails
  // loudly on a bad source; preview reads here, so rendering the data costs no network per keystroke
  // and a dead URL costs one timeout a minute instead of one per render. Warmed on settings save.
  const jsonDataCache = new JsonDataCache();
  // Live-preview draft-build state, keyed by project id: the content version currently built,
  // any in-flight build (so concurrent requests coalesce onto one), and the last failed
  // version+time (a short cooldown so a persistently-broken project can't spin a fresh build on
  // every request). Defined unconditionally + cleared on project delete so they can't leak.
  const previewBuiltVersion = new Map<string, string>();
  const previewBuilds = new Map<string, Promise<void>>();
  const previewBuildFail = new Map<string, { version: string; at: number; message?: string }>();
  // What the IN-FLIGHT draft build is doing right now, so the preview shell can say so instead of
  // showing an unexplained wait. Present only while a build is running (the entry is deleted when it
  // settles), which is also how the shell knows to stop asking.
  const previewProgress = new Map<string, BuildProgress>();
  // Pages the LAST draft build could not render (it served each an error document and carried on).
  // Reported with the preview URL so the shell can say so even when the author is looking at a page
  // that is perfectly fine — the whole point being that a broken page is now a local problem.
  const previewPageFailures = new Map<string, PageBuildFailure[]>();
  // Short-lived store of rendered preview docs, so they can be served (via a token
  // URL) under a `Content-Security-Policy: sandbox` for true WYSIWYG interactivity.
  // SPILLED to disk when a data dir is configured: a rendered document is ~1MB and the editor mints
  // one per preview, so holding them resident is what made this store the instance's largest
  // consumer. `_tokens` is its OWN subdirectory — previewRoot itself is the whole-site draft
  // PublishStore, and the two must not share a namespace.
  const previewStore = new PreviewStore(
    opts.previewRoot ? { spillDir: join(opts.previewRoot, '_tokens') } : {},
  );
  // The image variants a member's single-page preview just rendered: their encodes may use the build
  // encode gate's free room (see ensureThumb). Opened by the two routes that mint a preview document.
  const previewEncodeLane = new PreviewEncodeLane();
  // ---- BUILT-IN STATISTICS ----
  // Daily totals in their own SQLite file; counting happens in memory (see analytics/engine.ts). The country
  // database loads on the first counted visit, so an instance whose sites never count pays nothing for it.
  const statsDbUrl = opts.statsDbUrl ?? (opts.dataDir ? `file:${join(opts.dataDir, 'analytics.db')}` : ':memory:');
  // The store opens before the logger exists (`app` is created below), so its notes wait for it.
  const statsBootNotes: Array<{ message: string; err?: unknown }> = [];
  const statsEngine = await StatsEngine.open({
    store: await StatsStore.open(statsDbUrl, { log: (message, err) => statsBootNotes.push({ message, err }) }),
    // Derived from the encryption key when there is one, so it outlives the statistics file: every page deployed
    // to another host carries signatures made from it, and a secret that changed with a lost or restored
    // `analytics.db` would silently stop counting all of them. (Remote deploy targets need the key anyway.)
    ...(opts.encryptionKey ? { secret: createHmac('sha256', opts.encryptionKey).update('sitewright-statistics-route-secret').digest('hex') } : {}),
    geo:
      opts.statsGeo ??
      createGeoLookup(opts.geoipDb ?? bundledGeoDbPath(), (err) =>
        app.log.warn({ errMsg: err instanceof Error ? err.message : String(err) }, 'statistics: the country database could not be read — every visit counts as an unknown country'),
      ),
    log: (msg, err) => app.log.warn(err ? { errMsg: err instanceof Error ? err.message : String(err) } : {}, msg),
  });
  statsEngine.start();
  /**
   * What the collector needs to know about a site, cached for {@link STATS_CONFIG_TTL_MS}: a beacon arrives per
   * pageview, a settings read per pageview would be the most expensive thing about counting it. Switching
   * statistics off therefore takes up to that long to stop the counting.
   */
  const STATS_CONFIG_TTL_MS = 30_000;
  const STATS_CONFIG_MAX = 2_000;
  const statsConfigCache = new Map<string, { at: number; cfg: StatsSiteConfig | null }>();
  /**
   * Bumped by every invalidation. A lookup that started before one must not write its (now stale) answer back:
   * switching statistics off would otherwise keep counting until that entry expired.
   */
  let statsConfigEpoch = 0;
  const invalidateStatsConfig = (projectId?: string): void => {
    statsConfigEpoch++;
    if (projectId) statsConfigCache.delete(projectId);
    else statsConfigCache.clear();
  };
  async function statsSiteConfig(projectId: string): Promise<StatsSiteConfig | null> {
    const hit = statsConfigCache.get(projectId);
    if (hit && Date.now() - hit.at < STATS_CONFIG_TTL_MS) return hit.cfg;
    const epoch = statsConfigEpoch;
    let cfg: StatsSiteConfig | null = null;
    const project = projectId === GLOBAL_SCOPE_ID ? null : await projects.get(projectId).catch(() => null);
    if (project && !project.deletedAt) {
      const settings = (await contentRepo.get({ userId: 'system', projectId, role: 'owner' }, 'settings', 'settings').catch(() => null)) as Settings | null;
      const website = settings?.website;
      const platformHosts = new Set<string>();
      if (sitesDomain) platformHosts.add(`${project.slug}.${sitesDomain}`);
      for (const [host, route] of customDomainRoutes) if (route.projectId === projectId) platformHosts.add(bareHost(host));
      if (opts.publicUrl) platformHosts.add(bareHost(new URL(opts.publicUrl).hostname));
      const ownHosts = new Set(platformHosts);
      let restrictToOwnHosts = false;
      if (website?.siteUrl) {
        try {
          ownHosts.add(bareHost(new URL(website.siteUrl).hostname));
          restrictToOwnHosts = true;
        } catch {
          /* an unparseable site URL restricts nothing */
        }
      }
      cfg = { enabled: website?.statistics?.enabled === true, platformHosts, ownHosts, restrictToOwnHosts };
    }
    if (epoch !== statsConfigEpoch) return cfg;
    // Bounded, oldest first (Map order is insertion order, and a refreshed entry is re-inserted).
    statsConfigCache.delete(projectId);
    while (statsConfigCache.size >= STATS_CONFIG_MAX) statsConfigCache.delete(statsConfigCache.keys().next().value!);
    statsConfigCache.set(projectId, { at: Date.now(), cfg });
    return cfg;
  }
  // A settings save (the statistics switch, the site URL) takes effect at once rather than when the entry
  // expires; a domain claim/verify/release rebuilds the host map, so the whole cache goes with it (below).
  events.subscribeAll((projectId, change) => {
    if (change.kind === 'settings') invalidateStatsConfig(projectId);
  });
  /** Counts a page served to a bot (local hosting) — off the response path, and never failing it. */
  function countServedBotPage(projectId: string, route: string, ua: string, req: FastifyRequest): void {
    void statsSiteConfig(projectId)
      .then((cfg) => {
        if (cfg?.enabled) statsEngine.recordServedPage(projectId, route, ua, req.ip);
      })
      .catch((err: unknown) => app.log.warn({ errMsg: err instanceof Error ? err.message : String(err) }, 'statistics: could not count a served page'));
  }
  // Short-lived, single-use tickets that let an AGENT hand a LOCAL file to the media library — see
  // UploadTicketStore for why the bytes cannot travel through the MCP tool call itself.
  const uploadTickets = new UploadTicketStore();
  const buildRunner: BuildRunner = opts.buildRunner ?? new InProcessBuildRunner();
  // ★ Builds wait for a slot BEFORE loading their inputs, so a queued build holds nothing. A build WAITS
  // rather than being refused for being busy: a preview's caller is waiting for exactly this, and a
  // publish would only retry. A publish, deploy or site zip goes ahead of queued previews (see
  // SiteBuildSlots). The callers bound the queue themselves (one draft build per project, rate-limited
  // publishes), so its depth is a backstop: past 1024 waiting, a build is refused with a retryable 503.
  // The page-speed audit's build does not queue here at all (`unqueued`).
  const siteBuildGate = new SiteBuildSlots(Math.max(1, Math.floor(opts.siteBuildConcurrency ?? 4)));
  // Builds holding a memory booking right now, and builds waiting for one (see withSiteBuildMemory).
  let buildsHoldingMemory = 0;
  const buildMemoryWaiters = new Set<() => void>();
  /**
   * Run a whole-site build with its memory BOOKED in the instance ledger, waiting while there is no room.
   *
   * ★ A build's heap is real memory nothing else accounted for: MEASURED on a 1.5 GiB container, two
   * build threads held ~175 MB of heap each under ten agents' load, and once builds no longer waited on
   * the main thread everything ran at once and the container was OOM-killed. Booked here, the build's
   * cost is visible to every other memory gate (encodes, screenshots, audits, list reads), and a second
   * build waits for room instead of piling on. ONE build always runs without waiting — nothing else
   * would ever free the memory a waiting build needs — so a build is delayed, never refused.
   */
  const withSiteBuildMemory = async <T>(fn: () => Promise<T>): Promise<T> => {
    const bytes = siteBuildReserveBytes(memoryBudgetReady ? memoryBudget.limit : 0);
    let booking: Reservation | null = null;
    while (!booking) {
      if (!memoryBudgetReady || buildsHoldingMemory === 0) {
        booking = memoryBudget.forceReserve(bytes, 'site build');
      } else {
        booking = await memoryBudget.tryReserve(bytes, 'site build');
        // No room: wait for a build to finish (it may be the last one, which lets this one run at once) or
        // a second to pass (memory frees up elsewhere too), then look again.
        if (!booking) {
          await new Promise<void>((resolve) => {
            const timer = setTimeout(done, 1_000);
            timer.unref?.();
            function done(): void {
              clearTimeout(timer);
              buildMemoryWaiters.delete(done);
              resolve();
            }
            buildMemoryWaiters.add(done);
          });
        }
      }
    }
    // Counted in the same tick as the decision above, so two builds cannot both see "none running".
    buildsHoldingMemory += 1;
    try {
      return await fn();
    } finally {
      buildsHoldingMemory -= 1;
      booking.release();
      for (const wake of [...buildMemoryWaiters]) wake();
    }
  };
  const aiProvider = opts.aiProvider;
  const agentProvider = opts.agentProvider;
  const aiUsageRepo = new AiUsageRepository(db);
  const agentGrantsRepo = new AgentGrantsRepository(db);
  const apiKeysRepo = new ApiKeyRepository(db);
  const memberTokensRepo = new MemberTokenRepository(db);
  const oauthRepo = new OAuthRepository(db);
  const oauthClients = new OAuthClientRepository(db);
  // TOTP second factor: the shared secret is encrypted at rest under the operator's key (same key as
  // instance secrets) — so TOTP enrolment/verification is unavailable (503) when no key is configured.
  const mfaRepo = new MfaRepository(db, opts.encryptionKey);
  // Passkeys (WebAuthn). The Relying Party is the APPROVED origin a request arrived on — the canonical
  // public URL or one of the admin-approved additional hostnames — falling back to the canonical origin
  // for anything else, so an unrecognized (or spoofed) Host cannot choose the rpID a credential binds to.
  // A passkey binds to ONE rpID, so it does not transfer between hostnames; `user_passkeys.rp_id` records
  // which one, and the Security tab names it. An explicit SW_WEBAUTHN_* env override pins it instead.
  const passkeyRepo = new PasskeyRepository(db);
  const rpFor = (req: FastifyRequest): RpConfig => {
    // Forwarded-aware scheme + host. Behind a TLS-terminating proxy the connection to this process is
    // plain HTTP to an internal host, so req.protocol/req.headers.host describe the proxy→app hop and not
    // the browser's origin. Shape-checked, never trusted (see requestOriginOf).
    const arrived = requestOriginOf(req);
    const arrivedUrl = arrived ? new URL(arrived) : undefined;
    // An explicit SW_WEBAUTHN_* override PINS the relying party for every request and wins outright. It
    // still derives whatever it does NOT override from the forwarded values — setting only
    // SW_WEBAUTHN_RP_ID behind a proxy must not leave the ORIGIN pointing at the internal hop.
    if (opts.webauthnRpId || opts.webauthnOrigin) {
      return resolveRp(arrivedUrl?.host ?? req.headers.host, arrivedUrl?.protocol.slice(0, -1) ?? req.protocol, {
        rpID: opts.webauthnRpId,
        origin: opts.webauthnOrigin,
      });
    }
    // Otherwise the relying party is the origin this request ARRIVED on, when that is one the operator
    // approved — so a passkey registered on an approved hostname works on that hostname. An unrecognized
    // Host falls back to the canonical origin, which makes a spoofed one fail cleanly rather than mint a
    // credential under an attacker-chosen rpID. (A passkey still binds to ONE rpID, so one registered on
    // host A is not offered on host B; `user_passkeys.rp_id` is what lets the UI explain that.)
    const resolved = resolvePlatformOrigin(req, platformOrigins());
    if (resolved) {
      const url = new URL(resolved);
      return { rpID: url.hostname, origin: resolved };
    }
    // No approved origin and no Host to derive from: the pre-allowlist behaviour.
    return resolveRp(req.headers.host, req.protocol, {});
  };
  // OIDC single sign-on (the platform as a Relying Party). Provider config (incl. the encrypted
  // client secret) lives in instance settings; this repo holds the single-use login state + identities.
  const oidcRepo = new OidcRepository(db);
  // The public base used for BOTH the redirect_uri and the callback-URL reconstruction, so they
  // agree (openid-client matches the redirect_uri at token exchange). Prefer the configured public
  // URL; fall back to the request origin.
  // Prefer the origin the request arrived on when it is an approved one, so a user who started the login
  // on a second hostname is returned THERE. (Returning them to the canonical host would land the
  // host-only session cookie on an origin they were not using — i.e. a successful login that leaves the
  // browser they are looking at still signed out.) Each origin's redirect_uri must be registered at the
  // IdP. Unapproved/unknown Host → the canonical origin, as before.
  const oidcPublicBase = (req: FastifyRequest): string =>
    (resolvePlatformOrigin(req, platformOrigins()) ?? `${req.protocol}://${req.headers.host}`).replace(/\/$/, '');
  const oidcRedirectUri = (req: FastifyRequest, providerId: string): string =>
    `${oidcPublicBase(req)}/auth/oidc/${encodeURIComponent(providerId)}/callback`;
  const submissionsRepo = new SubmissionRepository(db);
  const bookingClaimsRepo = new BookingClaimsRepository(db);
  // ★ THE one booking service: its per-project queue is what keeps two visitors off the same time, so every
  // route and tool must share this instance rather than build another.
  const readBookingConfig = async (projectId: string): Promise<BookingConfig | null> => {
    const ctx: ProjectContext = { userId: 'system', projectId, role: 'owner' };
    const raw = await contentRepo.get(ctx, 'booking', BOOKING_ENTITY_ID).catch((err: unknown) => {
      if (err instanceof NotFoundError) return null;
      throw err;
    });
    if (raw === null) return null;
    const parsed = BookingConfigSchema.safeParse(raw);
    // A stored set-up that no longer parses books nothing, and says so: otherwise it reads as "no such offering".
    if (!parsed.success) app.log.warn({ projectId, issues: parsed.error.issues.length }, 'booking set-up does not parse; taking no bookings');
    return parsed.success ? parsed.data : null;
  };
  // The resources' outside calendars (iCalendar feeds), read through the SSRF-guarded fetch and cached.
  const bookingCalendarRepo = new BookingCalendarRepository(db);
  const fetchBookingFeed: FetchFeed =
    opts.bookingFeedFetch ??
    (async (url) => {
      const r = await pinnedFetchDetailed(url, {
        timeoutMs: 15_000,
        maxBytes: ICS_LIMITS.maxBytes,
        headers: { accept: 'text/calendar, text/plain;q=0.9, */*;q=0.1' },
      });
      if (r.ok) return { ok: true, text: new TextDecoder('utf-8').decode(r.bytes) };
      // In words the business can act on, and never which internal address a name resolved to.
      if (r.reason === 'status') {
        return { ok: false, error: r.status === 401 || r.status === 403 || r.status === 404 ? `the calendar answered ${r.status}: check the address (a secret address that was reset stops working)` : `the calendar answered ${r.status}` };
      }
      if (r.reason === 'oversize') return { ok: false, error: 'the calendar is larger than 5 MB' };
      if (r.reason === 'blocked') return { ok: false, error: 'this address is not allowed: it must be https:// and on the public internet' };
      if (r.reason === 'redirects') return { ok: false, error: 'the address redirects too often' };
      return { ok: false, error: 'the calendar could not be reached' };
    });
  // CalDAV: the same guarded client, with WebDAV's methods and every status answered (207, 401, 404…).
  const davFetch: DavTransport =
    opts.bookingDavFetch ??
    (async (url, init) => {
      const r = await pinnedFetchDetailed(url, { method: init.method, headers: init.headers, body: init.body, rawStatus: true, timeoutMs: 20_000, maxBytes: ICS_LIMITS.maxBytes });
      if (r.ok) return { ok: true, status: r.status, headers: r.headers ?? {}, text: new TextDecoder('utf-8').decode(r.bytes) };
      if (r.reason === 'oversize') return { ok: false, error: 'the calendar is larger than 5 MB' };
      if (r.reason === 'blocked') return { ok: false, error: 'this address is not allowed: it must be https:// and on the public internet' };
      if (r.reason === 'redirects') return { ok: false, error: 'the server redirected elsewhere (a password is never sent on to another server)' };
      return { ok: false, error: 'the calendar server could not be reached' };
    });
  const bookingCalendarReader = new CalendarReader({
    calendars: bookingCalendarRepo,
    fetchFeed: fetchBookingFeed,
    readCalDav: (source, from, to) => readCalendar(davFetch, source.url, source, from, to),
    // Google: through the platform's service account (declared with the search engines, below).
    readGoogle: async (calendarId, o) => {
      const key = await platformGoogleKey();
      return key ? readGoogleCalendar(key, webmasterIo, calendarId, o) : { ok: false, error: 'the platform has no Google account: ask its administrator' };
    },
    decrypt: (url) => {
      if (!opts.encryptionKey) throw new Error('no encryption key');
      return decryptSecret(url, opts.encryptionKey);
    },
    log: { warn: (o, m) => app.log.warn(o, m) },
  });
  // A claim's change, told to the calendars that take the bookings. Bound once the calendar writer exists (below).
  let onClaimChange: (projectId: string, claim: { id: string; resourceId: string }) => void = () => undefined;
  const bookingService = new BookingService({
    claims: bookingClaimsRepo,
    readConfig: readBookingConfig,
    external: bookingCalendarReader,
    onChange: (projectId, claim) => onClaimChange(projectId, claim),
  });
  const releasesRepo = new ReleaseRepository(db);
  // Optional SSRF guard for per-project SMTP hosts (multi-tenant SaaS): when set,
  // only these exact hosts may be saved as a project's SMTP. Default: any host
  // (the owner/admin is trusted, single-tenant). Checked when SMTP config is saved, and again by the
  // project mailer at send time, so a config saved before the list existed cannot keep sending.
  function smtpHostAllowed(host: string): boolean {
    const allow = opts.smtpAllowedHosts;
    if (!allow || allow.length === 0) return true;
    return allow.includes(host.trim().toLowerCase().replace(/\.$/, ''));
  }
  function assertSmtpHostAllowed(host: string): void {
    if (!smtpHostAllowed(host)) throw new ForbiddenError('SMTP host is not in the allowed list');
  }
  const mailer = opts.mailer ?? new GlobalSmtpMailer(instanceSettingsRepo);
  const projectMailer =
    opts.projectMailer ?? new ProjectSmtpMailer(db, instanceSettingsRepo, opts.encryptionKey, undefined, smtpHostAllowed);
  /** Whether the project has its OWN SMTP that may send: configured, and its host still allowed. Mails
   *  the platform sends for the project use it when true, global SMTP otherwise (`platformMailMode`). */
  const projectSmtpUsable = async (projectId: string): Promise<boolean> => {
    const smtp = await loadProjectSmtp(db, projectId);
    return smtp !== null && smtpHostAllowed(smtp.host);
  };
  /** Every mail the platform writes on a project's behalf (shop orders, payments, bookings) goes through
   *  this: the project's own SMTP when it has one, so the customer sees the business, not the platform. */
  const sendForProject = makeProjectMailSender({
    globalMailer: mailer,
    projectMailer,
    formModes: () => instanceSettingsRepo.getFormModes(),
    projectSmtpUsable,
  });
  const captchaVerifier = opts.captcha ?? new HttpCaptchaVerifier();
  const stockService = opts.stockService ?? new StockService(defaultStockProviders(), instanceSettingsRepo);
  // The SSRF-safe outbound for `media/import-url` (see that route). Injectable for tests only.
  const importUrlFetch = opts.importUrlFetch ?? pinnedFetchDetailed;
  // The SSRF-safe outbound for payment-provider calls: pinned to a public address, never redirected.
  const paymentFetch: FetchLike = opts.paymentFetch ?? providerFetch;
  const aiQuota = opts.aiQuota ?? {};
  // Isolated template renderer (child-process worker pool). Injected in tests; in
  // production server.ts constructs one. Absent → the render route returns 503.
  const renderPool = opts.renderPool;
  // Subdomain routing for locally-hosted sites: `<slug>.<sitesDomain>` → serve that local site at
  // the root. `siteSubdomainSlug` extracts the slug from a Host header (a single valid DNS/slug
  // label, not the apex and not `www`); used by `rewriteUrl` below (to route the request into the
  // existing `/sites/:slug/*` handler) and by that handler (to emit root-relative redirects/cookies).
  const sitesDomain = opts.sitesDomain?.replace(/^\.+|\.+$/g, '').toLowerCase() || undefined;
  // Custom domains (`www.clientbrand.com` → a project's locally-hosted site).
  const projectDomainsRepo = new ProjectDomainRepository(db);
  /**
   * host → project, for VERIFIED domains of live projects.
   *
   * ★ An in-process Map and not a query, because the only place that can consult it — Fastify's
   * `rewriteUrl` — is SYNCHRONOUS (it receives the raw IncomingMessage before routing, so there is no
   * await and no request context). Rebuilt wholesale on every claim/verify/release and on project
   * rename/soft-delete/restore/reap; a wholesale rebuild rather than a patch so a missed edge leaves the
   * map merely stale rather than wrong. Single-process, like every other cache here.
   */
  let customDomainRoutes = new Map<string, { projectId: string; slug: string }>();
  /** slug → the project's PRIMARY verified host, for the canonical address the site advertises. */
  let primaryCustomHostBySlug = new Map<string, string>();
  /** Slugs with at least one verified custom domain, primary or not. */
  let verifiedCustomSlugs = new Set<string>();
  async function refreshCustomDomainRoutes(): Promise<void> {
    const rows = await projectDomainsRepo.listVerifiedRoutes();
    customDomainRoutes = new Map(rows.map((r) => [r.host, { projectId: r.projectId, slug: r.slug }]));
    primaryCustomHostBySlug = new Map(rows.filter((r) => r.isPrimary).map((r) => [r.slug, r.host]));
    verifiedCustomSlugs = new Set(rows.map((r) => r.slug));
    // The statistics' per-site host sets are derived from this map (and from slugs, which a rename moves).
    invalidateStatsConfig();
  }
  await refreshCustomDomainRoutes();
  /** Hosts the INSTANCE answers on — what a project may never claim. Read live (settings can change). */
  const platformHostsNow = (): string[] =>
    allPlatformOrigins(platformOrigins()).map((o) => new URL(o).hostname);
  const siteSubdomainSlug = (host: string | undefined): string | null => {
    if (!sitesDomain || !host) return null;
    const h = (host.split(':')[0] ?? '').toLowerCase(); // strip any :port
    if (!h.endsWith(`.${sitesDomain}`)) return null;
    const label = h.slice(0, h.length - sitesDomain.length - 1);
    // one valid DNS/slug label (≤63 per DNS), not the reserved `www`.
    if (label.length > 63 || !/^[a-z0-9-]+$/.test(label) || label === 'www') return null;
    return label;
  };
  /**
   * The project slug a Host serves, by EITHER route into the site namespace: a verified custom domain,
   * or `<slug>.<sitesDomain>`. Null when the Host belongs to the platform itself.
   *
   * ★ Both arms answer the same question — "is this request addressed to a client's SITE rather than to
   * the app?" — and every decision downstream (the URL rewrite, whether the site's own JS may execute,
   * whether to 301 the path form) depends on that one answer. Keeping them in one function is what stops
   * the two kinds of site host from drifting apart in behaviour.
   */
  const siteHostSlug = (host: string | undefined): string | null => {
    if (!host) return null;
    const bare = (host.split(':')[0] ?? '').toLowerCase();
    const custom = customDomainRoutes.get(bare);
    if (custom) return custom.slug;
    return siteSubdomainSlug(host);
  };
  /** The canonical "View live" URL for a locally-hosted site. When a sites domain is configured the site
   *  RUNS on its isolated `<slug>.<sitesDomain>` subdomain (author JS included) and the `/sites/<slug>/`
   *  path form only 301-redirects there — so the advertised link is the subdomain itself. Scheme + any
   *  non-standard port come from `SW_PUBLIC_URL` (the app's public origin); with no public URL set we emit
   *  a protocol-relative link (inherits the editor's scheme). No sites domain → the path form fallback. */
  const servedSiteUrl = (slug: string): string => {
    // A VERIFIED primary custom domain wins: it is the address the client actually gave out, and the
    // other verified hosts 301 to it. Unverified claims are not here — they serve nothing, so
    // advertising one would name an address that 404s (the exact false-completion `hostingState` exists
    // to avoid).
    const custom = primaryCustomHostBySlug.get(slug);
    const host = custom ?? (sitesDomain ? `${slug}.${sitesDomain}` : null);
    if (!host) return `/sites/${slug}/`;
    if (opts.publicUrl) {
      const u = new URL(opts.publicUrl);
      // A non-standard port belongs to the platform origin, not to a client's own domain.
      const port = custom ? '' : u.port ? `:${u.port}` : '';
      return `${u.protocol}//${host}${port}/`;
    }
    return `//${host}/`;
  };

  const app = Fastify({
    // A request to a SITE host — a verified custom domain or `<slug>.<sitesDomain>` — is rewritten
    // (BEFORE routing) into the existing path-based site route, so all three ways of reaching a site
    // share one serving code path. The Host header is untouched, so the handler can still tell which
    // way it arrived (see `isolatedSiteHost`).
    rewriteUrl(req) {
      const slug = siteHostSlug(req.headers.host);
      if (!slug) return req.url ?? '/';
      const url = req.url && req.url !== '/' ? req.url : '/';
      // The PUBLIC form-submission API (`POST /f/<projectId>/<formId>` + its OPTIONS preflight) must
      // reach the platform route even on a site host: a published page posts to the root-relative
      // `/f/<id>/<form>`, which on a site host (custom domain included) resolves to THIS origin. Don't rewrite it into
      // the site namespace (it isn't a site asset → would 404). Gated to POST/OPTIONS (the only verbs
      // the endpoint serves) + the exact 2-segment shape (optional trailing slash) so a real site page
      // path under `/f/…` is unaffected. A GET `/f/<a>/<b>` still rewrites to the site namespace — if the
      // form endpoint ever gains a GET handler, add GET here too. (Externally deployed copies instead
      // post to the absolute `publicBaseUrl` endpoint — cross-origin + the endpoint's `*` CORS.)
      if (
        (req.method === 'POST' || req.method === 'OPTIONS') &&
        /^\/f\/[^/]+\/[^/]+\/?$/.test(url.split('?')[0] ?? url)
      ) {
        return url;
      }
      // The public booking routes, for the same reason: a page on a site host books against its own origin.
      // Only the exact shapes each VERB has a route for, so a real site page under `/b/…` (a blog at
      // `/b/2024/post`) is still served by the site: a GET of a two-segment path never matches.
      const path = url.split('?')[0] ?? url;
      const bookingPath =
        req.method === 'GET'
          ? /^\/b\/[^/]+\/(?:_booking\/[^/]+|[^/]+\/(?:availability|challenge))$/
          : req.method === 'POST' || req.method === 'OPTIONS'
            ? /^\/b\/[^/]+\/(?:_booking\/[^/]+\/(?:cancel|pay)|[^/_][^/]*)$/
            : null;
      if (bookingPath?.test(path)) return url;
      // CHECKOUT, for the same reason: the cart starts a checkout and solves its challenge, and the order-status
      // page reads its order, against the page's own origin. The shapes those runtimes call, per verb; a GET of any
      // other shape (the channel address itself, a trailing slash) is still the site's page.
      const payPath =
        req.method === 'GET'
          ? /^\/pay\/[^/]+\/(?:txn\/[^/]+|[^/]+\/challenge)$/
          : req.method === 'POST'
            ? /^\/pay\/[^/]+\/[^/]+$/
            : req.method === 'OPTIONS'
              ? /^\/pay\/[^/]+\/(?:txn\/[^/]+|[^/]+(?:\/challenge)?)$/
              : null;
      if (payPath?.test(path)) return url;
      // The statistics collector, for the same reason: a locally hosted page built without a public URL
      // beacons to the root-relative `/a/<projectId>`, which on a site host is this origin.
      if ((req.method === 'POST' || req.method === 'OPTIONS') && /^\/a\/[^/]+$/.test(url.split('?')[0] ?? url)) {
        return url;
      }
      // A social feed's public JSON and its media, for the same reason: a page refreshes its posts from the
      // root-relative `/feeds/<feed id>.json` when the site was built without a public URL.
      if ((req.method === 'GET' || req.method === 'HEAD') && /^\/feeds\/[A-Za-z0-9]{24}(?:\.json|\/media\/[^/]+)$/.test(url.split('?')[0] ?? url)) {
        return url;
      }
      return `/sites/${slug}${url}`;
    },
    // Redact deploy credentials defensively (Fastify omits bodies by default, but
    // guard against any future body logging).
    logger: opts.logger
      ? {
          level: opts.logLevel ?? 'info',
          // A path can be a credential (the bookings feed's token): the logged URL is masked (log-redact.ts).
          serializers: { req: logRequest },
          redact: [
            // Bearer tokens (incl. the short-lived agent token used for in-process /mcp injects) — never
            // log them, even if a future plugin serializes request headers.
            'req.headers.authorization',
            // Covers the auth login/register password AND the project-SMTP PUT
            // (SmtpInput.password is top-level) AND deploy-target create.
            'req.body.password',
            // Self-service account changes (PUT /account/email, /account/password).
            'req.body.currentPassword',
            'req.body.newPassword',
            // MFA: the TOTP/recovery code and the single-use login ticket.
            'req.body.code',
            'req.body.ticket',
            // Deploy-target SFTP key auth: never log the private key or its passphrase.
            'req.body.privateKey',
            'req.body.passphrase',
            'req.body.hostFingerprint',
            // Instance-settings PUT carries plaintext secrets in nested fields.
            'req.body.smtp.password',
            // The per-PROJECT captcha PUT carries its provider secret as a bare `secret` field.
            // (The instance-wide hCaptcha settings this replaced are gone.)
            'req.body.secret',
            'req.body.stock.unsplash',
            'req.body.stock.pexels',
            // Pixabay's key is a QUERY param upstream, but it still arrives here in the body.
            'req.body.stock.pixabay',
            // AI keys (plaintext on input before encryption): the platform key on /admin/settings and
            // the per-project BYO key on /projects/:id/ai-config.
            'req.body.ai.apiKey',
            'req.body.apiKey',
            // Search engine accounts (System Settings): the Google key file and the Bing API key.
            'req.body.google.keyFile',
            'req.body.bing.apiKey',
            // Not a secret, but the base64 logo upload would otherwise bloat the log line.
            'req.body.platformLogo.data',
          ],
        }
      : false,
    // Behind a reverse proxy, trust X-Forwarded-For so req.ip (the rate-limit key)
    // is the real client IP instead of the proxy's (which would collapse all
    // clients to one bucket).
    trustProxy: opts.trustProxy ?? false,
    // Slow-loris mitigation: abort a connection that hasn't delivered a full request within this window.
    // Request-side only — long-running RESPONSES (streaming/SSE) are unaffected. See REQUEST_TIMEOUT_MS.
    requestTimeout: REQUEST_TIMEOUT_MS,
  });

  // The connections that stay open on purpose (the live change stream, an assistant turn) end themselves when
  // shutdown begins; otherwise each one held a restart open until the 10-second failsafe. See shutdown-notice.ts.
  const shutdown = createShutdownNotice(app);

  // Publish the logger to the module-scope gates (admitMemory and friends), which run outside this
  // closure and until now could not report a refusal anywhere.
  appLogger = app.log;

  // ONE-TIME: repair media stored before the pipeline honoured EXIF orientation — a phone photo taken
  // in portrait had its raw (sideways) dimensions recorded and every thumbnail encoded on its side.
  // Detached: it is one header read per image across the whole library, and nothing about serving the
  // instance waits on it. Marked complete either way, so a library with nothing to fix costs one
  // query, once, forever.
  if (mediaStorage) {
    const storageForRepair = mediaStorage;
    void (async () => {
      if (await instanceSettingsRepo.isMediaOrientationRepaired()) return;
      const report = await repairMediaOrientation(db, storageForRepair, {
        log: (message) => app.log.info({ migration: 'media-orientation' }, message),
      });
      await instanceSettingsRepo.markMediaOrientationRepaired(Date.now());
      app.log.info({ ...report }, 'media EXIF-orientation repair complete');
    })().catch((err: unknown) =>
      // Left unmarked on failure, so the next boot retries. Every write it makes is independent, so a
      // partial pass simply leaves less to do.
      app.log.error({ err }, 'media EXIF-orientation repair failed; it will be retried on next boot'),
    );
  }

  // Introspection seam for the COMMITTED route contract (`contract/http-routes.json`). Fastify's only
  // post-`ready()` introspection is `printRoutes`, and that pretty-printer is LOSSY: it collapses every
  // wildcard route — including `/sites/:slug/*` and `/preview-site/:projectId/:sig/*`, two of the routes
  // published output depends on — into a single unprefixed `*`. A contract artifact generated from a
  // source that silently drops routes is worse than none, so the hook reports them exactly. Unset in
  // production; adding it here (before any route registers) is the only point `onRoute` can be attached.
  if (opts.onRoute) app.addHook('onRoute', opts.onRoute);

  // Plugins that integrate per-route (rate-limit hooks `onRoute`) must finish
  // loading BEFORE routes are registered, so these are awaited up front.
  // No `secret` here: the session cookie is signed/verified by our own HMAC (signSession/unsignSession)
  // so a runtime secret rotation applies live. The plugin is still needed for cookie PARSING + setCookie.
  await app.register(cookie, {});
  if (mediaStorage) {
    await app.register(multipart, { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 0 } });
  }
  // Parse `application/json` ourselves so an EMPTY body is tolerated. Fastify's built-in parser rejects
  // an empty body under `Content-Type: application/json` with FST_ERR_CTP_EMPTY_JSON_BODY (statusCode
  // 400) — and our error handler, which only allow-lists 429/413, would surface that as an opaque 500.
  // A bodyless request that carries a default `application/json` header is common (many HTTP clients set
  // it on every DELETE/POST), so an empty body parses to `undefined` and the route proceeds (a DELETE
  // ignores the body; a route that needs one fails its own schema validation with a clean 400). Non-empty
  // bodies use `secure-json-parse` — the same prototype-pollution-safe parser Fastify uses by default —
  // so this is drop-in for every JSON write path, only changing the empty-body case.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_req, body, done) => {
    const text = typeof body === 'string' ? body : '';
    if (text.trim() === '') {
      done(null, undefined);
      return;
    }
    try {
      done(null, secureJsonParse(text));
    } catch (err) {
      // Surface as a client error so the handler returns 400, not 500 (matches Fastify's own JSON
      // parser). Build a NEW error carrying the status rather than mutating the library's (the handler
      // sends a generic message, so the original detail isn't exposed — keep it as `cause` for logs).
      const badBody = Object.assign(new Error('invalid json body'), { statusCode: 400, cause: err });
      done(badBody, undefined);
    }
  });

  // Parse `application/x-www-form-urlencoded` (the OAuth token endpoint + the
  // consent form post). Our forms carry no repeated keys, so a flat object is fine.
  app.addContentTypeParser('application/x-www-form-urlencoded', { parseAs: 'string' }, (_req, body, done) => {
    try {
      done(null, Object.fromEntries(new URLSearchParams(body as string)));
    } catch (err) {
      done(err as Error);
    }
  });

  // Baseline security headers (the API also serves the SPA in single-container mode).
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-content-type-options', 'nosniff');
    // SEARCH ENGINES: the platform itself is never indexed. That is everything it answers outside `/sites/`:
    // the editor, its API, previews and share links (a client may post one somewhere public), media, the
    // sign-in and error pages. A served SITE decides for itself in its own handler (`sitesDomainNoindex`),
    // and `/sites/` is where `rewriteUrl` sends every site host, custom domains included. The platform's
    // robots.txt says the same (platform-robots.ts). A route that set its own, stricter value keeps it (the
    // bookings feed sends `noindex, nofollow`); `reply.header` would replace it.
    if (!reply.hasHeader('x-robots-tag') && !(req.url ?? '').startsWith('/sites/')) reply.header('x-robots-tag', 'noindex');
    // Is this response a locally-hosted CLIENT site rather than the app itself? The referrer policy, the HSTS
    // opt-in and the framing allowlist all need the distinction, so it is computed once.
    const servedSite = siteSubdomainSlug(req.headers.host) !== null || (req.url ?? '').startsWith('/sites/');
    // Default to `same-origin`, but let a route opt into a stricter policy (the signed preview doc
    // sets `no-referrer` so its bearer URL can't leak via the Referer header). A served client site gets the
    // browsers' own default instead: an embed there must see which site it runs on (YouTube refuses to play
    // without a Referer, "Error 153"), and only the origin is ever sent to another host.
    if (!reply.hasHeader('referrer-policy')) {
      reply.header('referrer-policy', servedSite ? 'strict-origin-when-cross-origin' : 'same-origin');
    }
    // HSTS is admin OPT-IN (OFF by default — the `hsts` instance setting). It's sticky and dangerous, so
    // the operator turns it on only when the origin is reliably on TLS. A served client site
    // (`<slug>.<sitesDomain>` or `/sites/…`) is EXCLUDED unless `applyToServedSites`, because those hosts
    // have independent (often plain-HTTP / non-app-cert) TLS and pinning them to HTTPS would hard-break them.
    if (hstsPolicy.enabled && !reply.hasHeader('strict-transport-security')) {
      if (!servedSite || hstsPolicy.applyToServedSites) {
        let value = `max-age=${hstsPolicy.maxAgeSeconds}`;
        if (hstsPolicy.includeSubDomains) value += '; includeSubDomains';
        if (hstsPolicy.preload) value += '; preload';
        reply.header('strict-transport-security', value);
      }
    }
    // A route may set its OWN Content-Security-Policy (the sandboxed preview-doc,
    // which needs `sandbox allow-scripts` + to be framable by the editor). When it
    // does, don't override its CSP — and skip the default DENY framing too, since
    // that route opts into its own framing policy.
    if (!reply.hasHeader('content-security-policy')) {
      // Framing: denied unless an admin has allowlisted origins (the `embedding` instance setting),
      // and then ONLY for the app origin — a locally-hosted client site keeps the strict default, so
      // opting the admin panel into an iframe never makes every tenant's site framable too.
      const allowFraming = frameAncestors !== null && !servedSite;
      // X-Frame-Options cannot express an allowlist (ALLOW-FROM is dead in every browser), so when
      // framing is permitted it is OMITTED rather than set to a value that would contradict the CSP.
      // `frame-ancestors` is the real guard; see EmbeddingSchema.
      if (!allowFraming) reply.header('x-frame-options', 'DENY');
      // `img-src … https:` lets the editor's stock picker preview provider-CDN
      // thumbnails (Unsplash/Pexels/Openverse sources). Their terms require
      // hotlinking previews (no proxy/cache); imported images are still downloaded
      // + self-hosted under 'self'. Published exports reference 'self' images only.
      //
      // ★ `blob:` is what lets the Image Editor open a file the author DROPPED IN. A dropped file has
      // no URL, so it is shown via `URL.createObjectURL` — and without this the browser refuses to
      // load it, the editor reports "That image could not be read", and drag-and-drop import is dead.
      // It grants nothing new: a blob URL can only address bytes this same page just created, which
      // is strictly narrower than the `data:` already permitted here. Found by driving a real
      // browser — jsdom enforces no CSP, so every unit test passed against a broken feature.
      reply.header(
        'content-security-policy',
        "default-src 'self'; img-src 'self' data: blob: https:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'self'; " +
          `frame-ancestors ${allowFraming ? frameAncestors : "'none'"}`,
      );
    }
  });

  // Gzip served-site TEXT responses (local-hosting `/sites/…` + the `<slug>.<sitesDomain>` subdomain) so
  // deployed-on-platform pages transfer like a real compressing host — the biggest byte win for HTML/CSS/
  // JS. SCOPED strictly on the rewritten `/sites/` URL prefix: `rewriteUrl` (above) rewrites EVERY genuine
  // served-site subdomain request to `/sites/<slug>/…` before routing, and deliberately does NOT rewrite
  // the public `POST /f/…` form endpoint — so a URL-prefix check (not a Host check) compresses exactly the
  // served-site responses and never an app-origin API/JSON body. The SSE `/events` stream is additionally
  // immune (it `reply.hijack()`s, bypassing all onSend hooks). Binary assets (images/fonts, already
  // compressed) and streamed / already-encoded / tiny / pathologically-large bodies are skipped.
  const gzip = promisify(gzipCb);
  const GZIP_MIN_BYTES = 1024; // a gzip header/trailer isn't worth it below this
  const GZIP_MAX_BYTES = 4 * 1024 * 1024; // don't burn CPU per-request gzipping a huge (rare) asset
  const SITE_COMPRESSIBLE = new Set([
    'text/html',
    'text/css',
    'text/javascript',
    'application/javascript',
    'application/json',
    'image/svg+xml',
    'application/xml',
    'text/plain',
  ]);
  app.addHook('onSend', async (req, reply, payload) => {
    if (!(req.url ?? '').startsWith('/sites/') || reply.hasHeader('content-encoding')) return payload;
    // Only compress a materialized string/Buffer body — never a stream or null.
    if (typeof payload !== 'string' && !Buffer.isBuffer(payload)) return payload;
    const ct = String(reply.getHeader('content-type') ?? '').split(';')[0]!.trim().toLowerCase();
    if (!SITE_COMPRESSIBLE.has(ct)) return payload;
    const accept = req.headers['accept-encoding'];
    const acceptStr = Array.isArray(accept) ? accept.join(',') : (accept ?? '');
    if (!/\bgzip\b/.test(acceptStr)) return payload;
    const raw = Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8');
    if (raw.length < GZIP_MIN_BYTES || raw.length > GZIP_MAX_BYTES) return payload;
    const gz = await gzip(raw);
    reply.header('content-encoding', 'gzip');
    reply.header('content-length', gz.length);
    // Append to any existing Vary (asset responses already set `Vary: Host`) — don't clobber it.
    const varyList = new Set(
      String(reply.getHeader('vary') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    );
    varyList.add('Accept-Encoding');
    reply.header('vary', [...varyList].join(', '));
    return gz;
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof UnauthorizedError) return reply.code(401).send({ error: err.message });
    if (err instanceof ForbiddenError) return reply.code(403).send({ error: err.message });
    if (err instanceof NotFoundError) return reply.code(404).send({ error: err.message });
    // A LOST-UPDATE refusal carries a machine-readable shape so a client can react rather than just
    // surface prose: the editor re-reads and offers reload/keep-mine, and an MCP agent can re-apply on
    // top and retry. Must precede the generic ConflictError branch (it is a subclass).
    if (err instanceof VersionConflictError) {
      return reply.code(409).send({
        error: err.message,
        code: 'version_conflict',
        kind: err.kind,
        entityId: err.entityId,
        expected: err.expected,
        actual: err.actual,
      });
    }
    if (err instanceof ConflictError) return reply.code(409).send({ error: err.message });
    if (err instanceof ProjectCapError) return reply.code(429).send({ error: err.message });
    // Recoverable MFA-management errors (wrong enrolment code, no setup in progress) → 400.
    if (err instanceof MfaError) return reply.code(400).send({ error: err.message });
    // TOTP needs the at-rest encryption key (to store/read the secret); without it, unavailable.
    if (err instanceof EncryptionUnavailableError) return reply.code(503).send({ error: err.message });
    // Unsafe template source caught at SAVE time (validate-on-save) → 400 with the position.
    if (err instanceof TemplateError) {
      return reply.code(400).send({ error: err.message, line: err.line, column: err.column });
    }
    if (err instanceof z.ZodError) {
      return reply.code(400).send({ error: 'invalid request', details: err.flatten() });
    }
    // Tree-depth / range guards reject oversized input.
    if (err instanceof RangeError) return reply.code(400).send({ error: 'input too large' });
    // Upstream AI provider failures are transient/external, not server faults:
    // surface 5xx/429 as 503 (overloaded/retryable) and other 4xx as 502 (bad
    // gateway) — never the raw upstream body (could carry provider detail).
    if (err instanceof AiProviderError) {
      const code = err.upstreamStatus >= 500 || err.upstreamStatus === 429 ? 503 : 502;
      app.log.error(err);
      return reply.code(code).send({ error: 'AI provider unavailable — please try again' });
    }
    // Known library errors that carry their own status: rate-limit (429) and
    // body-too-large (413). Allowlisted (not the whole 4xx range) so a future
    // plugin's error message can't leak through.
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) return reply.code(429).send({ error: 'rate limit exceeded — slow down' });
    // A 503 here is BACKPRESSURE, not a fault: the memory ledger or a concurrency queue shed this
    // request. Without this branch it fell past the 4xx passthrough into the opaque 500 below, so a
    // shed caller was told "the server is broken" instead of "come back in a moment" — and an agent
    // that reads a 500 as fatal abandons work. Fixed message, like 429/413, so a plugin's own error
    // text can never leak through.
    if (status === 503) {
      // Carry the interval. Without it the only headers on this response were `x-ratelimit-*`, which
      // describe a DIFFERENT limiter that was not the one refusing — so a client was told to retry,
      // given no delay, and pointed at the wrong subsystem. `retryable:false` means the condition has
      // been unbroken long enough that a tight retry loop is pointless; say so rather than repeat
      // "transient" until the caller gives up or spins forever.
      const after = (err as { retryAfterSeconds?: number }).retryAfterSeconds;
      if (typeof after === 'number' && after > 0) reply.header('retry-after', String(Math.ceil(after)));
      const transient = (err as { retryable?: boolean }).retryable !== false;
      // WHICH resource is full, machine-readably, when the source says: `busy` = every headless-render
      // slot is held by other audits/screenshots, `memory` = the memory ledger. Both are the same
      // `capacity` 503, and only the sentence below told them apart — so a client had to parse prose to
      // avoid telling an author "not enough memory" while the renderer was merely busy. Absent for any
      // other shed (a concurrency gate), which a client must not guess at.
      const reason =
        err instanceof RenderQueueBusyError ? 'busy' : (err as { capacityReason?: unknown }).capacityReason === 'memory' ? 'memory' : undefined;
      // A machine-readable discriminator, because 503 alone is ambiguous: the SAME status is returned
      // when a feature is genuinely unavailable (no headless browser for an audit), which is not
      // transient and must not be presented to the author as "busy, try again".
      return reply.code(503).send({
        code: 'capacity',
        transient,
        ...(reason ? { reason } : {}),
        // The render queue's message is OUR fixed text (no plugin detail in it) and says which
        // resource is full — every slot held by other audits/screenshots — so it is passed through.
        error:
          err instanceof RenderQueueBusyError
            ? err.message
            : transient
              ? 'temporarily out of capacity — this is transient, retry shortly'
              : 'out of capacity — this instance has been refusing for a while; retrying immediately will not help',
      });
    }
    if (status === 413) return reply.code(413).send({ error: 'request body too large' });
    // A library/parse error that carries a 4xx status is a CLIENT fault (e.g. a malformed JSON body →
    // FST_ERR_CTP_INVALID_JSON, 400) — report it as such with a generic message rather than mislabeling
    // it a 500 server fault. Only Fastify/plugins set `statusCode` for client errors; a genuine server
    // fault (DB, render, etc.) has none and still falls through to the opaque 500 below.
    if (status !== undefined && status >= 400 && status < 500) return reply.code(status).send({ error: 'invalid request' });
    app.log.error(err);
    return reply.code(500).send({ error: 'internal error' });
  });

  function sessionToken(req: FastifyRequest): string | undefined {
    // eslint-disable-next-line security/detect-object-injection -- sessionCookie is a constant cookie name
    const raw = req.cookies[sessionCookie];
    if (!raw) return undefined;
    // Only accept a correctly-signed cookie (our own HMAC, against the CURRENT secret — so a rotated
    // secret rejects cookies signed with the old one).
    return unsignSession(raw);
  }

  /** Extracts a `Authorization: Bearer swk_…` project API token, if present. */
  function bearerToken(req: FastifyRequest): string | undefined {
    const header = req.headers.authorization;
    if (!header) return undefined;
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    return match ? match[1] : undefined;
  }

  /**
   * Tokens PROVEN to resolve to a live API key, so the limiter can tell an agent from an attacker.
   *
   * The rate-limit hook runs BEFORE authentication, so it cannot resolve a key itself — that would put a
   * DB lookup on every unauthenticated request, which is an amplifier, not a defence. So the auth path
   * records each success here and the limiter merely reads it. Consequences, both wanted:
   *   - An UNAUTHENTICATED request never reaches the raised lane, no matter what `Authorization` header
   *     it invents. Gating on the mere PRESENCE of a bearer (the first cut of this) handed the higher
   *     ceiling to anyone who typed the word "Bearer" — including on `/auth/login`, which has no
   *     route-level cap of its own and so rides the global bucket.
   *   - A real agent's FIRST call is measured at the ordinary cap and every one after it at the raised
   *     one, since each success re-marks the token.
   * Keyed by SHA-256, never the raw token (the DB stores hashes too), with a TTL and a size bound so a
   * flood of distinct valid keys can't grow it without limit.
   */
  const VERIFIED_KEY_TTL_MS = 5 * 60_000;
  const VERIFIED_KEY_MAX = 5_000;
  const verifiedApiKeys = new Map<string, number>();
  function markApiKeyVerified(token: string): void {
    const hash = hashApiToken(token);
    verifiedApiKeys.delete(hash); // re-insert so Map iteration order is LRU-ish for the eviction below
    verifiedApiKeys.set(hash, Date.now() + VERIFIED_KEY_TTL_MS);
    if (verifiedApiKeys.size > VERIFIED_KEY_MAX) {
      const oldest = verifiedApiKeys.keys().next();
      if (!oldest.done) verifiedApiKeys.delete(oldest.value);
    }
  }
  /** Whether THIS request carries a bearer that recently authenticated. Cheap: one hash + one Map get. */
  function isVerifiedApiKey(req: FastifyRequest): boolean {
    const token = bearerToken(req);
    // eslint-disable-next-line security/detect-possible-timing-attacks -- an is-it-absent check, not a credential comparison. Nothing here grants access: it picks a rate-limit ceiling from a set of ALREADY-verified hashes. Authentication happens later, in apiKeysRepo.resolve.
    if (token === undefined) return false;
    const hash = hashApiToken(token);
    const expires = verifiedApiKeys.get(hash);
    if (expires === undefined) return false;
    if (expires <= Date.now()) {
      verifiedApiKeys.delete(hash);
      return false;
    }
    return true;
  }

  /**
   * Rate-limit config for a HOT-LOOP AUTHORING route — one an agent fleet hammers (content read/write,
   * the draft preview). Browser/session traffic and UNVERIFIED callers keep the route's normal `max`;
   * a verified API key is lifted to AGENT_RL_MAX.
   *
   * This is deliberately OPT-IN per route rather than a blanket lift inside `rl()`. The 60/120 tiers also
   * contain routes that must NOT be opened up for a bearer: stock-image search (bills an external API per
   * call), the SMTP/deploy/AI-config endpoints, media import-url (an SSRF surface), and the low tiers are
   * security throttles outright. Raising a cap has to be a decision someone made about THAT route, and
   * `rlAgent` at the call site is what makes it greppable.
   */
  const rlAgent = (max: number) => ({
    rateLimit: {
      max: (req: FastifyRequest) => (isVerifiedApiKey(req) ? Math.max(max, AGENT_RL_MAX) : max),
      timeWindow: RL_WINDOW,
    },
  });

  // Rate limiting: a generous global cap keyed per-user (session) or per-IP, with
  // stricter caps on expensive/sensitive routes (each route sets its own via config).
  // NOTE: behind a reverse proxy, enable Fastify `trustProxy` so req.ip is the real
  // client IP rather than the proxy's.
  await app.register(rateLimit, {
    global: true,
    // Browser traffic keeps the modest per-session cap. API-KEY (bearer) traffic gets a much higher one,
    // because it is where an agent FLEET lives: several agents, each on a different project, sharing one
    // project key. Raising the `/mcp` route cap alone does nothing for them — every MCP tool call
    // re-enters the app IN-PROCESS via app.inject carrying the same bearer, so the real ceiling was this
    // global bucket, not `/mcp`. MEASURED: with /mcp at 600 and this at 200, a REST-backed tool
    // (list_pages) still died at call ~121 with `Error 429: rate limit exceeded` surfaced as a TOOL
    // failure — which is the worst shape for it, since tool failures also count toward the agent loop's
    // flail ceiling (MAX_TOTAL_TOOL_FAILURES). One tool call costs ~1.6 injects, so this is set above
    // 2× MCP_RL_MAX to keep `/mcp` the binding limit — the one that answers with a proper JSON-RPC 429
    // + retry-after that a host can back off on. Still finite: a runaway agent is stopped, just later.
    // Session cookies and anonymous IPs are unaffected. The server-side agent loop's own in-flight
    // tokens remain fully exempt via `allowList` below.
    max: (req) => (isVerifiedApiKey(req) ? API_KEY_RL_MAX : 200),
    timeWindow: RL_WINDOW,
    cache: 20_000, // explicit LRU key cap (bounds memory; documents intent)
    // ★ A bearer is a bucket key only once it has PROVEN to be a live key (see isVerifiedApiKey). Keying on any
    // `Authorization: Bearer <whatever>` let an anonymous client mint a fresh bucket per request — a random
    // token on each call — and so walk straight past every per-IP limit on the public routes (the form
    // endpoint, the statistics collector, login). A session cookie is HMAC-signed, so it cannot be minted.
    keyGenerator: (req) => sessionToken(req) ?? (isVerifiedApiKey(req) ? bearerToken(req) : undefined) ?? req.ip,
    // Exempt the server-side agent loop's own scoped token: one "build the page in stages" turn fires
    // many rapid tool calls (each an in-process /mcp + content inject on the same bearer) and would
    // otherwise self-throttle into spurious 429s the model reads as hard failures. Only server-minted,
    // in-flight agent tokens are ever in this set (they never reach the browser), and this skips ONLY
    // rate-limiting — auth still applies. The loop stays bounded by iterations + token metering.
    allowList: (req) => isActiveAgentToken(bearerToken(req)),
  });

  // Resolve the session ONCE per request and memoize it for the request's lifetime (keyed by the
  // request object; GC'd with it). The forced-password preHandler, requireUserId, and currentUserId all
  // funnel through here, so a single write request hits the sessions table once, not three times. It
  // is the ONLY place a session cookie becomes an identity — which is what lets the gate below hold.
  const sessionMemo = new WeakMap<FastifyRequest, ResolvedSession | null>();
  async function resolveSessionOf(req: FastifyRequest): Promise<ResolvedSession | null> {
    const cached = sessionMemo.get(req);
    if (cached !== undefined) return cached;
    const token = sessionToken(req);
    const session = token ? await resolveSession(db, token) : null;
    sessionMemo.set(req, session);
    return session;
  }

  // ---- Forced password change ----
  // Two kinds of account must replace their password before doing ANYTHING else:
  //  - the seeded admin still on the well-known DEFAULT password (`mustChangePassword`, no expiry);
  //  - an account on a TEMPORARY password — one somebody else generated and has therefore seen (an
  //    invite approved without its link, or a password an admin issued).
  // A session on such an account is not an identity yet: every route that asks who is calling gets the
  // `password-change-required` sentinel the editor recognizes, READS included. The three exceptions are
  // what the forced screen needs — `/me` to render it, the password change itself, and signing out.
  // Reads used to pass, which let whoever held a known password look at everything the account could
  // see without ever changing it; for a temporary password that would make its use invisible.
  //
  // Only the interactive SESSION is gated: a Bearer caller is automation, never a person at a forced
  // screen. The allowlist matches `req.url` literally (query stripped, trailing slashes dropped) — the
  // RAW url, not the router's normalized one. That fails closed: an odd spelling of an escape route
  // (percent-encoding, `//`, different case) does not match here even if the router still finds the
  // handler, so the gate holds; and nothing that is not literally one of these three paths matches.
  //
  // The DEFAULT-admin case is enforced in production only (server.ts passes NODE_ENV==='production'),
  // so a local dev run on the default admin just works. A TEMPORARY password is enforced everywhere:
  // it is a property of that credential, not a deployment nicety.
  const forcePasswordChange = opts.forcePasswordChange ?? true;
  const PASSWORD_CHANGE_REQUIRED = 'password-change-required';
  function passwordChangePending(session: ResolvedSession): boolean {
    return session.passwordTemporary || (forcePasswordChange && session.mustChangePassword);
  }
  const passwordChangeEscapes = (req: FastifyRequest): boolean => {
    const path = (req.url.split('?')[0] ?? '').replace(/\/+$/, '') || '/';
    if (path === '/me') return req.method === 'GET' || req.method === 'HEAD';
    return (req.method === 'PUT' && path === '/account/password') || (req.method === 'POST' && path === '/auth/logout');
  };

  async function requireUserId(req: FastifyRequest): Promise<string> {
    const session = await resolveSessionOf(req);
    if (!session) throw new UnauthorizedError('authentication required');
    if (passwordChangePending(session) && !passwordChangeEscapes(req)) {
      throw new ForbiddenError(PASSWORD_CHANGE_REQUIRED);
    }
    return session.userId;
  }

  // Soft variant for the OAuth authorize page: resolve the session user, or null
  // (so we can render a sign-in prompt rather than throw a JSON 401). A session that still has to
  // replace its password is nobody here either — it must not be able to approve an OAuth client.
  async function currentUserId(req: FastifyRequest): Promise<string | null> {
    const session = await resolveSessionOf(req);
    return session && !passwordChangePending(session) ? session.userId : null;
  }

  // ---- Member tokens (`swm_…`): a bearer that belongs to a staff MEMBER, not to one project ----
  // Resolved at most once per request — several gates on one route may each ask.
  const memberTokenMemo = new WeakMap<FastifyRequest, ResolvedMemberToken | null>();
  /**
   * The member token this request carries, or null when it carries none (no bearer, or a project key).
   * A bearer SHAPED like a member token that does not resolve is a 401 here, never a null: falling
   * through would let a dead member token be tried again as some other kind of credential.
   */
  async function memberTokenOf(req: FastifyRequest): Promise<ResolvedMemberToken | null> {
    const cached = memberTokenMemo.get(req);
    if (cached !== undefined) return cached;
    const bearer = bearerToken(req);
    if (bearer === undefined || !isMemberTokenFormat(bearer)) {
      memberTokenMemo.set(req, null);
      return null;
    }
    // Same rule as a project key: one credential must never silently win over another.
    if (sessionToken(req) !== undefined) {
      throw new UnauthorizedError('supply either a session cookie or a Bearer token, not both');
    }
    const token = await memberTokensRepo.resolve(bearer);
    if (!token) throw new UnauthorizedError('invalid or expired API key');
    markApiKeyVerified(bearer); // the limiter's agent lane opens only for a token proven live here
    memberTokenMemo.set(req, token);
    return token;
  }

  // ---- Project keys (`swk_…`: an access key, an OAuth-issued key or an agent loop's key) ----
  // Resolved once for the route's own checks (the pre-parse credential check looks once more, before the body).
  // Every successful resolution marks the key verified for the limiter, whichever caller made it.
  const apiKeyMemo = new WeakMap<FastifyRequest, ResolvedApiKey | null>();
  /** The live project key this request's bearer resolves to, or null (no bearer, unknown, revoked or expired). */
  async function apiKeyOf(req: FastifyRequest): Promise<ResolvedApiKey | null> {
    const cached = apiKeyMemo.get(req);
    if (cached !== undefined) return cached;
    const bearer = bearerToken(req);
    const key = bearer === undefined ? null : await apiKeysRepo.resolve(bearer);
    if (key && bearer !== undefined) markApiKeyVerified(bearer); // the limiter's agent lane opens only for a token proven live here
    apiKeyMemo.set(req, key);
    return key;
  }

  function requireTokenCapability(token: ResolvedMemberToken, capability: MemberTokenCapability): void {
    if (!token.capabilities.includes(capability)) {
      throw new ForbiddenError(`this member token lacks the "${capability}" capability`);
    }
  }

  /**
   * A member token's access to ONE project: its owner's role there RIGHT NOW, narrowed by the token's
   * capabilities. Nothing is frozen at mint time — a project the member creates is reachable at once,
   * and a membership that ends takes the token's access with it on the next request.
   *
   * 404 (not 403) when the member cannot reach the project, as for a project key on the wrong
   * project: a token must not be able to probe which projects exist.
   */
  async function memberTokenProject(
    token: ResolvedMemberToken,
    projectId: string,
    capability: MemberTokenCapability,
  ): Promise<{ ctx: ProjectContext; project: Awaited<ReturnType<ProjectRepository['get']>> }> {
    if (projectId === GLOBAL_SCOPE_ID) throw new NotFoundError('project not found');
    // Capability BEFORE the lookup: a token that lacks it gets the same 403 for every id, so it cannot
    // use "403 here, 404 there" to map which projects its owner reaches.
    requireTokenCapability(token, capability);
    const role = await resolveProjectRole(db, token.userId, projectId);
    if (!role) throw new NotFoundError('project not found');
    const project = await projects.get(projectId);
    if (project.deletedAt) throw new NotFoundError('project not found'); // soft-deleted → unreachable
    memberTokensRepo.recordUse(token.tokenId, project.id);
    // `actor: 'agent'` — a bearer is automation, whoever owns it (drives the "agent editing" indicator).
    return { ctx: { userId: token.userId, role, projectId: project.id, actor: 'agent' }, project };
  }

  /**
   * Who is asking, on an ACCOUNT-level route (the project list; renaming or deleting a project): the
   * session user, or the owner of a member token. A project key is not an identity for these routes —
   * it falls through to the session check exactly as it did before member tokens existed.
   */
  async function sessionUserOrMemberToken(
    req: FastifyRequest,
  ): Promise<{ userId: string; token: ResolvedMemberToken | null }> {
    const token = await memberTokenOf(req);
    if (token) return { userId: token.userId, token };
    return { userId: await requireUserId(req), token: null };
  }

  // The forced-change gate lives in requireUserId / currentUserId (above). This hook is the same rule
  // applied to every STATE-CHANGING request before its handler runs, whatever that handler does about
  // identity — so a write route that forgot to ask who is calling still cannot be driven by a session
  // that has to replace its password first. Reads are left to the resolver: a hook cannot tell a data
  // route from the editor's own static files, which the forced screen needs.
  app.addHook('preHandler', async (req, reply) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') return;
    if (bearerToken(req) !== undefined) return; // API-key path — not a forced-change human
    if (passwordChangeEscapes(req)) return; // the change-password + logout escape hatches
    const session = await resolveSessionOf(req);
    if (!session) return; // anonymous / expired sessions are each route's own concern (its requireUserId)
    if (passwordChangePending(session)) {
      return reply.code(403).send({ error: PASSWORD_CHANGE_REQUIRED });
    }
  });

  // ---- A credential before the body ----
  // The authenticated API asks who is calling inside each handler, which Fastify reaches only after it has
  // buffered and parsed the body — up to 4 MiB for a save or an import, 60 MiB for a message to the on-page
  // agent. Without this, a caller holding nothing could make the server do that work per request and only
  // then be refused. Which routes: see credential-gate.ts. (The refused bytes still arrive — Node discards
  // what is left of the request after the answer, keeping the connection usable; closing it instead would
  // make a browser still sending a large save see a network error rather than the 401.)
  //
  // `preParsing`, not `onRequest`: the rate limiter is a ROUTE-level onRequest hook, which runs after every
  // app-level one, and this check reads the database for any bearer shaped like ours. Here it runs behind
  // the limiter, like the handlers' own checks did. Identity only — no role, project or capability: the
  // route still decides all of that, with lookups of its own (see the preValidation hook). A refusal is a 401, as
  // the route's own check gives, mostly with its message too; the one difference is a DEAD bearer on a
  // session-only route, which that route answered 403 for any bearer. A request without a body is left
  // entirely to the route.
  const checkedBeforeBody = new WeakSet<FastifyRequest>();
  app.addHook('preParsing', async (req) => {
    if (!requestCarriesBody(req.headers) || !credentialRequiredBeforeBody(req.method, req.routeOptions.url)) return;
    checkedBeforeBody.add(req);
    // A live session first: account routes take one even when some proxy adds an Authorization header.
    if ((await resolveSessionOf(req)) !== null) return;
    if (bearerToken(req) === undefined) throw new UnauthorizedError('authentication required');
    // A dead member token, or one beside a session cookie, throws its own 401 here, as it does in the route.
    if (await memberTokenOf(req)) return;
    if ((await apiKeyOf(req)) === null) throw new UnauthorizedError('invalid or expired API key');
  });
  // …and once the body is in, the route looks the credential up AFRESH. A large save can take a while to
  // arrive, and a session ended or a key revoked meanwhile must not be honoured on the strength of a
  // lookup made before it started — which is when the route used to look.
  app.addHook('preValidation', async (req) => {
    if (!checkedBeforeBody.has(req)) return;
    sessionMemo.delete(req);
    memberTokenMemo.delete(req);
    apiKeyMemo.delete(req);
  });

  // Instance/platform admin = a user whose persisted DB `platform_role` is `admin` (the first admin is
  // seeded on first boot — see seed.ts — and further admins are granted via a platform invite with
  // `role:'admin'`). This is the SINGLE source of truth: there is no env email allowlist. Instance
  // settings are global, decided here — never by a project role. Bearer (API-key) callers are never
  // instance admins — admin config is session-only.
  async function isInstanceAdmin(userId: string): Promise<boolean> {
    return (await getPlatformRole(db, userId)) === 'admin';
  }

  /**
   * Rules a content write must pass WHATEVER route makes it — the content save, a revision restore — so a
   * user cannot reach by one door what another refuses. Throws ForbiddenError to refuse.
   *
   * ★ Built-in statistics are switched ON by agency staff only (an admin or a developer); any writer may switch
   * them OFF. Judged against what is STORED (read here, under the one settings id, whatever id the URL names),
   * so a full save, a `?merge=1` patch, a restore and an agent's write (`ctx.userId` is the human behind the
   * token) are held to the same rule.
   */
  async function guardContentWrite(ctx: ProjectContext, kind: string, next: unknown): Promise<void> {
    if (kind !== 'settings') return;
    const stored = await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID).catch((err: unknown) => {
      if (err instanceof NotFoundError) return null;
      throw err;
    });
    if (statisticsSwitchedOn(stored, next) && (await getPlatformRole(db, ctx.userId)) === null) {
      throw new ForbiddenError('only agency staff (an admin or a developer) can turn the built-in statistics on');
    }
  }

  /**
   * The {@link guardContentWrite} rule for a bundle IMPORT, which writes the settings without passing through it.
   * Rather than refuse a whole import over one setting, a non-staff caller's import leaves `website.statistics` as
   * it is stored (on or off), whatever the bundle says; staff import it as before. `ctx.userId` is the human
   * behind an agent token, as for a content write.
   */
  async function importOptionsFor(ctx: ProjectContext): Promise<ImportBundleOptions> {
    // Every import is read for scheduled element times once it has committed (it announces only its settings).
    const onCommitted = (projectId: string): void => elementIndexer.request(projectId);
    return (await getPlatformRole(db, ctx.userId)) === null ? { keepStoredWebsite: ['statistics'], onCommitted } : { onCommitted };
  }

  async function requireInstanceAdmin(req: FastifyRequest): Promise<string> {
    // session-only: a Bearer token must never reach instance-admin operations.
    if (bearerToken(req) !== undefined) {
      throw new ForbiddenError('this operation requires an interactive session');
    }
    const userId = await requireUserId(req);
    if (!(await isInstanceAdmin(userId))) {
      throw new ForbiddenError('instance admin access required');
    }
    return userId;
  }

  /**
   * Who an SMTP test message may be addressed to.
   *
   * Agency staff (instance admin or developer) may type any address — they are the ones diagnosing
   * deliverability, and often need to see how the mail lands somewhere other than their own inbox.
   * Everyone else gets their OWN account email and nothing else: a project `member` is an invited
   * client, and "send a message from this server to an address I choose" is not a capability a
   * client should hold. Enforced here rather than by hiding the field, because a hidden field is a
   * suggestion and this is a rule.
   */
  async function resolveSmtpTestRecipient(req: FastifyRequest, requested?: string): Promise<string> {
    const userId = await requireUserId(req);
    const own = await getUserEmail(db, userId);
    if (!own) throw new ForbiddenError('your account has no email address to send a test message to');
    if (!requested || requested.trim().toLowerCase() === own.toLowerCase()) return own;
    const role = await getPlatformRole(db, userId);
    if (role !== 'admin' && role !== 'developer') {
      throw new ForbiddenError('only agency staff can send the test message to another address');
    }
    return requested.trim();
  }

  // Platform STAFF = the agency: an instance admin OR a developer. Session-only. Gates actions that are
  // the agency's to take rather than a client's: creating projects (invited clients, who are project
  // `member`s, must never self-provision new projects) and force-verifying a custom domain (the one
  // call that asserts domain ownership with no DNS evidence). `action` completes the refusal message.
  async function requirePlatformStaff(req: FastifyRequest, action = 'create projects'): Promise<string> {
    if (bearerToken(req) !== undefined) {
      throw new ForbiddenError('this operation requires an interactive session');
    }
    const userId = await requireUserId(req);
    const role = await getPlatformRole(db, userId);
    if (role !== 'admin' && role !== 'developer') {
      throw new ForbiddenError(`only agency staff can ${action}`);
    }
    return userId;
  }

  const DAY_MS = 24 * 60 * 60 * 1000;
  /**
   * The most new projects any one member token may create per 24 hours: the admin's setting, read on
   * every use so a change applies to tokens that already exist.
   */
  async function memberTokenDailyProjectMax(): Promise<number> {
    return (
      (await instanceSettingsRepo.getMemberTokenDailyProjectMax()) ??
      opts.memberTokenDailyProjectCap ??
      DEFAULT_MEMBER_TOKEN_DAILY_PROJECTS
    );
  }
  /** Creations a token has started but not yet recorded — see {@link requireProjectCreator}. */
  const creationsInFlight = new Map<string, number>();

  interface ProjectCreator {
    userId: string;
    actor: 'user' | 'agent';
    token: ResolvedMemberToken | null;
    /**
     * MUST be called once the attempt is over — with the new project's id if one was created, with
     * nothing if it failed. Idempotent, so a `finally` can call it unconditionally. For a member token
     * it records the creation (what the daily cap counts) and frees the in-flight claim; for a session
     * it does nothing.
     */
    settle: (projectId?: string) => Promise<void>;
  }

  /**
   * Who may CREATE a project: agency staff in an interactive session, or a member token holding
   * `projects:create` (a member token is staff-only by construction — MemberTokenRepository.resolve
   * rejects one whose owner is not staff). A project key still cannot: it is bound to one existing
   * project. {@link requirePlatformStaff} itself stays session-only, because force-verifying a custom
   * domain uses it too.
   *
   * ★ A token is held to a DAILY CAP — the limit chosen when it was minted, never above the maximum an
   * admin sets for the instance. There is no project quota anywhere else, and each new project seeds
   * content and claims a slug, so an unattended loop would otherwise be bounded only by the request
   * rate. The claim is taken synchronously, before the count is read, so two concurrent requests can
   * never both see the same number and both slip under the cap.
   *
   * The arithmetic is deliberately CONSERVATIVE. A request counts every claim taken before its own
   * (`ahead`) plus every creation already recorded; an earlier request that records between this
   * one's entry and its count is therefore counted twice, and a burst right at the cap can be refused
   * one creation early. The other choice — reading the claims after the count — has the opposite
   * window, where a creation is in neither number and the cap is exceeded. A rare early 429 is the
   * cheaper mistake. A creation is counted once its project row exists, even if the import that
   * follows fails and the project is removed again: the cap bounds the work, not the survivors.
   */
  async function requireProjectCreator(req: FastifyRequest): Promise<ProjectCreator> {
    const token = await memberTokenOf(req);
    if (!token) return { userId: await requirePlatformStaff(req), actor: 'user', token: null, settle: async () => {} };
    requireTokenCapability(token, 'projects:create');
    const tokenId = token.tokenId;
    const ahead = creationsInFlight.get(tokenId) ?? 0;
    creationsInFlight.set(tokenId, ahead + 1);
    const release = (): void => {
      const left = (creationsInFlight.get(tokenId) ?? 1) - 1;
      if (left <= 0) creationsInFlight.delete(tokenId);
      else creationsInFlight.set(tokenId, left);
    };
    try {
      const [used, max] = await Promise.all([
        memberTokensRepo.countProjectsCreatedSince(tokenId, new Date(Date.now() - DAY_MS)),
        memberTokenDailyProjectMax(),
      ]);
      // The token's own limit can only LOWER the instance maximum. Both are read now, so a maximum the
      // admin has since reduced binds a token that was minted under a higher one.
      const cap = Math.min(token.dailyProjectLimit ?? max, max);
      if (used + ahead >= cap) {
        throw new ProjectCapError(`this member token has reached its limit of ${cap} new projects per 24 hours`);
      }
    } catch (err) {
      release();
      throw err;
    }
    let settled = false;
    return {
      userId: token.userId,
      actor: 'agent',
      token,
      settle: async (projectId) => {
        if (settled) return;
        settled = true;
        try {
          if (projectId) await memberTokensRepo.recordProjectCreated(tokenId, projectId);
        } finally {
          release();
        }
      },
    };
  }


  // The access a project route requires. A `Capability` is enforced for bearer
  // (API-key) requests — the key must hold it — and ignored for interactive
  // sessions (which are gated by role as before). `'session-only'` forbids the
  // bearer path entirely (key management, agency-funded AI): operations a
  // non-interactive token must never perform.
  type RequiredAccess = ApiKeyCapability | 'session-only';

  // Resolves a project context for either auth path:
  //  - session cookie → the caller's effective project role (platform admin → owner; else a
  //    `project_members` row), or 403 if they have no access;
  //  - `Authorization: Bearer swk_…` → resolve the project-scoped key, confirm it is bound to THIS
  //    project, and enforce the route's capability.
  // Returns the ProjectContext, the project record, and the resolved key (so routes can apply extra
  // restraint to non-interactive callers).
  async function resolveProject(
    req: FastifyRequest<{ Params: { projectId: string } }>,
    access: RequiredAccess,
  ): Promise<{
    ctx: ProjectContext;
    project: Awaited<ReturnType<ProjectRepository['get']>>;
    apiKey: ResolvedApiKey | null;
  }> {
    // The reserved global-library scope is NOT a real, member-accessible project — it is reachable
    // only via the dedicated `/global` + admin-gated `/admin/global` routes. Reject it here so a
    // platform admin (who resolves to `owner` on every project) can't write the library through the
    // per-project content routes, bypassing the `requireInstanceAdmin` (session-only) gate.
    if (req.params.projectId === GLOBAL_SCOPE_ID) throw new NotFoundError('project not found');
    const bearer = bearerToken(req);
    // Reject ambiguous dual-credential requests rather than silently letting one
    // win — so an injected Authorization header can never override a session (or
    // vice-versa).
    if (bearer !== undefined && sessionToken(req) !== undefined) {
      throw new UnauthorizedError('supply either a session cookie or a Bearer token, not both');
    }
    if (bearer !== undefined) {
      if (access === 'session-only') {
        throw new ForbiddenError('this operation requires an interactive session');
      }
      // A MEMBER token: not bound to this project (or any) — it gets whatever role its owner holds
      // here right now. Checked first, by prefix, so it never reaches the project-key lookup.
      const memberToken = await memberTokenOf(req);
      if (memberToken) {
        const { ctx, project } = await memberTokenProject(memberToken, req.params.projectId, access);
        // Routes that restrain non-interactive callers read `apiKey`; hand them the shape a project
        // key has, carrying only the capabilities a project key could (the account-level ones mean
        // nothing inside a project route).
        const apiKey: ResolvedApiKey = {
          keyId: memberToken.tokenId,
          projectId: project.id,
          role: ctx.role,
          capabilities: API_KEY_CAPABILITIES.filter((c) => memberToken.capabilities.includes(c)),
          createdBy: memberToken.userId,
          viaMemberToken: true,
        };
        return { ctx, project, apiKey };
      }
      const key = await apiKeyOf(req);
      if (!key) throw new UnauthorizedError('invalid or expired API key');
      // The key is bound to one project; reject any other route (no cross-project
      // reach). 404 — not 403 — so a key cannot probe which projects exist.
      if (key.projectId !== req.params.projectId) {
        throw new NotFoundError('project not found');
      }
      if (!key.capabilities.includes(access)) {
        throw new ForbiddenError(`this API key lacks the "${access}" capability`);
      }
      const ctx: ProjectContext = {
        userId: key.createdBy,
        role: key.role,
        projectId: key.projectId,
        actor: 'agent', // bearer token = an API key / MCP agent (drives the editor's "agent editing" indicator)
      };
      // Re-load the project so a stale key whose project was deleted resolves to a clean 404.
      const project = await projects.get(req.params.projectId);
      if (project.deletedAt) throw new NotFoundError('project not found'); // soft-deleted → unreachable
      return { ctx, project, apiKey: key };
    }

    const userId = await requireUserId(req);
    // A platform admin reaches every project as owner; everyone else reaches only the projects they
    // hold a membership for (a clean 403 otherwise — they cannot probe other projects).
    const role = await resolveProjectRole(db, userId, req.params.projectId);
    if (!role) throw new ForbiddenError('you do not have access to this project');
    const project = await projects.get(req.params.projectId);
    if (project.deletedAt) throw new NotFoundError('project not found'); // soft-deleted → unreachable
    return { ctx: { userId, role, projectId: project.id, actor: 'user' }, project, apiKey: null };
  }

  // Optional SSRF guard for deploy targets (multi-tenant SaaS): when an allow-list
  // is configured, only those exact hosts may be deployed to. Default (self-hosted):
  // any host, trusting the authenticated owner/admin operator.
  function assertDeployHostAllowed(host: string): void {
    const allow = opts.deployAllowedHosts;
    if (!allow || allow.length === 0) return;
    // Normalize for a case-insensitive, FQDN-trailing-dot-insensitive match. A
    // host carrying a `:port` simply won't match a bare entry → rejected (fail closed).
    const normalized = host.trim().toLowerCase().replace(/\.$/, '');
    if (!allow.includes(normalized)) {
      throw new ForbiddenError('deploy target host is not in the allowed list');
    }
  }

  // Serialize deploys per project (shared by ad-hoc and saved-target deploys).
  const activeDeploys = new Set<string>();
  // …and publishes, likewise per project. Declared out here (not inside the publish block) because the
  // deploy-target DELETE route must be able to SEE an in-flight build: its cleanup removes the very
  // directory `buildToDir` writes into, so the two must never overlap.
  const activePublishes = new Set<string>();
  // Whole-instance ceiling on concurrent project-export builds (each writes up to
  // PROJECT_EXPORT_MAX_BYTES of temp data + reads the media tree) — mirrors the image
  // optimize slot guard. Incremented for the BUILD phase only; streaming the finished
  // temp file to the client holds no slot.
  let activeExports = 0;
  // Whole-instance ceiling on concurrent project imports + duplicates (each unpacks an archive
  // and writes a whole project's content + media).
  let activeProjectImports = 0;

  // Brute-force protection for the LOGIN routes: a FAILED-attempt throttle (successful logins never
  // consume the budget). The threshold is the admin `authMaxFailures` setting (default 10), read live per
  // request. Flood protection for the whole auth surface is the GLOBAL 200/min limiter.
  //
  // TWO budgets, because either alone has a hole:
  //  - per-IP bounds one source guessing many accounts;
  //  - per-ACCOUNT bounds many sources guessing ONE account — a rotating-IP/botnet attack, which the IP
  //    key cannot see at all.
  // The account budget is a MULTIPLE of the per-IP one on purpose. A per-account lockout is itself a
  // griefing vector (anyone who knows an email can burn its budget), so it is a backstop against
  // distributed guessing, not a primary lockout — and the window is short (60s), so an account griefed
  // this way recovers on its own. The 429 body is IDENTICAL for both, so it never reveals whether an
  // account exists or is under attack.
  const ACCOUNT_FAILURE_MULTIPLIER = 5;
  const ipKey = (ip: string): string => `ip:${ip}`;
  // Normalized to match `login()`'s lookup, so "A@X.com " and "a@x.com" share one budget, then HASHED to a
  // fixed-width key. Hashing matters because this key is caller-supplied text (an IP is not): it keeps a
  // bucket's memory constant no matter what was submitted, and keeps plaintext emails out of the throttle
  // map. Truncated to ~132 bits — far past any collision concern for a 60s counter.
  const accountKey = (account: string): string =>
    `account:${createHash('sha256').update(account.trim().toLowerCase()).digest('base64url').slice(0, 22)}`;
  const authFailLimit = (): Promise<number> => instanceSettingsRepo.getAuthMaxFailures();
  /** Record ONE failed sign-in against both budgets (the account key only when we know who was targeted). */
  function recordLoginFailure(ip: string, account?: string): void {
    loginThrottle.recordFailure(ipKey(ip));
    if (account) loginThrottle.recordFailure(accountKey(account));
  }
  async function loginThrottleBlocked(reply: FastifyReply, ip: string, account?: string): Promise<boolean> {
    const max = await authFailLimit();
    const blocked =
      loginThrottle.isBlocked(ipKey(ip), max) ||
      (account !== undefined && loginThrottle.isBlocked(accountKey(account), max * ACCOUNT_FAILURE_MULTIPLIER));
    if (!blocked) return false;
    reply.code(429).send({ error: 'too many failed sign-in attempts — please wait a minute and try again' });
    return true;
  }
  // A fixed per-IP, per-route ALL-REQUESTS cap for the OTHER credential-verifying / sensitive auth routes
  // (account password/email re-verify, MFA, passkey, OIDC) — they don't get the failed-login throttle but
  // still need tighter-than-global anti-abuse. NOT on /auth/register (→ global 200/min, so the E2E harness
  // registers freely) nor /auth/login(/totp) (→ the throttle). Fixed, not env-driven (SW_AUTH_RATE_LIMIT_MAX
  // is gone).
  const authRl = rl(20);

  app.post('/auth/register', async (req, reply) => {
    const body = RegisterBody.parse(req.body);
    // Registration is INVITATION-ONLY: only an email holding a pending invite may register (then accept
    // it). There is no self-registration toggle. The instance admin is seeded out-of-band (seed.ts),
    // never registered, so this never locks the operator out.
    if (!(await hasPendingInvite(db, body.email))) {
      return reply.code(403).send({ error: 'registration is by invitation only' });
    }
    const { userId } = await registerAccount(db, body.email, body.password);
    const { token, expiresAt } = await createSession(db, userId);
    reply.setCookie(sessionCookie, signSession(token), {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      secure: opts.secureCookies ?? false,
      expires: expiresAt,
    });
    return reply.code(201).send({ userId });
  });

  // Creates a session for `userId` and writes the session cookie. Shared by the login paths so the
  // cookie attributes stay identical everywhere a session is issued.
  async function issueSessionCookie(reply: FastifyReply, userId: string): Promise<void> {
    const { token, expiresAt } = await createSession(db, userId);
    reply.setCookie(sessionCookie, signSession(token), {
      httpOnly: true,
      sameSite: 'strict',
      path: '/',
      secure: opts.secureCookies ?? false,
      expires: expiresAt,
    });
  }

  /**
   * The identity provider has vouched for this person and the sign-in is COMPLETE (their second factor
   * too, if they have one) — so a TEMPORARY password they never used goes, and with it every session
   * the account had. Call it just before issuing the new session.
   *
   * Without it the forced screen would ask them for a password they may never have been given. Only at
   * completion, not when the provider answers: someone holding the provider identity but not the
   * authenticator app must not be able to throw away the password an admin just issued. A PASSKEY
   * sign-in deliberately never does this: a passkey can only predate that password, and if the reset
   * was to shut somebody out, their passkey must not be what discards it.
   */
  async function completedSsoSignIn(req: FastifyRequest, userId: string): Promise<void> {
    if (await discardTemporaryPassword(db, userId)) {
      req.log.info({ userId }, 'temporary password discarded, and its sessions ended: the owner signed in with single sign-on');
    }
  }

  app.post('/auth/login', async (req, reply) => {
    const body = LoginBody.parse(req.body);
    if (await loginThrottleBlocked(reply, req.ip, body.email)) return reply;
    let userId: string;
    try {
      userId = await login(db, body.email, body.password);
    } catch (err) {
      // Count only FAILED credential checks. An UNKNOWN email accrues against its account key exactly
      // like a real one, so the throttle never becomes an account-existence oracle. A temporary
      // password that has expired was the RIGHT password: not a failed check, and counting it would
      // throttle the one person who now has to go and ask for a new one.
      if (!(err instanceof TemporaryPasswordExpiredError)) recordLoginFailure(req.ip, body.email);
      throw err;
    }
    // Password OK. If the user has a CONFIRMED TOTP factor, don't issue a session yet — hand back a
    // single-use, short-lived ticket and require the code at /auth/login/totp (step 2). No cookie is
    // set, so a stolen password alone never yields a session.
    if (await mfaRepo.isTotpEnabled(userId)) {
      const ticket = await mfaRepo.createLoginTicket(userId);
      return reply.send({ mfaRequired: true, ticket });
    }
    await issueSessionCookie(reply, userId);
    return reply.send({ userId });
  });

  // Login step 2: redeem the ticket from step 1 with a TOTP code OR a one-time recovery code. The
  // ticket is consumed only on SUCCESS, so a mistyped code can be retried within the ticket TTL; the
  // per-IP failed-attempt throttle bounds brute force. Generic failures — never reveal which factor failed.
  app.post('/auth/login/totp', async (req, reply) => {
    const body = LoginTotpBody.parse(req.body);
    // Step 2 carries an opaque ticket, not an email, so the account budget can only be consulted once the
    // ticket resolves — the IP budget still gates the unresolved case.
    if (await loginThrottleBlocked(reply, req.ip)) return reply;
    const userId = await mfaRepo.resolveLoginTicket(body.ticket);
    if (!userId) {
      recordLoginFailure(req.ip);
      throw new UnauthorizedError('invalid or expired login request — please sign in again');
    }
    if (await loginThrottleBlocked(reply, req.ip, userId)) return reply;
    const ok = (await mfaRepo.verifyTotpCode(userId, body.code)) || (await mfaRepo.consumeRecoveryCode(userId, body.code));
    if (!ok) {
      recordLoginFailure(req.ip, userId);
      throw new UnauthorizedError('invalid code');
    }
    const { viaSso } = await mfaRepo.consumeLoginTicket(body.ticket);
    if (viaSso) await completedSsoSignIn(req, userId);
    await issueSessionCookie(reply, userId);
    return reply.send({ userId });
  });

  app.post('/auth/logout', async (req, reply) => {
    const token = sessionToken(req);
    if (token) await revokeSession(db, token);
    // Match the set-time attributes so a `__Host-`-prefixed cookie's deletion isn't rejected (the
    // prefix requires `Secure` + `path=/` on every Set-Cookie carrying that name, deletions included)
    // and the clearing header stays byte-identical to the set-time one.
    reply.clearCookie(sessionCookie, { path: '/', secure: opts.secureCookies ?? false, sameSite: 'strict' });
    return reply.code(204).send();
  });

  app.get('/me', { config: rl(60) }, async (req, reply) => {
    const userId = await requireUserId(req);
    // The flag is surfaced exactly when the server enforces it (see passwordChangePending) — so the
    // editor never shows the forced screen for a gate that is not there.
    const session = await resolveSessionOf(req);
    const mustChangePassword = session ? passwordChangePending(session) : false;
    const temporaryPassword = session?.passwordTemporary ?? false;
    const [email, platformRole, access, instanceAdmin, totpEnabled, recoveryCodesRemaining, hasPassword] =
      await Promise.all([
        getUserEmail(db, userId),
        getPlatformRole(db, userId),
        // Projects the caller can reach: a platform admin → all; everyone else → their memberships.
        // None while the password still has to be replaced: this is the one read such a session gets,
        // and it is there to render the forced screen, not to list what the account can reach.
        mustChangePassword ? Promise.resolve([]) : listProjectAccessForUser(db, userId),
        isInstanceAdmin(userId),
        mfaRepo.isTotpEnabled(userId),
        mfaRepo.remainingRecoveryCodes(userId),
        userHasPassword(db, userId),
      ]);
    // The favicon + production URL per project, for the project selector (one batched query).
    const cards = await projectCardsFor(db, access.map((a) => a.projectId));
    const projects = access.map((a) => {
      const card = cards.get(a.projectId);
      return {
        id: a.projectId,
        name: a.projectName,
        slug: a.projectSlug,
        role: a.role,
        ...(card?.iconUrl ? { iconUrl: card.iconUrl } : {}),
        ...(card?.siteUrl ? { siteUrl: card.siteUrl } : {}),
      };
    });
    // email is non-null for a live session (the row exists); coerce the theoretical TOCTOU-deleted
    // case to '' so the response always matches the client's `email: string` contract.
    // `sitesDomain` lets the editor name the URL a locally-hosted site will ACTUALLY serve at.
    // With it set the canonical address is `<slug>.<sitesDomain>` and `/sites/<slug>/` only
    // 301s there, so a hardcoded "/sites/…" in the deploy UI advertised an address the author
    // never sees in the bar. Undefined when subdomain routing is off (the path form is then real).
    return reply.send({ userId, email: email ?? '', platformRole, isInstanceAdmin: instanceAdmin, totpEnabled, recoveryCodesRemaining, hasPassword, mustChangePassword, temporaryPassword, projects, ...(sitesDomain ? { sitesDomain } : {}) });
  });

  // ---- Self-service account management (the header "Account" / user menu) ----
  // Interactive-session only: a Bearer (API-key) caller must never change a human's credentials.
  // Each route re-authenticates with the current password before applying the change.
  app.put('/account/email', { config: authRl },async (req, reply) => {
    if (bearerToken(req) !== undefined) {
      throw new ForbiddenError('this operation requires an interactive session');
    }
    const userId = await requireUserId(req);
    const body = ChangeEmailBody.parse(req.body);
    const { email } = await changeEmail(db, userId, body.email, body.currentPassword);
    // The login identity changed — treat it like a credential change: cut off any OTHER sessions
    // (a stale/stolen token elsewhere) while keeping THIS browser signed in.
    const current = sessionToken(req);
    if (current) await revokeOtherSessions(db, userId, current);
    return reply.send({ email });
  });

  app.put('/account/password', { config: authRl },async (req, reply) => {
    if (bearerToken(req) !== undefined) {
      throw new ForbiddenError('this operation requires an interactive session');
    }
    const userId = await requireUserId(req);
    const body = ChangePasswordBody.parse(req.body);
    const { replacedTemporary } = await changePassword(db, userId, body.currentPassword, body.newPassword);
    // Cut off any other sessions (a leaked/stale token elsewhere) but keep THIS browser signed in.
    const current = sessionToken(req);
    if (current) await revokeOtherSessions(db, userId, current);
    // …and the member's tokens, unless they chose to keep them. A token can outlive this password by a
    // year across every project the member reaches, so a password changed to shut someone out has to
    // shut their tokens out too — but a routine change must not silently stop every automation. Only
    // the member knows which this is, so the editor asks. Saying nothing means revoke.
    //
    // Except when this replaces a TEMPORARY password: that completes a reset an admin started, and the
    // admin already answered the question then (the tokens that are left are the ones they chose to
    // keep — none can have been minted since, a session on a temporary password cannot do anything).
    // The forced screen has no question to ask, so revoking here would silently overrule that answer.
    const revoke = body.revokeMemberTokens ?? !replacedTemporary;
    if (revoke) await memberTokensRepo.revokeAllForUser(userId);
    return reply.code(204).send();
  });

  // ---- Two-factor (TOTP) management (the user menu → Security tab) ----
  // All session-only. Enrolment (setup/confirm) only ADDS protection, so a session suffices; the
  // security-weakening actions (disable, rotate recovery codes) re-authenticate with the password.
  // Requires the instance encryption key (the TOTP secret is encrypted at rest) → 503 without it.
  const requireAccountSession = async (req: FastifyRequest): Promise<string> => {
    if (bearerToken(req) !== undefined) throw new ForbiddenError('this operation requires an interactive session');
    return requireUserId(req);
  };

  // Begin enrolment: returns the secret + otpauth URI for the QR. Staged UNCONFIRMED until /confirm.
  // Re-enrolling while TOTP is ALREADY active re-authenticates with the password — a stolen session
  // alone must not be able to swap the second factor and rotate recovery codes. (The normal UI path
  // disables first, which is itself password-gated, so it never hits this branch.)
  app.post('/account/mfa/totp/setup', { config: authRl },async (req, reply) => {
    const userId = await requireAccountSession(req);
    if (await mfaRepo.isTotpEnabled(userId)) {
      const { currentPassword } = MfaPasswordBody.parse(req.body);
      if (!(await verifyUserPassword(db, userId, currentPassword))) {
        throw new ForbiddenError('current password is incorrect');
      }
    }
    const email = await getUserEmail(db, userId);
    if (!email) throw new UnauthorizedError('authentication required');
    // The authenticator app shows the platform name as the issuer (the configured brand, or default).
    const { secret, otpauthUri } = await mfaRepo.beginTotpSetup(userId, email, await instanceSettingsRepo.getPlatformName());
    return reply.send({ secret, otpauthUri });
  });

  // Confirm enrolment with a code from the app → enables TOTP + returns recovery codes ONCE.
  app.post('/account/mfa/totp/confirm', { config: authRl },async (req, reply) => {
    const userId = await requireAccountSession(req);
    const body = MfaCodeBody.parse(req.body);
    const recoveryCodes = await mfaRepo.confirmTotpSetup(userId, body.code);
    return reply.send({ recoveryCodes });
  });

  // Disable TOTP entirely (wipes secret + recovery codes). Password-confirmed.
  app.delete('/account/mfa/totp', { config: authRl },async (req, reply) => {
    const userId = await requireAccountSession(req);
    const body = MfaPasswordBody.parse(req.body);
    if (!(await verifyUserPassword(db, userId, body.currentPassword))) {
      throw new ForbiddenError('current password is incorrect');
    }
    await mfaRepo.disableTotp(userId);
    return reply.code(204).send();
  });

  // Regenerate recovery codes (invalidates the old set). Password-confirmed; returns the new set once.
  app.post('/account/mfa/recovery-codes', { config: authRl },async (req, reply) => {
    const userId = await requireAccountSession(req);
    const body = MfaPasswordBody.parse(req.body);
    if (!(await verifyUserPassword(db, userId, body.currentPassword))) {
      throw new ForbiddenError('current password is incorrect');
    }
    if (!(await mfaRepo.isTotpEnabled(userId))) throw new MfaError('two-factor authentication is not enabled');
    const recoveryCodes = await mfaRepo.regenerateRecoveryCodes(userId);
    return reply.send({ recoveryCodes });
  });

  // ---- Confirming "it is you" (a step-up, not a sign-in) ----
  // Begin confirming with a passkey: authentication options scoped to the caller's OWN credentials on
  // this hostname, and a challenge bound to them. The challenge type is its own, so the handle is
  // useless at /auth/passkey/verify and a sign-in handle is useless here.
  app.post('/account/passkeys/confirm/options', { config: authRl }, async (req, reply) => {
    const userId = await requireAccountSession(req);
    const rp = rpFor(req);
    const allow = await passkeyRepo.credentialsForUser(userId, rp.rpID);
    if (allow.length === 0) throw new ConflictError('you have no passkey registered for this hostname');
    const options = await authenticationOptions({ rp, allow });
    const handle = await passkeyRepo.createChallenge('stepup', options.challenge, userId);
    return reply.send({ options, handle });
  });

  /**
   * Confirms that whoever holds this session is the account's owner — by the account password, or by
   * one of the account's own passkeys. For actions a stolen session alone must not be able to take:
   * minting a member token, and adding a passkey.
   *
   * ★ The two belong together. A passkey can vouch here only because ADDING one is itself confirmed
   * (see /account/passkeys/register/options). If a session alone could add a passkey, a stolen
   * session would add its own, sign in with it, and confirm anything — the password would have
   * stopped protecting whatever accepts a passkey in its place.
   */
  async function confirmItIsYou(
    req: FastifyRequest,
    userId: string,
    proof: { currentPassword?: string | undefined; passkey?: z.infer<typeof PasskeyProof> | undefined },
  ): Promise<'password' | 'passkey'> {
    if (proof.passkey) {
      const ch = await passkeyRepo.consumeChallenge(proof.passkey.handle, 'stepup');
      // The challenge must exist, be unexpired, and have been issued to THIS user.
      if (!ch || ch.userId !== userId) throw new ForbiddenError('passkey confirmation expired — please try again');
      const credId = proof.passkey.response.id;
      const passkey = await passkeyRepo.getById(credId);
      if (!passkey || passkey.userId !== userId) throw new ForbiddenError('could not verify this passkey');
      let verification;
      try {
        verification = await verifyAuthentication({
          rp: rpFor(req),
          response: proof.passkey.response as unknown as AuthenticationResponseJSON,
          expectedChallenge: ch.challenge,
          credential: { id: credId, publicKey: passkey.publicKey, counter: passkey.counter, transports: passkey.transports },
        });
      } catch {
        throw new ForbiddenError('could not verify this passkey');
      }
      if (!verification.verified) throw new ForbiddenError('could not verify this passkey');
      await passkeyRepo.recordUse(credId, verification.authenticationInfo.newCounter);
      return 'passkey';
    }
    if (proof.currentPassword === undefined) throw new ForbiddenError('confirm with your password or a passkey');
    // An account with no password (single sign-on only) cannot confirm anything by password; say so
    // rather than report a "wrong password" for one that does not exist.
    if (!(await userHasPassword(db, userId))) {
      throw new ForbiddenError('this account has no password — confirm with a passkey, or set a password in Account → Password first');
    }
    if (!(await verifyUserPassword(db, userId, proof.currentPassword))) {
      throw new ForbiddenError('current password is incorrect');
    }
    return 'password';
  }

  // ---- Passkeys (WebAuthn) management (user menu → Security tab) — session-only ----

  // Begin registering a new passkey: returns the creation options + an opaque challenge `handle` the
  // client echoes back at verify. The challenge is bound to this user.
  //
  // ★ Confirmed first, with the password or an existing passkey. A passkey is a way to SIGN IN, so
  // adding one is not "only adding protection": a stolen session that could add its own would turn a
  // borrowed cookie into a permanent login. Only an account with NO credential at all — single
  // sign-on only, no passkey anywhere — adds its first one on the session alone, because there is
  // nothing else it could be asked for.
  //
  // "Anywhere", not "on this hostname": a session cookie is not bound to a host on the server, so a
  // rule that looked only at this hostname's passkeys could be walked around by presenting the
  // cookie on a hostname where the account happens to have none.
  app.post('/account/passkeys/register/options', { config: authRl },async (req, reply) => {
    const userId = await requireAccountSession(req);
    const email = await getUserEmail(db, userId);
    if (!email) throw new UnauthorizedError('authentication required');
    const proof = PasskeyRegisterOptionsBody.parse(req.body ?? {});
    const [hasPassword, existing, usableHere] = await Promise.all([
      userHasPassword(db, userId),
      passkeyRepo.credentialsForUser(userId),
      passkeyRepo.credentialsForUser(userId, rpFor(req).rpID),
    ]);
    if (hasPassword || existing.length > 0) {
      // Passkeys, but none this hostname can be asked for, and no password: there is something to
      // confirm with, just not here. Say what would work rather than "wrong password".
      if (!hasPassword && usableHere.length === 0) {
        throw new ConflictError(
          'none of your passkeys can be used on this hostname, so there is nothing to confirm with here — set a password in Account → Password first',
        );
      }
      await confirmItIsYou(req, userId, proof);
    }
    // Cap per-user passkeys so a session can't accumulate them without bound.
    if (existing.length >= MAX_PASSKEYS_PER_USER) throw new ConflictError(`you can register at most ${MAX_PASSKEYS_PER_USER} passkeys`);
    const options = await registrationOptions({ rp: rpFor(req), userId, userName: email, existing, rpName: await instanceSettingsRepo.getPlatformName() });
    const handle = await passkeyRepo.createChallenge('reg', options.challenge, userId);
    return reply.send({ options, handle });
  });

  // Finish registration: verify the attestation against the stored challenge and persist the credential.
  app.post('/account/passkeys/register/verify', { config: authRl },async (req, reply) => {
    const userId = await requireAccountSession(req);
    const body = PasskeyRegisterVerifyBody.parse(req.body);
    const ch = await passkeyRepo.consumeChallenge(body.handle, 'reg');
    // The challenge must exist, be unexpired, and have been issued to THIS user.
    if (!ch || ch.userId !== userId) throw new UnauthorizedError('passkey registration expired — please try again');
    let verification;
    try {
      verification = await verifyRegistration({ rp: rpFor(req), response: body.response as unknown as RegistrationResponseJSON, expectedChallenge: ch.challenge });
    } catch {
      throw new ForbiddenError('could not verify this passkey');
    }
    if (!verification.verified || !verification.registrationInfo) throw new ForbiddenError('could not verify this passkey');
    const { credential, credentialDeviceType, credentialBackedUp } = verification.registrationInfo;
    await passkeyRepo.create({
      id: credential.id,
      userId,
      publicKey: encodePublicKey(credential.publicKey),
      counter: credential.counter,
      transports: credential.transports,
      deviceType: credentialDeviceType,
      backedUp: credentialBackedUp,
      name: body.name,
      // Record the rpID this ceremony actually bound the credential to. The browser will only ever
      // offer the passkey back on this same rpID, so without it a user reaching the instance on a
      // second hostname gets "no passkey available" with nothing able to explain why.
      rpId: rpFor(req).rpID,
    });
    return reply.code(201).send({ id: credential.id, name: body.name });
  });

  app.get('/account/passkeys', { config: rl(30) }, async (req, reply) => {
    const userId = await requireAccountSession(req);
    return reply.send({ items: await passkeyRepo.listForUser(userId) });
  });

  app.patch('/account/passkeys/:id', { config: authRl },async (req: FastifyRequest<{ Params: { id: string } }>, reply) => {
    const userId = await requireAccountSession(req);
    const { name } = PasskeyRenameBody.parse(req.body);
    if (!(await passkeyRepo.rename(userId, req.params.id, name))) throw new NotFoundError('passkey not found');
    return reply.code(204).send();
  });

  app.delete('/account/passkeys/:id', { config: authRl },async (req: FastifyRequest<{ Params: { id: string } }>, reply) => {
    const userId = await requireAccountSession(req);
    if (!(await passkeyRepo.remove(userId, req.params.id))) throw new NotFoundError('passkey not found');
    return reply.code(204).send();
  });

  // ---- Passwordless passkey login (no session) ----

  // Usernameless: returns authentication options for a DISCOVERABLE credential + a challenge handle.
  // No user is named, so there is no account-existence oracle.
  app.post('/auth/passkey/options', { config: authRl },async (req, reply) => {
    const options = await authenticationOptions({ rp: rpFor(req), allow: [] });
    const handle = await passkeyRepo.createChallenge('auth', options.challenge, null);
    return reply.send({ options, handle });
  });

  // Verify the assertion. The credential identifies the user; on success we either issue a session or,
  // if that user also has TOTP, hand back an MFA ticket — TOTP gates on TOP of a passkey (by design).
  app.post('/auth/passkey/verify', { config: authRl },async (req, reply) => {
    const body = PasskeyAuthVerifyBody.parse(req.body);
    const ch = await passkeyRepo.consumeChallenge(body.handle, 'auth');
    if (!ch) throw new UnauthorizedError('passkey sign-in expired — please try again');
    const credId = (body.response as { id: string }).id;
    const passkey = await passkeyRepo.getById(credId);
    if (!passkey) throw new UnauthorizedError('unrecognized passkey');
    let verification;
    try {
      verification = await verifyAuthentication({
        rp: rpFor(req),
        response: body.response as unknown as AuthenticationResponseJSON,
        expectedChallenge: ch.challenge,
        credential: { id: credId, publicKey: passkey.publicKey, counter: passkey.counter, transports: passkey.transports },
      });
    } catch {
      throw new UnauthorizedError('passkey verification failed');
    }
    if (!verification.verified) throw new UnauthorizedError('passkey verification failed');
    await passkeyRepo.recordUse(credId, verification.authenticationInfo.newCounter);
    if (await mfaRepo.isTotpEnabled(passkey.userId)) {
      const ticket = await mfaRepo.createLoginTicket(passkey.userId);
      return reply.send({ mfaRequired: true, ticket });
    }
    await issueSessionCookie(reply, passkey.userId);
    return reply.send({ userId: passkey.userId });
  });

  // ---- OIDC single sign-on (the platform as an OIDC Relying Party) ----
  // Redirect-based, so failures redirect back to the SPA with `?oidc_error=` rather than returning
  // JSON. `/auth/config` is unauthenticated so the login screen knows which buttons to show.
  // Returns the reply (Fastify's documented idiom: always `return reply.send()/redirect()` from an
  // async handler, never fire-and-forget) so `return oidcErrorRedirect(…)` resolves the handler WITH
  // the in-flight send. The previous void-discard resolved the handler with `undefined` while the
  // send was still starting, so Fastify's wrapThenable race-guard sent a SECOND reply — an unhandled
  // ERR_HTTP_HEADERS_SENT rejection on every OIDC error path (10 per test run).
  const oidcErrorRedirect = (reply: FastifyReply, code: string): FastifyReply =>
    reply.redirect(`/?oidc_error=${encodeURIComponent(code)}`);

  app.get('/auth/config', { config: rl(60) }, async (_req, reply) => {
    // ONE snapshot of the settings row drives the provider buttons AND the admin-panel branding the
    // (pre-auth) login screen needs to skin itself.
    const { stored, updatedAtMs } = await instanceSettingsRepo.getStoredWithUpdatedAt();
    // The logo is MUTABLE, so bust the cache with the row's mtime rather than relying on ETag infra.
    const logoUrl = stored.platformLogo ? `/branding/logo?v=${updatedAtMs}` : null;
    return reply.send({
      oidcProviders: (stored.oidcProviders ?? []).filter((p) => p.enabled).map((p) => ({ id: p.id, label: p.label })),
      branding: {
        name: stored.platformName ?? DEFAULT_PLATFORM_NAME,
        primary: stored.brandPrimary ?? DEFAULT_BRAND_PRIMARY,
        secondary: stored.brandSecondary ?? DEFAULT_BRAND_SECONDARY,
        logoUrl,
      },
      // The admin-set WebGL background (or null), needed pre-auth so the login screen renders it too.
      platformBackground: stored.platformBackground ?? null,
    });
  });

  // The uploaded admin-panel logo (unauthenticated — the login screen + favicon need it pre-auth).
  // Mutable, so `no-store`; the URL is cache-busted with `?v=<mtime>`. nosniff is set globally.
  app.get('/branding/logo', { config: rl(60) }, async (_req, reply) => {
    const logo = await instanceSettingsRepo.getLogo();
    if (!logo) return reply.code(404).send();
    return reply.type(logo.mime).header('cache-control', 'no-store').send(Buffer.from(logo.data, 'base64'));
  });

  // Step 1: build the IdP authorization URL, persist the single-use state, and redirect there.
  app.get('/auth/oidc/:id/start', { config: authRl },async (req: FastifyRequest<{ Params: { id: string } }>, reply) => {
    const providerId = req.params.id;
    try {
      const provider = await instanceSettingsRepo.getEnabledOidcProvider(providerId);
      if (!provider) return oidcErrorRedirect(reply, 'unknown_provider');
      const start = await startOidcAuth(provider, oidcRedirectUri(req, providerId));
      await oidcRepo.createLoginState({ state: start.state, providerId, nonce: start.nonce, pkceVerifier: start.codeVerifier });
      return reply.redirect(start.url);
    } catch (err) {
      req.log.warn({ err, providerId }, 'oidc start failed');
      return oidcErrorRedirect(reply, 'provider_unavailable');
    }
  });

  // Step 2: validate the callback, resolve/provision the user (existing-or-invited only), then issue
  // a session — or an MFA ticket when the user has TOTP (TOTP gates on top of OIDC).
  app.get('/auth/oidc/:id/callback', { config: authRl },async (req: FastifyRequest<{ Params: { id: string }; Querystring: { state?: string } }>, reply) => {
    const providerId = req.params.id;
    try {
      const provider = await instanceSettingsRepo.getEnabledOidcProvider(providerId);
      if (!provider) return oidcErrorRedirect(reply, 'unknown_provider');
      const state = req.query.state;
      if (!state) return oidcErrorRedirect(reply, 'invalid_state');
      const stored = await oidcRepo.consumeLoginState(state, providerId);
      if (!stored) return oidcErrorRedirect(reply, 'invalid_state');

      const currentUrl = new URL(req.url, oidcPublicBase(req));
      let claims;
      try {
        claims = await completeOidcAuth(provider, currentUrl, { state, nonce: stored.nonce, codeVerifier: stored.pkceVerifier });
      } catch (err) {
        if (!(err instanceof OidcError)) throw err;
        req.log.warn({ err, providerId }, 'oidc callback verification failed');
        return oidcErrorRedirect(reply, 'verification_failed');
      }

      const resolution = await resolveOidcUser(
        db,
        oidcRepo,
        { issuer: claims.iss, subject: claims.sub, email: claims.email, emailVerified: claims.emailVerified },
      );
      if (!resolution.ok) return oidcErrorRedirect(reply, resolution.reason);

      if (await mfaRepo.isTotpEnabled(resolution.userId)) {
        // The ticket remembers that this sign-in began here, so the step that completes it can do
        // what the line below does for an account without a second factor.
        const ticket = await mfaRepo.createLoginTicket(resolution.userId, { viaSso: true });
        return reply.redirect(`/?mfa_ticket=${encodeURIComponent(ticket)}`);
      }
      await completedSsoSignIn(req, resolution.userId);
      await issueSessionCookie(reply, resolution.userId);
      return reply.redirect('/');
    } catch (err) {
      req.log.error({ err, providerId }, 'oidc callback failed');
      return oidcErrorRedirect(reply, 'sign_in_failed');
    }
  });

  // ---- Instance admin settings (global mail / hCaptcha / enabled form modes) ----
  // Not org/project-scoped: gated on the instance-admin email allowlist. Secrets
  // are encrypted at rest and never returned (the read view masks them).
  app.get('/admin/settings', { config: rl(30) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const stored = await instanceSettingsRepo.getStored();
    return reply.send({
      settings: maskInstanceSettings(stored),
      // Whether the cookie secret is pinned via the COOKIE_SECRET env (rotation is then disabled).
      cookieSecretPinned,
    });
  });

  // Rotate the session-cookie signing key. Takes effect immediately: every existing session cookie stops
  // verifying, so all users (including this admin) must sign in again. Refused when pinned via env.
  app.post('/admin/cookie-secret/rotate', { config: rl(20) }, async (req, reply) => {
    const userId = await requireInstanceAdmin(req);
    if (cookieSecretPinned) {
      return reply.code(409).send({ error: 'the session signing key is pinned via the COOKIE_SECRET environment variable and cannot be rotated here' });
    }
    currentCookieSecret = await instanceSettingsRepo.rotateCookieSecret();
    app.log.info({ userId }, 'session signing key rotated');
    // The caller's own cookie is now invalid too — clear it so the browser drops the dead cookie
    // immediately (don't rely on a follow-up 401). Match the set-time attributes (incl. the __Host- name).
    reply.clearCookie(sessionCookie, { path: '/', secure: opts.secureCookies ?? false, sameSite: 'strict' });
    return reply.send({ ok: true });
  });

  // Tests the INSTANCE SMTP by opening a real session and authenticating, sending nothing. Form
  // delivery is best-effort by design — the visitor is thanked whether or not the mail leaves — so
  // this is the only place an admin can find out their SMTP is broken before leads go missing.
  app.post('/admin/settings/smtp/test', { config: rl(10) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const stored = await instanceSettingsRepo.getStored();
    if (!stored.smtp) return reply.code(404).send({ error: 'no instance SMTP is configured' });
    // SMTP, not deploy: `assertDeployHostAllowed` here made SW_SMTP_ALLOWED_HOSTS a no-op on the
    // instance surface while looking like enforcement. The stored host can also predate an
    // allowlist being configured, which is why it is re-checked at use rather than trusted.
    assertSmtpHostAllowed(stored.smtp.host);
    const config: TransportConfig = { host: stored.smtp.host, port: stored.smtp.port, secure: stored.smtp.secure };
    let password: string | null;
    try {
      password = await instanceSettingsRepo.getSmtpPassword();
    } catch {
      return reply.send({ ok: false, error: 'The stored password could not be decrypted — re-enter it and save.' });
    }
    if (stored.smtp.user && password) config.auth = { user: stored.smtp.user, pass: password };
    return reply.send(await verifySmtpConnection(config));
  });

  // Sends a REAL message through the instance SMTP. Separate from the connection test above because
  // a successful login proves nothing about whether mail arrives — a rejected sender address or an
  // SPF/DKIM failure both pass `verify()` and then silently swallow every lead.
  app.post('/admin/settings/smtp/send-test', { config: rl(5) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const { to } = SmtpSendTestBodySchema.parse(req.body ?? {});
    const recipient = await resolveSmtpTestRecipient(req, to);
    const stored = await instanceSettingsRepo.getStored();
    if (!stored.smtp) return reply.code(404).send({ error: 'no instance SMTP is configured' });
    assertSmtpHostAllowed(stored.smtp.host);
    const config: TransportConfig = { host: stored.smtp.host, port: stored.smtp.port, secure: stored.smtp.secure };
    let password: string | null;
    try {
      password = await instanceSettingsRepo.getSmtpPassword();
    } catch {
      return reply.send({ ok: false, error: 'The stored password could not be decrypted — re-enter it and save.' });
    }
    if (stored.smtp.user && password) config.auth = { user: stored.smtp.user, pass: password };
    const result = await sendSmtpTestMessage(config, {
      to: recipient,
      fromEmail: stored.smtp.fromEmail,
      ...(stored.smtp.fromName ? { fromName: stored.smtp.fromName } : {}),
      origin: 'the instance mail settings',
    });
    return reply.send({ ...result, to: recipient });
  });

  // Instance-wide undelivered count. A broken GLOBAL SMTP breaks every project at once, and an
  // admin looking at the mail settings is exactly the person who can fix it — so the number belongs
  // next to those settings, not only inside each project's inbox.
  app.get('/admin/submissions/undelivered', { config: rl(60) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    return reply.send(await submissionsRepo.undeliveredSummary());
  });

  app.put('/admin/settings', { config: rl(30) }, async (req, reply) => {
    const userId = await requireInstanceAdmin(req);
    const input = InstanceSettingsInputSchema.parse(req.body);
    // Additional origins are checked against the RUNTIME config (the canonical scheme, the hosted-sites
    // domain) which the schema cannot see. Both rules exist because the failure is otherwise silent and
    // self-inflicted from this very form — see validateAdditionalOrigins.
    if (input.additionalOrigins) {
      const reason = validateAdditionalOrigins(input.additionalOrigins, {
        ...(canonicalOrigin ? { canonical: canonicalOrigin } : {}),
        ...(sitesDomain ? { sitesDomain } : {}),
      });
      if (reason) return reply.code(400).send({ error: reason });
      input.additionalOrigins = dedupeAdditionalOrigins(input.additionalOrigins, canonicalOrigin);
    }
    try {
      const settings = await instanceSettingsRepo.put(input);
      // Refresh the cached HSTS policy from the just-written settings (non-secret, surfaced as-is) so the
      // security-headers hook reflects the change on the next request — no second DB read. NOTE: this is a
      // single-process cache (like currentCookieSecret / the render pool / preview store — this app is
      // single-container by design); a multi-replica deployment would need cross-replica invalidation.
      hstsPolicy = settings.hsts ?? { ...DEFAULT_HSTS };
      frameAncestors = frameAncestorsFor(settings.embedding);
      shareFrameAncestors = shareFrameAncestorsFor(settings.shareEmbedding);
      sitesDomainNoindex = settings.sitesDomainNoindex;
      additionalOrigins = settings.additionalOrigins ?? [];
      // Apply a log-level change live (pino's level is mutable) so an admin can dial verbosity without a
      // restart. On CLEAR (settings.logLevel undefined) fall back to the raw ENV level (not opts.logLevel,
      // which has any prior stored value baked in at boot). Only meaningful when the logger is active.
      if (opts.logger) app.log.level = settings.logLevel ?? opts.envLogLevel ?? 'info';
      // Audit trail for an instance-wide config change (userId only — no PII).
      app.log.info({ userId }, 'instance settings updated');
      return reply.send({ settings });
    } catch (err) {
      if (err instanceof EncryptionUnavailableError) {
        return reply.code(503).send({ error: err.message });
      }
      if (err instanceof InvalidOidcConfigError) {
        return reply.code(400).send({ error: err.message });
      }
      throw err;
    }
  });

  // Storage introspection for the System-Settings "Storage & backups" panel: the live DB size (incl. its
  // WAL sidecars) + the pre-migration snapshot count/size. Admin-only.
  app.get('/admin/storage', { config: rl(30) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const dbBytes = await dbSizeBytes(opts.databaseUrl ? dbFilePath(opts.databaseUrl) : null);
    const backups = opts.dataDir ? await backupsSummary(backupsDir(opts.dataDir)) : { count: 0, bytes: 0 };
    // The built-in statistics live in their own file beside the database.
    const statsBytes = await dbSizeBytes(dbFilePath(statsDbUrl));
    return reply.send({ dbBytes, statsBytes, backups });
  });

  // The data folder's size by area, for the same panel. Its own route: walking a large instance's files takes
  // seconds, and the figures above should not wait for it. A walk is shared while it runs and for half a minute
  // after it began, because reading every file competes with serving them. A purge starts a new generation, so
  // figures counted before it are never handed out after it.
  let dataFolderWalk: { gen: number; startedAt: number; walk: Promise<DataFolderUsage> } | null = null;
  let dataFolderGen = 0;
  app.get('/admin/storage/data-folder', { config: rl(10) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    if (!opts.dataDir) return reply.send({ usage: null });
    const now = Date.now();
    if (!dataFolderWalk || dataFolderWalk.gen !== dataFolderGen || now - dataFolderWalk.startedAt > DATA_FOLDER_REUSE_MS) {
      const walk = dataFolderUsage(opts.dataDir);
      dataFolderWalk = { gen: dataFolderGen, startedAt: now, walk };
      // A failed walk is not handed to the next caller.
      walk.catch(() => {
        if (dataFolderWalk?.walk === walk) dataFolderWalk = null;
      });
    }
    return reply.send({ usage: await dataFolderWalk.walk });
  });

  // Reap pre-migration snapshots on demand, keeping the newest `keepLast` (default 1). Admin-only; the DB
  // itself is NEVER touched — only the *.pre-migration.bak files under <dataDir>/backups.
  const PurgeBackupsBody = z.object({ keepLast: z.number().int().min(1).max(100).default(1) });
  app.post('/admin/backups/purge', { config: rl(10) }, async (req, reply) => {
    const userId = await requireInstanceAdmin(req);
    const { keepLast } = PurgeBackupsBody.parse(req.body ?? {});
    if (!opts.dataDir) return reply.send({ removed: 0, count: 0, bytes: 0 });
    const result = await purgeBackups(backupsDir(opts.dataDir), keepLast, (m) => app.log.info({ userId }, m));
    dataFolderGen += 1;
    app.log.info({ userId, removed: result.removed, keepLast }, 'backups purged');
    return reply.send(result);
  });

  // ---- Database integrity: an operator-run sweep for rows that exist but cannot be reached, plus the
  // narrow set of repairs safe to offer for what it finds. Admin-only. The check NEVER writes; repairs
  // are a separate, explicit call. Nothing here runs on a schedule — an automatic repair would turn a
  // display bug into data loss, so the decision stays with a person.
  //
  // Streamed over SSE because a full sweep touches every content row of every project: the client shows
  // real per-check progress instead of an indefinite spinner. `event: progress` per check, then
  // `event: done` with the report, or `event: error`.
  app.post('/admin/integrity/stream', { config: rl(10) }, async (req, reply) => {
    const userId = await requireInstanceAdmin(req);
    reply.hijack();
    const raw = reply.raw;
    raw.writeHead(200, {
      'content-type': 'text/event-stream; charset=utf-8',
      'cache-control': 'no-cache, no-transform',
      connection: 'keep-alive',
      'x-accel-buffering': 'no', // no proxy buffering, so each check flushes as it completes
    });
    const send = (event: string, data: unknown): void => {
      raw.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    try {
      const report = await checkDatabaseIntegrity(db, (p) => send('progress', p));
      app.log.info({ userId, ok: report.ok, issues: report.issues.length, ms: report.durationMs }, 'database integrity check');
      send('done', report);
    } catch (err) {
      app.log.error({ userId, errMsg: err instanceof Error ? err.message : String(err) }, 'database integrity check failed');
      send('error', { message: 'the integrity check could not complete' });
    } finally {
      raw.end();
    }
  });

  const IntegrityActionBody = z.object({
    action: z.enum(INTEGRITY_ACTION_IDS),
    projectId: z.string().min(1).max(64),
    subject: z.string().max(200),
    targetDataset: z.string().max(200).optional(),
  });

  // Apply ONE repair. Each action re-derives its target set from the live DB (a report can be minutes
  // old), and destructive ones tombstone every row first so they stay restorable from History.
  app.post('/admin/integrity/repair', { config: rl(20) }, async (req, reply) => {
    const userId = await requireInstanceAdmin(req);
    const body = IntegrityActionBody.parse(req.body);
    const result = await runIntegrityAction(db, contentRepo, userId, body);
    app.log.warn({ userId, ...body, changed: result.changed }, 'database integrity repair applied');
    return reply.send(result);
  });

  // Apply MANY repairs in one request — the modal's "Fix all issues". It was one /repair call per issue,
  // and that route's 20/min limit is the right size for a person clicking but not for a report with
  // dozens of findings: Fix all 429'd partway and left the rest undone. The client sends exactly the
  // repairs the operator confirmed; each is re-verified like a single one, runs in order (the modal
  // puts repairs that add or re-point before ones that remove), and fails on its own — an issue an
  // earlier repair already resolved refuses harmlessly and must not stop the rest.
  const INTEGRITY_REPAIR_BATCH_MAX = 200;
  const IntegrityBatchBody = z.object({ repairs: z.array(IntegrityActionBody).min(1).max(INTEGRITY_REPAIR_BATCH_MAX) });
  // One batch at a time per instance. Repairs re-verify, so an overlap would mostly refuse harmlessly,
  // but two read-then-write repairs of the same issue racing is not worth allowing for a button that
  // an operator presses once — and a second batch would only queue more whole-project reads behind it.
  let integrityBatchRunning = false;
  app.post('/admin/integrity/repair-batch', { config: rl(10) }, async (req, reply) => {
    const userId = await requireInstanceAdmin(req);
    const parsed = IntegrityBatchBody.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: `invalid request — repairs (1-${INTEGRITY_REPAIR_BATCH_MAX}) are required` });
    }
    if (integrityBatchRunning) return reply.code(409).send({ error: 'repairs are already being applied — wait for them to finish' });
    integrityBatchRunning = true;
    try {
      const results: Array<
        { action: string; projectId: string; subject: string } & ({ ok: true; changed: number; message: string } | { ok: false; error: string })
      > = [];
      for (const repair of parsed.data.repairs) {
        const at = { action: repair.action, projectId: repair.projectId, subject: repair.subject };
        try {
          const result = await runIntegrityAction(db, contentRepo, userId, repair);
          // The same audit line per repair as the single route — a batch must not hide what it touched.
          app.log.warn({ userId, ...at, changed: result.changed }, 'database integrity repair applied');
          results.push({ ...at, ok: true, changed: result.changed, message: result.message });
        } catch (err) {
          // A refusal (gone, already resolved, nothing left) carries a message meant for the operator, and
          // so does stored data that no longer validates; anything else is logged here and reported
          // generically, never as a raw internal error.
          const known = err instanceof ConflictError || err instanceof NotFoundError;
          const invalid = err instanceof z.ZodError ? err.issues[0] : undefined;
          if (!known && !invalid) {
            app.log.error({ userId, ...at, errMsg: err instanceof Error ? err.message : String(err) }, 'database integrity repair failed');
          }
          const error = known
            ? (err as Error).message
            : invalid
              ? `the stored data does not pass validation (${invalid.path.join('.') || 'value'}: ${invalid.message})`
              : 'the repair could not be applied';
          results.push({ ...at, ok: false, error });
        }
      }
      return reply.send({ results });
    } finally {
      integrityBatchRunning = false;
    }
  });

  // Verify the platform AI provider — connectivity + model. Tests the just-typed key if present, else
  // the stored one. Admin-only; heavily rate-limited (it makes an outbound provider call).
  app.post('/admin/settings/ai/test', { config: rl(10) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const input = AiTestBodySchema.parse(req.body);
    const stored = await instanceSettingsRepo.getAiConfig();
    const apiKey = input.apiKey ?? stored?.apiKey ?? undefined;
    if (!apiKey) return reply.send({ ok: false, model: input.model ?? '', error: 'Enter an API key to test.' });
    return reply.send(await testAiProvider({ provider: input.provider, apiKey, model: input.model, baseUrl: input.baseUrl }));
  });

  // Verify a stock-image provider key with a minimal search. Tests the just-typed key if present, else
  // the stored one. Admin-only; heavily rate-limited.
  const StockTestBody = z.object({ provider: StockKeyedProviderSchema, key: z.string().min(1).max(512).optional() });
  app.post('/admin/settings/stock/test', { config: rl(10) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const body = StockTestBody.safeParse(req.body);
    if (!body.success) return reply.code(400).send({ error: 'invalid provider' });
    return reply.send(await stockService.testKey(body.data.provider, body.data.key));
  });

  // Introspection for a project API key: a bearer client (the CLI / MCP bridge)
  // learns the scope it was granted — which project to address and what it may do —
  // without being pre-configured with those ids. Reveals only the token's OWN scope;
  // never a secret. Bearer-only (a session has no single project scope).
  app.get('/api-key/self', { config: rl(30) }, async (req, reply) => {
    const bearer = bearerToken(req);
    if (bearer === undefined) throw new UnauthorizedError('API key required');
    // Reject ambiguous dual-credential requests, consistent with resolveProject.
    if (sessionToken(req) !== undefined) {
      throw new UnauthorizedError('supply either a session cookie or a Bearer token, not both');
    }
    // A member token has no single project: it reports its capabilities and says so with `kind`, and
    // the client asks GET /projects for what it can reach.
    const memberToken = await memberTokenOf(req);
    if (memberToken) {
      return reply.send({
        kind: 'member',
        capabilities: memberToken.capabilities,
        agentInstructions: await instanceSettingsRepo.getEffectiveAgentInstructions(),
      });
    }
    const key = await apiKeyOf(req);
    if (!key) throw new UnauthorizedError('invalid or expired API key');
    return reply.send({
      kind: 'project',
      projectId: key.projectId,
      role: key.role,
      capabilities: key.capabilities,
      // The agent's system instructions (admin override or built-in default) — the MCP bridge
      // sets these as the server's `instructions`. Not secret; readable by any valid token.
      agentInstructions: await instanceSettingsRepo.getEffectiveAgentInstructions(),
    });
  });

  // Session-only project access for management ops (invites, members). Resolves the caller's
  // effective project role (platform admin → owner) and, when `ownerOnly`, requires owner. A Bearer
  // token must never reach these interactive operations.
  //
  // `memberCapability` opens a route to a MEMBER token that holds it. Omitted (the default), the route
  // stays session-only for every kind of bearer — which is how issuing a password for a human account
  // remains an interactive decision even for a token that may otherwise manage members.
  async function requireProjectAccess(
    req: FastifyRequest,
    projectId: string,
    ownerOnly: boolean,
    memberCapability?: MemberTokenCapability,
  ): Promise<ProjectContext> {
    const memberToken = memberCapability ? await memberTokenOf(req) : null;
    if (memberToken && memberCapability) {
      const { ctx } = await memberTokenProject(memberToken, projectId, memberCapability);
      if (ownerOnly && ctx.role !== 'owner') throw new ForbiddenError('insufficient role for this operation');
      return ctx;
    }
    if (bearerToken(req) !== undefined) {
      throw new ForbiddenError('this operation requires an interactive session');
    }
    const userId = await requireUserId(req);
    const role = await resolveProjectRole(db, userId, projectId);
    if (!role) throw new ForbiddenError('you do not have access to this project');
    if (ownerOnly && role !== 'owner') throw new ForbiddenError('insufficient role for this operation');
    return { userId, role, projectId, actor: 'user' }; // session-only path (bearer rejected above)
  }

  app.get('/projects', { config: rl(60) }, async (req, reply) => {
    // A member token lists what its owner can reach — how automation finds the projects it manages.
    const { userId, token } = await sessionUserOrMemberToken(req);
    if (token) requireTokenCapability(token, 'content:read');
    const access = await listProjectAccessForUser(db, userId);
    // The favicon + production URL for each project, batch-read in one query, for the project selector.
    const cards = await projectCardsFor(db, access.map((a) => a.projectId));
    // Map to the project shape the editor expects (id/name/slug + role) plus the selector display card.
    const list = access.map((a) => {
      const card = cards.get(a.projectId);
      return {
        id: a.projectId,
        name: a.projectName,
        slug: a.projectSlug,
        role: a.role,
        ...(card?.iconUrl ? { iconUrl: card.iconUrl } : {}),
        ...(card?.siteUrl ? { siteUrl: card.siteUrl } : {}),
      };
    });
    return reply.send({ projects: list });
  });

  // ---- Platform team (admins/developers). Managed by a platform admin only. ----
  app.get('/admin/users', { config: rl(30) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const users = await listPlatformUsers(db);
    // Only the staff tier (admins/developers) — plain clients are not "platform members".
    const members = users
      .filter((u) => u.platformRole !== null)
      .map((u) => ({ userId: u.userId, email: u.email, role: u.platformRole, createdAt: u.createdAt }));
    return reply.send({ members });
  });

  app.delete<{ Params: { userId: string } }>(
    '/admin/users/:userId',
    { config: rl(20) },
    async (req, reply) => {
      const callerId = await requireInstanceAdmin(req);
      if (req.params.userId === callerId) {
        throw new ForbiddenError('you cannot remove your own platform role');
      }
      // Demote to a plain client (revokes admin/developer staff access).
      await setPlatformRole(db, req.params.userId, null);
      // Member tokens are a staff privilege. They already stop resolving the moment the role is gone;
      // revoking them as well means a later re-promotion does not quietly bring old tokens back.
      await memberTokensRepo.revokeAllForUser(req.params.userId);
      return reply.code(204).send();
    },
  );

  // ---- Deleted (soft-deleted) projects. Listed / restored / permanently reaped by a platform admin. ----
  app.get('/admin/deleted-projects', { config: rl(30) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const deleted = await projects.listDeleted();
    const items = await Promise.all(
      deleted.map(async (p) => ({
        id: p.id,
        name: p.name,
        slug: p.slug,
        deletedAt: p.deletedAt?.toISOString() ?? null,
        // Resolve the deleter's email for display; null if that account is itself gone.
        deletedBy: p.deletedBy ? await getUserEmail(db, p.deletedBy).catch(() => null) : null,
      })),
    );
    return reply.send({ projects: items });
  });

  app.post<{ Params: { id: string } }>(
    '/admin/deleted-projects/:id/restore',
    { config: rl(20) },
    async (req, reply) => {
      await requireInstanceAdmin(req);
      if (req.params.id === GLOBAL_SCOPE_ID) throw new NotFoundError('project not found'); // never the global scope
      const project = await projects.get(req.params.id); // NotFound if absent
      if (!project.deletedAt) throw new NotFoundError('project not found'); // only deleted projects restore
      await projects.restore(req.params.id);
      // Its search engine registrations come back as the delete left them (switches and owners kept): a removal still
      // queued for it is cancelled. In the background, behind any step still running for the project.
      void siteRegistrar.restored(req.params.id);
      // A restored project's verified domains start serving again (the map excludes soft-deleted ones).
      await refreshCustomDomainRoutes();
      return reply.code(204).send();
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/admin/deleted-projects/:id',
    { config: rl(20) },
    async (req, reply) => {
      await requireInstanceAdmin(req);
      const project = await projects.get(req.params.id); // NotFound if absent
      // Only a SOFT-deleted project can be permanently reaped (a live one must be deleted first).
      if (!project.deletedAt) throw new ForbiddenError('only a deleted project can be permanently removed');
      await reapProject(req.params.id);
      return reply.code(204).send();
    },
  );

  app.delete('/admin/deleted-projects', { config: rl(10) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const deleted = await projects.listDeleted();
    // Isolate each reap: one failure must not abort the sweep, and the returned count reflects what
    // actually succeeded (not the pre-loop list length).
    let reaped = 0;
    for (const p of deleted) {
      try {
        await reapProject(p.id);
        reaped += 1;
      } catch (err) {
        app.log.error({ id: p.id, err: err instanceof Error ? err.message : String(err) }, 'reap-all: failed to reap a project');
      }
    }
    return reply.send({ reaped });
  });

  // ---- Invites: staff (platform admin/developer) or a project member joins only by accepting an
  // invite while signed in as the invited email — no direct add, so there is no account-existence
  // oracle and no unaccepted membership. ----
  // Platform staff invites (admin/developer) — platform admin only.
  app.post('/admin/invites', { config: rl(20) }, async (req, reply) => {
    const userId = await requireInstanceAdmin(req);
    const body = InviteBody.parse(req.body);
    // Platform staff invite → developer by default; a platform admin may invite another admin.
    const result = await createInvite(db, userId, { email: body.email, role: body.role ?? 'developer' });
    return reply.code(201).send(result);
  });

  // Approve a pending STAFF invite without the link — the same decision the project surface offers,
  // for admin/developer accounts. Instance-admin only: this grants an instance-wide role.
  app.post<{ Params: { inviteId: string } }>('/admin/invites/:inviteId/approve', { config: rl(20) }, async (req, reply) => {
    const actor = await requireInstanceAdmin(req);
    const result = await approveInvite(db, req.params.inviteId, {
      projectId: null, // platform scope — a project's invite is not reachable from here
      actorUserId: actor,
      generatePassword,
      hashPassword,
    });
    req.log.info({ actor, created: result.created }, 'staff invite approved directly by an admin');
    return reply.send(result);
  });

  // Issue a fresh password for another STAFF account. Instance-admin only, and never your own — an
  // admin changing their own password goes through Account settings, which re-authenticates first;
  // routing it through here would turn a hijacked admin session into a permanent credential.
  app.post<{ Params: { userId: string } }>('/admin/users/:userId/password', { config: rl(10) }, async (req, reply) => {
    const actor = await requireInstanceAdmin(req);
    const target = req.params.userId;
    if (target === actor) throw new ForbiddenError('change your own password in Account settings');
    const role = await getPlatformRole(db, target);
    if (!role) throw new NotFoundError('not a platform staff account');
    const { revokeMemberTokens } = ResetPasswordBody.parse(req.body ?? {});
    const password = generatePassword();
    const { expiresAt: passwordExpiresAt } = await setPasswordAsAdmin(db, target, password);
    // The account's tokens go with its old password unless the admin chose to keep them (a forgotten
    // password, not a compromised one).
    const revokedMemberTokens = revokeMemberTokens === false ? 0 : await memberTokensRepo.revokeAllForUser(target);
    const email = await getUserEmail(db, target);
    req.log.info({ actor, revokedMemberTokens }, 'staff password reset by an admin');
    return reply.send({ email, password, passwordExpiresAt, revokedMemberTokens });
  });

  app.get('/admin/invites', { config: rl(30) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    return reply.send({ invites: await listInvites(db, {}) });
  });

  // Project-scoped client invites (member) — the project owner or a platform admin.
  app.post<{ Params: { projectId: string } }>(
    '/projects/:projectId/invites',
    { config: rl(20) },
    async (req, reply) => {
      // `members:invite`, NOT `members:manage`: an invite becomes a person's own login on this
      // project, which is more than anything else a member token can do (see the schema note).
      const ctx = await requireProjectAccess(req, req.params.projectId, true, 'members:invite');
      const body = InviteBody.parse(req.body);
      const result = await createInvite(db, ctx.userId, {
        email: body.email,
        role: 'member',
        projectId: req.params.projectId,
      });
      // A token granting a login is worth a line in the log: the membership it leads to outlives the
      // token, so this is the only later trace of where that member came from. (No address logged.)
      const viaToken = await memberTokenOf(req);
      if (viaToken) {
        req.log.info(
          { projectId: req.params.projectId, actor: ctx.userId, tokenId: viaToken.tokenId, inviteId: result.invite.id },
          'project invite created by a member token',
        );
      }
      return reply.code(201).send(result);
    },
  );

  app.get<{ Params: { projectId: string } }>(
    '/projects/:projectId/invites',
    { config: rl(30) },
    async (req, reply) => {
      await requireProjectAccess(req, req.params.projectId, true, 'members:manage');
      return reply.send({ invites: await listInvites(db, { projectId: req.params.projectId }) });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/invites/:id',
    { config: rl(20) },
    async (req, reply) => {
      // Require an authenticated caller BEFORE the lookup, so an anonymous one can't probe whether an
      // invite id exists (404 vs 401). A member token must already hold the capability at this point,
      // for the same reason: a token without it learns nothing from the lookup either.
      const memberToken = await memberTokenOf(req);
      if (memberToken) {
        requireTokenCapability(memberToken, 'members:manage');
      } else {
        if (bearerToken(req) !== undefined) {
          throw new ForbiddenError('this operation requires an interactive session');
        }
        await requireUserId(req);
      }
      const invite = await getInvite(db, req.params.id);
      if (!invite) throw new NotFoundError('invite not found');
      // A project invite is revocable by that project's owner (or a platform admin); a platform
      // invite only by a platform admin — and never by a token, which sees it as absent: staff
      // invites grant an instance-wide role and are not a project matter.
      if (invite.projectId) {
        await requireProjectAccess(req, invite.projectId, true, 'members:manage').catch((err: unknown) => {
          // For a token, an invite on a project it cannot reach is the same "not found" as an id
          // that does not exist — otherwise the two answers would tell them apart.
          if (memberToken && err instanceof NotFoundError) throw new NotFoundError('invite not found');
          throw err;
        });
      } else {
        if (memberToken) throw new NotFoundError('invite not found');
        await requireInstanceAdmin(req);
      }
      await revokeInvite(db, req.params.id);
      return reply.code(204).send();
    },
  );

  // Accept an invite (interactive session only — never a Bearer key) for the signed-in
  // user; the repo enforces the email match.
  app.post('/invites/accept', { config: rl(20) }, async (req, reply) => {
    const userId = await requireUserId(req);
    const body = AcceptInviteBody.parse(req.body);
    return reply.send(await acceptInvite(db, userId, body.token));
  });

  // Public peek so the accept screen can show context to a token holder (no auth: they
  // already hold the token; this leaks nothing they were not sent).
  app.get<{ Querystring: { token?: string } }>(
    '/invites/peek',
    { config: rl(30) },
    async (req, reply) => {
      const token = req.query.token;
      if (!token) throw new NotFoundError('invite not found');
      const peek = await peekInvite(db, token);
      if (!peek) throw new NotFoundError('invite not found');
      return reply.send({ invite: peek });
    },
  );

  // Approve a pending invite WITHOUT the link — the admin vouches for the invitee. Creates the account
  // if there is none (returning a temporary password to hand over) and burns the outstanding link, so
  // the same grant cannot also be redeemed from an email later.
  //
  // A member token may do this with `members:invite`: it is the second half of the same act, and the
  // capability already says "gives someone a login". What a token gets beyond a session is nothing —
  // but note what it gets at all: for an address with no account, the new account's password.
  app.post<{ Params: { projectId: string; inviteId: string } }>(
    '/projects/:projectId/invites/:inviteId/approve',
    { config: rl(20) },
    async (req, reply) => {
      const ctx = await requireProjectAccess(req, req.params.projectId, true, 'members:invite');
      const result = await approveInvite(db, req.params.inviteId, {
        projectId: req.params.projectId,
        actorUserId: ctx.userId,
        generatePassword,
        hashPassword,
      });
      const viaToken = await memberTokenOf(req);
      req.log.info(
        {
          projectId: req.params.projectId,
          actor: ctx.userId,
          created: result.created,
          inviteId: req.params.inviteId,
          ...(viaToken ? { tokenId: viaToken.tokenId } : {}),
        },
        viaToken ? 'invite approved directly by a member token' : 'invite approved directly by an admin',
      );
      // The password is in the RESPONSE only — never logged, never stored in the clear, never re-shown.
      return reply.send(result);
    },
  );

  // Issue a fresh password for a project member the admin manages. The plaintext is returned once.
  app.post<{ Params: { projectId: string; userId: string } }>(
    '/projects/:projectId/members/:userId/password',
    { config: rl(10) },
    async (req, reply) => {
      const ctx = await requireProjectAccess(req, req.params.projectId, true);
      const target = req.params.userId;
      // Never your own, as on the staff route: your own password is changed in Account settings, which
      // re-authenticates. Here it would also hold the very session that asked, at a screen wanting a
      // password that is on a panel that session can no longer load.
      if (target === ctx.userId) throw new ForbiddenError('change your own password in Account settings');
      // Managing a project does not make its owner the custodian of an ACCOUNT. If the member holds
      // staff rights or belongs to another client's project, a password minted here would hand over
      // that access too — so it takes a platform admin.
      if (await hasAccessBeyondProject(db, target, req.params.projectId)) {
        await requireInstanceAdmin(req);
      } else {
        // Still has to BE a member of this project — a bare user id is not a licence to reset anyone.
        const members = await listProjectMembers(db, ctx);
        if (!members.some((m) => m.userId === target)) throw new NotFoundError('member not found');
      }
      const { revokeMemberTokens } = ResetPasswordBody.parse(req.body ?? {});
      const password = generatePassword();
      const { expiresAt: passwordExpiresAt } = await setPasswordAsAdmin(db, target, password);
      // Staff reached via a project: same rule as the staff route above.
      const revokedMemberTokens = revokeMemberTokens === false ? 0 : await memberTokensRepo.revokeAllForUser(target);
      const email = await getUserEmail(db, target);
      req.log.info(
        { projectId: req.params.projectId, actor: ctx.userId, revokedMemberTokens },
        'member password reset by an admin',
      );
      return reply.send({ email, password, passwordExpiresAt, revokedMemberTokens });
    },
  );

  // ---- Project members (the project's team) management (owner or platform admin) ----
  app.get<{ Params: { projectId: string } }>(
    '/projects/:projectId/members',
    { config: rl(30) },
    async (req, reply) => {
      const ctx = await requireProjectAccess(req, req.params.projectId, true, 'members:manage');
      return reply.send({ members: await listProjectMembers(db, ctx) });
    },
  );

  app.delete<{ Params: { projectId: string; userId: string } }>(
    '/projects/:projectId/members/:userId',
    { config: rl(20) },
    async (req, reply) => {
      const ctx = await requireProjectAccess(req, req.params.projectId, true, 'members:manage');
      await removeProjectMember(db, ctx, req.params.userId);
      return reply.code(204).send();
    },
  );

  // A bearer is held to a route-level limit here; a session keeps the ceiling it had (the global one).
  // The daily cap bounds how MANY projects a token makes — this bounds how fast it can ask.
  const createProjectRl = {
    rateLimit: { max: (req: FastifyRequest) => (bearerToken(req) !== undefined ? 30 : 200), timeWindow: RL_WINDOW },
  };
  app.post('/projects', { config: createProjectRl }, async (req, reply) => {
    // Project creation is an AGENCY action: only platform staff (admin/developer) may create a project
    // and become its owner. Invited clients are project `member`s and must not self-provision projects.
    // A project key cannot either; a MEMBER token can, with `projects:create` (see requireProjectCreator).
    const creator = await requireProjectCreator(req);
    try {
      const userId = creator.userId;
      const body = CreateProjectBody.parse(req.body);
      // Atomic: the project + the creator's owner membership are written together (never an
      // ownerless, unreachable project).
      const project = await projects.create(body, userId);
      try {
        await creator.settle(project.id);
      } catch (err) {
        // The creation could not be recorded, so it would not count against the token's cap. An
        // uncounted project is exactly what the cap exists to prevent — take it back.
        await projects.remove(project.id).catch((e: unknown) => req.log.warn({ err: e }, 'create rollback failed'));
        throw err;
      }
      const ownerCtx = { userId, projectId: project.id, role: 'owner' as const, actor: creator.actor };
      // The instance-admin's "default locale for new projects" (unset → English) seeds this
      // project's defaultLocale + sole initial locale. See docs/i18n-content-model.md.
      const instance = await instanceSettingsRepo.getStored();
      const newProjectLocale = instance.defaultLocale ?? DEFAULT_NEW_PROJECT_LOCALE;
      // The admin's "default image size cap" (System Settings → New projects); unset → the `xl` rung,
      // 0 → uncapped (no imageUploadCap written, so originals keep full resolution).
      const newProjectImageCap = instance.defaultImageUploadCap ?? THUMB_SIZES[DEFAULT_SIZE];
      // Seed a Corporate Identity with a sensible DEFAULT BRAND COLOR (blue), so DaisyUI
      // components are themed out of the box and the preview looks intentional immediately.
      await contentRepo.put(ownerCtx, 'settings', 'settings', {
        identity: { name: body.name, colors: { primary: '#2563eb' } },
        settings: { defaultLocale: newProjectLocale, locales: [newProjectLocale] },
        // Ship the platform DEFAULT navigation + footer (the nav-header / nav-footer recipes) so a fresh
        // project has a working, data-driven Main Navigation (desktop bar + mobile drawer) out of the box.
        //
        // …and a DEFAULT IMAGE CAP. Uncapped, the retained original of a phone photograph is a 4000px+
        // file that nothing ever serves: delivery tops out at the `xl` thumbnail, so every pixel past
        // that width is disk footprint and publish-time decode cost with no visible benefit. Capping at
        // exactly `xl` is the widest value that costs nothing — the largest variant the site can deliver
        // is still generated from a same-size original, so no delivered image loses a pixel. The
        // instance admin can choose another value (or 0, uncapped) for every project created after.
        //
        // NEW projects only: this is seeded state, not a schema default, so every EXISTING project stays
        // exactly as it was (unset ⇒ uncapped). An owner can raise, lower or clear it in Settings →
        // Website at any time; clearing it restores full-resolution originals for later uploads.
        website: {
          mainNav: GLOBAL_SNIPPET_PARTIALS['nav-header'] ?? '',
          footer: GLOBAL_SNIPPET_PARTIALS['nav-footer'] ?? '',
          ...(newProjectImageCap > 0 ? { imageUploadCap: newProjectImageCap } : {}),
        },
      });
      // Every project starts with a HOME page (the tree root: empty slug → "/", header nav),
      // so the pages list, auto-nav, and the first publish work out of the box. Same scaffold
      // idea as the editor's "Add page" starter: a brand binding + one client-editable region.
      await contentRepo.put(ownerCtx, 'page', 'home', {
        id: 'home',
        path: '',
        title: 'Home',
        // Page content goes inside the skeleton's <main id="page-content"> wrapper, so the source
        // itself uses a neutral <section> (the validator rejects a nested <main>).
        source:
          '<section class="mx-auto max-w-3xl px-6 py-16">\n' +
          '  <h1 class="text-4xl font-bold tracking-tight">{{ company.name }}</h1>\n' +
          '  <p class="mt-4 text-lg opacity-70" data-sw-text="tagline">Welcome — edit this tagline.</p>\n' +
          '</section>\n',
        order: 0,
        nav: { slots: ['header'] },
      });
      // Carry the creator's ROLE, exactly as GET /projects does. Without it the editor's freshly-created
      // project has `role: undefined`, and every owner-gated surface reads as NOT-OWNED until something
      // refetches the list — the Account modal told the creator "open a project you own to manage its
      // access keys" about the project they had just made.
      return reply.code(201).send({ project: { ...project, role: 'owner' as const } });
    } finally {
      await creator.settle(); // no-op once settled above; frees the token's claim if anything threw
    }
  });

  app.get<{ Params: { id: string } }>(
    '/projects/:id',
    async (req, reply) => {
      const { userId, token } = await sessionUserOrMemberToken(req);
      if (token) {
        return reply.send({ project: (await memberTokenProject(token, req.params.id, 'content:read')).project });
      }
      const role = await resolveProjectRole(db, userId, req.params.id);
      if (!role) throw new ForbiddenError('you do not have access to this project');
      const project = await projects.get(req.params.id);
      if (project.deletedAt) throw new NotFoundError('project not found'); // soft-deleted → hidden
      return reply.send({ project });
    },
  );

  app.delete<{ Params: { id: string } }>(
    '/projects/:id',
    { config: rl(20) },
    async (req, reply) => {
      // The reserved global-library scope is not a real, deletable project.
      if (req.params.id === GLOBAL_SCOPE_ID) throw new NotFoundError('project not found');
      // A project may be deleted by its owner or a platform admin (both resolve to owner) — in a
      // session, or with a member token that was given `projects:delete` when it was minted.
      const { userId, token } = await sessionUserOrMemberToken(req);
      const role = token
        ? (await memberTokenProject(token, req.params.id, 'projects:delete')).ctx.role
        : await resolveProjectRole(db, userId, req.params.id);
      if (role !== 'owner') throw new ForbiddenError('insufficient role to delete this project');
      const project = await projects.get(req.params.id);
      if (project.deletedAt) throw new NotFoundError('project not found'); // already deleted
      // SOFT-delete (recoverable): the project leaves every member list, its routes + published site
      // 404, but ALL rows + on-disk artifacts are RETAINED so an instance admin can restore it. The
      // permanent REAP (rows + disk + orphaned client accounts) happens from the admin surface.
      await projects.softDelete(req.params.id, userId);
      // Its site leaves the platform's Google and Bing accounts too (in the background: a search engine may be slow,
      // and the delete must not wait on it). The switches and owners stay: a restored project verifies again from the
      // Search engines tile. A removal that does not get through is queued and tried again from the hourly sweep.
      void siteRegistrar.removeOnDelete(project.id);
      searchPerformance.forgetProject(project.id);
      // A soft-deleted project's site already 404s; its custom domains must stop serving too, or they
      // would be the one remaining way to reach a project the owner believes is gone.
      await refreshCustomDomainRoutes();
      // Drop the in-memory preview-build bookkeeping so a hidden project keeps no stale builds.
      previewBuiltVersion.delete(project.id);
      previewBuilds.delete(project.id);
      previewBuildFail.delete(project.id);
      previewPageFailures.delete(project.id);
      previewProgress.delete(project.id);
      jsonDataCache.delete(project.id);
      return reply.code(204).send();
    },
  );

  // Rename a project's display NAME and/or its SLUG (owner-only). A slug change is a heavier operation:
  // media URLs embed the slug (`/media/<slug>/…`) in content AND on disk. We COPY the media to the new slug
  // dir FIRST (non-destructive — the old dir stays intact), then rewrite every content ref old→new, then
  // flip the project row, then remove the old dir. Copy-first is what keeps it recoverable: because the new
  // dir exists BEFORE any content points at it, no single-step failure ever 404s a media URL. A mid-flight
  // failure can leave a transient inconsistency (some refs rewritten / the row lagging the content), but both
  // dirs resolve so nothing breaks, and a retry heals it (already-rewritten items skip the `includes(from)`
  // guard). It is NOT a fully atomic operation — the row flip can still race a concurrent rename to the same
  // slug (that loser's rename() throws ConflictError; the copy/rewrite it did are orphaned + retryable).
  app.patch<{ Params: { id: string } }>('/projects/:id', { config: rl(20) }, async (req, reply) => {
    if (req.params.id === GLOBAL_SCOPE_ID) throw new NotFoundError('project not found');
    // In a session, or with a member token that was given `projects:rename` when it was minted.
    const { userId, token } = await sessionUserOrMemberToken(req);
    const role = token
      ? (await memberTokenProject(token, req.params.id, 'projects:rename')).ctx.role
      : await resolveProjectRole(db, userId, req.params.id);
    if (role !== 'owner') throw new ForbiddenError('insufficient role to rename this project');
    const body = UpdateProjectBody.parse(req.body);
    const project = await projects.get(req.params.id);
    if (project.deletedAt) throw new NotFoundError('project not found');
    const ctx = { userId, projectId: project.id, role, actor: token ? ('agent' as const) : ('user' as const) };
    const slugChanged = body.slug !== undefined && body.slug !== project.slug;
    // A slug rename touches THREE things — the media directory, every `/media/<slug>/` reference in the
    // project's content, and the project row itself. They must agree: a project whose slug says one thing
    // while its pages say another has every image broken, with no way for the owner to recover. So the two
    // DB mutations commit in ONE transaction, and the only step before it (the file copy) is one whose
    // failure leaves the database completely untouched.
    let updated: Awaited<ReturnType<ProjectRepository['rename']>>;
    if (slugChanged && body.slug) {
      const newSlug = body.slug;
      // ---- PREFLIGHT — every user-correctable failure is raised here, BEFORE anything is mutated.
      // A soft-deleted project still holds its slug until reaped; name that case so the owner has a path
      // to resolution. rename() re-checks inside the transaction, closing the race this pre-check leaves.
      const existing = await projects.getBySlug(newSlug).catch(() => null);
      if (existing) {
        throw new ConflictError(
          existing.deletedAt
            ? 'a deleted project is holding this slug — restore or permanently remove it first'
            : 'a project with this slug already exists',
        );
      }
      // Files first: the rewrite below repoints content at `/media/<newSlug>/`, so those files have to
      // exist by the time it commits. A failure here has touched no content and no project row.
      await mediaStorage?.copyProjectMedia(project.slug, newSlug);
      try {
        updated = await db.transaction(async (tx) => {
          const exec = tx as unknown as typeof db;
          await contentRepo.rewriteMediaSlug(ctx, project.slug, newSlug, exec);
          return projects.rename(project.id, { name: body.name, slug: newSlug }, exec);
        });
      } catch (err) {
        // The transaction rolled back, so the project is intact — but the copied directory is not part of
        // that rollback. Drop it, or a retry would find a populated target dir and the operator would be
        // left guessing whether the previous attempt half-succeeded.
        await mediaStorage
          ?.removeProject(newSlug)
          .catch((cleanupErr: unknown) => app.log.warn({ err: cleanupErr, project: project.id, slug: newSlug }, 'could not remove the copied media dir after a failed slug rename'));
        throw err;
      }
    } else {
      updated = await projects.rename(project.id, { name: body.name, slug: body.slug });
    }
    // Keep the on-site company name (identity.name) in sync with the display name.
    if (body.name && body.name !== project.name) {
      const settings = (await contentRepo.get(ctx, 'settings', 'settings').catch(() => null)) as { identity?: Record<string, unknown> } | null;
      if (settings) await contentRepo.put(ctx, 'settings', 'settings', { ...settings, identity: { ...(settings.identity ?? {}), name: body.name } }, { op: 'put', note: 'project rename' });
    }
    if (slugChanged) {
      // ★ The custom-domain map stores each host's target SLUG, so a rename leaves it pointing at the
      // OLD one — every custom domain would 404 until the next restart. The standing invariant: anything
      // keyed by the slug must move or die when the slug changes.
      await refreshCustomDomainRoutes();
      await mediaStorage?.removeProject(project.slug).catch((err: unknown) => app.log.warn({ err, project: project.id }, 'old media dir cleanup after slug rename failed (orphaned, harmless)'));
      // The BUILT OUTPUT is keyed by slug too, and used to be left behind: the old directory kept a full
      // copy of the site under a slug nothing points at any more. It is unreachable (serving resolves the
      // project's CURRENT slug) but it is not harmless — it is a stale, unserved copy of a customer's
      // content sitting on disk indefinitely, and it accumulates one rename at a time. Measured on a real
      // instance: 46 published directories, 4 of them actually served, and 2 outliving their projects
      // entirely. Both artefacts are DERIVED and rebuild on the next publish, so dropping them costs
      // nothing; failures only warn, because a cleanup must never fail a rename that already committed.
      const staleSlug = project.slug;
      await publishStore
        ?.removeProject(staleSlug)
        .catch((err: unknown) => app.log.warn({ err, project: project.id, slug: staleSlug }, 'stale published site cleanup after slug rename failed (orphaned)'));
      await previewSiteStore
        ?.removeProject(staleSlug)
        .catch((err: unknown) => app.log.warn({ err, project: project.id, slug: staleSlug }, 'stale preview build cleanup after slug rename failed (orphaned)'));
      previewBuiltVersion.delete(project.id);
      previewBuilds.delete(project.id);
      previewProgress.delete(project.id);
      previewPageFailures.delete(project.id);
      jsonDataCache.delete(project.id);
    }
    return reply.send({ project: updated });
  });

  /**
   * REAP a (soft-deleted) project: permanently delete its rows, then its on-disk artifacts, then any
   * CLIENT account left orphaned of every project (never staff). The row delete is the transactional
   * core; on-disk + orphaned-client cleanup is best-effort/post-commit (a failure there must not undo
   * the reap). The published site / preview build / media dirs are all keyed by the (immutable) slug.
   */
  async function reapProject(id: string): Promise<void> {
    if (id === GLOBAL_SCOPE_ID) throw new NotFoundError('project not found'); // never reap the global scope
    const project = await projects.get(id); // NotFound if absent
    const clientIds = await listProjectClientUserIds(db, id); // snapshot BEFORE membership rows go
    const onCleanupError = (what: string) => (err: unknown) =>
      app.log.warn(
        { what, errCode: (err as NodeJS.ErrnoException).code, errMsg: err instanceof Error ? err.message : String(err) },
        'project asset cleanup failed on reap',
      );
    // ★ The statistics' purge record goes in BEFORE anything is destroyed. Statistics live in their own file, so
    // once the row below is gone nothing else says they are this project's; with the record, the hourly sweep
    // forgets them whatever fails from here on (or if the process stops), and however many projects go at once.
    await statsEngine.recordPurge(id);
    // Whatever the soft delete could not remove from Google or Bing goes now, while the rows still say what it was; what
    // still does not get through is queued (it outlives the rows) and tried again from the hourly sweep.
    await siteRegistrar.removeOnPurge(id);
    await projects.remove(id);
    searchPerformance.forgetProject(id);
    try {
      await refreshCustomDomainRoutes();
      await publishStore?.removeProject(project.slug).catch(onCleanupError('publish'));
      await previewSiteStore?.removeProject(project.slug).catch(onCleanupError('preview'));
      await sourceRefStore?.removeProject(project.slug).catch(onCleanupError('source-refs'));
      previewBuiltVersion.delete(project.id);
      previewBuilds.delete(project.id);
      previewBuildFail.delete(project.id);
      previewPageFailures.delete(project.id);
      previewProgress.delete(project.id);
      jsonDataCache.delete(project.id);
      await mediaStorage?.removeProject(project.slug).catch(onCleanupError('media'));
      await reapOrphanedClients(db, clientIds).catch(onCleanupError('orphan-clients'));
    } finally {
      // Whatever threw above, the row is gone: its statistics go now too (and the record covers a failure here).
      invalidateStatsConfig(project.id);
      await statsEngine.forget(project.id).catch(onCleanupError('statistics'));
    }
  }

  // ---- Project content (tenant + project scoped) ----
  type ContentParams = { projectId: string; kind: string; entityId: string };

  // The generic content routes are the incremental authoring API (editor saves,
  // MCP edits). Cap them tighter than the global 200/min — reads generously, writes
  // at 60/min (ample for interactive + agent editing; large imports use the dedicated
  // bundle endpoint, not per-entity PUTs). This bounds a compromised token's ability
  // to flood the site-wide settings (criticalCss/head/scripts) write.
  app.get<{
    Params: Pick<ContentParams, 'projectId' | 'kind'>;
    Querystring: { dataset?: string; summary?: string; limit?: string; offset?: string; q?: string };
  }>(
    '/projects/:projectId/content/:kind',
    { config: rlAgent(120) },
    async (req, reply) => {
      const { ctx, project: proj } = await resolveProject(req, 'content:read');
      const kind = parseGenericKind(req.params.kind);
      // `?q=` SEARCHES (case-insensitive substring over the id + the human-facing fields). Bounded:
      // a search term, not a document — an unbounded string is just a more expensive scan.
      const rawQ = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      if (rawQ.length > MAX_SEARCH_QUERY) return reply.code(400).send({ error: 'invalid `q` query parameter' });
      // An ENTRY id is unique only PER-dataset, so `?dataset=<slug>` scopes the list to one dataset's
      // rows. Validated against the slug charset; ignored for every other (project-global) kind.
      let scope: string | undefined;
      if (kind === 'entry' && req.query.dataset !== undefined) {
        const parsed = DatasetSlugSchema.safeParse(req.query.dataset);
        if (!parsed.success) return reply.code(400).send({ error: 'invalid `dataset` query parameter' });
        scope = parsed.data;
      }
      const filter = { ...(scope === undefined ? {} : { scope }), ...(rawQ ? { q: rawQ } : {}) };
      // `?limit=` PAGINATES. Opt-in, exactly like `?summary=1`: the unpaginated list is the shape
      // every existing caller expects, and silently truncating it would turn a memory problem into a
      // data problem. Measured on a 61-page project: one full list peaked 37 MB and three concurrent
      // peaked 206 MB, so a large project can exhaust a small container through ordinary editing.
      // A paginated caller reads a bounded slice and gets `total` back to walk the rest.
      const rawLimit = Number(req.query.limit);
      const paginate = Number.isFinite(rawLimit) && rawLimit > 0;
      // An UNPAGINATED list is the one path that can exhaust an instance through ordinary editing —
      // no gate, no bound, and every caller (File Manager, render, exports, fonts) uses it. Price it
      // from the stored bytes before reading any, and admit against the ledger like every other
      // expensive path. A paginated caller reads a bounded slice, so it needs no admission for what it
      // MATERIALISES.
      //
      // ★ A SEARCH is admitted even when paginated, because what it costs is not what it returns.
      // `?q=` has no index behind it: SQLite reads and `json_extract`s every row of the kind whatever
      // `limit` says, so `?q=a&limit=1` is a full scan wearing a cheap-looking request. Pricing it by
      // the SCANNED set (the filter WITHOUT `q`) puts it behind the same ledger as every other
      // expensive path, so concurrent searches queue and shed instead of competing for the one CPU
      // this single-container deployment has.
      const scanned = rawQ ? { ...filter, q: undefined } : filter;
      let listReservation: Reservation | undefined;
      if (!paginate || rawQ) {
        const estimate = await contentRepo.estimateListBytes(ctx, kind, scanned) * LIST_AMPLIFICATION;
        if (estimate > LIST_ADMIT_FLOOR_BYTES) listReservation = await admitMemory(estimate, `list ${kind}`);
      }
      try {
      const page = paginate
        ? await contentRepo.listPaged(ctx, kind, {
            limit: Math.min(rawLimit, CONTENT_PAGE_MAX),
            offset: Number(req.query.offset) || 0,
            ...filter,
          })
        : null;
      const items = page ? page.items : await contentRepo.list(ctx, kind, filter);
      // `?summary=1` drops the heavy BODY fields (a page's `source` + `data`, a template/snippet `source`,
      // an entry's `values`) and describes them instead. A full page list carries every page's Handlebars
      // source — 337 KB for a 22-page imported site, past the MCP tool-output ceiling — so listing the
      // pages of a real site was impossible without it. Opt-IN here (no change for existing callers); the
      // MCP `list_pages` tool opts in by default because `get_page` already exists for the body.
      const wantSummary = req.query.summary === '1' || req.query.summary === 'true';
      // Every PAGE carries the signed DRAFT-preview URL that shows it. Publishing is not the way to look at
      // a page — most projects have no deploy target, so there is no live URL at all (see hostingState) —
      // and an agent with no viewable address either guesses one or reports work it has never seen. The
      // signature is one HMAC for the whole list, composed with each page's own path.
      const previewBase = kind === 'page' ? (draftPreviewBase(proj.id) ?? '') : '';
      // byId comes from the RAW list (before any summarising) so the parent chain is always complete.
      const pageById = previewBase ? pagesById(items as Page[]) : undefined;
      // The RAW row decides, not the summarised one: summarizeContentList may drop `kind`, and a
      // `kind:"link"` nav placeholder must not be handed a URL (see pagePreviewUrl).
      const withPreview = (list: unknown[]): unknown[] =>
        previewBase && pageById
          ? list.map((it) => {
              if (!it || typeof it !== 'object') return it;
              const row = it as Record<string, unknown>;
              const raw = pageById.get(String(row.id));
              const url = raw ? pagePreviewUrl(previewBase, raw, pageById) : null;
              return url ? { ...row, previewUrl: url } : row;
            })
          : list;
      const project = (list: unknown[]): unknown[] =>
        withPreview(wantSummary ? summarizeContentList(kind, list) : list);
      // `page` is only set when the caller asked to paginate, so an existing caller's response shape
      // is byte-identical to before — the extra keys appear only for a caller that opted in.
      return reply.send(
        page
          ? { items: project(items), total: page.total, limit: page.limit, offset: page.offset }
          : { items: project(items) },
      );
      } finally {
        listReservation?.release();
      }
    },
  );

  app.get<{ Params: ContentParams; Querystring: { dataset?: string } }>(
    '/projects/:projectId/content/:kind/:entityId',
    { config: rlAgent(120) },
    async (req, reply) => {
      const { ctx, project: proj } = await resolveProject(req, 'content:read');
      const kind = parseGenericKind(req.params.kind);
      // An `entry` is keyed within its DATASET (its id is only unique per-dataset) — the owning dataset
      // arrives as `?dataset=`; it is required so the right dataset's entry is returned unambiguously.
      const scope = entryScope(kind, req.query.dataset, reply);
      if (scope === undefined) return reply; // 400 already sent
      // `version` is the optimistic-concurrency token: send it back as `If-Match` on the write and the
      // server refuses to let a stale buffer overwrite a change made in between. Also emitted as an
      // `etag` header so ordinary HTTP clients can use the standard mechanism.
      const { item, version } = await contentRepo.getWithVersion(ctx, kind, req.params.entityId, scope);
      reply.header('etag', `"${version}"`);
      // A page comes back with the signed DRAFT-preview URL that renders it — the reliable way to SEE a
      // page, and for a project with no deploy target the only one. Same base as the list route.
      if (kind === 'page' && item && typeof item === 'object') {
        const base = draftPreviewBase(proj.id);
        if (base) {
          // A CHILD page's route needs its ancestors, so read the page list only in that case — the common
          // top-level page resolves from a one-entry map with no extra query.
          const page = item as Page;
          const byId = page.parent
            ? pagesById((await contentRepo.list(ctx, 'page')) as Page[])
            : pagesById([page]);
          const previewUrl = pagePreviewUrl(base, page, byId);
          // null for a `kind:"link"` nav placeholder — omit the field rather than advertise the site root.
          if (previewUrl) return reply.send({ item, previewUrl, version });
        }
      }
      return reply.send({ item, version });
    },
  );

  /**
   * Gives a new ENTRY an `order` so a dataset built by writing rows comes out in the order it was written.
   *
   * ★ WHY (cost a real clone its list order twice over): entries sort by `order ?? +Infinity` with an id
   * tie-break (compareEntryOrder). That is right for the EDITOR, where drag-reorder stamps `order` on every
   * row — but an agent creating rows over the API sets no `order`, so every row ties at +Infinity and the
   * dataset renders ALPHABETICALLY BY ID. Certification badges came out Advisor→Partner→Silver and nine
   * client logos ran a-z; the author only noticed because badges are visually distinctive. A text list would
   * have shipped silently wrong. Documenting the field is not enough — the DEFAULT has to be right.
   *
   * Three cases, cheapest first:
   *  - UPDATE of an existing row → carry its current `order` when the body omits one, so a routine full
   *    replace (the shape put_content encourages) stops silently dropping a hand-dragged position.
   *  - CREATE into a dataset that already uses `order` → append after the highest.
   *  - CREATE into an entirely UNORDERED dataset → freeze the order it renders in TODAY onto the existing
   *    rows, then append. This fires once per legacy dataset; without it the new row would carry an order
   *    while its siblings stayed +Infinity, and a single append would jump to the front of the list.
   */
  async function assignEntryOrder(ctx: ProjectContext, entityId: string, body: unknown): Promise<unknown> {
    if (!body || typeof body !== 'object') return body;
    const incoming = body as { dataset?: unknown; order?: unknown };
    if (typeof incoming.order === 'number') return body; // explicit wins, always
    const dataset = typeof incoming.dataset === 'string' ? incoming.dataset : '';
    if (!dataset) return body; // no dataset → let the schema reject it with its own message
    const siblings = ((await contentRepo.list(ctx, 'entry')) as Entry[]).filter((e) => e.dataset === dataset);
    const existing = siblings.find((e) => e.id === entityId);
    if (existing) return typeof existing.order === 'number' ? { ...body, order: existing.order } : body;
    const ordered = siblings.filter((e) => typeof e.order === 'number');
    if (siblings.length === 0) return { ...body, order: nextOrderAfter([]) };
    if (ordered.length === 0) {
      // The dataset predates ordering entirely: give the existing rows a spaced scale first, so the
      // new entry has somewhere ABOVE them to land (and so the next drag has room between them).
      const sorted = [...siblings].sort(compareEntryOrder);
      const spaced = spacedOrders(sorted.length);
      for (const [i, row] of sorted.entries()) {
        await contentRepo.put(ctx, 'entry', row.id, { ...row, order: spaced[i] });
      }
      return { ...body, order: nextOrderAfter(spaced) };
    }
    // ★ `nextOrderAfter`, never `min(100_000, max + 1)`: `spacedOrders` starts at 65_536, so one
    // re-space puts every sibling past the old ceiling and a clamped append lands the new entry in the
    // MIDDLE of the dataset — silently, because 100_000 is still a valid order.
    return { ...body, order: nextOrderAfter(ordered.map((e) => e.order as number)) };
  }

  // ---- criticalCss PARTIAL write -------------------------------------------------------------
  // `website.criticalCss` is one string, and `?merge=1` deep-merges OBJECTS but replaces strings
  // wholesale — so changing one rule meant re-transmitting the whole stylesheet. Four clone agents
  // independently called this the most tedious mechanic of the job (counted: 6x ~5KB, 6x ~7KB,
  // 6x ~22KB, 11x ~19KB of pure re-send). A NAMED write is an upsert, so repeated edits to the same
  // rule replace in place instead of piling up copies; an unnamed one appends.
  app.post<{ Params: { projectId: string }; Body: { css?: unknown; block?: unknown } }>(
    '/projects/:projectId/critical-css',
    { bodyLimit: CONTENT_BODY_LIMIT, config: rlAgent(60) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:write');
      const css = typeof req.body?.css === 'string' ? req.body.css : null;
      if (css === null) {
        return reply.code(400).send({ error: 'css is required — a string of CSS (send "" with a block to remove that block)' });
      }
      const rawBlock = req.body?.block;
      const block = typeof rawBlock === 'string' && rawBlock !== '' ? rawBlock : undefined;
      if (block !== undefined && !CSS_BLOCK_NAME.test(block)) {
        return reply.code(400).send({
          error: `block "${block}" is not a valid name — letters, digits, "-" and "_", starting with a letter, max 49 chars`,
        });
      }
      // Read → patch → write, guarded by the version read (see PATCH_ATTEMPTS): a settings write that
      // lands in between makes this lose and re-apply, rather than be silently reverted by it.
      const result = await retryOnVersionConflict(async () => {
        const { item, version } = await contentRepo.getWithVersion(ctx, 'settings', SETTINGS_ENTITY_ID).catch((err: unknown) => {
          if (err instanceof NotFoundError) return { item: null, version: '' };
          throw err;
        });
        const settings = item as { website?: { criticalCss?: string } } | null;
        if (!settings) return null;
        const before = settings.website?.criticalCss ?? '';
        const after = applyCriticalCssPatch(before, css, block);
        const next = { ...settings, website: { ...(settings.website ?? {}), criticalCss: after } };
        await contentRepo.put(ctx, 'settings', SETTINGS_ENTITY_ID, next, { expectedVersion: version });
        return { before, after };
      });
      if (!result) return reply.code(404).send({ error: 'no settings to patch — write the full settings object first' });
      const { before, after } = result;
      // A receipt, not the sheet: echoing it back is the very cost this route exists to avoid.
      return reply.send({
        block: block ?? null,
        bytes: after.length,
        bytesBefore: before.length,
        blocks: listCriticalCssBlocks(after),
        changed: after !== before,
      });
    },
  );

  // FIND-AND-REPLACE inside one text field — a page/template/snippet `source`, a chrome slot, the site
  // stylesheet. Those are single strings and `?merge=1` replaces strings wholesale, so a two-line fix to
  // a 20 KB page meant re-sending the whole page (see repo/text-patch.ts). Each edit names the exact
  // text it replaces; the batch is all-or-nothing and validated exactly like a full save.
  const TextPatchBody = z.object({
    field: z.string().min(1).max(64),
    edits: z
      .array(
        z.object({
          old: z.string().min(1, 'old must name the exact text to replace'),
          new: z.string(),
          all: z.boolean().optional(),
        }),
      )
      .min(1)
      .max(50),
  });
  app.post<{ Params: ContentParams }>(
    '/projects/:projectId/content/:kind/:entityId/text-patch',
    { bodyLimit: CONTENT_BODY_LIMIT, config: rlAgent(60) },
    async (req, reply) => {
      const { ctx, apiKey } = await resolveProject(req, 'content:write');
      const kind = parseGenericKind(req.params.kind);
      const { field, edits } = TextPatchBody.parse(req.body);
      // eslint-disable-next-line security/detect-object-injection -- `kind` passed parseGenericKind; a fixed literal map
      const fields = Object.prototype.hasOwnProperty.call(TEXT_PATCH_FIELDS, kind) ? TEXT_PATCH_FIELDS[kind]! : [];
      if (!fields.includes(field)) {
        return reply.code(400).send({
          error: fields.length
            ? `field "${field}" can't be text-patched on a ${kind} — use one of: ${fields.join(', ')}`
            : `a ${kind} has no text field to patch — text patches apply to page/template/snippet "source" and the settings chrome slots + stylesheet`,
        });
      }
      const entityId = kind === 'settings' ? SETTINGS_ENTITY_ID : req.params.entityId;
      // A caller that pinned a version with If-Match LOSES on a race (409); otherwise the edits are
      // re-applied to the newer value — they are anchored on text, so they mean the same thing there.
      const pinned = ifMatchVersion(req.headers['if-match']);
      type Outcome =
        | { status: 'missing' }
        | { status: 'unmatched'; edit: number; found: number; error: string }
        | { status: 'written'; before: string; after: string; replacements: number; version: string };
      const attempt = async (): Promise<Outcome> => {
        let current: { item: unknown; version: string };
        try {
          current = await contentRepo.getWithVersion(ctx, kind, entityId);
        } catch (err) {
          if (err instanceof NotFoundError) return { status: 'missing' };
          throw err;
        }
        const before = readTextField(current.item, field);
        const result = applyTextEdits(before, edits);
        if (!result.ok) return { status: 'unmatched', edit: result.edit, found: result.found, error: result.error };
        // Nothing changed (every `new` equalled its `old`): no write, so no revision and no event.
        if (result.text === before) {
          return { status: 'written', before, after: before, replacements: result.replacements, version: current.version };
        }
        const next = writeTextField(current.item as Record<string, unknown>, field, result.text);
        validateSourceOnSave(kind, next);
        // An edit that writes an element's show time schedules a deploy (schedule/guard.ts).
        if (apiKey && !apiKey.capabilities.includes('deploy') && introducesSchedule(current.item, next)) throw new ForbiddenError(SCHEDULE_NEEDS_DEPLOY);
        const item = await contentRepo.put(ctx, kind, entityId, next, { merged: true, expectedVersion: pinned ?? current.version });
        // Saving a page provisions any Widget it composes — same as a full page write.
        if (kind === 'page') await ensureWidgetDatasets(contentRepo, ctx, (next as { source?: unknown }).source, app.log);
        return { status: 'written', before, after: result.text, replacements: result.replacements, version: contentVersion(item) };
      };
      const outcome = pinned ? await attempt() : await retryOnVersionConflict(attempt);
      if (outcome.status === 'missing') {
        return reply.code(404).send({ error: `no ${kind} "${req.params.entityId}" to patch — create it with a full write first` });
      }
      if (outcome.status === 'unmatched') {
        // Nothing was written. 422: the request is well-formed, the anchors just don't fit the stored text.
        return reply.code(422).send({ error: outcome.error, edit: outcome.edit, found: outcome.found });
      }
      reply.header('etag', `"${outcome.version}"`);
      // A receipt, not the text — echoing the field back is the cost this route exists to avoid.
      return reply.send({
        kind,
        id: entityId,
        field,
        edits: edits.length,
        replacements: outcome.replacements,
        bytes: outcome.after.length,
        bytesBefore: outcome.before.length,
        changed: outcome.after !== outcome.before,
        version: outcome.version,
      });
    },
  );

  /**
   * Advisory font warnings for a SETTINGS write that carries `identity.typography` — a face it names that
   * no font file is served for (see unservedFontWarnings). The write has already landed; this only says
   * why the text will not look as intended. Built for the "third font never loaded" report: an agent set
   * `fontFamilies.mono` (a stack that only NAMES a face), saw a success, and shipped a site in the
   * browser's default serif. Only a write that touches typography pays for the media read.
   */
  async function typographyWarnings(ctx: ProjectContext, body: unknown, stored: Settings): Promise<string[]> {
    const identity = body && typeof body === 'object' ? (body as { identity?: unknown }).identity : undefined;
    if (!identity || typeof identity !== 'object' || (identity as { typography?: unknown }).typography === undefined) return [];
    const typography = stored.identity?.typography;
    if (!typography) return [];
    const library = ((await contentRepo.list(ctx, 'media')) as MediaAsset[]).flatMap((m) =>
      m.kind === 'font' ? [{ id: m.id, family: m.family }] : [],
    );
    const declared = declaredFontFamilies([stored.website?.criticalCss, stored.website?.head].filter((s): s is string => typeof s === 'string').join('\n'));
    return unservedFontWarnings(typography, { declared, library });
  }

  app.put<{ Params: ContentParams; Querystring: { merge?: string; receipt?: string } }>(
    '/projects/:projectId/content/:kind/:entityId',
    { bodyLimit: CONTENT_BODY_LIMIT, config: rlAgent(60) },
    async (req, reply) => {
      const { ctx, apiKey } = await resolveProject(req, 'content:write');
      const kind = parseGenericKind(req.params.kind);
      // `?receipt=1` returns a SHORT confirmation instead of echoing the stored entity back. A settings
      // write echoed ~9 KB of criticalCss + chrome slots + identity on EVERY call, including a one-field
      // `?merge=1` patch — measured at ~60 k tokens of pure echo across one clone. Opt-IN so the editor
      // (which re-hydrates from the response) is unaffected; the MCP tools opt in, since an agent that
      // wants the entity back can just call get_content.
      const wantReceipt = req.query.receipt === '1' || req.query.receipt === 'true';
      // The stored value BEFORE this write (+ the version of that stored row), loaded at most once per
      // attempt and only when something needs it.
      let prior: unknown;
      let priorVersion: string | undefined;
      let priorLoaded = false;
      const loadPrior = async (): Promise<unknown> => {
        if (!priorLoaded) {
          priorLoaded = true;
          // An ENTRY is stored under its dataset SLUG, not the project-global '' scope — read it the same
          // way `put` keys it (from the body), or the lookup misses and a receipt would report a CREATE
          // over an existing row. Merge and the swImport carry are settings/page only, so they are always ''.
          const scope = kind === 'entry' ? String((req.body as { dataset?: unknown } | null | undefined)?.dataset ?? '') : '';
          const read = await contentRepo.getWithVersion(ctx, kind, req.params.entityId, scope).catch((err: unknown) => {
            if (err instanceof NotFoundError) return undefined;
            throw err;
          });
          prior = read?.item;
          priorVersion = read?.version;
        }
        return prior;
      };
      // `?merge=1` PATCHES the existing entity instead of replacing it: the body is a FRAGMENT that is
      // deep-merged into the current value (siblings the fragment omits are kept). Enabled for the kinds
      // where a full replace from a stale/partial snapshot silently DESTROYS data:
      //   - `settings`, the big singleton (a partial write reverts every slot it omits), and
      //   - `page`, where sending {id, path, title, nav} to relabel a nav entry used to wipe `source`,
      //     `status`, `description`, `order`, `parent` AND `data.swImport` (the marker every fidelity
      //     tool requires) with no warning, and
      //   - `entry`, where a row is EDITOR-OWNED but also machine-written. A catalogue sync that only
      //     wants to move a price had to read the row, splice one number in and write it all back — so
      //     every field an operator had edited in between was silently reverted to the snapshot the sync
      //     happened to read. "Small enough to resend whole" is about payload size; the hazard here is
      //     concurrency, and re-sending whole is exactly what loses the other writer's work.
      // Other kinds are id-keyed rows small enough to resend whole, so a partial write there is rejected
      // rather than silently full-replacing. The merged result still goes through the schema in
      // contentRepo.put, so a bad patch fails exactly like a bad full write.
      const wantMerge = req.query.merge === '1' || req.query.merge === 'true';
      // `If-Match` (the `version` from the GET) makes this write LOSE rather than clobber if the entity
      // moved in between — see ContentRepository.put's `expectedVersion`. Absent header = no check, so
      // existing clients are unaffected. `*` is the HTTP idiom for "any existing version": accepted and
      // treated as no check, so the guard is never half-on.
      const pinnedVersion = ifMatchVersion(req.headers['if-match']);
      // A MERGE is a server-side read-modify-write: without a pinned version it is guarded by the version
      // it merged INTO and re-applied if another write lands in between (see PATCH_ATTEMPTS) — before,
      // that other write was silently reverted.
      const guardMerge = wantMerge && pinnedVersion === undefined;
      let item: unknown;
      for (let attempt = 1; ; attempt += 1) {
        priorLoaded = false;
        let body: unknown = req.body;
        if (wantMerge) {
          if (kind !== 'settings' && kind !== 'page' && kind !== 'entry') {
            return reply.code(400).send({ error: `merge (?merge=1) is only supported for the "settings", "page" and "entry" kinds, not "${kind}"` });
          }
          const current = (await loadPrior()) ?? null;
          // Merge needs a base. Settings are seeded on project create and can't be deleted, so that case is a
          // defensive guard; a page merge legitimately misses when the id is wrong or the page is new. Either
          // way return an ACTIONABLE 404 rather than letting a fragment fall through to a full write and fail
          // Zod with a bare "identity: Required" / "path: Required" the agent can't interpret.
          if (!current) {
            return reply.code(404).send({
              error:
                kind === 'settings'
                  ? 'no settings to merge into — write the full settings object first (a plain PUT, without ?merge)'
                  : kind === 'entry'
                    ? `no entry "${req.params.entityId}" in dataset "${String((req.body as { dataset?: unknown } | null | undefined)?.dataset ?? '')}" to merge into — create it with a full write first (without ?merge), and check the fragment carries the right \`dataset\``
                    : `no page "${req.params.entityId}" to merge into — create it with a full write first (without ?merge)`,
            });
          }
          // NORMALISE THE FRAGMENT FIRST. `normalizeEntryValues` folds stray top-level keys into `values`
          // but resolves collisions as `{...folded, ...existing}` — existing WINS. So merging a flat
          // fragment `{dataset, price: 123}` before folding produces `{...current, price: 123}`, and the
          // fold then discards the 123 in favour of the row's current `values.price`: the write reports
          // success and changes nothing. Folding first makes it `{dataset, values:{price:123}}`, which
          // deep-merges into `values` exactly as intended.
          // Same trap for a SETTINGS fragment that still names a reserved text the old flat way
          // (`consent_title`): merged raw it sits beside the stored `consent.title`, and the read-time lift then
          // keeps the stored one, so the new text is dropped. Lifted first, it replaces it.
          const fragment = kind === 'entry' ? normalizeEntryValues(req.body) : kind === 'settings' ? mergeLegacyTranslations(req.body) : req.body;
          body = deepMerge(current, fragment);
        }
        validateSourceOnSave(req.params.kind, body); // fail fast on unsafe Handlebars source (in the MERGED body)
        // A full page REPLACE must not silently drop `data.swImport`. It is importer-owned PROVENANCE the
        // agent never authors, and every fidelity tool (visual_audit / clone_audit / compare_regions /
        // compare_to_source / fidelity_check) refuses to run without it — so one routine metadata write used
        // to make a cloned page permanently un-auditable with no warning. Carried over only when the incoming
        // body OMITS the key entirely; an explicit `data.swImport: null` still clears it (a page that is no
        // longer import-derived can say so).
        if (kind === 'page' && !wantMerge) {
          body = carryImportMarker((await loadPrior()) ?? null, body); // undefined → creating; nothing to carry
        }
        // A full (non-merge) write must carry `id`, and the path already says what it is. Requiring it in
        // the BODY as well is pure friction, and the failure was a bare `{"fieldErrors":{"id":["Required"]}}`
        // that names neither the id nor where it belongs — a caller converting a batch of pages read them,
        // edited them, wrote them back without the (path-implied) id, and got that on every one. Default it
        // from the path. An id that is PRESENT and wrong still conflicts in `entityKey`, so the mismatch
        // guard is untouched; the two path-keyed singletons have no `id` field at all and are skipped.
        // Singletons keyed by the path have no `id` of their own (the booking set-up is a STRICT schema, so an
        // added `id` would be refused outright).
        if (!wantMerge && kind !== 'settings' && kind !== 'project_smtp' && kind !== 'project_captcha' && kind !== 'booking' && kind !== 'agent_notes') {
          const b = body as Record<string, unknown> | null;
          if (b && typeof b === 'object' && !Array.isArray(b) && b.id === undefined) {
            body = { ...b, id: req.params.entityId };
          }
        }
        // Entries: fold FLAT field values into `values` before anything else looks at the body. Sending
        // them flat is the most common mistake against this API and it fails silently — unknown keys are
        // stripped, the row saves as values:{}, the write reports success, and the loop renders nothing.
        // Then give it a default `order` so write order == render order (see assignEntryOrder).
        if (kind === 'entry') body = normalizeEntryValues(body);
        if (kind === 'entry') body = await assignEntryOrder(ctx, req.params.entityId, body);
        // A receipt reports what actually CHANGED, so the prior value must be read before the write.
        if (wantReceipt) await loadPrior();
        // ★ The built-in statistics are switched ON by agency staff only (an admin or a developer); anyone who
        // may write the settings can still switch them OFF. Judged on the merged body against what is stored,
        // so a full save, a `?merge=1` patch and an agent's write are held to the same rule — and behind an
        // agent token `ctx.userId` is still the human, so a client's agent cannot do what its client cannot.
        await guardContentWrite(ctx, kind, body);
        // ★ A go-live or take-down time is a DEPLOY at that moment, so a token sets or moves one only with the
        // `deploy` capability. Clearing one stays open to it: that deploys nothing.
        if (SCHEDULABLE_KINDS.has(kind) && apiKey && !apiKey.capabilities.includes('deploy') && introducesSchedule(await loadPrior(), body)) {
          throw new ForbiddenError(SCHEDULE_NEEDS_DEPLOY);
        }
        const expectedVersion = pinnedVersion ?? (guardMerge ? priorVersion : undefined);
        try {
          item = await contentRepo.put(ctx, kind, req.params.entityId, body, {
            merged: wantMerge,
            ...(expectedVersion !== undefined ? { expectedVersion } : {}),
          });
          break;
        } catch (err) {
          if (!(guardMerge && err instanceof VersionConflictError)) throw err;
          if (attempt >= PATCH_ATTEMPTS) throw patchContended();
        }
      }
      // Saving a page provisions any Widget it composes ({{> name}} → its declared datasets).
      if (kind === 'page') await ensureWidgetDatasets(contentRepo, ctx, (item as { source?: unknown }).source, app.log);
      // Saving SETTINGS provisions the mini-shop's order Forms — same pattern, same reason: the config
      // implies an entity, and deriving it on save is what keeps the two from disagreeing.
      if (kind === 'settings') {
        await ensureShopOrderForms(contentRepo, ctx, item as Settings, await instanceSettingsRepo.getFormModes(), app.log);
        // …and reads `website.jsonDataUrl` ONCE, here, for the same reason. A save is the moment the
        // author is looking at that field, so it is the moment to find out whether the URL works —
        // previously a typo stayed invisible until it 409'd a publish, because every preview rendered
        // the data empty and an empty binding looks exactly like a source with nothing in it.
        // Deliberately NOT awaited into the response: the save has already succeeded and must not be
        // held for up to 8s on a tenant's server. The outcome is read back from GET …/json-data.
        void jsonDataCache
          .resolve(ctx.projectId, (item as Settings).website?.jsonDataUrl)
          .catch((err: unknown) => app.log.warn({ err, project: ctx.projectId }, 'json data warm failed'));
      }
      // Hand back the NEW version so a client can chain writes without a re-read between them, and so
      // the editor's buffer stays armed with a current token after every save.
      const version = contentVersion(item);
      reply.header('etag', `"${version}"`);
      const warnings = kind === 'settings' ? await typographyWarnings(ctx, req.body, item as Settings) : [];
      const advisory = warnings.length > 0 ? { warnings } : {};
      if (wantReceipt) return reply.send({ ...writeReceipt(kind, req.params.entityId, prior, item), version, ...advisory });
      return reply.send({ item, version, ...advisory });
    },
  );

  app.delete<{ Params: ContentParams; Querystring: { dataset?: string } }>(
    '/projects/:projectId/content/:kind/:entityId',
    { config: rlAgent(60) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:delete');
      const kind = parseGenericKind(req.params.kind);
      const scope = entryScope(kind, req.query.dataset, reply);
      if (scope === undefined) return reply; // 400 already sent (entry requires ?dataset=)
      await contentRepo.remove(ctx, kind, req.params.entityId, scope);
      return reply.code(204).send();
    },
  );

  // BULK delete — one call removes up to BULK_DELETE_MAX entities of one kind. Cleaning up after a
  // mechanical import (dozens of junk datasets/entries, a batch of scaffolded pages) meant one DELETE
  // per id: slow interactively, and for an agent a rate-limit wall that made "undo this import" cost
  // more turns than the import itself. POST (not DELETE-with-a-body) because a body on DELETE is
  // under-specified and our own client trips Fastify's empty-body check on it.
  //
  // PARTIAL SUCCESS is the contract: each id is attempted independently and the response reports both
  // lists, so one bad id (already gone, wrong dataset) can't abort the other 99. Deletes run
  // SEQUENTIALLY — `remove` writes a restore tombstone per entity, and serialising keeps that history
  // write ordered and the per-request DB work bounded.
  const BULK_DELETE_MAX = 200;
  /** Kinds that carry a sibling `order`. Nothing else has a position to change. */
  const REORDERABLE_KINDS: ReadonlySet<string> = new Set(['page', 'entry']);
  /** Upper bound on one reorder batch — a whole re-spaced group, not a bulk-edit channel. */
  const REORDER_MAX = 5000;
  const ReorderBody = z.object({
    items: z
      .array(z.object({ id: z.string().min(1).max(200), order: OrderSchema }))
      .min(1)
      .max(REORDER_MAX),
    /** Required when kind is `entry` — entry ids are unique only within their dataset. */
    dataset: z.string().optional(),
  });
  /**
   * Rewrite the sibling order of many entities at once.
   *
   * ★ Reordering was one PUT per moved sibling, and a dense 0..n reindex rewrites everything after the
   * moved item — ~700 PUTs for one drag in an 831-page group, against this route family's own 60/min
   * limit. It 429s partway and leaves the group in an order nobody chose. With midpoint insertion the
   * ordinary move is a single PUT and never comes here; this endpoint serves the two cases that really
   * do touch many rows: re-spacing a group whose gap ran out, and applying an explicit order.
   */
  app.post<{ Params: Pick<ContentParams, 'projectId' | 'kind'> }>(
    '/projects/:projectId/content/:kind/reorder',
    // ★ `rl(20)`, NOT `rlAgent(…)`. rlAgent LIFTS the ceiling to 600/min for an API key, and this is a
    // batch write on the ONE shared SQLite writer — the same reasoning that puts the bundle import and
    // the locale fan-out on the flat limit. A tight agent loop of full-group re-spaces would stall
    // writes for every other tenant on the instance.
    { config: rl(20) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:write');
      const kind = parseGenericKind(req.params.kind);
      if (!REORDERABLE_KINDS.has(kind)) {
        return reply.code(400).send({ error: `${kind} has no sibling order` });
      }
      const parsed = ReorderBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid request', details: parsed.error.flatten() });
      const scope = entryScope(kind, parsed.data.dataset, reply);
      if (scope === undefined) return reply; // 400 already sent (entry requires a dataset)
      const updated = await contentRepo.reorder(ctx, kind, scope, parsed.data.items);
      return reply.send({ updated });
    },
  );

  const BulkDeleteBody = z.object({
    ids: z.array(z.string().min(1).max(200)).min(1).max(BULK_DELETE_MAX),
    /** Required when kind is `entry` — entry ids are unique only within their dataset. */
    dataset: z.string().optional(),
  });
  app.post<{ Params: Pick<ContentParams, 'projectId' | 'kind'> }>(
    '/projects/:projectId/content/:kind/bulk-delete',
    { config: rlAgent(30) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:delete');
      const kind = parseGenericKind(req.params.kind);
      const body = BulkDeleteBody.parse(req.body);
      const scope = entryScope(kind, body.dataset, reply);
      if (scope === undefined) return reply; // 400 already sent (entry requires a dataset)
      // Duplicates would double-count `deleted` and report a phantom not-found on the second pass.
      const ids = [...new Set(body.ids)];
      // Pages go under ONE plan: one read of the project, not one per id, and a parent deleted together
      // with its child never moves that child up first. Same { deleted, failed } contract.
      if (kind === 'page') return reply.send({ ...(await contentRepo.removePages(ctx, ids)), requested: ids.length });
      const deleted: string[] = [];
      const failed: Array<{ id: string; error: string }> = [];
      for (const id of ids) {
        try {
          await contentRepo.remove(ctx, kind, id, scope);
          deleted.push(id);
        } catch (err) {
          // Only DOMAIN errors carry a message meant for a caller ("page not found", "the settings
          // singleton cannot be deleted") — the same allowlist the global error handler applies. An
          // unexpected failure is LOGGED and reported generically, so a DB/driver message (table and
          // column names, constraint text) can't ride out through a per-id report.
          const domain = err instanceof NotFoundError || err instanceof ForbiddenError || err instanceof ConflictError;
          if (!domain) req.log.error({ err, kind, entityId: id }, 'bulk delete failed');
          failed.push({ id, error: domain ? (err as Error).message : 'delete failed' });
        }
      }
      return reply.send({ deleted, failed, requested: ids.length });
    },
  );

  // Rename a dataset's SLUG. Its ENTRIES always move with it (they are owned, not referencing — an entry
  // left on the old slug is unreachable, not "dangling"). `cascade` (default ON) additionally rewrites
  // EXTERNAL refs — every source, reference field, data file, picked value and `<slug>_<locale>` copy (see
  // ContentRepository.renameDataset) — so nothing keeps the old slug. 409 when a slug is taken or a widget
  // reads the dataset by name. `cascade:false` is the editor's "leave page/template references" escape hatch, for an
  // author who wants to fix their own markup — it can no longer strand entries. content:write (edits pages).
  const RenameDatasetBody = z.object({ slug: DatasetSlugSchema, name: z.string().min(1).max(200).optional(), cascade: z.boolean().default(true) });
  app.post<{ Params: { projectId: string; id: string } }>(
    '/projects/:projectId/datasets/:id/rename',
    { config: rl(20) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:write');
      const body = RenameDatasetBody.parse(req.body);
      return reply.send(await contentRepo.renameDataset(ctx, req.params.id, body.slug, { cascade: body.cascade, name: body.name }));
    },
  );

  // ---- Global snippet/template library (instance-wide; admin-managed, readable by everyone) ----
  // Stored as content under the reserved GLOBAL_SCOPE_ID and merged BELOW each project's own
  // snippets/templates at render. READS are open to any authenticated session (the editor lists +
  // uses them); WRITES/DELETES require an instance admin. Project users manage only their OWN
  // snippets/templates via the per-project content routes above.
  app.get<{ Params: { kind: string } }>('/global/:kind', { config: rl(120) }, async (req, reply) => {
    await requireUserId(req);
    return reply.send({ items: await contentRepo.list(globalCtx(), parseLibraryKind(req.params.kind)) });
  });

  // The SAME library, read from inside a project — the way an AGENT reaches it. `/global/:kind` takes a
  // browser session only (requireUserId), so neither MCP credential, a project key (`swk_…`) nor a member
  // token (`swm_…`), could read it, while every guide sends agents to get_content("snippet","nav-header")
  // for the recipes that live here. Going through resolveProject is the point: it is the one gate that
  // understands all three credential kinds, and it 404s the reserved scope itself. Read-only — the library
  // is still written only through /admin/global.
  app.get<{ Params: { projectId: string; kind: string }; Querystring: { summary?: string } }>(
    '/projects/:projectId/global/:kind',
    { config: rlAgent(120) },
    async (req, reply) => {
      await resolveProject(req, 'content:read');
      const kind = parseLibraryKind(req.params.kind);
      const items = await contentRepo.list(globalCtx(), kind);
      const wantSummary = req.query.summary === '1' || req.query.summary === 'true';
      return reply.send({ items: wantSummary ? summarizeContentList(kind, items) : items });
    },
  );

  app.get<{ Params: { projectId: string; kind: string; entityId: string } }>(
    '/projects/:projectId/global/:kind/:entityId',
    { config: rlAgent(120) },
    async (req, reply) => {
      await resolveProject(req, 'content:read');
      const kind = parseLibraryKind(req.params.kind);
      // A page names a global template `global:<id>`; the row is stored under the bare id.
      const id = req.params.entityId.startsWith(GLOBAL_TEMPLATE_PREFIX)
        ? req.params.entityId.slice(GLOBAL_TEMPLATE_PREFIX.length)
        : req.params.entityId;
      return reply.send({ item: await contentRepo.get(globalCtx(), kind, id), scope: 'global' });
    },
  );

  app.put<{ Params: { kind: string; entityId: string } }>(
    '/admin/global/:kind/:entityId',
    { bodyLimit: CONTENT_BODY_LIMIT, config: rl(60) },
    async (req, reply) => {
      const userId = await requireInstanceAdmin(req);
      validateSourceOnSave(req.params.kind, req.body); // global snippets/templates: same save-time gate
      const item = await contentRepo.put(globalCtx(userId), parseLibraryKind(req.params.kind), req.params.entityId, req.body);
      return reply.send({ item });
    },
  );

  app.delete<{ Params: { kind: string; entityId: string } }>(
    '/admin/global/:kind/:entityId',
    { config: rl(60) },
    async (req, reply) => {
      const userId = await requireInstanceAdmin(req);
      await contentRepo.remove(globalCtx(userId), parseLibraryKind(req.params.kind), req.params.entityId);
      return reply.code(204).send();
    },
  );

  // ---- Member tokens (`swm_…`): bearer tokens that belong to a staff member, not to a project ----
  // Management is session-only, like project keys: a token can never mint, list or revoke tokens.
  // Minting is staff-only (requirePlatformStaff rejects every bearer and every non-staff session) and
  // re-authenticates with the password. Listing and revoking need only a session, so a member who
  // has just lost staff rights can still see — and cut off — whatever they had.
  app.get('/account/member-tokens', { config: rl(30) }, async (req, reply) => {
    const userId = await requireAccountSession(req);
    return reply.send({ items: await memberTokensRepo.list(userId), dailyProjectMax: await memberTokenDailyProjectMax() });
  });

  app.post('/account/member-tokens', { config: authRl }, async (req, reply) => {
    const userId = await requirePlatformStaff(req, 'create member tokens');
    const body = CreateMemberTokenBody.parse(req.body);
    // Checked BEFORE the confirmation: a passkey challenge is single-use, and a member should not
    // have to touch their authenticator twice because a number was too high.
    const max = await memberTokenDailyProjectMax();
    if (body.dailyProjectLimit !== undefined && body.dailyProjectLimit > max) {
      return reply.code(400).send({ error: `the daily project limit cannot exceed ${max}, the maximum set for this instance` });
    }
    const confirmedBy = await confirmItIsYou(req, userId, body);
    const expiresAt = new Date(Date.now() + body.expiresInDays * DAY_MS);
    const { token, key } = await memberTokensRepo.create(userId, {
      name: body.name,
      capabilities: body.capabilities,
      expiresAt,
      ...(body.dailyProjectLimit !== undefined ? { dailyProjectLimit: body.dailyProjectLimit } : {}),
    });
    // Capabilities are logged (they are the token's reach); the secret and its prefix are not.
    req.log.info({ actor: userId, tokenId: key.id, capabilities: key.capabilities, confirmedBy }, 'member token created');
    // `token` is the ONLY time the raw secret is returned — clients store it now.
    return reply.code(201).send({ token, key });
  });

  app.delete<{ Params: { id: string } }>('/account/member-tokens/:id', { config: rl(20) }, async (req, reply) => {
    const userId = await requireAccountSession(req);
    await memberTokensRepo.revoke(userId, req.params.id);
    return reply.code(204).send();
  });

  // ---- Every member token on the instance (System settings → Security → Member tokens) ----
  // A member token reaches everything its owner does, and until this list an admin could only find one
  // by opening the project it happened to have touched. Instance-admin and session-only, like every
  // /admin route: no token — member or project — can list or revoke tokens.
  app.get('/admin/member-tokens', { config: rl(30) }, async (req, reply) => {
    await requireInstanceAdmin(req);
    const [items, dailyProjectMax] = await Promise.all([memberTokensRepo.listAll(), memberTokenDailyProjectMax()]);
    return reply.send({ items, dailyProjectMax });
  });

  app.delete<{ Params: { id: string } }>('/admin/member-tokens/:id', { config: rl(20) }, async (req, reply) => {
    const actor = await requireInstanceAdmin(req);
    const owner = await memberTokensRepo.ownerOf(req.params.id);
    if (!owner) throw new NotFoundError('member token not found');
    await memberTokensRepo.revoke(owner, req.params.id);
    req.log.info({ actor, tokenId: req.params.id, owner }, 'member token revoked by an admin');
    return reply.code(204).send();
  });

  // ---- Project API keys (bearer tokens for the CLI / MCP bridge) ----
  // Management is `session-only`: a token can never mint, list, or revoke tokens
  // (no self-escalation / persistence). Owner/admin only (enforced by the repo).
  app.post<{ Params: { projectId: string } }>(
    '/projects/:projectId/api-keys',
    { config: rl(20) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'session-only');
      const body = CreateApiKeyBody.parse(req.body);
      const expiresAt = new Date(Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000);
      const { token, key } = await apiKeysRepo.create(ctx, {
        name: body.name,
        role: body.role,
        capabilities: body.capabilities,
        expiresAt,
      });
      // `token` is the ONLY time the raw secret is returned — clients store it now.
      return reply.code(201).send({ token, key });
    },
  );

  // Referential-integrity report for the project's content — rows that exist but cannot be reached
  // (orphaned entries, scope/dataset disagreement, stranded entry history). READ-ONLY: it never
  // repairs anything, because "unreachable" is not always "unwanted" and the operator should decide.
  // The write paths that could orphan a row are closed and guarded in code; this catches drift those
  // guards cannot see — a hand-edited database, a restored backup, a future migration.
  app.get<{ Params: { projectId: string } }>(
    '/projects/:projectId/integrity',
    { config: rl(30) },
    async (req, reply) => {
      const { project } = await resolveProject(req, 'content:read');
      return reply.send(await checkProjectIntegrity(db, project.id));
    },
  );

  app.get<{ Params: { projectId: string } }>(
    '/projects/:projectId/api-keys',
    { config: rl(30) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'session-only');
      // `apiKeysRepo.list` is itself writer-gated; this is the fast-fail path.
      return reply.send({ items: await apiKeysRepo.list(ctx) });
    },
  );

  app.delete<{ Params: { projectId: string; id: string } }>(
    '/projects/:projectId/api-keys/:id',
    { config: rl(20) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'session-only');
      const { source, createdBy } = await apiKeysRepo.revoke(ctx, req.params.id);
      // Disconnecting an OAuth/MCP agent: revoking the access token alone leaves its refresh token
      // able to mint a new one — also sever the whole refresh chain for that user+project.
      if (source === 'oauth') await oauthRepo.revokeAllForUserProject(createdBy, ctx.projectId);
      return reply.code(204).send();
    },
  );

  /**
   * The member tokens connected to a project: those that have ACTED on it (a member token is bound to
   * no project, so "connected" has to mean "has been used here") and whose owner can still reach it —
   * with the role they hold there now, read as it is on every use.
   */
  async function memberTokenConnections(projectId: string) {
    const connections = await memberTokensRepo.listConnectionsForProject(projectId);
    const withRole = await Promise.all(
      connections.map(async (m) => {
        const role = await resolveProjectRole(db, m.userId, projectId);
        return role ? { ...m, role } : null;
      }),
    );
    return withRole.filter((m) => m !== null);
  }

  // Active agent connections for the editor's "AI agent details" modal + header indicator: active
  // PATs PLUS live OAuth/MCP sessions (one row per connected user, shown for the whole session
  // window — not just while a 1h access token is valid). The OAuth connection id is the opaque
  // `oauth:<userId>` handle used by the disconnect route below.
  app.get<{ Params: { projectId: string } }>(
    '/projects/:projectId/agent-connections',
    { config: rl(60) },
    async (req, reply) => {
      // Any member of the project may SEE what is connected to it; creating or revoking a key stays
      // owner-only (ApiKeyRepository.WRITE_ROLES). `session-only` still holds: a token must not be able
      // to enumerate the other agents attached to the project it was issued for.
      const { ctx } = await resolveProject(req, 'session-only');
      const [pats, sessions, memberConnections] = await Promise.all([
        apiKeysRepo.listAgentConnections(ctx),
        oauthRepo.listActiveSessions(ctx.projectId),
        memberTokenConnections(ctx.projectId),
      ]);
      // Revoking a member token is an account-level act (see the DELETE route below) — tell the
      // editor whether THIS viewer may, so it does not offer a button that can only fail.
      const viewerIsAdmin = memberConnections.length > 0 && (await isInstanceAdmin(ctx.userId));
      const memberItems = memberConnections.map((m) => ({
        id: `member:${m.tokenId}`,
        kind: 'member' as const,
        name: m.name,
        // Whose automation this is. Shown to the project's owner only: a client member has no need
        // for a staff address, and the token's name already tells them what it is.
        ...(ctx.role === 'owner' ? { owner: m.ownerEmail } : {}),
        canRevoke: viewerIsAdmin || m.userId === ctx.userId,
        role: m.role,
        capabilities: m.capabilities,
        connectedAt: m.firstUsedAt,
        expiresAt: m.expiresAt,
        lastUsedAt: m.lastUsedAt as Date | null,
      }));
      const items = [
        ...memberItems,
        ...sessions.map((s) => ({
          id: `oauth:${s.userId}`,
          kind: 'oauth' as const,
          name: s.clientId,
          role: s.role,
          capabilities: s.capabilities,
          connectedAt: s.connectedAt,
          expiresAt: s.expiresAt,
          lastUsedAt: s.lastUsedAt,
        })),
        ...pats.map((k) => ({
          id: k.id,
          kind: 'pat' as const,
          name: k.name,
          role: k.role,
          capabilities: k.capabilities,
          connectedAt: k.createdAt,
          expiresAt: k.expiresAt,
          lastUsedAt: k.lastUsedAt,
        })),
      ].sort(
        (a, b) =>
          (b.lastUsedAt?.getTime() ?? 0) - (a.lastUsedAt?.getTime() ?? 0) ||
          b.connectedAt.getTime() - a.connectedAt.getTime(),
      );
      return reply.send({ items });
    },
  );

  // Disconnect one agent connection. An `oauth:<userId>` id fully severs that user's OAuth sessions
  // for THIS project (refresh chain + in-flight access tokens); any other id is a PAT key revoke
  // (still severs the chain if it happens to be an OAuth access key). Project-scoped + owner-gated
  // via resolveProject: the userId is confined to ctx.projectId, so it can't reach another project.
  app.delete<{ Params: { projectId: string; id: string } }>(
    '/projects/:projectId/agent-connections/:id',
    { config: rl(20) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'session-only');
      const id = req.params.id;
      if (id.startsWith('member:')) {
        // A member token belongs to an ACCOUNT, not to this project — there is no "disconnect from
        // here", only "revoke". So only its owner may, or an instance admin (the kill switch). A
        // project owner who is neither cannot: they would be cutting a colleague's automation off
        // from every OTHER project as well.
        const tokenId = id.slice('member:'.length);
        const owner = await memberTokensRepo.ownerOf(tokenId);
        if (!owner) throw new NotFoundError('member token not found');
        if (owner !== ctx.userId && !(await isInstanceAdmin(ctx.userId))) {
          throw new ForbiddenError('only the token\'s owner or an instance admin can revoke a member token');
        }
        await memberTokensRepo.revoke(owner, tokenId);
        req.log.info({ actor: ctx.userId, tokenId, projectId: ctx.projectId }, 'member token revoked from a project');
        return reply.code(204).send();
      }
      // Owner-only, with ONE exception: a member may sever their OWN agent. They can create that
      // connection (the consent path takes any project role), so being unable to undo it would leave
      // the person who attached ChatGPT waiting on the owner to detach it. Anything else — another
      // user's session, or any PAT — stays owner-only. The PAT path enforces that inside
      // apiKeysRepo.revoke, but the oauth: path calls revokeAllForUserProject directly with no role
      // guard, so both are gated here.
      const ownSession = id === `oauth:${ctx.userId}`;
      if (ctx.role !== 'owner' && !ownSession) {
        throw new ForbiddenError('only the project owner can disconnect another agent');
      }
      if (id.startsWith('oauth:')) {
        // An OAuth/MCP session: sever the whole chain + in-flight access tokens for that user+project.
        await oauthRepo.revokeAllForUserProject(id.slice('oauth:'.length), ctx.projectId);
      } else {
        // Otherwise a personal token (the only other connection kind this list emits).
        await apiKeysRepo.revoke(ctx, id);
      }
      return reply.code(204).send();
    },
  );

  // ---- OAuth 2.1 (issues the same scoped tokens; for the CLI / hosted MCP clients) ----
  registerOAuthRoutes(app, { db, oauth: oauthRepo, clients: oauthClients, projects, currentUserId, instanceSettings: instanceSettingsRepo, origins: platformOrigins, rl });
  // Remote MCP transport (Streamable HTTP) for hosted clients (ChatGPT/claude.ai), authenticated by
  // the same OAuth bearer tokens; reuses the REST routes in-process. See mcp-routes.ts.
  registerMcpRoutes(app, { rl, rlAgent, origins: platformOrigins, contentBodyLimit: CONTENT_BODY_LIMIT });

  // ---- Custom domains for locally-hosted sites ----
  registerProjectDomainRoutes(app, {
    domains: projectDomainsRepo,
    requireOwner: async (req, projectId) => ({ userId: (await requireProjectAccess(req, projectId, true)).userId }),
    requireStaff: (req, action) => requirePlatformStaff(req, action),
    platformHosts: platformHostsNow,
    ...(sitesDomain ? { sitesDomain } : {}),
    refreshRoutes: refreshCustomDomainRoutes,
    ...(opts.txtLookup ? { txtLookup: opts.txtLookup } : {}),
    rl,
  });

  app.get<{ Params: { projectId: string } }>(
    '/projects/:projectId/export',
    async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:read');
      return reply.send(await contentRepo.exportBundle(ctx, project));
    },
  );

  // Whole-project export as a self-contained zip: manifest.json + the complete
  // bundle.json + every media binary under media/<assetId>/…. The archive is
  // STREAMED to a temp file (never buffered whole — see build-zip.ts) then streamed
  // to the client, so memory stays flat regardless of project/media size. Any
  // project member (content:read) may export; secrets are never included.
  app.get<{ Params: { projectId: string } }>(
    '/projects/:projectId/export.zip',
    { config: rl(5) },
    async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:read');
      if (activeExports >= MAX_CONCURRENT_EXPORTS) {
        return reply.code(429).send({ error: 'too many project exports in progress; retry shortly' });
      }
      // The data feeds' settings and progress (their posts and media are content, in the bundle already). An RSS or
      // JSON address can carry a key: whole only in an export by agency staff, who alone see it.
      const feeds = await exportDataFeeds(socialRepo, project.id, { staff: (await getPlatformRole(db, ctx.userId)) !== null });
      const bundle = { ...(await contentRepo.assembleExportBundle(ctx, project)), ...(feeds.length > 0 ? { dataFeeds: feeds } : {}) };
      // Fail loudly if any section is past its (import-side) cap — better than shipping a backup
      // that can't be re-imported.
      const over = exportBundleOverCap(bundle);
      if (over) {
        return reply.code(413).send({ error: `project is too large to export: ${over}` });
      }
      const maxBytes = opts.exportMaxBytes ?? PROJECT_EXPORT_MAX_BYTES;

      activeExports += 1;
      let zip: Awaited<ReturnType<typeof buildProjectExportZip>>;
      try {
        // Ship each image asset's retained ORIGINAL only — its on-demand thumbnail cache (written
        // into the same asset dir by the media serve route) is regenerable, so skipping it keeps the
        // archive minimal + deterministic (independent of how often the site has been previewed).
        const thumbSkip = buildThumbSkipMap(bundle.media);
        const media = mediaStorage
          ? await collectExportMedia(
              (assetId) => mediaStorage.assetFilePaths(project.slug, assetId, thumbSkip.get(assetId)),
              bundle.media.map((asset) => asset.id),
            )
          : [];
        const manifest = buildExportManifest(project, bundle, opts.version);
        // Refuse a doomed build up front. The archive is written to the temp filesystem, and an
        // ENOSPC part-way through a multi-gigabyte export surfaces as a crash rather than as a
        // reason — and can take unrelated writes down with it.
        await assertDiskHeadroom(tmpdir(), bundle.media.reduce((n, m) => n + (m.bytes ?? 0), 0));
        zip = await buildProjectExportZip({ manifest, bundle, media, maxBytes });
      } catch (err) {
        if (err instanceof ExportSizeLimitError) {
          return reply.code(413).send({ error: 'project export exceeds the archive size limit' });
        }
        if (err instanceof DiskSpaceError) {
          return reply.code(507).send({ error: 'not enough free disk space to build the export' });
        }
        throw err;
      } finally {
        activeExports -= 1; // the disk/CPU-heavy build is done; streaming holds no slot
      }

      // If the client already vanished during the build, drop the temp dir now (the 'close'
      // listener would otherwise never fire). Otherwise clean up when the socket closes.
      if (reply.raw.destroyed) {
        await zip.cleanup();
        return reply;
      }
      reply.raw.on('close', () => {
        void zip.cleanup();
      });
      return reply
        .header('content-disposition', `attachment; filename="${project.slug}-export.zip"`)
        .header('content-length', String(zip.bytes))
        .type('application/zip')
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- private mkdtemp archive path
        .send(createReadStream(zip.path));
    },
  );

  // Import a project export zip as a BRAND-NEW project (same gate as creating one: staff in a
  // session, or a member token with `projects:create`).
  // Non-destructive: never touches an existing project. Entity ids are preserved inside the fresh
  // project; only the slug is deduped and media URLs rewritten to match. SSE-streamed progress.
  app.post('/projects/import/zip', { config: rl(10) }, async (req, reply) => {
    const creator = await requireProjectCreator(req); // 403 unless staff; a project key is rejected
    const userId = creator.userId;
    if (!mediaStorage) {
      await creator.settle();
      return reply.code(400).send({ error: 'media storage is not configured on this instance' });
    }
    if (activeProjectImports >= MAX_CONCURRENT_PROJECT_IMPORTS) {
      await creator.settle();
      return reply.code(429).send({ error: 'too many imports in progress; retry shortly' });
    }
    // Claim the slot SYNCHRONOUSLY (atomic with the check above — no await intervenes), so two
    // uploads racing through the multi-second file read can't both slip past a stale count. The
    // single outer finally releases it on every path (early 4xx or the SSE stream).
    activeProjectImports += 1;
    const storage = mediaStorage;
    // Declared out here so the single outer `finally` can release them on EVERY path — an early 4xx,
    // a failed import, or a client that vanished mid-stream. The open archive holds a file
    // descriptor and the temp dir holds a multi-gigabyte upload; leaking either is not an option.
    let uploadTemp: string | undefined;
    let parsedZip: Awaited<ReturnType<typeof readProjectZip>> | undefined;
    try {
      // ★ STREAMED TO DISK, never buffered. `file.toBuffer()` held the whole compressed archive in
      // memory, and the zip reader then needed a second copy to parse it — two full copies of an
      // archive that legitimately reaches gigabytes. That is why the upload cap sat below the
      // export's, and why a project could be backed up and never restored.
      let uploadPath: string;
      try {
        const file = await req.file({ limits: { fileSize: PROJECT_IMPORT_UPLOAD_MAX_BYTES, files: 1 } });
        if (!file) return reply.code(400).send({ error: 'no file uploaded' });
        uploadTemp = await mkdtemp(join(tmpdir(), 'sw-project-import-'));
        uploadPath = join(uploadTemp, 'project.zip');
        // eslint-disable-next-line security/detect-non-literal-fs-filename -- private mkdtemp path
        await pipeline(file.file, createWriteStream(uploadPath));
        if (file.file.truncated) return reply.code(413).send({ error: 'file exceeds the upload size limit' });
      } catch (err) {
        if (err instanceof Error && /file too large|maxFileSize|request file too large/i.test(err.message)) {
          return reply.code(413).send({ error: 'file exceeds the upload size limit' });
        }
        return reply.code(400).send({ error: 'expected a multipart file upload' });
      }

      // Validate the archive BEFORE hijacking the reply for SSE, so a bad zip is a clean 400.
      let parsed: Awaited<ReturnType<typeof readProjectZip>>;
      try {
        parsed = await readProjectZip(uploadPath, DEFAULT_PROJECT_ZIP_LIMITS);
        parsedZip = parsed;
      } catch (err) {
        if (err instanceof UploadError) return reply.code(400).send({ error: err.message });
        throw err;
      }

      // The import runs to completion server-side even if the client disconnects mid-stream (a
      // partial project is worse than a finished one) — unlike the abortable website-import crawl.
      await streamImport(
        reply,
        async (onProgress) => {
          const { manifest, bundle } = parsed;
          onProgress({ phase: 'validate', detail: 'project bundle validated' });
          const newSlug = await projects.availableSlug(bundle.project.slug);
          const rewritten = rewriteMediaSlug(bundle, manifest.mediaSlug, newSlug);
          // Every media reference must now be THIS project's — reject a crafted bundle that points
          // at another tenant's `/media/<otherSlug>/…` (the rewrite only touches the manifest slug).
          for (const asset of rewritten.media) {
            if (!asset.url.startsWith(`/media/${newSlug}/`)) {
              throw new ConflictError('bundle references media outside this project');
            }
          }
          const newName = (bundle.project.name || manifest.source.name || newSlug).slice(0, 200);
          onProgress({ phase: 'allocate', detail: `creating project “${newName}”` });
          const project = await projects.create({ name: newName, slug: newSlug }, userId);
          try {
            // Inside the rollback: a creation that cannot be recorded must not leave a project behind.
            await creator.settle(project.id);
            const ownerCtx = { userId, projectId: project.id, role: 'owner' as const, actor: creator.actor };
            onProgress({ phase: 'content', detail: 'importing content' });
            // A creator is staff today; the rule is applied anyway, so a looser creator gate cannot reopen it.
            const { imported } = await contentRepo.importBundle(ownerCtx, project, rewritten, { ...(await importOptionsFor(ownerCtx)), dataFeedChannels: dataFeedChannels(rewritten.dataFeeds) });
            onProgress({ phase: 'media', detail: 'restoring media' });
            const media = await extractProjectMedia(
              parsed.zip,
              storage,
              newSlug,
              DEFAULT_PROJECT_ZIP_LIMITS,
              (done, total) => onProgress({ phase: 'media', detail: `media ${done}/${total}` }),
            );
            const dataFeeds = await importDataFeeds(socialRepo, project.id, rewritten.dataFeeds ?? [], { media: new Set(rewritten.media.map((m) => m.id)) });
            return { projectId: project.id, slug: newSlug, name: newName, imported, media, dataFeeds };
          } catch (err) {
            // Roll back the half-built project so a failed import leaves nothing behind.
            await projects.remove(project.id).catch((e) => req.log.warn({ err: e }, 'import rollback failed'));
            await storage.removeProject(newSlug).catch((e) => req.log.warn({ err: e }, 'import media rollback failed'));
            throw err;
          }
        },
        { op: 'project-import' },
        req.log,
        'import failed: could not restore the project',
      );
    } finally {
      // The open archive holds a file descriptor; the temp dir holds the upload. Release both on
      // every path — success, a failed import, or a client that vanished mid-stream.
      parsedZip?.zip.close();
      if (uploadTemp) await rm(uploadTemp, { recursive: true, force: true }).catch(() => {});
      activeProjectImports -= 1;
      await creator.settle(); // no-op once a project was recorded; frees the token's claim otherwise
    }
  });

  // Duplicate a project in-instance (same gate as creating one): assemble the source's export bundle,
  // mint a new project, import the bundle, and copy the media tree. Reuses the export/import core end
  // to end. A member token needs `content:read` as well as `projects:create` — it is copying a
  // project's whole content out, and one capability must not quietly imply the other.
  app.post<{ Params: { projectId: string } }>(
    '/projects/:projectId/duplicate',
    { config: rl(10) },
    async (req, reply) => {
      const creator = await requireProjectCreator(req);
      const userId = creator.userId;
      let slotClaimed = false;
      try {
        const role = creator.token
          ? (await memberTokenProject(creator.token, req.params.projectId, 'content:read')).ctx.role
          : await resolveProjectRole(db, userId, req.params.projectId);
        if (!role) throw new ForbiddenError('you do not have access to this project');
        if (activeProjectImports >= MAX_CONCURRENT_PROJECT_IMPORTS) {
          return reply.code(429).send({ error: 'too many operations in progress; retry shortly' });
        }
        activeProjectImports += 1; // claim the slot synchronously (atomic with the check above)
        slotClaimed = true;
        const source = await projects.get(req.params.projectId);
        if (source.deletedAt) throw new NotFoundError('project not found');
        const srcCtx = { userId, projectId: source.id, role, actor: creator.actor };
        // As the export route: RSS and JSON addresses (they can carry a key) whole only for agency staff.
        const feeds = await exportDataFeeds(socialRepo, source.id, { staff: (await getPlatformRole(db, userId)) !== null });
        const bundle = { ...(await contentRepo.assembleExportBundle(srcCtx, source)), ...(feeds.length > 0 ? { dataFeeds: feeds } : {}) };
        const newSlug = await projects.availableSlug(source.slug);
        const newName = `${source.name} (copy)`.slice(0, 200);
        const project = await projects.create({ name: newName, slug: newSlug }, userId);
        try {
          // Inside the rollback: a creation that cannot be recorded must not leave a project behind.
          await creator.settle(project.id);
          const ownerCtx = { userId, projectId: project.id, role: 'owner' as const, actor: creator.actor };
          const copy = rewriteMediaSlug(bundle, source.slug, newSlug);
          await contentRepo.importBundle(ownerCtx, project, copy, { ...(await importOptionsFor(ownerCtx)), dataFeedChannels: dataFeedChannels(copy.dataFeeds) });
          if (mediaStorage) await mediaStorage.copyProjectMedia(source.slug, newSlug);
          await importDataFeeds(socialRepo, project.id, copy.dataFeeds ?? [], { media: new Set(copy.media.map((m) => m.id)) });
          return reply.code(201).send({ project: { ...project, role: 'owner' as const } });
        } catch (err) {
          await projects.remove(project.id).catch((e) => req.log.warn({ err: e }, 'duplicate rollback failed'));
          if (mediaStorage) {
            await mediaStorage.removeProject(newSlug).catch((e) => req.log.warn({ err: e }, 'duplicate media rollback failed'));
          }
          throw err;
        }
      } finally {
        if (slotClaimed) activeProjectImports -= 1;
        await creator.settle(); // no-op once a project was recorded; frees the token's claim otherwise
      }
    },
  );

  app.post<{ Params: { projectId: string } }>(
    '/projects/:projectId/import',
    { bodyLimit: IMPORT_BODY_LIMIT, config: rl(20) },
    async (req, reply) => {
      const { ctx, project, apiKey } = await resolveProject(req, 'content:write');
      // As for a single write: a bundle that schedules a go-live or take-down needs `deploy` behind a token.
      if (apiKey && !apiKey.capabilities.includes('deploy') && bundleSchedules(req.body)) throw new ForbiddenError(SCHEDULE_NEEDS_DEPLOY);
      return reply.send(await contentRepo.importBundle(ctx, project, req.body, await importOptionsFor(ctx)));
    },
  );

// Whether `website.jsonDataUrl` actually resolves — the answer the preview itself cannot give,
  // because a source that fails and a source that is empty both render as nothing. Reports the
  // CACHED snapshot the previews are using (never a fresh fetch, so polling it is free), and
  // `awaiting: true` means a warm is still in flight after a save.
  //
  // `bytes` matters as much as `ok`: a 200 returning `{}` is a "working" URL that will render an
  // empty page, and the number is what tells those apart at a glance.
  app.get<{ Params: { projectId: string } }>(
    '/projects/:projectId/json-data',
    { config: rl(120) },
    async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:read');
      const settings = (await contentRepo.get(ctx, 'settings', 'settings').catch(() => null)) as Settings | null;
      const url = settings?.website?.jsonDataUrl;
      if (!url) return reply.send({ configured: false });
      const snap = jsonDataCache.snapshot(project.id, url);
      if (!snap) return reply.send({ configured: true, url, awaiting: true });
      return reply.send({
        configured: true,
        url,
        awaiting: false,
        ok: snap.error === undefined,
        bytes: snap.bytes,
        fetchedAt: new Date(snap.fetchedAt).toISOString(),
        ...(snap.error !== undefined ? { error: snap.error } : {}),
      });
    },
  );
  // Live SSR preview of a draft page. Renders an in-flight (possibly unsaved)
  // page tree to a full, brand-themed, self-contained HTML document using the
  // shared pure renderer. Tenant-scoped; any project member may preview.
  app.post<{ Params: { projectId: string } }>(
    '/projects/:projectId/preview',
    { bodyLimit: PREVIEW_BODY_LIMIT, config: rlAgent(120) },
    async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:read');
      // RENDER THE STORED PAGE when the caller sends only an id. The route used to render exactly the
      // object it was handed, so `{ id, path, title }` produced an EMPTY page — an agent asking "show me
      // this page" got a screenshot of just the header and footer and had to fall back to the far heavier
      // visual_audit. The tool description already implied a fallback ("possibly unsaved"); now there is
      // one. A body carrying `source` still renders verbatim, so previewing an UNSAVED draft is unchanged.
      const rawBody = (req.body ?? {}) as Record<string, unknown>;
      const bodyIsStub =
        typeof rawBody.id === 'string' && rawBody.source === undefined && rawBody.root === undefined;
      // The lookup is a FALLBACK, not a precondition: a stub naming a page that doesn't exist must still
      // fail validation as a malformed page (400), not escape as a 404 from the repo. Only a stub that
      // resolves to a real stored page gets merged.
      let stored: object | null = null;
      if (bodyIsStub) {
        stored = ((await contentRepo.get(ctx, 'page', rawBody.id as string).catch(() => null)) as object) ?? null;
      }
      const page = PageSchema.parse(stored ? { ...stored, ...rawBody } : req.body);

      // UNSAVED CHROME SLOTS (the skeleton-slot editor). Slots otherwise come from the SAVED settings,
      // so a slot editor could only ever preview what was last written — typing would show nothing. The
      // override rides ALONGSIDE the page (PageSchema.parse drops unknown keys, so every existing caller
      // is unaffected) and goes through the SAME gate a settings save runs, so a preview can never render
      // chrome the save itself would reject.
      const rawSlots = rawBody.slots;
      let slotOverrides: Record<string, string> | undefined;
      if (rawSlots && typeof rawSlots === 'object') {
        const picked: Record<string, string> = {};
        for (const [slot] of CHROME_HTML_SLOTS) {
          const v = (rawSlots as Record<string, unknown>)[slot];
          // Only the KNOWN slot names, only strings — never a passthrough of arbitrary website settings.
          if (typeof v === 'string' && v.length <= SLOT_MAX) picked[slot] = v;
        }
        if (Object.keys(picked).length > 0) {
          validateSourceOnSave('settings', { website: picked }); // TemplateError → 400, same as saving
          slotOverrides = picked;
        }
      }

      // Brand tokens come from the saved Corporate Identity singleton; fall back to
      // the project name with default tokens when settings aren't configured yet.
      let brand: CorporateIdentity = { name: project.name, colors: {} };
      let website: Settings['website'];
      // Drives per-locale nav + dataset resolution in the preview (WYSIWYG parity
      // with publish): a previewed page's nav lists only its own language's pages.
      let defaultLocale = 'en';
      try {
        const settings = (await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID)) as Settings;
        brand = settings.identity;
        website = settings.website;
        defaultLocale = settings.settings?.defaultLocale ?? 'en';
      } catch (err) {
        if (!(err instanceof NotFoundError)) throw err;
      }
      // The draft slot wins over the saved one — and applies even with no settings entity yet, so a
      // brand-new project can still preview the chrome it is being given.
      if (slotOverrides) website = { ...(website ?? {}), ...slotOverrides } as Settings['website'];

      // Group saved entries by dataset for binding resolution. Drafts are shown
      // in the preview (unlike a published build) so authors see work-in-progress.
      const entries = (await contentRepo.list(ctx, 'entry')) as Entry[];
      const byDataset = new Map<string, Entry[]>();
      for (const entry of entries) {
        // Appended in place: copying the list per entry was quadratic (5,000 rows: 16 ms a keystroke).
        const list = byDataset.get(entry.dataset);
        if (list) list.push(entry);
        else byDataset.set(entry.dataset, [entry]);
      }
      // Honor the drag-reorder `order` so the preview's {{#each}} + bindings match the editor + publish.
      for (const list of byDataset.values()) list.sort(compareEntryOrder);

      // A code-first (`source` or template-referencing) page previews through the isolated
      // worker — with the page's client-edited region content — then through the shared
      // styled-document shell. This is the member-accessible preview the client content
      // editor uses (render-template is owner-only), so the same token/sandbox flow as
      // block pages applies below.
      // Saved pages (incl. drafts) — used both to resolve INHERITED code (a locale variant
      // with no own source/template follows its translation-group owner's) and, below, for
      // the per-locale nav / translations / parent views.
      const allSavedPages = (await contentRepo.list(ctx, 'page')) as Page[];
      // Project media, listed once per preview: the FULL list powers optimized <picture> below; the
      // SLIM projection (renderMedia) feeds {{#sw-folder}} galleries in the page render + the slots.
      const media = mediaStorage ? ((await contentRepo.list(ctx, 'media')) as MediaAsset[]) : [];
      const renderMedia = mediaForRender(media);
      // Bound the slim media against the same IPC ceiling as data/children/parent (it rides the same
      // worker payload). Slim entries are tiny, so only a pathological asset count would trip this.
      if (JSON.stringify(renderMedia).length > 4 * 1024 * 1024) {
        return reply.code(413).send({ error: 'project media is too large to render' });
      }
      // Site-wide AVIF delivery, by the build's own rule — the page and its slots alike (build.ts gives
      // both the same `imageAvif`).
      const imageAvif = (await effectiveImageDelivery(website)) === 'avif';
      // Every page previews through the worker from its Handlebars `source` (or its referenced
      // template's). An inherit-mode locale variant resolves its translation-group owner's code and
      // supplies only its own page.data (the main language's layout, its translated content); a
      // source-less page renders an empty body in the same shell.
      const codeRef = resolveCodeRef(page, allSavedPages, defaultLocale);
      // A template reference resolves to the TEMPLATE's source (built-in global or
      // project entity); the page contributes only its page.data content. Resolved
      // BEFORE the pool guard — an unknown reference is a client error (400)
      // regardless of whether rendering infrastructure is up.
      let pageSource = codeRef.source ?? '';
      if (codeRef.template) {
        const projectTemplates = isGlobalTemplate(codeRef.template)
          ? []
          : ((await contentRepo.list(ctx, 'template')) as Template[]);
        const globals = isGlobalTemplate(codeRef.template) ? globalTemplateMap(await listGlobalTemplates(contentRepo)) : undefined;
        try {
          pageSource = resolveTemplateSource(codeRef.template, new Map(projectTemplates.map((t) => [t.id, t])), globals);
        } catch {
          return reply.code(400).send({ error: `unknown template "${codeRef.template}"` });
        }
      }
      if (!renderPool) return reply.code(503).send({ error: 'rendering is not available' });
      // Built-in global snippets + the project's own (project wins on a name collision), then the
      // MANAGED Widget bodies LAST so a widget name is effectively reserved — no project/global
      // snippet can shadow the system widget. The preview's CSS is extracted from the RENDERED
      // output, so unused globals/widgets add no weight here.
      const partials = {
        ...(await globalSnippetPartials(contentRepo)),
        ...Object.fromEntries(((await contentRepo.list(ctx, 'snippet')) as Snippet[]).map((s) => [s.name, s.source])),
        ...WIDGET_PARTIALS,
      };
      // What renders with this page's context — the source, the chrome slots that share it, and every
      // snippet the page composes (transitively) — which the REFERENCED-ONLY bindings below are gated on,
      // exactly as publish gates them (build.ts). A binding named only inside a `{{> snippet}}` used to be
      // skipped here, so the editor showed an empty back link / grid the author could not explain.
      const previewSlotSources = [website?.mainNav, website?.sidebarLeft, website?.sidebarRight, website?.footer, website?.bottom]
        .filter((s): s is string => Boolean(s));
      const previewPartials = Object.values(reachablePartials([pageSource, ...previewSlotSources], partials));
      // `item` reaches the body render only (slotCtx has none), so it reads the body's reach alone.
      const bodyScan = [pageSource, ...previewPartials].join('\n');
      const contextScan = [bodyScan, ...previewSlotSources].join('\n');
      const sourceData = Object.fromEntries(byDataset);
      // The pages the live site ships — drafts excluded, as publish does. Everything below that
      // resolves ANOTHER page (dataset page refs, nav, children, parent, pages.*, sw-page-url) reads
      // this subset, so the editor never shows a link the published site renders empty.
      // One clock for this render (pages, element show-from/until windows, the "now" helpers) — like a build's.
      const previewClock = Date.now();
      const savedPages = publishedPages(allSavedPages, previewClock);
      // A `page` field stores an id; a template needs the page's attributes ({{link.path}} /
      // {{link.title}}). Resolved HERE and in the publish build — both surfaces, one resolver, one page
      // set — or the loop renders correctly in the editor and blank on the published site. A reference
      // to a draft page (or a draft translation of it) therefore reads as it will live: empty, or the
      // main-language page. Draft ENTRIES still show here (work in progress) — only pages are filtered.
      const localeData = resolveDatasetPageRefs(
        resolveLocaleEntries(sourceData, page.locale),
        (await contentRepo.list(ctx, 'dataset')) as Dataset[],
        savedPages,
        defaultLocale,
        // …in the READER's language, exactly as publish resolves them.
        localeOf(page, defaultLocale),
      );
      // Keyed entry access ({{item.<dataset>.<id>.<field>}}) — built only for datasets this source
      // addresses by key (in its source or a snippet it composes), so a looping-only page pays nothing.
      const item = keyedDatasets(bodyScan, localeData);
      // Public form definitions + same-origin `/f/<projectId>/<formId>` endpoints for the form
      // embed ({{sw-form}} / data-sw-form) — parity with publish, which precomputes
      // publicBaseUrl-absolute endpoints. The hCaptcha sitekey upgrades opted-in forms' widgets.
      const previewForms = resolveFormEndpoints(
        Object.fromEntries(((await contentRepo.list(ctx, 'form')) as Form[]).map((f) => [f.id, toPublicForm(f)])),
        // …pointed at the DRY RUN: a preview validates like the real endpoint and then stores/sends
        // nothing, so testing a form never mails the merchant a lead that does not exist.
        (fid) => `/f/${project.id}/${fid}/preview`,
      );
      // The booking set-up, for {{sw-booking}} / {{sw-booking-status}}: one small row.
      const previewBookingConfig = ((await contentRepo.list(ctx, 'booking')) as BookingConfig[])[0];
      // The captcha config only matters for a captcha-flagged form or a booking set-up that asks for one —
      // skip the extra read (this is a per-preview hot path) for the overwhelmingly common case of neither.
      const previewCaptcha =
        Object.values(previewForms).some((f) => f.captcha) || previewBookingConfig?.captcha
          ? captchaRenderConfig(await loadProjectCaptchaById(db, project.id))
          : undefined;
      const previewBooking = bookingRenderContext(previewBookingConfig, previewCaptcha);
      // Stored image maps for {{sw-imagemap}} / data-sw-imagemap — the same shape the publish path
      // builds in build.ts. WITHOUT this key the helper renders '' (its "this surface has no image
      // maps" contract), so an authored map came out as NOTHING in the preview with no error at all.
      //
      // Gated on the source mentioning image maps, because a materialised template config runs to
      // hundreds of KB and this is the per-keystroke preview path — a page that embeds none must not
      // pay for the read. Once one IS mentioned, ALL of the project's maps load: the id can come from
      // a variable, so the set of referenced ids is not statically knowable.
      const mapScan = [pageSource, ...Object.values(partials), website?.mainNav, website?.sidebarLeft, website?.sidebarRight, website?.footer, website?.bottom]
        .filter((s): s is string => typeof s === 'string')
        .join('\n');
      const previewImageMaps = mapScan.includes('sw-imagemap')
        ? Object.fromEntries(
            ((await contentRepo.list(ctx, 'imagemap')) as ImageMap[]).map((m) => [
              m.id,
              { id: m.id, config: m as unknown as Record<string, unknown> },
            ]),
          )
        : undefined;
      // {{#sw-feed}} on this page: each channel's feed, refreshing from the platform's own (same-origin) JSON.
      const previewSocialFeeds = mapScan.includes('sw-feed')
        ? Object.fromEntries(
            (await socialBuildFeeds(project.id, true)).map((f) => [
              f.channel,
              { id: f.id, channel: f.channel, base: '', source: { url: f.sourceUrl, name: f.sourceName } },
            ]),
          )
        : undefined;
      // Bound the IPC payload serialized in THIS (parent) process — a large dataset/partial/form
      // set (incl. the keyed `item` map) must not spike the API's heap (only the worker carries a
      // memory ceiling). Mirrors the owner render-template guard.
      if (
        JSON.stringify(localeData).length +
          JSON.stringify(item).length +
          JSON.stringify(partials).length +
          JSON.stringify(previewForms).length +
          // Image maps count too: a template-derived config is hundreds of KB, and several of them
          // would spike this process's heap on the way into the worker.
          (previewImageMaps ? JSON.stringify(previewImageMaps).length : 0) >
        4 * 1024 * 1024
      ) {
        return reply.code(413).send({ error: 'project data is too large to render' });
      }
      try {
        // WYSIWYG parity with publish (drafts excluded, like publish): the previewed
        // page's auto-nav lists ONLY its own language's pages, its bindings resolve to
        // the locale dataset variant (`<name>-<locale>`), and `page.locale` /
        // `page.translations` power a language switcher.
        //
        // `json_data` comes from the CACHE, never a fetch — this route renders on every keystroke, so
        // a fetch here would be a round trip per character and, on an unreachable host, the full 8s
        // timeout per character. `snapshot()` serves what it has and revalidates in the background, so
        // the data is here for a source that has ever been read (settings save warms it) and the
        // editor never waits on somebody else's server. Publish still fetches fresh.
        const jsonFeed = await jsonFeedData(project.id);
        const jsonSnapshot = jsonFeed ?? jsonDataCache.snapshot(project.id, website?.jsonDataUrl);
        const previewLocale = localeOf(page, defaultLocale);
        const navPages = pagesInLocale(savedPages, previewLocale, defaultLocale);
        const slotNav = decorateNav({
          header: buildNav(navPages, 'header'),
          footer: buildNav(navPages, 'footer'),
          mobile: buildNav(navPages, 'mobile'),
          // Author-only slot the default chrome never reads — exposed for {{#each nav.custom}}.
          custom: buildNav(navPages, 'custom'),
        });
        // The page's FULL route is computed from the parent chain; include the (possibly
        // unsaved/edited) previewed page in the index so its own slug/parent apply.
        const previewById = pagesById(savedPages);
        previewById.set(page.id, page);
        // This page's child pages, flattened — built only when the source loops them. From
        // `savedPages` (already published-only → drafts excluded, mirroring publish/nav for WYSIWYG
        // parity); childrenOf filters parent + locale and caps the count. Each child carries its own
        // `data`, so bound the serialized array against the same IPC ceiling as the data above.
        const previewChildListing = referencesChildren(contextScan)
          ? childrenView(savedPages, page, defaultLocale)
          : { children: [], total: 0, truncated: false };
        const previewChildren = previewChildListing.children;
        if (JSON.stringify(previewChildren).length > 4 * 1024 * 1024) {
          return reply.code(413).send({ error: 'project data is too large to render' });
        }
        const previewPage = {
          title: page.title,
          // Flattened SEO/meta fields ({{page.description}} / {{page.image}}) + the {{sw-control}} current value.
          description: page.description,
          image: page.image,
          canonical: page.canonical,
          noindex: page.noindex,
          // `page.slug` is the page's OWN segment — the Page record's `path` field (e.g. "services");
          // the binding's `page.path` below is the FULL computed route. (Mirrors page.children[*].slug.)
          slug: page.path,
          path: pagePath(page, previewById),
          locale: previewLocale,
          // The project default alongside the RESOLVED locale — publish parity; lets locale-aware
          // helpers ({{sw-active}}'s locale-home rule) tell a translated page from a default-locale one.
          defaultLocale,
          translations: translationsOf(savedPages, page, defaultLocale),
          data: page.data,
          children: previewChildren,
          // Publish parity: the parent's REAL child count, so a capped listing reads the same in the
          // editor as on the live site (a binding wired into only one renderer is the divergence class
          // this codebase treats as a defect).
          childrenTotal: previewChildListing.total,
          // `page.template` — the template ref id ('' = own code); `page.code` — the EFFECTIVE source
          // rendering this page (template-resolved). Source is gated to {{page.code}} uses (it's large).
          template: page.template ?? '',
          code: pageSource && /\bpage\.code\b/.test(contextScan) ? pageSource : '',
        };
        // `page.code` duplicates the (already body-limited) source into the IPC payload — bound it against
        // the same 4 MiB ceiling as the other heavy preview fields, for a consistent defensive guard.
        if (typeof previewPage.code === 'string' && previewPage.code.length > 4 * 1024 * 1024) {
          return reply.code(413).send({ error: 'project data is too large to render' });
        }
        // The page's PARENT as a lean view (`{{page.parent.path}}`, `{{page.parent.data.x}}`) — absent
        // at the tree root. Built only when referenced (the parent carries its own
        // `data`, so the gate keeps it off the IPC otherwise) and from the SAVED pages for the
        // parent (not the unsaved preview overlay).
        const previewParent = referencesParentPage(contextScan)
          ? (parentPageView(savedPages, page, defaultLocale) as unknown as Record<string, unknown> | undefined)
          : undefined;
        // Bound the parent view against the same IPC ceiling as the data/children above — its `data`
        // is a different page's object, not covered by the dataset guard.
        if (previewParent && JSON.stringify(previewParent).length > 4 * 1024 * 1024) {
          return reply.code(413).send({ error: 'project data is too large to render' });
        }
        // Cross-page slug-path access (`{{pages.services.seo._attributes.data.x}}`) — referenced-only +
        // same-locale, shared by the page render AND the slots (a footer/nav may reference another page too).
        const previewPages = pagesContext(savedPages, page, defaultLocale, contextScan);
        // `{{sw-page-url "<id>"}}` — publish parity: same scan, same published subset, the page's locale.
        const previewPageUrls = pageUrlsContext(savedPages, previewLocale, defaultLocale, contextScan);
        // Bound the cross-page tree against the same IPC ceiling — it carries other pages' `data`
        // (referenced-only + node-capped, but a source naming many data-heavy pages could still be large).
        if (previewPages && JSON.stringify(previewPages).length > 4 * 1024 * 1024) {
          return reply.code(413).send({ error: 'project data is too large to render' });
        }
        const rendered = await renderPool.render(pageSource, {
          company: brand as unknown as Record<string, unknown>,
          website: { siteUrl: website?.siteUrl, json_data: jsonSnapshot?.data, data: website?.data, shop: resolveShopChannels(website?.shop, (fid) => `/f/${project.id}/${fid}`), consent: website?.consent, t: resolveTranslations(website?.translations, previewLocale, defaultLocale), enableThemes: website?.enableThemes },
          page: previewPage,
          parentPage: previewParent,
          pages: previewPages,
          pageUrls: previewPageUrls,
          dataset: localeData,
          // ★ The auto-nav belongs to the PAGE context too, not only to the slots.
          //
          // Publish gives every page `nav` (build.ts), and a page template is perfectly entitled to
          // read it — a leaf page listing its siblings from `nav.header` is exactly the case that
          // exposed this. Here it was only ever passed to `slotCtx`, so on that page `{{#each
          // nav.header}}` iterated undefined, the whole section rendered as nothing, and the editor
          // preview showed LESS than the draft site with no error anywhere. A preview that silently
          // drops a section is worse than one that fails: the author concludes the content is missing
          // and goes looking for it in the data.
          nav: slotNav as unknown as Record<string, unknown>,
          item,
          partials,
          // PREVIEW-only: keep the data-sw-* leaf-directive markers so the editor bridge can make
          // them click-to-edit. The publish path strips them in resolveDirectives.
          preview: true,
          // PREVIEW-only: the dataset-aware {{#each}} wraps each entry row in a data-sw-entry marker
          // so a click opens that entry's editor. Always body-safe (wraps the loop body) → no gate needed.
          markEntries: true,
          media: renderMedia,
          imageAvif,
          forms: previewForms,
          // Omitted entirely (not `{}`) when the page embeds none: the helper distinguishes "this
          // surface has no image maps" from "that id is unknown", and only the latter should throw.
          ...(previewImageMaps ? { imageMaps: previewImageMaps } : {}),
          ...(previewSocialFeeds ? { socialFeeds: previewSocialFeeds } : {}),
          ...(previewCaptcha ? { captcha: previewCaptcha } : {}),
          ...(previewBooking ? { booking: previewBooking } : {}),
          now: previewClock,
          timeZone: website?.timeZone,
        });
        // Slots render through the SAME isolated worker; a broken slot is skipped here
        // (publish still hard-validates it) so it can never break the page preview. No
        // `partials`/`content`: slots are project-wide (not client-edited), and — matching
        // the publish slot context in build.ts — they don't compose snippets, so
        // `{{> snippet}}` is intentionally unavailable in a slot (no WYSIWYG drift).
        const slotCtx = {
          company: brand as unknown as Record<string, unknown>,
          website: { siteUrl: website?.siteUrl, json_data: jsonSnapshot?.data, data: website?.data, shop: resolveShopChannels(website?.shop, (fid) => `/f/${project.id}/${fid}`), consent: website?.consent, t: resolveTranslations(website?.translations, previewLocale, defaultLocale), enableThemes: website?.enableThemes },
          page: previewPage,
          parentPage: previewParent,
          pages: previewPages,
          pageUrls: previewPageUrls,
          dataset: localeData,
          nav: slotNav as unknown as Record<string, unknown>,
          // PREVIEW-only: keep ALL data-sw-* markers so the bridge can make a slot's directives
          // click-to-edit. The platform does NOT restrict which directives a slot may use — that's the
          // operator's call. Two valid semantics: `data-sw-translate` writes the GLOBAL catalog (uniform
          // chrome across every page + locale — what the seed chrome uses), while the page.data
          // directives (text/html/src/bg/href) write the CURRENT page's page.data, giving deliberate
          // PER-PAGE slot content. Publish renders slots WITHOUT this flag (build.ts), so every marker is
          // stripped from the artifact.
          preview: true,
          // ★ AND the dataset-row markers, exactly as the page body above gets them. Chrome is where
          // site-wide lists actually live — a footer's client logos, "why us" slides, capability bars —
          // and without this they rendered with no `data-sw-entry` at all: not clickable, and absent from
          // the Regions panel, so a footer built entirely out of datasets read as "the lists were never
          // converted" when in fact the datasets and their rows were all there. A slot is the ONE place
          // the marker is most needed, because a slot has no page.data, so its repeated content has
          // nowhere to live EXCEPT a dataset. Body-safe (it stamps the loop body's own roots, never an
          // injected wrapper) and preview-only, same as on the page.
          markEntries: true,
          media: renderMedia,
          imageAvif,
          now: previewClock,
          timeZone: website?.timeZone,
          forms: previewForms,
          // A slot (footer, sidebar, global modal) may embed a map too — same parity as forms.
          ...(previewImageMaps ? { imageMaps: previewImageMaps } : {}),
          ...(previewSocialFeeds ? { socialFeeds: previewSocialFeeds } : {}),
          ...(previewCaptcha ? { captcha: previewCaptcha } : {}),
          ...(previewBooking ? { booking: previewBooking } : {}),
        };
        // Each slot reuses slotCtx (which carries `sourceData`) over IPC; that payload is already
        // bounded by the page-render size guard above, and the pool (capped workers + queue depth)
        // serializes the renders, so the six calls can't amplify into a parallel memory spike.
        const slotErrors: string[] = [];
        const renderSlot = async (name: string, src: string | undefined): Promise<string | undefined> => {
          if (!src) return undefined;
          try {
            return await renderPool.render(src, slotCtx);
          } catch (err) {
            // Still best-effort — a broken slot is omitted so it can never break the page preview —
            // but no longer INVISIBLE. ★ A slot is site-wide chrome: when it fails, the header or
            // footer disappears from every page at once, and a debug-level log is not something an
            // author (or an agent) will ever see. It is reported with the render now, and at warn.
            const message = err instanceof Error ? err.message : String(err);
            slotErrors.push(`${name}: ${slotHint(message)}`);
            req.log?.warn({ slot: name, errMsg: message }, 'preview slot failed to render — chrome omitted');
            return undefined;
          }
        };
        const [mainNav, sidebarLeft, sidebarRight, footer, bottom] = await Promise.all([
          renderSlot('mainNav', website?.mainNav),
          renderSlot('sidebarLeft', website?.sidebarLeft),
          renderSlot('sidebarRight', website?.sidebarRight),
          renderSlot('footer', website?.footer),
          renderSlot('bottom', website?.bottom),
        ]);
        // Wrap + inline Tailwind INSIDE the try so a compile failure returns the error
        // envelope (not a raw 500), consistent with the rest of this handler.
        // Custom effect code (the "None / Custom Code" slots): nav/button code injects at body-end
        // after the tenant's own scripts; a custom preloader becomes the first-body-child overlay.
        const fxCode = websiteEffectsCustomCode(website?.effects);
        const sourceHtml = await styledSourceDocument(page, brand, rendered, {
          // Self-hosted @font-face so the editor canvas doesn't fall back to system fonts.
          ...fontMediaShell(mediaStorage ? media : ((await contentRepo.list(ctx, 'media')) as MediaAsset[]), project.slug),
          formApi: { base: '', project: project.id, preview: true },
          mainNav,
          sidebarLeft,
          sidebarRight,
          footer,
          bottom,
          head: website?.head,
          criticalCss: website?.criticalCss,
          platformCartStyles: website?.shop?.platformCartStyles,
          containerWidth: website?.containerWidth,
          customScripts: [website?.scripts, fxCode.bodyEnd].filter(Boolean).join('\n') || undefined,
          // NO preloader in the single-page canvas — for CUSTOM code either, now. A preloader is
          // whole-site chrome: the built-in effects have never rendered here (their CSS and the
          // runtime that clears them ship only in the full build), so emitting custom code here put an
          // author's fixed overlay on the canvas with nothing to remove it. Both kinds are previewed
          // in the whole-site draft preview, which is where a loading state means anything.
          preloader: undefined,
          emitBrandContentTokens: !!(fxCode.bodyEnd || fxCode.preloader),
          bodyClass: websiteEffectsClasses(website?.effects),
          stickyHeader: website?.effects?.stickyHeader,
          theme: { enabled: !!website?.enableThemes, default: website?.defaultTheme },
          lang: previewLocale, // `<html lang>` follows the previewed page's locale (publish parity)
          systemT: resolveTranslations(website?.translations, previewLocale, defaultLocale),
        });
        previewEncodeLane.allow(project.slug, collectThumbRefs(sourceHtml, project.slug), media);
        const sourceToken = await previewStore.put(sourceHtml, { projectId: project.id, userId: ctx.userId });
        const shotResult = await previewScreenshots(req, sourceHtml);
        const screenshots = shotResult?.shots;
        // `slug` so the editor builds the `/preview/<slug>/<token>` doc URL (same as the block branch below).
        // `captures` (+ `captureNotes`) is the segmented contract a request with `segment` asked for;
        // `screenshots` is the legacy one-image-per-viewport answer (see previewCaptureRequest).
        return reply.send({
          html: sourceHtml,
          token: sourceToken,
          slug: project.slug,
          // Site-wide chrome that failed to render, so the caller can say WHY the header/footer is
          // missing instead of showing a page that is quietly wrong everywhere.
          ...(slotErrors.length ? { slotErrors } : {}),
          ...(screenshots ? { screenshots } : {}),
          ...(shotResult?.captures ? { captures: shotResult.captures } : {}),
          ...(shotResult?.notes ? { captureNotes: shotResult.notes } : {}),
          // Why the picture is missing, so the caller can say so rather than show a wordless gap.
          ...(shotResult?.unavailable ? { screenshotsUnavailable: shotResult.unavailable } : {}),
        });
      } catch (err) {
        if (err instanceof RenderUnavailableError) return reply.code(503).send({ error: err.message });
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'render failed' });
      }
    },
  );

  // Serves a previously-rendered preview document for an opaque token, addressed by the project's
  // (public, immutable) SLUG — `/preview/<slug>/<token>` — to match the media + published-site URL
  // scheme. Returned as `text/html` under `Content-Security-Policy: sandbox allow-scripts`, which
  // forces an OPAQUE, isolated origin even on direct navigation, so its scripts (the inlined
  // component behavior) run but cannot read the editor's cookies/session or make credentialed API
  // calls. The editor loads this via the iframe `src` (NOT `srcDoc`), so the document uses THIS CSP
  // rather than inheriting the editor page's stricter one. The token is unguessable, short-lived,
  // and bound to (project, user) — so only the member who GENERATED it can fetch it, and the route
  // is session-authenticated (the editor iframe carries the cookie; previews are not API-key fetched).
  app.get<{ Params: { slug: string; token: string } }>(
    '/preview/:slug/:token',
    { config: rl(120) },
    async (req, reply) => {
      // Every miss (unknown slug, no session, no membership, bad/expired token) returns the SAME
      // opaque 404 — it never leaks whether a given project or preview exists.
      const expired = () =>
        reply.code(404).type('text/html').send('<!doctype html><title>Preview expired</title>');
      // Bound both params before any DB work (defense-in-depth): tokens are randomUUID (36 chars)
      // and a slug is ≤64 chars, so anything longer is a guaranteed miss.
      if (req.params.token.length > 64 || req.params.slug.length > 64) return expired();
      let project: Awaited<ReturnType<ProjectRepository['getBySlug']>>;
      try {
        project = await projects.getBySlug(req.params.slug);
      } catch {
        return expired();
      }
      if (project.deletedAt) return expired(); // soft-deleted → preview unreachable
      // Session-only auth, mirroring resolveProject's session branch: a platform admin resolves to
      // owner, everyone else needs a membership on THIS project. requireUserId throws without a
      // session → treated as a miss.
      let userId: string;
      try {
        userId = await requireUserId(req);
      } catch {
        return expired();
      }
      const role = await resolveProjectRole(db, userId, project.id);
      if (!role) return expired();
      const html = await previewStore.get(req.params.token, { projectId: project.id, userId });
      if (html === null) return expired();
      // `sandbox allow-scripts` (no `allow-same-origin`) → opaque origin: scripts run, isolated.
      // SAMEORIGIN framing lets the editor embed it; no third party. `allow-forms` lets a form's
      // submit event fire — this surface's forms post to the DRY RUN, so nothing is stored or mailed.
      reply.header('content-security-policy', PREVIEW_SANDBOX_CSP);
      reply.header('x-frame-options', 'SAMEORIGIN');
      return reply.type('text/html').send(html);
    },
  );

  // Live content-change stream (Server-Sent Events). The editor's live-preview
  // surface subscribes here and re-renders when ANY channel (editor/CLI/MCP)
  // writes to the project — so an agent's edits show up in an open preview. The
  // parent (same-origin, authenticated) page holds this connection and swaps the
  // sandboxed iframe; the events carry ids only (never content), so nothing leaks.
  app.get<{ Params: { projectId: string } }>(
    '/projects/:projectId/events',
    { config: rl(30) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:read');
      // Bound concurrent streams per project so a client can't open unbounded
      // long-lived connections (each holds a socket + a bus listener).
      if (events.subscriberCount(ctx.projectId) >= MAX_EVENT_SUBSCRIBERS_PER_PROJECT) {
        return reply.code(429).send({ error: 'too many live-preview connections for this project' });
      }
      reply.hijack();
      const raw = reply.raw;
      raw.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        // Defeat proxy buffering so events arrive promptly.
        'x-accel-buffering': 'no',
        // hijack() bypasses the onSend security-headers hook — replicate the baseline.
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'same-origin',
        'x-frame-options': 'DENY',
      });
      raw.write(': connected\n\n');
      const unsubscribe = events.subscribe(ctx.projectId, (change) => {
        // Guard against a write racing socket teardown (EPIPE/ERR_STREAM_DESTROYED).
        if (raw.writable) raw.write(`event: content\ndata: ${JSON.stringify(change)}\n\n`);
      });
      // Heartbeat keeps intermediaries from idling the connection out.
      const heartbeat = setInterval(() => {
        if (!raw.writable) {
          stop();
          return;
        }
        raw.write(': ping\n\n');
      }, 25_000);
      heartbeat.unref();
      const stop = (): void => {
        clearInterval(heartbeat);
        unsubscribe();
        stopOnShutdown();
      };
      // This stream never ends by itself, and a graceful shutdown waits for every open request: end it when
      // shutdown begins, or one open editor tab holds every restart for the full 10-second failsafe. The tab
      // reconnects (see the editor's live-stream.ts), to whichever server answers next.
      const stopOnShutdown = shutdown.onShutdown(() => {
        stop();
        if (raw.writable) raw.end();
      });
      // The RESPONSE closes when the connection does (see abort-on-close.ts): the request may have emitted its
      // 'close' already, while the route was still authenticating, and a listener added now would never fire.
      if (raw.destroyed) stop();
      else raw.on('close', stop);
    },
  );

  // ---- Media (upload / list / delete + public serving) ----
  if (mediaStorage) {
    const storage = mediaStorage;

    // Mint a fresh SHORT (flat-layout) media asset id, unique within the project (see mint-id.ts).
    const mintAssetId = (ctx: ProjectContext): Promise<string> => mintUniqueAssetId(contentRepo, ctx);

    // Strip the on-disk `<id>-` prefix off a stored name back to its LOGICAL form (what the DB
    // `original`/`storedName` records; the serve route re-adds the prefix for the flat layout).
    const logicalStoredName = (storedName: string, assetId: string): string =>
      storedName.startsWith(`${assetId}-`) ? storedName.slice(assetId.length + 1) : storedName;

    // Public media-record resolver for the FLAT delivery route (`/media/<slug>/<id>-<name>`): maps
    // (slug, short id) → the asset record so the route dispatches on its AUTHORITATIVE `kind` — an
    // imported `kind:'script'` .js serves inline, but a raw-uploaded (`kind:'file'`) .js of the same
    // extension serves download-only. A bounded, short-TTL cache keeps the public serve path off a DB
    // round trip per request; a stale entry after a delete degrades to a 404 (the file is gone too),
    // and an SVG overwrite keeps the same kind/name so the cached record stays valid.
    const MEDIA_RECORD_TTL_MS = 60_000;
    const MEDIA_RECORD_CACHE_MAX = 4000;
    const MEDIA_SERVE_USER = '__media_serve__';
    const mediaRecordCache = new Map<string, { at: number; asset: MediaAsset | null }>();
    const resolvePublicMediaAsset = async (projectSlug: string, assetId: string): Promise<MediaAsset | null> => {
      const key = `${projectSlug}/${assetId}`;
      const hit = mediaRecordCache.get(key);
      if (hit && Date.now() - hit.at < MEDIA_RECORD_TTL_MS) return hit.asset;
      let asset: MediaAsset | null;
      try {
        const project = await projects.getBySlug(projectSlug);
        const ctx = { userId: MEDIA_SERVE_USER, projectId: project.id, role: 'owner' as const };
        asset = (await contentRepo.get(ctx, 'media', assetId)) as MediaAsset;
      } catch {
        asset = null;
      }
      if (mediaRecordCache.size >= MEDIA_RECORD_CACHE_MAX) mediaRecordCache.clear();
      mediaRecordCache.set(key, { at: Date.now(), asset });
      return asset;
    };

    /**
     * Slug → project id for the PUBLIC media routes; null when no such project exists.
     *
     * The on-demand thumbnail path gates encodes per tenant, and a gate is only as trustworthy as the
     * identity it counts. That identity arrives as a URL segment on an unauthenticated route, so it
     * has to be resolved to something real before it is allowed to mean anything. Shares the record
     * cache's TTL and bound, and — like it — caches the NEGATIVE answer too, so a flood of unknown
     * slugs cannot turn into a flood of lookups.
     */
    const projectIdCache = new Map<string, { at: number; id: string | null }>();
    const resolvePublicProjectId = async (projectSlug: string): Promise<string | null> => {
      const hit = projectIdCache.get(projectSlug);
      if (hit && Date.now() - hit.at < MEDIA_RECORD_TTL_MS) return hit.id;
      let id: string | null;
      try {
        id = (await projects.getBySlug(projectSlug)).id;
      } catch {
        id = null;
      }
      if (projectIdCache.size >= MEDIA_RECORD_CACHE_MAX) projectIdCache.clear();
      projectIdCache.set(projectSlug, { at: Date.now(), id });
      return id;
    };

    // Optimize a raw image buffer (AVIF/WebP/LQIP), store the binaries, and record
    // the tenant-scoped metadata. Shared by the upload route AND the stock import.
    async function createMediaAsset(
      ctx: ProjectContext,
      projectSlug: string,
      buffer: Buffer,
      meta: {
        filename: string;
        mimetype: string;
        folder?: string;
        alt?: string;
        attribution?: MediaAsset['attribution'];
        /** How a generative model made it (image generation only). */
        generated?: ImageAsset['generated'];
      },
      storeOpts?: { cap?: number },
    ): Promise<ImageAsset> {
      const assetId = await mintAssetId(ctx);
      const { assetDir, inputPath } = await storage.stageUpload(projectSlug, assetId, buffer);
      try {
        // Store the retained ORIGINAL. Both caps BOUND the stored width and the SMALLER wins: an
        // explicit caller cap (the site importer's 2400, the stock import's STOCK_IMPORT_CAP) and
        // the project's own `website.imageUploadCap`. Either alone applies; neither → uncapped. A
        // project that deliberately caps at 1600 must not be overridden to 2400 by an import path.
        // When a cap bites, storeOriginal downscales + re-encodes to WebP. Responsive thumbnails are
        // generated on demand from this original — no eager variant fan-out.
        const settings = (await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID).catch(() => undefined)) as
          | Settings
          | undefined;
        const projectCap = settings?.website?.imageUploadCap;
        const cap =
          storeOpts?.cap === undefined
            ? projectCap
            : projectCap === undefined
              ? storeOpts.cap
              : Math.min(storeOpts.cap, projectCap);
        // Prefix the stored file with `<id>-` so the optimized original lands FLAT as
        // `<slug>/<id>-<name>` in the shared project dir; `logicalStoredName` strips it back for the DB.
        const storedName = `${assetId}-${MediaStorage.safeStoredName(meta.filename || 'image')}`;
        // Key on the project ID, exactly as the thumbnail path does — the same project must be ONE
        // tenant to the gate whether it is uploading or serving, or it quietly gets two shares.
        const stored = await withOptimizeSlot(ctx.projectId, () =>
          storeOriginal(inputPath, assetDir, { storedName, ...(cap ? { cap } : {}) }),
        );
        await storage.clearUpload(inputPath);
        const asset = ImageAssetSchema.parse({
          kind: 'image',
          id: assetId,
          filename: meta.filename,
          folder: meta.folder ?? '',
          format: stored.format,
          bytes: buffer.length,
          width: stored.width,
          height: stored.height,
          placeholder: stored.placeholder,
          hasAlpha: stored.hasAlpha,
          animated: stored.animated,
          original: logicalStoredName(stored.storedName, assetId),
          url: `/media/${projectSlug}/${stored.storedName}`,
          ...altField(meta.alt),
          ...(meta.attribution ? { attribution: meta.attribution } : {}),
          ...(meta.generated ? { generated: meta.generated } : {}),
        });
        return (await contentRepo.put(ctx, 'media', assetId, asset)) as ImageAsset;
      } catch (err) {
        // Any failure (bad image, validation, DB) → remove the whole asset dir.
        await storage.remove(projectSlug, assetId);
        if (err instanceof Error && /format|pixel|dimension|size limit/i.test(err.message)) {
          throw new MediaValidationError('unsupported or invalid image');
        }
        throw err;
      }
    }

    // Store an SVG as a first-class VECTOR IMAGE (kind:'image', format:'svg'): sanitized (scripts /
    // handlers / remote refs stripped — see sanitizeSvg) then kept VERBATIM (no sharp, no rasterize),
    // so it stays animated + infinitely scalable. It is served inline under a locked-down CSP; combined
    // with `<img>` secure-static rendering, that makes an inline foreign SVG safe. Returns null if the
    // bytes aren't a usable SVG. The importer + the upload route both funnel SVG through here.
    async function createSvgAsset(
      ctx: ProjectContext,
      projectSlug: string,
      svgText: string,
      meta: { filename: string; folder?: string; alt?: string; attribution?: MediaAsset['attribution'] },
    ): Promise<ImageAsset | null> {
      const clean = sanitizeSvg(svgText);
      if (!clean) return null;
      const buffer = Buffer.from(clean, 'utf8');
      const assetId = await mintAssetId(ctx);
      // Force a `.svg` stored name regardless of the source filename's extension.
      const base = MediaStorage.safeStoredName(meta.filename || 'image').replace(/\.[^.]+$/, '');
      const storedName = `${base}.svg`;
      const dims = svgIntrinsicSize(clean) ?? { width: 300, height: 150 };
      try {
        await storage.storeFile(projectSlug, assetId, storedName, buffer);
        const asset = ImageAssetSchema.parse({
          kind: 'image',
          id: assetId,
          filename: meta.filename || storedName,
          folder: meta.folder ?? '',
          format: 'svg',
          bytes: buffer.length,
          width: Math.max(1, dims.width),
          height: Math.max(1, dims.height),
          hasAlpha: true,
          // SVG animation (SMIL / @keyframes) is preserved IN the file; this flag tracks the GIF/WebP
          // frame-loop semantics (which drive animated-thumbnail generation), and SVG has none.
          animated: false,
          original: storedName,
          url: `/media/${projectSlug}/${assetId}-${storedName}`,
          ...altField(meta.alt),
          ...(meta.attribution ? { attribution: meta.attribution } : {}),
        });
        return (await contentRepo.put(ctx, 'media', assetId, asset)) as ImageAsset;
      } catch (err) {
        await storage.remove(projectSlug, assetId);
        throw err;
      }
    }

    // Store a NON-image upload as-is (any file type). Served download-only (attachment + nosniff),
    // so an uploaded HTML/SVG can never execute on the API/site origin.
    async function createFileAsset(
      ctx: ProjectContext,
      projectSlug: string,
      buffer: Buffer,
      meta: { filename: string; mimetype: string; folder?: string; alt?: string },
    ): Promise<FileAsset> {
      const assetId = await mintAssetId(ctx);
      const storedName = MediaStorage.safeStoredName(meta.filename || 'file');
      try {
        await storage.storeFile(projectSlug, assetId, storedName, buffer);
        const asset = FileAssetSchema.parse({
          kind: 'file',
          id: assetId,
          filename: meta.filename || storedName,
          folder: meta.folder ?? '',
          bytes: buffer.length,
          contentType: meta.mimetype || 'application/octet-stream',
          storedName,
          // Flat URL — the serve route serves this download-only by looking up kind:'file'.
          url: `/media/${projectSlug}/${assetId}-${storedName}`,
          ...altField(meta.alt),
        });
        return (await contentRepo.put(ctx, 'media', assetId, asset)) as FileAsset;
      } catch (err) {
        await storage.remove(projectSlug, assetId);
        throw err;
      }
    }

    // Store a VIDEO/AUDIO upload. Served INLINE with its real content type (and range requests), because
    // a <video> must be playable — the download-only `file` kind cannot back a background video.
    async function createVideoAsset(
      ctx: ProjectContext,
      projectSlug: string,
      buffer: Buffer,
      meta: { filename: string; mimetype: string; folder?: string; alt?: string },
    ): Promise<VideoAsset> {
      const assetId = await mintAssetId(ctx);
      const storedName = MediaStorage.safeStoredName(meta.filename || 'video');
      const ext = storedName.split('.').pop()?.toLowerCase() ?? '';
      try {
        await storage.storeFile(projectSlug, assetId, storedName, buffer);
        const asset = VideoAssetSchema.parse({
          kind: 'video',
          id: assetId,
          filename: meta.filename || storedName,
          folder: meta.folder ?? '',
          bytes: buffer.length,
          contentType: VIDEO_CONTENT_TYPES.get(ext) ?? (meta.mimetype || 'video/mp4'),
          storedName,
          url: `/media/${projectSlug}/${assetId}-${storedName}`,
          ...altField(meta.alt),
        });
        return (await contentRepo.put(ctx, 'media', assetId, asset)) as VideoAsset;
      } catch (err) {
        await storage.remove(projectSlug, assetId);
        throw err;
      }
    }

    /**
     * Store a LARGE upload straight from a staged temp file — video/audio, or any download-only file.
     *
     * Mirrors createVideoAsset/createFileAsset exactly, except the bytes never enter the heap. These
     * are the only two kinds without a small cap (images 15MB, SVG 4MB, fonts 5MB), so they are the
     * only ones where buffering actually costs anything: measured +107MB resident for a 120MB upload.
     */
    async function createLargeAssetFromPath(
      ctx: ProjectContext,
      projectSlug: string,
      srcPath: string,
      meta: { filename: string; mimetype: string; folder?: string; alt?: string },
      kind: 'video' | 'file',
    ): Promise<VideoAsset | FileAsset> {
      const assetId = await mintAssetId(ctx);
      const storedName = MediaStorage.safeStoredName(meta.filename || (kind === 'video' ? 'video' : 'file'));
      const ext = storedName.split('.').pop()?.toLowerCase() ?? '';
      try {
        const bytes = await storage.storeFileFromPath(projectSlug, assetId, storedName, srcPath);
        const common = {
          id: assetId,
          filename: meta.filename || storedName,
          folder: meta.folder ?? '',
          bytes,
          storedName,
          url: `/media/${projectSlug}/${assetId}-${storedName}`,
          ...altField(meta.alt),
        };
        const asset =
          kind === 'video'
            ? VideoAssetSchema.parse({
                ...common,
                kind: 'video',
                contentType: VIDEO_CONTENT_TYPES.get(ext) ?? (meta.mimetype || 'video/mp4'),
              })
            : FileAssetSchema.parse({
                ...common,
                kind: 'file',
                contentType: meta.mimetype || 'application/octet-stream',
              });
        return (await contentRepo.put(ctx, 'media', assetId, asset)) as VideoAsset | FileAsset;
      } catch (err) {
        await storage.remove(projectSlug, assetId);
        throw err;
      }
    }

    // Store an imported site's CSS as one inline-served `.css` file (kind 'stylesheet') so the importer
    // can `<link>` it instead of inlining the bulk CSS into each page's editable source.
    async function createStylesheetAsset(ctx: ProjectContext, projectSlug: string, css: string): Promise<StylesheetAsset> {
      const assetId = await mintAssetId(ctx);
      const storedName = 'styles.css';
      const buffer = Buffer.from(css, 'utf8');
      try {
        await storage.storeFile(projectSlug, assetId, storedName, buffer);
        const asset = StylesheetAssetSchema.parse({
          kind: 'stylesheet',
          id: assetId,
          filename: storedName,
          folder: '',
          bytes: buffer.length,
          storedName,
          url: `/media/${projectSlug}/${assetId}-${storedName}`,
        });
        return (await contentRepo.put(ctx, 'media', assetId, asset)) as StylesheetAsset;
      } catch (err) {
        await storage.remove(projectSlug, assetId);
        throw err;
      }
    }

    // Store an imported site's JS as one inline-served `.js` file (kind 'script') so the importer can
    // `<script src>`-link it. @security Owner-only import; the cornerstone no-foreign-scripts rule is
    // relaxed ONLY for these self-hosted refs (see ScriptAssetSchema); preview is sandboxed.
    async function createScriptAsset(ctx: ProjectContext, projectSlug: string, js: string): Promise<ScriptAsset> {
      const assetId = await mintAssetId(ctx);
      const storedName = 'script.js';
      const buffer = Buffer.from(js, 'utf8');
      try {
        await storage.storeFile(projectSlug, assetId, storedName, buffer);
        const asset = ScriptAssetSchema.parse({
          kind: 'script',
          id: assetId,
          filename: storedName,
          folder: '',
          bytes: buffer.length,
          storedName,
          url: `/media/${projectSlug}/${assetId}-${storedName}`,
        });
        return (await contentRepo.put(ctx, 'media', assetId, asset)) as ScriptAsset;
      } catch (err) {
        await storage.remove(projectSlug, assetId);
        throw err;
      }
    }

    // Store a self-hosted FONT family (kind 'font') — used by the local upload + Google select routes.
    const createFontAsset = (ctx: ProjectContext, projectSlug: string, input: Parameters<typeof storeFontAsset>[4]) =>
      storeFontAsset(contentRepo, storage, ctx, projectSlug, input);

    // Upload ANY file: images are optimized (AVIF/WebP/LQIP); everything else is stored as-is
    // (download-only). The optional `?folder=` query files the asset under a virtual folder.
    /**
     * Store one uploaded FILE, whatever brought the bytes in.
     *
     * Extracted so the multipart route and the agent UPLOAD-TICKET route dispatch identically. The
     * per-kind rules here (SVG sanitized + kept verbatim, raster optimized, fonts detected by magic
     * bytes, video inline, everything else download-only) are the actual media contract; two copies
     * would drift the moment a kind is added to one caller and not the other.
     *
     * Returns a discriminated result rather than writing a reply, so each caller keeps its own status
     * conventions.
     */
    type StoredUpload = { ok: true; item: unknown } | { ok: false; status: number; error: string };
    /** What arrives with the bytes. `alt` is honoured by every kind but a font (which has nothing to describe). */
    type UploadMeta = { filename: string; mimetype: string; folder: string; alt?: string };
    /** A font's metadata — query strings on the multipart route, numbers on a ticket; FontUploadMeta coerces both. */
    type UploadFontMeta = { family?: string; weight?: string | number; style?: string; fallback?: string };
    /** The kinds an upload READS INTO MEMORY, each held to its own cap before a byte is read. */
    const IN_MEMORY_CAPS = {
      svg: { bytes: MAX_SVG_BYTES, error: 'SVG exceeds the 4MB limit' },
      image: { bytes: MAX_IMAGE_UPLOAD_BYTES, error: 'image exceeds the 15MB limit' },
      font: { bytes: MAX_FONT_BYTES, error: 'file exceeds size limit' },
    } as const;
    /**
     * Write an incoming upload straight to a temp file next to the media root.
     *
     * `file.toBuffer()` held the whole upload in the heap — 120MB in, 107MB resident, measured. The
     * temp file lives UNDER the media root on purpose: `storeFileFromPath` then renames it into the
     * asset dir, which is atomic and free on the same filesystem.
     *
     * Named for the TEMP FILE deliberately — `MediaStorage.stageUpload` already means something else
     * (it stages a BUFFER for the sharp pipeline), and two different "stage upload"s in one file
     * would be a trap.
     */
    const stageUploadToTempFile = async (stream: NodeJS.ReadableStream): Promise<string> => {
      const dir = join(opts.mediaRoot ?? '', '.uploads-tmp');
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- derived from configured mediaRoot
      await mkdir(dir, { recursive: true, mode: 0o750 });
      const path = join(dir, `up-${randomUUID()}`);
      // eslint-disable-next-line security/detect-non-literal-fs-filename -- generated name in our own dir
      await pipeline(stream, createWriteStream(path));
      return path;
    };

    /**
     * Store an upload that has already been STREAMED to a temp file.
     *
     * Only two upload kinds have no small cap — video/audio and download-only files — and they are
     * the only ones where holding the bytes costs anything (measured: +107MB resident for a 120MB
     * upload). Those go straight from the temp file into the asset dir and never enter the heap.
     * Everything else (SVG 4MB, image 15MB, font 5MB) is read in and handed to the existing
     * buffer dispatcher, because sharp, the SVG sanitizer and the font detector all need bytes.
     *
     * The temp file is always cleaned up, including on every failure path.
     */
    const storeUploadFromPath = async (
      ctx: ProjectContext,
      projectSlug: string,
      tmpPath: string,
      meta: UploadMeta,
      font?: UploadFontMeta,
    ): Promise<StoredUpload> => {
      try {
        const isSvg = meta.mimetype === 'image/svg+xml' || meta.mimetype === 'image/svg';
        const looksLikeImage = isSvg || meta.mimetype.startsWith('image/');
        // A font is identified by MAGIC BYTES, not its mimetype, so peek the head rather than
        // reading a possibly-huge file just to find out it is not a font.
        let looksLikeFont = false;
        if (!looksLikeImage) {
          const fh = await open(tmpPath, 'r');
          try {
            const head = Buffer.alloc(8);
            await fh.read(head, 0, 8, 0);
            // `null` is the detector's "not a font". This compared against `undefined`, so EVERY
            // non-image upload looked like a font and was read whole into the heap — the large path
            // below, which exists so a 200MB video never is, was unreachable.
            looksLikeFont = detectFontFormat(head) !== null;
          } finally {
            await fh.close();
          }
        }
        if (looksLikeImage || looksLikeFont) {
          // Bounded by their own caps, so reading these in is cheap and keeps ONE dispatcher — but only
          // once the cap is checked against the size ON DISK. The kind is client-chosen (a ".png" name,
          // four "wOF2" bytes), so checking after readFile let either pull up to the 200MB ticket
          // ceiling into the heap, and an image into sharp.
          const cap = isSvg ? IN_MEMORY_CAPS.svg : looksLikeImage ? IN_MEMORY_CAPS.image : IN_MEMORY_CAPS.font;
          if ((await stat(tmpPath)).size > cap.bytes) return { ok: false, status: 413, error: cap.error };
          const buffer = await readFile(tmpPath);
          return await storeUploadBuffer(ctx, projectSlug, buffer, meta, font);
        }
        const isVideo = isVideoExt(meta.filename) || meta.mimetype.startsWith('video/') || meta.mimetype.startsWith('audio/');
        const saved = await createLargeAssetFromPath(ctx, projectSlug, tmpPath, meta, isVideo ? 'video' : 'file');
        return { ok: true, item: saved };
      } finally {
        // storeFileFromPath renames the temp file away on the large path, so this is a no-op there.
        await rm(tmpPath, { force: true }).catch(() => {});
      }
    };

    const storeUploadBuffer = async (
      ctx: ProjectContext,
      projectSlug: string,
      buffer: Buffer,
      meta: UploadMeta,
      font?: UploadFontMeta,
    ): Promise<StoredUpload> => {
      // An SVG upload is SANITIZED (scripts/handlers/remote refs stripped) and kept VERBATIM as a
      // vector image (never routed through sharp) — served inline under a locked-down CSP. Malformed
      // SVG (nothing usable after sanitization) → 400.
      const isSvg = meta.mimetype === 'image/svg+xml' || meta.mimetype === 'image/svg';
      if (isSvg) {
        if (buffer.length > MAX_SVG_BYTES) return { ok: false, status: 413, error: 'SVG exceeds the 4MB limit' };
        const saved = await createSvgAsset(ctx, projectSlug, buffer.toString('utf8'), {
          filename: meta.filename,
          folder: meta.folder,
          ...altField(meta.alt),
        });
        if (!saved) return { ok: false, status: 400, error: 'invalid or unsafe SVG' };
        return { ok: true, item: saved };
      }
      // An optimizable raster `image/*` upload is optimized (corrupt/oversized images 400). Any other
      // type is stored as-is (download-only).
      if (meta.mimetype.startsWith('image/')) {
        try {
          return { ok: true, item: await createMediaAsset(ctx, projectSlug, buffer, meta) };
        } catch (err) {
          if (err instanceof MediaValidationError) return { ok: false, status: 400, error: err.message };
          throw err;
        }
      }
      // A real font (by magic bytes) → a `kind:'font'` asset. The font picker sends family/weight/
      // style/fallback; a generic drop falls back to sensible, editable defaults.
      const format = detectFontFormat(buffer);
      if (format) {
        if (buffer.length > MAX_FONT_BYTES) return { ok: false, status: 413, error: 'file exceeds size limit' };
        const fontMeta = FontUploadMeta.safeParse({
          family: font?.family ?? meta.filename.replace(/\.[^.]+$/, ''),
          weight: font?.weight,
          style: font?.style,
          fallback: font?.fallback,
        });
        if (!fontMeta.success) return { ok: false, status: 400, error: 'invalid font metadata' };
        try {
          const saved = await createFontAsset(ctx, projectSlug, {
            family: fontMeta.data.family,
            fallback: fontMeta.data.fallback,
            source: 'local',
            folder: meta.folder,
            faces: [{ weight: fontMeta.data.weight, style: fontMeta.data.style, format, bytes: buffer }],
          });
          return { ok: true, item: saved };
        } catch (err) {
          if (err instanceof z.ZodError) return { ok: false, status: 400, error: 'invalid font' };
          throw err;
        }
      }
      try {
        // A playable video/audio goes to the INLINE video kind; everything else stays download-only.
        const saved = isVideoExt(meta.filename)
          ? await createVideoAsset(ctx, projectSlug, buffer, meta)
          : await createFileAsset(ctx, projectSlug, buffer, meta);
        return { ok: true, item: saved };
      } catch (err) {
        // A bad client-supplied contentType (the only externally-shaped field) → clean 400, never the
        // global handler's field-name-leaking ZodError envelope.
        if (err instanceof z.ZodError) return { ok: false, status: 400, error: 'invalid upload' };
        throw err;
      }
    };

    app.post<{
      Params: { projectId: string };
      Querystring: { folder?: string; alt?: string; family?: string; weight?: string; style?: string; fallback?: string };
    }>(
      '/projects/:projectId/media',
      // ★ On the AGENT LANE. 30/min came from the blanket Phase-F sweep, where it is a shared tier — 28
      // other routes carry the same number and nothing about images went into choosing it. What bounds
      // this work is purpose-built and untouched: the optimize gate (3 concurrent, per-tenant fair), the
      // memory ledger (12MB reserved per encode, refusing with a retryable 503) and the 15MB image cap.
      // MEASURED on a 768MB container: 120 concurrent 1600x1067 uploads stored 30 and refused 90 with
      // 429 — in 0.6s, at a 327MB peak with ZERO reclaim events. The counter was the only thing that
      // stopped it. A site clone importing 2,000-3,400 images paid ~100 minutes to it.
      //
      // ★ The BROWSER cap rises too, to 500/min, because on this route it protects nobody. The editor
      // uploads a drop SEQUENTIALLY, so one session never has more than a single upload in flight — a
      // per-minute counter caps throughput without capping concurrency, which is the only thing that
      // costs the server anything. MEASURED: a human dropping 60 files stored 30 and had 29 never
      // attempted. What bounds the work is the optimize gate + the memory ledger, which held 600
      // uploads at concurrency 16 with zero refusals and ~330MB of heap.
      { config: rlAgent(500) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:write');
        // Reject before reading the (potentially large) upload for non-writers.
        if (!WRITE_ROLES.has(ctx.role)) {
          return reply.code(403).send({ error: 'insufficient role for this operation' });
        }
        // Validate the virtual folder up front (purely a metadata label; storage stays flat).
        const folderParsed = MediaFolderSchema.safeParse(req.query.folder ?? '');
        if (!folderParsed.success) return reply.code(400).send({ error: 'invalid folder' });
        const folder = folderParsed.data;
        // …and the alt it is born with, held to the stored bound (MediaAltSchema) — the same as the
        // upload ticket, the PATCH and bulk-alt. '' leaves it undescribed. A font ignores it.
        const altParsed = MediaAltSchema.optional().safeParse(req.query.alt);
        if (!altParsed.success) return reply.code(400).send({ error: 'invalid alt — one value of at most 500 characters' });

        const file = await req.file();
        if (!file) return reply.code(400).send({ error: 'no file uploaded' });

        // STREAMED to disk, not buffered: a large upload never needs to be in the heap.
        let tmpPath: string;
        try {
          tmpPath = await stageUploadToTempFile(file.file);
        } catch {
          // @fastify/multipart aborts the stream when the per-file size limit is exceeded.
          return reply.code(413).send({ error: 'file exceeds size limit' });
        }
        if (file.file.truncated) {
          await rm(tmpPath, { force: true }).catch(() => {});
          return reply.code(413).send({ error: 'file exceeds size limit' });
        }

        const meta = {
          filename: file.filename || 'upload',
          mimetype: file.mimetype || 'application/octet-stream',
          folder,
          ...altField(altParsed.data),
        };
        const stored = await storeUploadFromPath(ctx, project.slug, tmpPath, meta, {
          family: req.query.family,
          weight: req.query.weight,
          style: req.query.style,
          fallback: req.query.fallback,
        });
        if (!stored.ok) return reply.code(stored.status).send({ error: stored.error });
        return reply.code(201).send({ item: stored.item });
      },
    );

    /**
     * Mint an UPLOAD TICKET so an agent can put a LOCAL file into the media library.
     *
     * An MCP agent has files on its own disk and, until this, no way to hand one over: `import_media`
     * takes a PUBLIC url the SERVER fetches, and the multipart route above needs the bearer token —
     * which the MCP client holds and the model never sees. Base64 in a tool argument is the obvious
     * alternative and it fails on arithmetic: the MODEL would have to emit the bytes, and a 1MB image
     * is ~370k tokens.
     *
     * So the agent asks HERE (authenticated, `content:write`-gated, exactly like any other write) and
     * gets back a one-shot URL it can curl. The bytes then travel over a channel the model is not part
     * of, and file size stops being a context problem. Every dimension except the bytes is pinned now,
     * at a point where the caller is known — see UploadTicketStore.
     *
     * BATCHES: `count` mints up to 50 tickets in one call, all pinned to the same folder and font
     * metadata. A site with 78 photos used to be 78 mint calls before the first byte moved. Each ticket
     * is still single-use, and each PUT still passes the redemption route's own limit — a batch changes
     * how many tickets one call returns, not how fast bytes may arrive.
     *
     * ALT: `alt` describes the ONE file of a single ticket; `alts` gives each ticket of a batch its own,
     * echoed beside its path so the pairing is explicit. A shared alt across a batch is refused rather
     * than applied: one sentence repeated over a gallery describes none of it.
     */
    const MAX_TICKETS_PER_MINT = 50;
    /**
     * Live tickets one project may hold. Batches are what make this necessary: at 30 mints a minute and
     * one ticket each, the shared store could not be flooded; at fifty a call, one tenant could push every
     * other tenant's tickets out of it. Four full batches is still far more than any upload needs in flight.
     */
    const MAX_LIVE_TICKETS_PER_PROJECT = 200;
    const UploadTicketBody = z.object({
      folder: MediaFolderSchema.optional(),
      replaceAssetId: z.string().min(1).max(64).optional(),
      count: z.number().int().min(1).max(MAX_TICKETS_PER_MINT).optional(),
      alt: MediaAltSchema.optional(),
      alts: z.array(MediaAltSchema).min(1).max(MAX_TICKETS_PER_MINT).optional(),
      // Applied only when the bytes turn out to be a font — the same bounds as the multipart route's query.
      family: FontFamilyNameSchema.optional(),
      weight: FontWeightSchema.optional(),
      style: z.enum(['normal', 'italic']).optional(),
      fallback: FontFallbackSchema.optional(),
    });
    app.post<{ Params: { projectId: string }; Body: unknown }>(
      '/projects/:projectId/media/upload-ticket',
      // ★ On the AGENT LANE with the other ingress routes. NOTE the REDEMPTION route (PUT
      // /media-upload/:token) stays at 60/min: it is unauthenticated — it carries only a ticket — so it
      // is keyed by IP and lifting it is a different decision from lifting a verified key's.
      { config: rlAgent(30) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:write');
        if (!WRITE_ROLES.has(ctx.role)) {
          return reply.code(403).send({ error: 'insufficient role for this operation' });
        }
        const parsed = UploadTicketBody.safeParse(req.body ?? {});
        if (!parsed.success) {
          return reply.code(400).send({ error: 'invalid upload ticket request', details: parsed.error.flatten() });
        }
        const { folder, replaceAssetId, alt, alts, count: requested, ...fontFields } = parsed.data;
        const count = requested ?? alts?.length ?? 1;
        const font = Object.fromEntries(Object.entries(fontFields).filter(([, v]) => v !== undefined)) as UploadTicketFont;
        const hasFont = Object.keys(font).length > 0;
        if (replaceAssetId !== undefined && (count > 1 || alt !== undefined || alts !== undefined || hasFont)) {
          return reply.code(400).send({
            error: 'a replace ticket overwrites ONE asset\'s bytes and keeps its metadata — pass only replaceAssetId (set alt with set_media_alt)',
          });
        }
        if (alt !== undefined && (count > 1 || alts !== undefined)) {
          return reply.code(400).send({ error: 'alt describes ONE file — for a batch pass alts (one per ticket), or set them afterwards with set_media_alt' });
        }
        if (alts !== undefined && alts.length !== count) {
          return reply.code(400).send({ error: `alts holds ${alts.length} entries for ${count} tickets — give exactly one per ticket` });
        }
        // A REPLACE ticket names its target now, so the holder cannot re-point it. Checking the asset
        // here as well as at redeem time is what makes a typo'd id fail on the tool call the agent can
        // see, rather than on a curl it has already spent the bytes on.
        let replaceFilename: string | undefined;
        if (replaceAssetId !== undefined) {
          try {
            const target = await contentRepo.getLiveMedia(ctx, replaceAssetId);
            replaceFilename = target.filename;
            if (target.kind === 'font') {
              return reply.code(400).send({ error: 'a font family is stored as many files — upload a new font instead' });
            }
          } catch {
            return reply.code(404).send({ error: 'media not found' });
          }
        }
        // Budgeted as a WHOLE batch: half a batch would leave the agent pairing files to tickets it
        // does not have.
        const live = uploadTickets.liveFor(project.id);
        if (live + count > MAX_LIVE_TICKETS_PER_PROJECT) {
          return reply.code(429).send({
            error: `this project already holds ${live} unused upload tickets (at most ${MAX_LIVE_TICKETS_PER_PROJECT}) — send the files to them, or wait up to ${uploadTickets.ttlSeconds}s for them to expire`,
          });
        }
        const tickets = Array.from({ length: count }, (_, i) => {
          // '' is a placeholder in `alts`: that ticket's file is born undescribed, as the PATCH's '' leaves it.
          const ticketAlt = alts?.[i] ?? alt;
          const token = uploadTickets.put({
            projectId: project.id,
            projectSlug: project.slug,
            userId: ctx.userId,
            folder: folder ?? '',
            ...(replaceAssetId ? { replaceAssetId } : {}),
            ...(ticketAlt ? { alt: ticketAlt } : {}),
            ...(hasFont ? { font } : {}),
          });
          return { uploadPath: `/media-upload/${token}`, ...(ticketAlt ? { alt: ticketAlt } : {}) };
        });
        return reply.code(201).send({
          // A single ticket keeps the shape every existing caller reads; a batch has no "the" path.
          ...(count === 1 ? { uploadPath: tickets[0]!.uploadPath } : {}),
          tickets,
          expiresInSeconds: uploadTickets.ttlSeconds,
          maxBytes: MAX_UPLOAD_BYTES,
          // For the way round an unreachable ticket URL: the user uploads in THIS project's File Manager
          // (or uses Replace file on this asset there), and the agent has to be able to say which.
          projectName: project.name,
          ...(replaceFilename !== undefined ? { replaceFilename } : {}),
        });
      },
    );

    /**
     * REDEEM an upload ticket: the raw request body becomes a media asset.
     *
     * ★ NO SESSION, deliberately — the ticket IS the credential, and the agent curling this has no
     * cookie and no bearer. That is safe only because the ticket was minted by an authenticated,
     * `content:write`-gated caller and pins the project, the user and the folder; the holder chooses the
     * BYTES and nothing else. `take()` consumes it, so a replay is indistinguishable from an unknown
     * token — both 404, which is also why the failure says nothing about whether the token ever existed.
     *
     * Raw body, not multipart: an agent uploads with `curl -T FILE URL`, which is the shortest correct
     * thing to ask of it (`--data-binary` mangles nothing either, but -T needs no flags to avoid). The
     * filename rides in `?filename=`, because a raw PUT carries none and the stored asset is named from
     * it. Content type is derived from that name rather than trusted from the header — the header is
     * attacker-chosen here in a way it is not on the session-authenticated route.
     */
    // ENCAPSULATED so the wildcard body parser below applies to THIS ROUTE ONLY. Fastify scopes
    // content-type parsers to the plugin that registers them; adding `'*'` at app level would make
    // every other route silently accept a body of any declared type instead of answering 415.
    await app.register(async (uploadScope) => {
      // A raw PUT arrives as octet-stream (or whatever curl guessed), and none of it is JSON — take the
      // bytes verbatim. The type claimed here is NOT trusted: the stored asset's type comes from the
      // filename, because on this route the header is chosen by whoever holds the ticket.
      // STREAMS the body to a temp file instead of buffering it. `parseAs: 'buffer'` meant a 200MB
      // ticket upload was 200MB of heap before the handler even ran — measured at +107MB for a 120MB
      // file. Encapsulated to this scope, so no other route's parsing changes.
      uploadScope.addContentTypeParser('*', (_req, payload, done) => {
        stageUploadToTempFile(payload)
          .then((tmpPath) => done(null, { tmpPath }))
          .catch((err: Error) => done(err));
      });
      uploadScope.put<{ Params: { token: string }; Querystring: { filename?: string } }>(
      '/media-upload/:token',
      {
        config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
        // The ticket caps what may be spent on an unauthenticated request; the same ceiling the
        // multipart route uses, enforced before the body is buffered.
        bodyLimit: MAX_UPLOAD_BYTES,
        // The ticket is this route's credential, so it is checked before the parser above writes a byte
        // to disk — otherwise any made-up token could have the server stage up to MAX_UPLOAD_BYTES, per
        // request, only to delete it again. Same answer as a failed redemption below. Peeked, not taken:
        // the redemption still consumes it once the bytes are in. (Parallel uploads to ONE live ticket all
        // pass the peek and stage, and all but one are then refused and deleted — as before, and only for
        // someone who holds a live ticket.)
        preParsing: async (req) => {
          if (!uploadTickets.has(req.params.token)) throw new NotFoundError('upload ticket is unknown, expired or already used');
        },
      },
      async (req, reply) => {
        // The body is already on disk by the time this runs (see the parser above), so EVERY exit
        // from here has to clean it up or a rejected ticket leaks a temp file per attempt.
        const tmpPath = (req.body as { tmpPath?: string } | undefined)?.tmpPath;
        const discard = async (): Promise<void> => {
          if (tmpPath) await rm(tmpPath, { force: true }).catch(() => {});
        };

        const scope = uploadTickets.take(req.params.token);
        // One message for unknown / expired / already-redeemed. Distinguishing them would tell a holder
        // which tokens ever existed.
        if (!scope) {
          await discard();
          return reply.code(404).send({ error: 'upload ticket is unknown, expired or already used' });
        }

        if (!tmpPath || (await stat(tmpPath)).size === 0) {
          await discard();
          return reply.code(400).send({ error: 'empty upload' });
        }

        const rawName = typeof req.query.filename === 'string' ? req.query.filename : '';
        // Basename only: a ticket must not be able to write outside the media library by naming a path.
        const filename = rawName.replace(/\\/g, '/').split('/').pop()?.slice(0, 200).trim() || 'upload';

        // ★ Membership is RE-CHECKED here, not pinned into the ticket. Authorization should be current:
        // a member removed from the project during the ticket's window must not still be able to write
        // to it, and pinning the role would have bought exactly that hole for the sake of one query.
        const role = await resolveProjectRole(db, scope.userId, scope.projectId);
        if (!role || !WRITE_ROLES.has(role)) {
          await discard();
          return reply.code(404).send({ error: 'upload ticket is unknown, expired or already used' });
        }
        const ctx: ProjectContext = { userId: scope.userId, projectId: scope.projectId, role, actor: 'agent' };

        // A REPLACE ticket overwrites the asset it was minted for; everything else creates a new one.
        // 200 rather than 201: nothing was created, and the receipt carries the previous dimensions.
        if (scope.replaceAssetId) {
          try {
            const replaced = await replaceAssetBytes(ctx, scope.projectSlug, scope.replaceAssetId, tmpPath, filename);
            if (!replaced.ok) return reply.code(replaced.status).send({ error: replaced.error });
            return reply.send({ item: replaced.item, previous: replaced.previous, snapshotId: replaced.snapshotId });
          } finally {
            // Only the verbatim path RENAMES the staged file into place; the image paths re-encode from
            // it and leave it behind. Without this a raster replace leaks a temp file per redemption.
            await discard();
          }
        }

        // The alt and font metadata were pinned at mint, by the authenticated caller — like the folder.
        const stored = await storeUploadFromPath(
          ctx,
          scope.projectSlug,
          tmpPath,
          { filename, mimetype: mimeTypeForFilename(filename), folder: scope.folder, ...(scope.alt ? { alt: scope.alt } : {}) },
          scope.font,
        );
        if (!stored.ok) return reply.code(stored.status).send({ error: stored.error });
        return reply.code(201).send({ item: stored.item });
      },
      );
    });

    // Import a remote URL INTO the library (download + self-host), so a field that pasted a URL can
    // keep the published export self-contained. Raster images are optimized (createMediaAsset); SVG is
    // sanitized + stored as a vector image (createSvgAsset); anything else is stored as-is.
    //
    // SSRF: the binding guard is `pinnedFetchDetailed` — resolve ONCE, reject if any resolved address is
    // private, then connect to the PINNED IP, re-guarding every redirect hop. The cheap `targetsPrivateHost`
    // string check below stays as a fast pre-filter (it answers the obvious literal/`localhost` cases with a
    // precise message, without a DNS round-trip) but it is NOT the boundary: it cannot see where a hostname
    // actually resolves, so on its own it let any name with a private A record through. That mattered here
    // more than on a blind fetch — this route STORES the response as a retrievable media asset, and it is
    // reachable by the `import_media` MCP tool, i.e. by an agent loop reading untrusted third-party content.
    // `alt`: what the asset is born described as, held to the stored bound (MediaAltSchema); '' leaves it
    // undescribed — exactly as on the multipart upload and the upload tickets. Every kind stored here
    // (image, SVG, video, file) carries it.
    // The font fields are the upload ticket's: what a font file IS (else its filename stem at 400).
    const ImportUrlBody = z.object({
      url: z.string().url().max(2048),
      folder: MediaFolderSchema.optional(),
      alt: MediaAltSchema.optional(),
      family: FontFamilyNameSchema.optional(),
      weight: FontWeightSchema.optional(),
      style: z.enum(['normal', 'italic']).optional(),
      fallback: FontFallbackSchema.optional(),
    });
    // ★ On the AGENT LANE — this is the route `import_media` calls, i.e. the one a clone runs thousands
    // of times. The AMPLIFIER concern that shaped `rl(20)` is real (a few hundred bytes of request makes
    // the server fetch and buffer up to MAX_UPLOAD_BYTES from a third party) — and it is answered by the
    // largeImportGate below, which bounds CONCURRENCY rather than a per-minute count. The comment on
    // that gate says as much: "rl(20) alone would allow ~20 of those in flight at once".
    // An own-media import (see own-media.ts), read from the instance's public media route. No cookie and no token:
    // the answer a visitor gets. The caller's address, so the route's rate limit counts the import against the
    // caller rather than against the instance itself. An ORIGINAL over the cap is refused from its stored size
    // before anything is read, as the network fetcher refuses one as its bytes arrive.
    const readOwnMedia = async (request: OwnMediaRequest, maxBytes: number, remoteAddress: string, signal: AbortSignal): Promise<PinnedResult> => {
      if (request.stored && mediaStorage) {
        const { slug, assetId, file } = request.stored;
        let size: number | null = null;
        try {
          size = (await stat(mediaStorage.resolveStoredPath(slug, assetId, file))).size;
        } catch {
          /* not a stored file (an invalid name, or none): the route answers for it below */
        }
        if (size !== null && size > maxBytes) return { ok: false, reason: 'oversize' };
      }
      return ownMediaResult(await app.inject({ method: 'GET', url: request.path, remoteAddress, signal }), maxBytes);
    };
    app.post<{ Params: { projectId: string } }>('/projects/:projectId/media/import-url', { config: rlAgent(20) }, async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const parsed = ImportUrlBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid request' });
      const { url, family, weight, style, fallback } = parsed.data;
      const folder = parsed.data.folder ?? '';
      const described = altField(parsed.data.alt);
      const font: UploadFontMeta = {
        ...(family !== undefined ? { family } : {}),
        ...(weight !== undefined ? { weight } : {}),
        ...(style !== undefined ? { style } : {}),
        ...(fallback !== undefined ? { fallback } : {}),
      };
      // A file THIS instance serves (another project's photo, from list_media there) is read from its own public
      // media route, in-process: the instance's own hostname often resolves to a private address, which the
      // network path rightly refuses. See own-media.ts.
      const own = ownMediaRequest(url, allPlatformOrigins(platformOrigins()));
      if (!own && (!/^https:\/\//i.test(url) || targetsPrivateHost(url))) {
        return reply.code(400).send({ error: 'only public https URLs can be imported' });
      }
      // The cap has to be chosen BEFORE the fetch (the pinned fetcher enforces it with a
      // content-length pre-check AND a streaming backstop), so it keys off the URL's extension —
      // the content type is not known until the bytes arrive.
      //
      // Anything that is not an image or a font gets the same ceiling the LOCAL upload paths allow
      // (isLargeImportPath). The store and the `video`/`file` kinds accept it at that size; only this
      // route's image-sized cap said otherwise, which made a site's video unreachable by URL while the
      // identical file uploaded from disk was fine. Measured: an 83 MB source video 413'd here and
      // imported cleanly through the upload ticket. PDFs, archives and documents had the same gap.
      let importPath = '';
      try {
        importPath = new URL(url).pathname;
      } catch {
        /* a malformed URL falls through to the image cap and fails in the fetcher */
      }
      const maxImportBytes = isLargeImportPath(importPath) ? MAX_UPLOAD_BYTES : MAX_IMAGE_UPLOAD_BYTES;

      // The slot must span the BUFFER'S WHOLE LIFETIME — fetch AND store — because the payload
      // stays resident until the asset is written; gating only the fetch would leave the peak
      // unchanged. Image-sized imports run UNGATED: they were never the amplification risk and
      // must not pay new latency for one.
      const runImport = async (allowedBytes: number): Promise<typeof reply> => {
        // Redirects and the size cap (content-length pre-check AND a streaming backstop) live inside the
        // pinned fetcher, so there is no path around the guard. `timeoutMs` there is a per-socket INACTIVITY
        // timeout, so it alone would let a server trickle bytes and hold a worker open indefinitely — the
        // AbortController adds the hard whole-operation deadline (spanning redirects + the body read) that
        // this route had before. clearTimeout is in the finally so the timer never outlives the request.
        // The pinned fetcher resolves rather than rejects on every failure it knows about; the catch is a
        // backstop so an unexpected throw still answers 400 (never a 500 leaking a stack to the caller).
        let fetched: PinnedResult;
        const controller = new AbortController();
        // Same size class that picked the byte cap picks the deadline — a 200MB allowance behind a
        // 10s deadline is unreachable. The INACTIVITY timeout below stays at 10s either way.
        const deadlineMs = maxImportBytes > MAX_IMAGE_UPLOAD_BYTES ? LARGE_IMPORT_DEADLINE_MS : IMPORT_TIMEOUT_MS;
        const timer = setTimeout(() => controller.abort(), deadlineMs);
        try {
          fetched = own
            ? await readOwnMedia(own, allowedBytes, req.ip, controller.signal)
            : await importUrlFetch(url, {
                timeoutMs: IMPORT_TIMEOUT_MS,
                maxBytes: allowedBytes,
                maxRedirects: MAX_IMPORT_REDIRECTS,
                signal: controller.signal,
              });
        } catch {
          return reply.code(400).send({ error: 'could not fetch the URL' });
        } finally {
          clearTimeout(timer);
        }
        if (!fetched.ok) {
          switch (fetched.reason) {
            case 'blocked':
              // The host, or a redirect target, is not a public https address. Deliberately does NOT say
              // which hop or what it resolved to — that would be an internal-DNS oracle.
              return reply.code(400).send({ error: 'a non-public URL was blocked (host or redirect target)' });
            case 'redirects':
              return reply.code(400).send({ error: 'too many redirects' });
            case 'oversize':
              // Name the ceiling that applied AND the way through it. The bare "file exceeds size
              // limit" told an agent nothing, so it hotlinked the asset instead of uploading it —
              // even though it had already downloaded the file and the upload ticket would have
              // taken it.
              return reply.code(413).send({
                error:
                  `file exceeds the ${Math.round(allowedBytes / (1024 * 1024))}MB limit for URL import` +
                  ` — download it and use a one-shot upload ticket (POST /projects/:id/media/upload-ticket,` +
                  ` MCP upload_media), which accepts up to ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))}MB`,
              });
            case 'status':
              return reply.code(400).send({ error: `download failed (${fetched.status})` });
            default:
              return reply.code(400).send({ error: 'could not fetch the URL' });
          }
        }
        const contentType = fetched.contentType;
        // A view, not a copy (as the social feeds' downloads do): the payload may be a 200MB video.
        const buffer = Buffer.from(fetched.bytes.buffer, fetched.bytes.byteOffset, fetched.bytes.byteLength);

        // The pre-fetch cap was a GUESS from the URL's extension — the only signal available before
        // any bytes arrive. Now that the real Content-Type is known, re-hold the payload to the
        // ceiling that actually matches it, because the two signals can disagree and nothing else
        // reconciles them: `photo.mp4` answered as `image/png` would otherwise keep the 200MB cap
        // and then go through the full raster decode at 13x the image limit (sharp's 50MP guard does
        // not bound BYTES). Fonts and SVG are held to their own, smaller caps where they are stored.
        const isPlayablePayload =
          SINGLE_PLAYABLE_TYPE.test(contentType) ||
          // A real .mp4 is sometimes served as generic binary — trust the extension only then.
          // Arbitrary bytes behind a video-like name are stored as a download-only file instead, never
          // served inline as `video/*`.
          (isVideoExt(importPath) && contentType === 'application/octet-stream');
        const settledCap = contentType.startsWith('image/') ? MAX_IMAGE_UPLOAD_BYTES : MAX_UPLOAD_BYTES;
        if (buffer.length > settledCap) {
          return reply.code(413).send({
            error:
              `file exceeds the ${Math.round(settledCap / (1024 * 1024))}MB limit for a ${contentType || 'unknown'} URL import` +
              ` — download it and use a one-shot upload ticket (POST /projects/:id/media/upload-ticket,` +
              ` MCP upload_media), which accepts up to ${Math.round(MAX_UPLOAD_BYTES / (1024 * 1024))}MB`,
          });
        }

        const isSvg = contentType === 'image/svg+xml' || contentType === 'image/svg';
        if (isSvg && buffer.length > MAX_SVG_BYTES) return reply.code(413).send({ error: 'SVG exceeds the 4MB limit' });
        // A malformed %-sequence the URL parser accepts but decodeURIComponent rejects → a safe default.
        let filename: string;
        try {
          filename = own?.filename ?? (decodeURIComponent(new URL(url).pathname.split('/').pop() || 'download') || 'download');
        } catch {
          filename = 'download';
        }
        const isImage = contentType.startsWith('image/');
        // Sniffed only when the bytes came as a font or as generic binary: "true…" opens a TrueType file
        // and also any text that starts with the word.
        const fontFormat = !isSvg && !isImage && !isPlayablePayload && FONT_CARRIER_TYPE.test(contentType) ? detectFontFormat(buffer) : null;
        // An extensionless URL (a CDN id, `…/download?id=7`) still needs one on the stored asset.
        // `.bin` when the type is unknown: still a valid stored name, and the real type is kept.
        if (!isImage && !isSvg && !/\.[A-Za-z0-9]{1,12}$/.test(filename)) {
          filename = `${filename}.${fontFormat ?? EXT_FOR_CONTENT_TYPE.get(contentType) ?? 'bin'}`;
        }
        const meta = { filename, mimetype: contentType, folder, ...described };
        try {
          // Same per-type storage as an upload: SVG → sanitized vector image (null if unusable), other
          // images → optimized raster, a real font (by its magic bytes) → a usable font asset, playable
          // video/audio → served inline, anything else → a download-only file.
          if (fontFormat) {
            // Without a family the font is named after its file, and a hashed name (`a34f9d1f-s.p.woff2`)
            // is no valid family — that answered 400 where a download-only file used to be stored.
            const named = font.family === undefined ? { ...font, family: familyFromStem(filename) } : font;
            const stored = await storeUploadBuffer(ctx, project.slug, buffer, meta, named);
            return stored.ok ? reply.code(201).send({ item: stored.item }) : reply.code(stored.status).send({ error: stored.error });
          }
          const saved = isSvg
            ? await createSvgAsset(ctx, project.slug, buffer.toString('utf8'), { filename, folder, ...described })
            : isImage
              ? await createMediaAsset(ctx, project.slug, buffer, meta)
              : isPlayablePayload
                ? await createVideoAsset(ctx, project.slug, buffer, meta)
                : await createFileAsset(ctx, project.slug, buffer, meta);
          if (!saved) return reply.code(400).send({ error: 'invalid or unsafe SVG' });
          return reply.code(201).send({ item: saved });
        } catch (err) {
          if (err instanceof MediaValidationError) return reply.code(400).send({ error: err.message });
          if (err instanceof z.ZodError) return reply.code(400).send({ error: 'invalid import' });
          throw err;
        }
      };
      if (maxImportBytes <= MAX_IMAGE_UPLOAD_BYTES) return runImport(maxImportBytes);
      try {
        return await largeImportGate.run(project.id, async () => {
          // Reserve what this instance can AFFORD, not the 200MB ceiling.
          //
          // The pinned fetcher buffers the whole body, so the reservation has to cover the payload —
          // but reserving the CAP made large import impossible on a small instance. Measured on a
          // 512MB container: ~180MB is spendable, a 200MB reservation never fits, and so EVERY video
          // URL was refused — a 2MB one included — with a 503 promising that a retry would help.
          //
          // Grant the smaller of the cap and the real headroom, then hand that same number to the
          // fetcher as its byte cap. A file too big for the instance is then refused as OVERSIZE,
          // which is true and tells the caller what to do (use an upload ticket), instead of being
          // reported as contention that does not exist.
          //
          // Only when the ledger actually KNOWS the limit. Before `initMemoryBudget` (and in unit
          // tests) a snapshot reports zero headroom, which would silently shrink every import to the
          // floor — the existing cap test caught exactly that. An uninitialised budget means "no
          // information", not "no memory", so the cap stands, matching what `admitMemory` does.
          let allowedBytes = maxImportBytes;
          if (memoryBudgetReady) {
            const snap = await memoryBudget.snapshot();
            allowedBytes = Math.min(
              maxImportBytes,
              Math.max(MIN_LARGE_IMPORT_BYTES, Math.floor(snap.availableBytes * LARGE_IMPORT_HEADROOM)),
            );
          }
          // Held for the fetch AND the store: the buffer stays resident until the asset lands.
          const held = await admitMemory(allowedBytes, 'large media import');
          try {
            return await runImport(allowedBytes);
          } finally {
            held.release();
          }
        });
      } catch (err) {
        // Answer the shed HERE rather than throwing it at the global error handler: that handler
        // passes through only 4xx statuses (`status >= 400 && status < 500`) plus an allowlisted
        // 429/413, so a thrown 503 falls into the opaque 500 branch. Measured: the shed caller got
        // a 500, which reads as "the server is broken" instead of "come back in a moment".
        if (err instanceof TenantShareError) {
          // Not "the server is full" — THIS project is at its own share. Saying which is the
          // difference between a caller backing off usefully and a caller blaming the instance.
          return reply.code(503).send({ error: err.message });
        }
        if (err instanceof GateFullError) {
          return reply.code(503).send({ error: 'too many large imports in progress; retry shortly' });
        }
        // The memory ledger's own shed. It used to be reported as "too many large imports in
        // progress" — which was false whenever nothing else was running, and sent the caller off to
        // wait for contention that would never clear. Its own message names the real cause.
        if ((err as { statusCode?: number }).statusCode === 503) {
          return reply.code(503).send({ error: (err as Error).message });
        }
        throw err;
      }
    });

    // Render ONE image map to a self-contained document — JUST the map, no site chrome.
    //
    // The Studio's Preview used to render a whole PROJECT PAGE that embedded the map, so the author
    // got a header, a footer and the site's typography wrapped around the thing they were editing.
    // This is the map alone, on a neutral surface, filling the frame.
    //
    // Serves either a STORED map (`?map=<id>`) or a bundled DEMO (`?template=<id>`) — a demo renders
    // straight from the bundled config and writes NOTHING into the project, which is the whole point
    // of a demo: look at it without it becoming yours.
    //
    // Served directly as `text/html` under `sandbox allow-scripts`, like the snippet preview: an
    // OPAQUE origin, so the inlined runtime executes (a map is nothing without it) while the
    // document can neither reach the editor that framed it nor read anything same-origin.
    app.get<{ Params: { projectId: string }; Querystring: { map?: string; template?: string } }>(
      '/projects/:projectId/imagemaps/preview',
      { config: rl(60) },
      async (req, reply) => {
        const { ctx } = await resolveProject(req, 'content:read');
        const html = (body: string, code = 200) =>
          reply
            .code(code)
            .header('content-security-policy', "sandbox allow-scripts; default-src 'none'; img-src * data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'")
            .header('x-frame-options', 'SAMEORIGIN')
            .type('text/html')
            .send(body);
        const notice = (msg: 'This map no longer exists.' | 'That demo does not exist.', code = 404) =>
          html(
            `<!doctype html><meta charset="utf-8"><body style="margin:0;font:13px/1.5 system-ui,sans-serif;color:#64748b;display:grid;place-items:center;height:100vh;padding:1rem;text-align:center">${msg}</body>`,
            code,
          );

        let config: unknown;
        const templateId = typeof req.query.template === 'string' ? req.query.template : '';
        if (templateId) {
          if (!isImageMapTemplateId(templateId)) return notice('That demo does not exist.');
          config = await readTemplateConfig(templateId);
          if (!config) return notice('That demo does not exist.');
        } else {
          const id = typeof req.query.map === 'string' ? req.query.map : '';
          const stored = id ? await contentRepo.get(ctx, 'imagemap', id).catch(() => null) : null;
          if (!stored) return notice('This map no longer exists.');
          config = stored;
        }

        const assets = componentAssets(['ImageMap']);
        const markup = renderImageMapMarkup({ id: 'preview', config: config as Record<string, unknown> });
        return html(
          '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
            `<style>html,body{margin:0;height:100%}body{display:grid;place-items:center;padding:16px;box-sizing:border-box;` +
            `background:#f8fafc;font-family:ui-sans-serif,system-ui,sans-serif}.sw-imap-stage{width:100%;max-width:1200px}` +
            `@media (prefers-color-scheme:dark){body{background:#0f172a}}</style>` +
            `<style>${assets.css}</style>` +
            `<div class="sw-imap-stage">${markup}</div>` +
            `<script>${assets.js}</script>`,
        );
      },
    );


    // Clear this project's DERIVED thumbnail cache: removes every on-demand-generated sm/md/lg/xl
    // WebP/AVIF file, keeping every retained ORIGINAL. Thumbnails regenerate on the next request, so
    // this is a safe, idempotent way to reclaim disk (e.g. after bulk deletes or a format change).
    app.post<{ Params: { projectId: string } }>('/projects/:projectId/media/prune-thumbnails', async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const media = (await contentRepo.list(ctx, 'media')) as MediaAsset[];
      let removed = 0;
      for (const a of media) {
        // Require a known original before pruning — never run the "delete everything except keepOriginal"
        // sweep with an undefined keep (which would delete the original too).
        if (a.kind === 'image' && a.original) removed += await storage.pruneAssetThumbnails(project.slug, a.id, a.original);
      }
      return reply.send({ removed });
    });

    // Stock-image search + import (Openverse/Unsplash/Pexels). Imports land as normal
    // media assets (downloaded + optimized + self-hosted) so the export stays portable.
    registerStockRoutes(app, {
      resolveProject,
      isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
      stockService,
      createMediaAsset,
      rl,
    });

    // AI image generation (Cloudflare Workers AI, OpenRouter): set up by the instance admin, switched on per project
    // by a member in the editor, and stored as ordinary media assets carrying the AI marker. See ../imagegen.
    const imageGenFetch = opts.imageGenFetch ?? ((url: string, init?: RequestInit) => fetch(url, init));
    const imageGenService = new ImageGenService({
      repo: new ImageGenRepository(db, opts.encryptionKey),
      clients: { cloudflare: new CloudflareImageClient(imageGenFetch), openrouter: new OpenRouterImageClient(imageGenFetch) },
      assistantOpenRouterKey: async () => {
        const ai = await instanceSettingsRepo.getAiConfig().catch(() => null);
        return ai?.provider === 'openrouter' && ai.apiKey ? ai.apiKey : null;
      },
      readImage: async (ctx, slug, assetId) => {
        const asset = (await contentRepo.get(ctx, 'media', assetId).catch(() => null)) as MediaAsset | null;
        if (!asset || asset.kind !== 'image' || asset.format === 'svg' || !asset.original) return null;
        return storage.readStored(slug, asset.id, asset.original).catch(() => null);
      },
      storeImage: (ctx, slug, buffer, meta) => createMediaAsset(ctx, slug, buffer, meta),
      userEmail: async (userId) => {
        const [row] = await db.select({ email: users.email }).from(users).where(eq(users.id, userId));
        return row?.email ?? null;
      },
    });
    registerImageGenRoutes(app, {
      service: imageGenService,
      resolveProject,
      isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
      // The agency's call (an admin or a developer); a project that runs its own AI agent key lets its members
      // make it too.
      maySwitch: async (ctx) => {
        if (ctx.actor === 'agent') return false;
        if (await isStaff(ctx.userId)) return true;
        if (!WRITE_ROLES.has(ctx.role)) return false;
        const own = await projectAiConfig(ctx);
        return Boolean(own?.enabled && own.secret);
      },
      requireInstanceAdmin,
      rl,
    });

    // Import an external website (crawl a live URL) → a faithful, self-contained SiteWright scaffold,
    // streamed over SSE. Owner-only + SSRF-guarded; the AI rewrite stage turns the scaffold into native
    // idioms afterwards. Lives in the media block since it self-hosts the source site's images.
    registerImportRoutes(app, {
      resolveProject,
      contentRepo,
      importOptions: importOptionsFor,
      createMediaAsset,
      // Self-host an imported SVG as a sanitized, verbatim VECTOR image (kept animated + scalable).
      createSvgAsset: async (ctx, slug, svgText, meta) => {
        try {
          const saved = await createSvgAsset(ctx, slug, svgText, meta);
          return saved ? { url: saved.url } : null;
        } catch {
          return null; // unparseable / storage error → drop (the <img> falls back to the source ref)
        }
      },
      // Self-host an imported @font-face web font through the existing font pipeline (magic-byte
      // validated + served inline). Invalid/oversize bytes → null (the importer keeps the url() as-is).
      hostFontAsset: async (ctx, slug, buffer, font) => {
        const format = detectFontFormat(buffer);
        if (!format || buffer.length > MAX_FONT_BYTES) return null;
        try {
          const saved = await createFontAsset(ctx, slug, {
            family: font.family,
            fallback: 'sans-serif',
            source: 'local',
            faces: [{ weight: font.weight, ...(font.weightRange ? { weightRange: font.weightRange } : {}), style: font.style, format, bytes: buffer }],
          });
          return { url: saved.url };
        } catch {
          return null; // invalid family/metadata → leave the original url()
        }
      },
      // Self-host a linked document (PDF/doc/…) as-is via the file-asset path (download-only, no sharp).
      hostFileAsset: async (ctx, slug, buffer, meta) => {
        try {
          // The importer routes video/audio here too — self-host it as the INLINE video kind so a
          // cloned background video actually plays instead of downloading (or vanishing).
          const saved = isVideoExt(meta.filename)
            ? await createVideoAsset(ctx, slug, buffer, meta)
            : await createFileAsset(ctx, slug, buffer, meta);
          return { url: saved.url };
        } catch {
          return null; // oversize / storage error → leave the original href
        }
      },
      // Self-host the imported site's CSS as one inline-served stylesheet, returning its /media URL so
      // the importer can <link> it (keeping the bulk CSS out of the page source).
      hostStylesheet: async (ctx, slug, css) => {
        try {
          const saved = await createStylesheetAsset(ctx, slug, css);
          return saved.url;
        } catch {
          return null;
        }
      },
      // Self-host an imported script (inline body OR fetched external) as one inline-served `.js` file,
      // returning its /media URL so the importer can `<script src>`-link it. Owner-only; relaxes the
      // no-foreign-scripts rule for self-hosted refs only (the import was an explicit owner choice).
      hostScript: async (ctx, slug, js) => {
        try {
          const saved = await createScriptAsset(ctx, slug, js);
          return saved.url;
        } catch {
          return null;
        }
      },
      rl,
      log: app.log,
      // FOUNDATION imports only: cache each imported page's live-source screenshot so compare_to_source
      // has a stable reference from import time (skipped when source-ref caching is disabled).
      ...(sourceRefStore
        ? {
            cacheSourceRefs: (slug: string, pages: ReferencePage[], onProgress: (e: unknown) => void, signal: AbortSignal) =>
              captureSourceRefs(sourceRefStore, slug, pages, { onProgress, signal }),
          }
        : {}),
    });

    app.get<{ Params: { projectId: string }; Querystring: { kind?: string; placeholders?: string } }>(
      '/projects/:projectId/media',
      async (req, reply) => {
        const { ctx } = await resolveProject(req, 'content:read');
        const items = (await contentRepo.list(ctx, 'media')) as MediaAsset[];
        // Optional `?kind=image|file|font|video` filter (e.g. the font picker only needs fonts).
        const kind = req.query.kind;
        const filtered = kind ? items.filter((a) => a.kind === kind) : items;
        // DROP the inline LQIP data URIs by default. They are only useful to a UI that paints a blur-up
        // thumbnail; to any other caller they are pure noise, and they are not small — measured on a
        // real project, 28,176 of a 76,287-char response (36%) was base64 placeholder. `?placeholders=1`
        // brings them back for the editor's media picker.
        const wantPlaceholders = req.query.placeholders === '1' || req.query.placeholders === 'true';
        const out = wantPlaceholders
          ? filtered
          : filtered.map((a) => (a.kind === 'image' && a.placeholder ? { ...a, placeholder: undefined } : a));
        return reply.send({ items: out });
      },
    );

    app.delete<{ Params: { projectId: string; id: string } }>(
      '/projects/:projectId/media/:id',
      async (req, reply) => {
        const { ctx } = await resolveProject(req, 'content:delete');
        // SOFT-delete → the Recycle Bin: the row + binary are RETAINED so it can be restored; a 90-day
        // reaper purges older entries. This is what makes an autonomous agent media delete recoverable.
        await contentRepo.softDeleteMedia(ctx, req.params.id);
        mediaRecordCache.clear(); // drop any cached serve record for this project's media
        return reply.code(204).send();
      },
    );

    // BULK move to the Recycle Bin. The Unused Files dialog used to send one DELETE per asset, and
    // those share the session's general budget (200 a minute), so "select all" on a large library ran
    // into a 429 partway through and left the rest of the selection behind. One statement per call; an
    // id that is unknown, already binned or another project's is reported back, not fatal.
    const BulkMediaDeleteBody = z.object({ ids: z.array(z.string().min(1).max(200)).min(1).max(BULK_DELETE_MAX) });
    // `rl(30)`, not `rlAgent`, although agents call it too (delete_media with `ids`): each call writes up to 200
    // rows on the one shared SQLite writer, and 30 calls is 6,000 assets a minute — more than any clean-up
    // needs. The agent lane would lift a key to 600 calls, which only a runaway loop would use.
    app.post<{ Params: { projectId: string } }>('/projects/:projectId/media/bulk-delete', { config: rl(30) }, async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:delete');
      const body = BulkMediaDeleteBody.safeParse(req.body);
      if (!body.success) {
        return reply
          .code(400)
          .send({ error: `invalid request — ids (1-${BULK_DELETE_MAX}) are required`, details: body.error.flatten() });
      }
      // Duplicates would count twice in `requested` and report a phantom failure.
      const ids = [...new Set(body.data.ids)];
      const binned = new Set(await contentRepo.softDeleteMediaMany(ctx, ids));
      if (binned.size > 0) mediaRecordCache.clear(); // drop any cached serve record for these assets
      const deleted = ids.filter((id) => binned.has(id));
      const failed = ids.filter((id) => !binned.has(id)).map((id) => ({ id, error: 'media not found' }));
      return reply.send({ deleted, failed, requested: ids.length });
    });

    // --- Recycle Bin: list soft-deleted media, restore one, or purge it permanently -----------
    /**
     * Which of this project's media nothing refers to.
     *
     * Returns the assets themselves (so the caller can show name, size and thumbnail) plus WHAT WAS
     * SEARCHED — an author about to delete 40 files deserves to see the scan's reach rather than be
     * asked to trust it. Assets referenced only by version history come back flagged, not hidden:
     * deleting one breaks a restore rather than a page, which is a different decision.
     */
    /**
     * What this project occupies on disk, per store. Reporting only — nothing enforces a quota.
     *
     * Nothing bounds a SINGLE project: the reapers cap how long derived output survives, not how
     * large any one site gets, so one large import can add hundreds of megabytes and no policy
     * notices. A number an author can see is the cheapest thing that makes that visible.
     */
    app.get<{ Params: { projectId: string } }>('/projects/:projectId/storage', { config: rl(20) }, async (req, reply) => {
      const { project } = await resolveProject(req, 'content:read');
      const [media, build, preview, sourceRefs] = await Promise.all([
        projectStorage(opts.mediaRoot, project.slug),
        projectStorage(opts.publishRoot, project.slug),
        projectStorage(opts.previewRoot, project.slug),
        projectStorage(opts.sourceRefRoot, project.slug),
      ]);
      return reply.send({
        media,
        build,
        preview,
        sourceRefs,
        total: media + build + preview + sourceRefs,
        // Which of these the sweeps can reclaim without anyone republishing or re-importing.
        derived: build + preview + sourceRefs,
      });
    });

    app.get<{ Params: { projectId: string } }>('/projects/:projectId/media/unused', { config: rl(10) }, async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:read');
      const scan = await findUnusedMedia(db, ctx.projectId);
      const byId = new Map(scan.unused.map((u) => [u.id, u]));
      const all = (await contentRepo.list(ctx, 'media')) as Array<{ id: string }>;
      const items = all
        .filter((m) => byId.has(m.id))
        .map((m) => ({ ...m, onlyInHistory: byId.get(m.id)?.onlyInHistory ?? false }));
      return reply.send({ items, scanned: scan.scanned });
    });

    app.get<{ Params: { projectId: string } }>('/projects/:projectId/media/deleted', { config: rl(60) }, async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:read');
      return reply.send({ items: await contentRepo.listDeletedMedia(ctx) });
    });

    app.post<{ Params: { projectId: string; id: string } }>('/projects/:projectId/media/:id/restore', { config: rl(30) }, async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:write');
      await contentRepo.restoreMedia(ctx, req.params.id);
      mediaRecordCache.clear();
      return reply.code(204).send();
    });

    app.delete<{ Params: { projectId: string; id: string } }>('/projects/:projectId/media/:id/purge', { config: rl(30) }, async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:delete');
      // PERMANENT (Recycle Bin only): drop the DB row + the binary. `purgeMedia` guards on
      // `deletedAt IS NOT NULL`, so a LIVE asset can't be hard-deleted here — the bin + 90-day
      // recovery window can never be skipped. A leaked binary (if fs removal fails) is harmless +
      // GC-able; a leaked row would block re-creating the same asset id.
      await contentRepo.purgeMedia(ctx, req.params.id);
      mediaRecordCache.clear(); // the id is now free to be re-minted — never serve its stale record/kind
      try {
        await storage.remove(project.slug, req.params.id);
      } catch (err) {
        app.log.error({ err }, 'media binary removal failed after purge');
      }
      return reply.code(204).send();
    });

    // Empty the whole Recycle Bin: purge EVERY soft-deleted asset (DB rows + binaries) at once. Same
    // `content:delete` gate + bin-only guard as the single purge; a leaked binary (fs removal failure)
    // is harmless + GC-able. Lower rate limit — it's a heavy, deliberate action.
    app.delete<{ Params: { projectId: string } }>('/projects/:projectId/media/deleted', { config: rl(10) }, async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:delete');
      const ids = await contentRepo.purgeAllDeletedMedia(ctx);
      mediaRecordCache.clear();
      for (const id of ids) {
        try {
          await storage.remove(project.slug, id);
        } catch (err) {
          app.log.error({ err, id }, 'media binary removal failed after emptying the Recycle Bin');
        }
      }
      return reply.send({ purged: ids.length });
    });

    // --- folder + asset OPERATIONS (rename/move/copy/delete) ---------------------
    // Folders are persisted as `mediafolder` records so an EMPTY folder survives a reload;
    // non-root operations cascade to both the folder records and the assets filed under them.

    /** Persists `path` and every missing ancestor as a folder record (idempotent, deduped by path). */
    const ensureFolderRecords = async (ctx: ProjectContext, path: string): Promise<void> => {
      const existing = new Set(((await contentRepo.list(ctx, 'mediafolder')) as MediaFolderRecord[]).map((f) => f.path));
      for (const p of [...ancestorPaths(path), path]) {
        if (!existing.has(p)) {
          const id = newId();
          await contentRepo.put(ctx, 'mediafolder', id, { id, path: p });
          existing.add(p);
        }
      }
    };

    /** Duplicates an asset (new id + copied binaries + rewritten url), optionally into another folder. */
    const duplicateAsset = async (
      ctx: ProjectContext,
      projectSlug: string,
      asset: MediaAsset,
      folder: string,
    ): Promise<MediaAsset> => {
      // A fresh short (flat) id, unique within the project. copyAsset writes the source's binaries
      // under the new `<id>-<file>` names; the url is the flat delivery shape.
      const dupId = await mintAssetId(ctx);
      await storage.copyAsset(projectSlug, asset.id, dupId);
      const logical =
        asset.kind === 'image' ? asset.original : asset.kind === 'font' ? asset.files[0]!.file : asset.storedName;
      const url = `/media/${projectSlug}/${dupId}-${logical}`;
      const copy = { ...asset, id: dupId, folder, url } as MediaAsset;
      return (await contentRepo.put(ctx, 'media', dupId, copy)) as MediaAsset;
    };

    const FolderPathBody = z.object({ path: MediaFolderSchema.refine((v) => v !== '', 'path is required') });
    const FolderMoveBody = z.object({
      from: MediaFolderSchema,
      to: MediaFolderSchema,
    });

    // List the persisted folder records (the editor unions these with asset-derived folders).
    app.get<{ Params: { projectId: string } }>('/projects/:projectId/media/folders', async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:read');
      // A folder RECORD exists only for a folder someone explicitly CREATED. Assets filed straight into
      // a path (every importer-created folder, for one) have no record, so this returned almost nothing
      // while the library was fully organised — measured on a real project: 1 record against 10 folders
      // actually in use. That makes "look at the folders before you organise", which this endpoint's own
      // description tells you to do, return a misleading answer. Union the records with the paths that
      // are genuinely in use, plus their ancestors, so the answer is the real folder tree.
      const [records, media] = await Promise.all([
        contentRepo.list(ctx, 'mediafolder') as Promise<MediaFolderRecord[]>,
        contentRepo.list(ctx, 'media') as Promise<MediaAsset[]>,
      ]);
      const paths = new Map<string, MediaFolderRecord>();
      for (const r of records) paths.set(r.path, r);
      for (const asset of media) {
        const folder = String((asset as { folder?: string }).folder ?? '').replace(/^\/+|\/+$/g, '');
        if (!folder) continue;
        // "a/b/c" implies "a" and "a/b" exist too — a picker needs the ancestors to render the tree.
        const segs = folder.split('/');
        for (let i = 1; i <= segs.length; i++) {
          const p = segs.slice(0, i).join('/');
          if (!paths.has(p)) paths.set(p, { id: `used:${p}`, path: p });
        }
      }
      const items = [...paths.values()].sort((a, b) => a.path.localeCompare(b.path));
      return reply.send({ items });
    });

    // Create an (empty) folder + any missing ancestors.
    app.post<{ Params: { projectId: string } }>('/projects/:projectId/media/folders', { config: rl(60) }, async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = FolderPathBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'invalid folder path' });
      await ensureFolderRecords(ctx, body.data.path);
      return reply.code(201).send({ ok: true });
    });

    // Rename OR move a folder: re-root the folder subtree AND every asset filed under it.
    app.post<{ Params: { projectId: string } }>('/projects/:projectId/media/folders/rename', { config: rl(60) }, async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = FolderMoveBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'invalid folder path' });
      const { from, to } = body.data;
      const err = validateFolderMove(from, to);
      if (err) return reply.code(400).send({ error: err });
      const folders = (await contentRepo.list(ctx, 'mediafolder')) as MediaFolderRecord[];
      // Refuse to merge into an existing folder — it would create a duplicate `to` record
      // (the `from` record reparents to `to`, joining the one already there).
      if (folders.some((f) => f.path === to)) {
        return reply.code(409).send({ error: 'a folder with that name already exists' });
      }
      // Ensure the new parent chain exists (NOT `to` itself — the `from` record becomes it,
      // so pre-creating `to` would leave a duplicate).
      for (const ancestor of ancestorPaths(to)) await ensureFolderRecords(ctx, ancestor);
      // Re-root the matching folder records (path + descendants).
      for (const f of folders) {
        if (isUnderFolder(f.path, from)) {
          await contentRepo.put(ctx, 'mediafolder', f.id, { id: f.id, path: reparentPath(f.path, from, to) });
        }
      }
      // Re-file every asset under `from`. The list only says WHICH assets to visit: each is re-filed through
      // writeMediaGuarded — a fresh versioned read, only `folder` changed, re-applied if another write lands
      // — because writing back the listed copy reverted any alt, rename or move made in between. The new
      // folder is derived from the FRESH record, so an asset moved out of `from` meanwhile stays put.
      const assets = (await contentRepo.list(ctx, 'media')) as MediaAsset[];
      const moved: string[] = [];
      const failed: Array<{ id: string; error: string }> = [];
      for (const a of assets) {
        if (!isUnderFolder(a.folder, from)) continue;
        let refiled = false;
        try {
          await writeMediaGuarded(ctx, a.id, (fresh) => {
            refiled = isUnderFolder(fresh.folder, from);
            return refiled ? { ...fresh, folder: reparentPath(fresh.folder, from, to) } : fresh;
          });
          if (refiled) moved.push(a.id);
        } catch (err) {
          // One asset that can't be re-filed must not abandon the rest — reported per id, like bulk-move.
          failed.push({ id: a.id, error: err instanceof Error ? err.message : 'move failed' });
        }
      }
      // `ok` is the whole outcome: a caller that reads only it (the editor did) must not see a partial
      // re-file — some assets still under the old name — as a success.
      return reply.send({ ok: failed.length === 0, moved, failed });
    });

    // Copy a folder subtree (records + duplicated assets) to a new path.
    app.post<{ Params: { projectId: string } }>('/projects/:projectId/media/folders/copy', { config: rl(30) }, async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = FolderMoveBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'invalid folder path' });
      const { from, to } = body.data;
      const err = validateFolderMove(from, to);
      if (err) return reply.code(400).send({ error: err });
      const folders = (await contentRepo.list(ctx, 'mediafolder')) as MediaFolderRecord[];
      await ensureFolderRecords(ctx, to);
      for (const f of folders) {
        if (isUnderFolder(f.path, from)) await ensureFolderRecords(ctx, reparentPath(f.path, from, to));
      }
      const assets = (await contentRepo.list(ctx, 'media')) as MediaAsset[];
      for (const a of assets) {
        if (isUnderFolder(a.folder, from)) await duplicateAsset(ctx, project.slug, a, reparentPath(a.folder, from, to));
      }
      return reply.send({ ok: true });
    });

    // Delete a folder RECURSIVELY. Its assets are SOFT-deleted (→ Recycle Bin, recoverable for 90
    // days) — consistent with single-file delete; nothing is destroyed here. The folder RECORDS are
    // removed (structural shells with no binary), so the folder disappears from the tree; a restored
    // asset re-materializes its folder from its retained `folder` path (FileBrowser derives folders
    // from asset paths too), so restore stays coherent even though the record is gone.
    // Deleting a folder BINS EVERYTHING UNDER IT — the assets are soft-deleted to the Recycle Bin, not
    // just unfiled. That is the right behaviour and it used to be invisible: the call answered a bare 204
    // whether it removed an empty folder or 500 photographs, so neither a caller nor a person could tell
    // which had just happened, and there was no way to ASK first. It now reports the count, and
    // `?dryRun=1` answers the same shape while touching nothing.
    app.delete<{ Params: { projectId: string }; Querystring: { dryRun?: string } }>('/projects/:projectId/media/folders', { config: rl(60) }, async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:delete');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = FolderPathBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'invalid folder path' });
      const folder = body.data.path;
      const dryRun = req.query.dryRun === '1' || req.query.dryRun === 'true';
      const assets = (await contentRepo.list(ctx, 'media')) as MediaAsset[];
      const doomed = assets.filter((a) => isUnderFolder(a.folder, folder));
      const folders = (await contentRepo.list(ctx, 'mediafolder')) as MediaFolderRecord[];
      const doomedFolders = folders.filter((f) => isUnderFolder(f.path, folder));
      // Count the folders a PERSON sees disappear, not the folder RECORDS. A folder only gets a record
      // when someone creates or renames one — the tree also shows every path an asset lives in, so a
      // library that was only ever uploaded into has records for none of it and would report "0
      // subfolders" while removing eleven.
      const doomedPaths = new Set<string>([
        ...doomedFolders.map((f) => f.path),
        ...doomed.map((a) => a.folder).filter((f) => f && isUnderFolder(f, folder)),
      ]);
      // A sample so a confirmation prompt can name what is at stake rather than only counting it.
      const report = {
        folder,
        assets: doomed.length,
        folders: doomedPaths.size,
        sample: doomed.slice(0, 5).map((a) => a.filename),
      };
      if (dryRun) return reply.send({ ...report, dryRun: true });
      for (const a of doomed) await contentRepo.softDeleteMedia(ctx, a.id);
      if (doomed.length > 0) mediaRecordCache.clear();
      for (const f of doomedFolders) await contentRepo.remove(ctx, 'mediafolder', f.id);
      // 200 with the report, not 204: what a destructive call actually did is worth saying out loud.
      // Restorable from the Recycle Bin for 90 days, which is the other half of why the count matters.
      return reply.send({ ...report, binned: doomed.length });
    });

    // Move, rename and/or describe a single asset: `folder` re-files it, `filename` changes its display
    // name, `alt` its alt text. On a FONT, `family`/`fallback`/`weight`/`style` (+ `face` to pick one of
    // several files) correct what the upload guessed — see correctFontMetadata.
    const PatchAssetBody = z.object({
      folder: MediaFolderSchema.optional(),
      filename: z.string().min(1).max(255).optional(),
      alt: MediaAltSchema.optional(),
      family: FontFamilyNameSchema.optional(),
      fallback: FontFallbackSchema.optional(),
      weight: FontWeightSchema.optional(),
      style: z.enum(['normal', 'italic']).optional(),
      face: FontFileNameSchema.optional(),
    });
    /**
     * The asset with `alt` set — or REMOVED for '', returning it to "not described": `{{sw-image}}` then
     * falls back to the filename stem and a `{{#sw-folder}}` loop binds ''. Storing '' instead would make
     * every `{{sw-image}}` of the asset decorative, but decorative is a property of a USE, not of the
     * picture — the same photo is content on one page and ornament on another — so that belongs on the
     * tag (`alt=""` in the markup). The ONE write shape behind both the single PATCH and bulk-alt.
     */
    const withAlt = (asset: MediaAsset, alt: string): MediaAsset => {
      if (alt) return { ...asset, alt };
      const cleared = { ...asset };
      delete cleared.alt;
      return cleared;
    };
    /**
     * Read a LIVE asset, `change` it, and write the WHOLE asset back — carrying the version that was read.
     * Unguarded, a write landing in between (another PATCH, a bulk call, a transform or a byte replace of
     * the same asset) was silently reverted while every call answered 200. Now this one loses, re-reads
     * and re-applies on top (see PATCH_ATTEMPTS — the content pattern from #1102), so both survive.
     * `change` may therefore run more than once and must be a function of the asset it is handed; a
     * {@link MediaWriteRefusal} it throws ends the write with nothing stored. A binned asset is refused
     * (NotFound) — you restore it, you don't edit it in place.
     *
     * Every media RECORD write that starts from a stored asset goes through here: the metadata edits
     * (PATCH, bulk-alt, bulk-move) and the record half of the BYTE writes (SVG overwrite, replace,
     * in-place transform). Those do their slow file work FIRST and hand `change` only the fields that
     * work determined — so a retry re-applies a few fields to a fresh read and never redoes the files.
     */
    const writeMediaGuarded = (
      ctx: ProjectContext,
      id: string,
      change: (asset: MediaAsset) => MediaAsset | Promise<MediaAsset>,
    ): Promise<MediaAsset> =>
      retryOnVersionConflict(async () => {
        const { asset, version } = await contentRepo.getLiveMediaWithVersion(ctx, id);
        const next = await change(asset);
        return (await contentRepo.put(ctx, 'media', asset.id, next, { expectedVersion: version })) as MediaAsset;
      });
    /**
     * The record fields an SVG byte write owns: its size, and its intrinsic dimensions — or, when the
     * markup declares none, the dimensions the (fresh) record already has. Shared by the Studio overwrite
     * and the SVG branch of a byte replace.
     */
    const withSvgBytes = (asset: MediaAsset, bytes: number, dims: ReturnType<typeof svgIntrinsicSize>): MediaAsset => {
      const image = asset as ImageAsset;
      const size = dims ?? { width: image.width, height: image.height };
      return { ...image, bytes, width: Math.max(1, size.width), height: Math.max(1, size.height) };
    };
    // BULK re-file. The single-asset PATCH below is one round-trip per asset, so reorganising an
    // imported library meant 96 calls for one site — and it hit a 429 partway through, leaving the
    // library half-filed. Partial success is normal and reported per id, like a bulk delete.
    const BulkMoveBody = z.object({
      ids: z.array(z.string().min(1)).min(1).max(200),
      folder: MediaFolderSchema.optional(),
      // A rename is inherently per-asset, so bulk only moves. Renaming stays on the single PATCH.
    });
    app.post<{ Params: { projectId: string } }>('/projects/:projectId/media/bulk-move', { config: rlAgent(30) }, async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = BulkMoveBody.safeParse(req.body);
      if (!body.success) {
        return reply.code(400).send({ error: 'invalid request — ids (1-200) and a folder are required', details: body.error.flatten() });
      }
      if (body.data.folder === undefined) return reply.code(400).send({ error: 'folder is required' });
      const folder = body.data.folder;
      const ids = [...new Set(body.data.ids)];
      const moved: string[] = [];
      const failed: Array<{ id: string; error: string }> = [];
      for (const id of ids) {
        try {
          // Read → change → write the whole asset, guarded by the version read (see writeMediaGuarded).
          await writeMediaGuarded(ctx, id, (asset) => ({ ...asset, folder }));
          moved.push(id);
        } catch (err) {
          // One bad id must not abandon the rest half-filed — that is the failure mode this replaces.
          failed.push({ id, error: err instanceof Error ? err.message : 'move failed' });
        }
      }
      return reply.send({ moved, failed, requested: ids.length, folder });
    });

    // BULK alt text. A gallery wants one alt PER PHOTO, and every `{{#sw-folder}}` loop binds it straight
    // off the asset — but through the single PATCH that was a round-trip each: 78 photos, 78 calls on a
    // 60/min limiter, so in practice nobody did it and the galleries shipped `alt=""`. Partial success is
    // normal and reported per id, like bulk-move. A repeated id takes the LAST alt given for it.
    const BulkAltBody = z.object({
      items: z
        .array(z.object({ id: z.string().min(1).max(200), alt: MediaAltSchema }))
        .min(1)
        .max(200),
    });
    app.post<{ Params: { projectId: string } }>('/projects/:projectId/media/bulk-alt', { config: rlAgent(30) }, async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = BulkAltBody.safeParse(req.body);
      if (!body.success) {
        return reply.code(400).send({ error: 'invalid request — items (1-200) of { id, alt } are required', details: body.error.flatten() });
      }
      // A Map keeps each id's FIRST position and its LAST alt.
      const wanted = new Map(body.data.items.map((item) => [item.id, item.alt] as const));
      const updated: string[] = [];
      const failed: Array<{ id: string; error: string }> = [];
      for (const [id, alt] of wanted) {
        try {
          await writeMediaGuarded(ctx, id, (asset) => withAlt(asset, alt));
          updated.push(id);
        } catch (err) {
          // One bad id must not abandon the rest half-described. A fixed vocabulary, never the raw
          // message — a storage error has no business reaching the caller verbatim.
          failed.push({ id, error: err instanceof NotFoundError ? 'not found' : 'could not update' });
        }
      }
      return reply.send({ updated, failed, requested: wanted.size });
    });

    app.patch<{ Params: { projectId: string; id: string } }>('/projects/:projectId/media/:id', { config: rl(60) }, async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = PatchAssetBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'invalid update' });
      const { folder, filename, alt, ...fontChanges } = body.data;
      const fontChanged = Object.values(fontChanges).some((v) => v !== undefined);
      try {
        const item = await writeMediaGuarded(ctx, req.params.id, async (asset) => {
          let next: MediaAsset = asset;
          if (fontChanged) {
            if (asset.kind !== 'font') {
              throw new MediaWriteRefusal(`family, fallback, weight, style and face describe a FONT — this asset's kind is "${asset.kind}"`);
            }
            const others = ((await contentRepo.list(ctx, 'media')) as MediaAsset[]).filter(
              (m): m is Extract<MediaAsset, { kind: 'font' }> => m.kind === 'font' && m.id !== asset.id,
            );
            const corrected = correctFontMetadata(asset, fontChanges, { others });
            if (!corrected.ok) throw new MediaWriteRefusal(corrected.error);
            next = corrected.asset;
          }
          next = {
            ...next,
            ...(folder !== undefined ? { folder } : {}),
            ...(filename !== undefined ? { filename } : {}),
          };
          return alt !== undefined ? withAlt(next, alt) : next;
        });
        return reply.send({ item });
      } catch (err) {
        if (err instanceof MediaWriteRefusal) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });

    // Overwrite an existing SVG asset's CONTENT in place (the Studio's "save to the same file"). Re-sanitizes
    // like the upload path and keeps the asset id + stored filename, so every existing reference (<img src>,
    // {{sw-image}}, inline embeds) stays valid.
    // Cap matches sanitizeSvg's MAX_SVG_BYTES (4 MiB) so an over-limit body is rejected before buffering.
    const OverwriteSvgBody = z.object({ svg: z.string().min(1).max(4 * 1024 * 1024) });
    app.put<{ Params: { projectId: string; id: string } }>('/projects/:projectId/media/:id/svg', { config: rl(30) }, async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = OverwriteSvgBody.safeParse(req.body);
      if (!body.success) return reply.code(400).send({ error: 'invalid svg' });
      const asset = await contentRepo.getLiveMedia(ctx, req.params.id);
      if (asset.kind !== 'image' || (asset as ImageAsset).format !== 'svg') return reply.code(400).send({ error: 'not an SVG asset' });
      const clean = sanitizeSvg(body.data.svg);
      if (!clean) return reply.code(400).send({ error: 'svg failed sanitization' });
      const buffer = Buffer.from(clean, 'utf8');
      const img = asset as ImageAsset;
      const storedName = img.original || `${MediaStorage.safeStoredName(img.filename).replace(/\.[^.]+$/, '')}.svg`;
      await storage.storeFile(project.slug, asset.id, storedName, buffer);
      // The file is written; the RECORD takes only what this changed, onto a fresh read (see withSvgBytes).
      const dims = svgIntrinsicSize(clean);
      return reply.send({ item: await writeMediaGuarded(ctx, asset.id, (fresh) => withSvgBytes(fresh, buffer.length, dims)) });
    });

    // --- REPLACE an asset's BYTES in place ---------------------------------------------------------
    //
    // The general form of the SVG overwrite above, for any single-file asset. It exists because
    // "swap this picture for a better one" had no answer: every upload path mints a NEW id, so the only
    // way to change what a URL serves was to upload, hunt down every reference — page source, page data,
    // dataset entries, the settings chrome slots — repoint them all, and delete the old asset. That is a
    // site-wide migration for what an author experiences as replacing a file, and missing one reference
    // leaves a page silently pointing at the old picture.
    //
    // Here the asset id, the stored file name and therefore every URL survive, so nothing needs
    // repointing. Three things make that honest, and each is enforced below:
    //   · the EXTENSION cannot change — it is baked into every URL, so a format change is refused
    //     rather than silently breaking references (the same rule the in-place image edit already has);
    //   · the cached thumbnails, all derived from the OLD pixels, are dropped;
    //   · the outgoing bytes are SNAPSHOTTED to the Recycle Bin, because this is otherwise the one
    //     destructive write with no undo (media is deliberately outside REVISIONED_KINDS).
    //
    // A FONT is the one kind refused: a family is many files (weight × style), so "replace the file"
    // has no single meaning. Its URL is correspondingly the one that keeps a year-long immutable cache.

    /** Any asset whose stored bytes are ONE file, and can therefore be replaced wholesale. */
    type ReplaceableAsset = Exclude<MediaAsset, { kind: 'font' }>;

    /** The single stored file behind an asset — the name every URL to it ends in. */
    const storedFileOf = (asset: ReplaceableAsset): string =>
      asset.kind === 'image' ? asset.original : asset.storedName;

    const extensionOf = (name: string): string => (name.split('.').pop() ?? '').toLowerCase();

    interface ReplaceOk {
      ok: true;
      item: MediaAsset;
      /** What it was, so a caller can notice a changed aspect ratio that will reflow its pages. */
      previous: { bytes: number; width?: number; height?: number };
      /** The binned copy of the outgoing bytes (restore it to undo). */
      snapshotId: string;
    }
    type ReplaceResult = ReplaceOk | { ok: false; status: number; error: string };

    /** SVG is re-sanitized on the way in, exactly like the upload path; cap matches sanitizeSvg. */
    const MAX_SVG_REPLACE_BYTES = 4 * 1024 * 1024;

    async function replaceAssetBytes(
      ctx: ProjectContext,
      projectSlug: string,
      assetId: string,
      tmpPath: string,
      filename: string,
    ): Promise<ReplaceResult> {
      // getLiveMedia refuses a BINNED asset — replacing one would write bytes into a Recycle-Bin row
      // and resurrect it outside the restore flow.
      let asset: MediaAsset;
      try {
        asset = await contentRepo.getLiveMedia(ctx, assetId);
      } catch {
        return { ok: false, status: 404, error: 'media not found' };
      }
      if (asset.kind === 'font') {
        return {
          ok: false,
          status: 400,
          error: 'a font family is stored as many files (weight × style) — upload a new font instead of replacing one face',
        };
      }
      const current = asset as ReplaceableAsset;
      const stored = storedFileOf(current);
      const want = extensionOf(stored);
      const got = extensionOf(filename);
      if (!got || got !== want) {
        return {
          ok: false,
          status: 400,
          error: `a replacement must keep the .${want} extension (got .${got || 'none'}) — it is part of every URL that references this asset`,
        };
      }

      const previous = {
        bytes: current.bytes,
        ...('width' in current && current.width !== undefined ? { width: current.width } : {}),
        ...('height' in current && current.height !== undefined ? { height: current.height } : {}),
      };

      // ★ UNDO. Copy the OUTGOING asset to a fresh id and bin it, so the old bytes land in the Recycle
      // Bin the operator already knows — same 90-day window, same restore flow, no new machinery. Called
      // only AFTER the replacement has been validated, so a refused replace leaves no bin litter.
      const snapshotOutgoing = async (): Promise<string> => {
        const stamp = new Date().toISOString().slice(0, 10);
        const snapshot = await duplicateAsset(
          ctx,
          projectSlug,
          { ...current, filename: `${current.filename} (replaced ${stamp})`.slice(0, 255) } as MediaAsset,
          current.folder,
        );
        await contentRepo.softDeleteMedia(ctx, snapshot.id);
        return snapshot.id;
      };

      // A RASTER image goes through the same ingest as an upload — optimize gate, project upload cap,
      // LQIP placeholder, intrinsic dimensions — so a replaced photo is stored exactly like a new one.
      // `isSvgFile` as well as the format flag, matching editImageAsset's guard: sharp will happily
      // RASTERIZE an SVG, so an asset whose record and stored name disagree must not reach storeOriginal
      // — that would write raster bytes under a `.svg` name and serve them inline as markup.
      if (current.kind === 'image' && current.format !== 'svg' && !isSvgFile(stored)) {
        const image = current;
        const settings = (await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID).catch(() => undefined)) as
          | Settings
          | undefined;
        const cap = settings?.website?.imageUploadCap;
        // Encode into a SCRATCH dir, not over the live asset: nothing touches the stored original until
        // the result is known to keep the same extension, so a refused replace cannot half-apply.
        const workDir = await mkdtemp(join(tmpdir(), 'sw-replace-'));
        try {
          let out: Awaited<ReturnType<typeof storeOriginal>>;
          try {
            out = await withOptimizeSlot(ctx.projectId, () =>
              storeOriginal(tmpPath, workDir, { storedName: stored, ...(cap ? { cap } : {}) }),
            );
          } catch (err) {
            const msg = err instanceof Error ? err.message : '';
            if (/format|pixel|dimension|size limit/i.test(msg)) {
              return { ok: false, status: 400, error: 'unsupported or invalid image' };
            }
            throw err;
          }
          // storeOriginal normalises the stored name to the DETECTED format, and re-encodes to WebP when
          // the project's image cap bites. Either would change the extension, and with it every URL —
          // the one thing this route exists to avoid. Refuse, and say which way it went.
          if (out.storedName !== stored) {
            const asExt = extensionOf(out.storedName);
            const why =
              cap !== undefined && out.width <= cap && asExt === 'webp'
                ? `this project re-encodes images wider than ${cap}px to WebP`
                : `these bytes are a .${asExt}`;
            return {
              ok: false,
              status: 400,
              error: `${why}, but the asset is stored as .${want} and that extension is part of every URL referencing it — convert or resize it first, or upload it as a new asset`,
            };
          }
          const snapshotId = await snapshotOutgoing();
          await storage.storeFileFromPath(projectSlug, image.id, stored, join(workDir, out.storedName));
          // Every cached variant came from the OLD pixels; dropping them is what makes the replacement
          // visible everywhere at once. They regenerate on the next request.
          await storage.pruneAssetThumbnails(projectSlug, image.id, stored);
          // The bytes are in place; the RECORD takes only what they determine, onto a FRESH read — an alt,
          // rename or move made during the encode survives (see writeMediaGuarded).
          const item = await writeMediaGuarded(ctx, image.id, (fresh) => ({
            ...(fresh as ImageAsset),
            bytes: out.bytes,
            width: out.width,
            height: out.height,
            placeholder: out.placeholder,
            hasAlpha: out.hasAlpha,
            animated: out.animated,
          }));
          return { ok: true, item, previous, snapshotId };
        } finally {
          await rm(workDir, { recursive: true, force: true }).catch(() => {});
        }
      }

      // A VECTOR image is re-sanitized and kept verbatim, exactly as the upload and Studio paths do.
      // Re-sanitizing is not optional: these bytes are served INLINE as image/svg+xml, so a replace that
      // trusted them would be a stored-XSS vector that the original upload path refuses.
      if (current.kind === 'image') {
        const image = current;
        const { size } = await stat(tmpPath);
        if (size > MAX_SVG_REPLACE_BYTES) return { ok: false, status: 413, error: 'svg exceeds size limit' };
        const clean = sanitizeSvg(await readFile(tmpPath, 'utf8'));
        if (!clean) return { ok: false, status: 400, error: 'svg failed sanitization' };
        const buffer = Buffer.from(clean, 'utf8');
        const snapshotId = await snapshotOutgoing();
        await storage.storeFile(projectSlug, image.id, stored, buffer);
        // An SVG is never thumbnailed, but a replaced asset may have been a raster before the migration
        // — sweeping is cheap and leaves nothing stale behind either way.
        await storage.pruneAssetThumbnails(projectSlug, image.id, stored);
        const dims = svgIntrinsicSize(clean);
        const item = await writeMediaGuarded(ctx, image.id, (fresh) => withSvgBytes(fresh, buffer.length, dims));
        return { ok: true, item, previous, snapshotId };
      }

      // Everything else (file, video, stylesheet, script) is stored VERBATIM, so the replacement is a
      // move into place. `contentType` is derived from the extension, which cannot have changed.
      //
      // A video's `width`/`height` are carried over untouched: nothing on the write path probes them
      // (the importer supplies them when it knows them), so recomputing here is not possible and
      // clearing them would throw away a good value whenever the replacement is the same size.
      const snapshotId = await snapshotOutgoing();
      const bytes = await storage.storeFileFromPath(projectSlug, current.id, stored, tmpPath);
      const item = await writeMediaGuarded(ctx, current.id, (fresh) => ({ ...fresh, bytes }));
      return { ok: true, item, previous, snapshotId };
    }

    app.put<{ Params: { projectId: string; id: string } }>(
      '/projects/:projectId/media/:id/content',
      // On the AGENT LANE with the other ingress routes: this is what `replace_media` calls, and a
      // rebrand sweep replaces a batch of logos in one run. The work is bounded by the same optimize
      // gate and memory ledger the upload route relies on, not by this counter.
      { config: rlAgent(60) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:write');
        // Reject before reading the (potentially large) upload for non-writers.
        if (!WRITE_ROLES.has(ctx.role)) {
          return reply.code(403).send({ error: 'insufficient role for this operation' });
        }
        const file = await req.file();
        if (!file) return reply.code(400).send({ error: 'no file uploaded' });

        // STREAMED to disk, not buffered — a replacement is as large as an upload.
        let tmpPath: string;
        try {
          tmpPath = await stageUploadToTempFile(file.file);
        } catch {
          return reply.code(413).send({ error: 'file exceeds size limit' });
        }
        if (file.file.truncated) {
          await rm(tmpPath, { force: true }).catch(() => {});
          return reply.code(413).send({ error: 'file exceeds size limit' });
        }
        try {
          const res = await replaceAssetBytes(ctx, project.slug, req.params.id, tmpPath, file.filename || 'upload');
          if (!res.ok) return reply.code(res.status).send({ error: res.error });
          return reply.send({ item: res.item, previous: res.previous, snapshotId: res.snapshotId });
        } finally {
          // The verbatim path RENAMES the temp file into place, so this is a no-op there and a cleanup
          // on every other exit — including the refused ones.
          await rm(tmpPath, { force: true }).catch(() => {});
        }
      },
    );

    // Turn a photograph a quarter at a time, IN PLACE.
    //
    // ★ EXIF orientation only helps when the tag is there. A library will hold photographs whose pixels
    // are sideways and whose tag was stripped by whatever produced them — a CMS, an export, a phone
    // messaging app. Nothing in the metadata says so, so nothing can fix them automatically and the
    // author is left with a wall of sideways photographs and no control. (Measured on one real site:
    // 455 images carried a tag and were corrected automatically; a third of some galleries were
    // sideways WITHOUT one.)
    //
    // In place is the whole point: the asset id and the stored file name do not change, so every
    // existing reference — an <img src> in a body, a {{sw-image}} binding, a gallery folder listing —
    // keeps working. Rewriting the stored original also means the correction is permanent and travels
    // with an export, rather than living in a display rule some other renderer would ignore.
    const RotateAssetBody = z.object({ degrees: z.union([z.literal(90), z.literal(180), z.literal(270)]) });
    app.post<{ Params: { projectId: string; id: string } }>('/projects/:projectId/media/:id/rotate', { config: rl(120) }, async (req, reply) => {
      // KEPT, and now a thin alias for the `/transform` route below. It is a published route that
      // external callers and the bulk correction script speak, so removing it would be a breaking
      // change to the HTTP contract — but its 35 lines of asset checks, in-place write, thumbnail
      // purge and placeholder regeneration were an exact copy of the general path, i.e. a second
      // place every future fix would have to be remembered.
      const { ctx, project } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = RotateAssetBody.safeParse(req.body ?? {});
      if (!body.success) return reply.code(400).send({ error: 'rotation must be 90, 180 or 270 degrees' });
      return editImageAsset(reply, ctx, project.slug, req.params.id, { rotate: body.data.degrees }, undefined, 'rotate');
    });

    // --- Generic image EDIT: rotate and/or crop, in place or into a new asset -----------------------
    //
    // The general form of the rotate route above, which came first for one specific defect. The image
    // editor needs crop as well, and an agent asked to "straighten and trim this photo" should not
    // have to make two calls with a temporary file in between.
    //
    // TWO destinations, and the difference is the whole reason both exist:
    //   · IN PLACE (no `saveAs`) — the asset id and stored name do not change, so every existing
    //     reference keeps working and the correction travels with an export. This is right for fixing
    //     a photograph. It is destructive: the original pixels are gone.
    //   · SAVE AS — a NEW asset, the source untouched. Right for a crop that is one use of a picture
    //     rather than a correction to it.
    const CropBody = z.object({
      left: z.number().int().min(0),
      top: z.number().int().min(0),
      width: z.number().int().positive(),
      height: z.number().int().positive(),
    });
    const TransformAssetBody = z
      .object({
        rotate: z.union([z.literal(90), z.literal(180), z.literal(270)]).optional(),
        crop: CropBody.optional(),
        /** Re-encode the result. Only meaningful with `saveAs` — see the in-place guard below. */
        format: z.enum(['webp', 'jpeg', 'png']).optional(),
        saveAs: z
          .object({
            filename: z.string().min(1).max(255),
            folder: MediaFolderSchema.optional(),
          })
          .optional(),
      })
      .refine((b) => b.rotate !== undefined || b.crop !== undefined, {
        message: 'specify a rotate and/or a crop',
      });

    /**
     * Apply an edit to a stored image — the single implementation behind BOTH `/rotate` and
     * `/transform`, so the asset checks, the in-place write and the save-as ingest exist once.
     *
     * `verb` only shapes the error prose ("cannot rotate a png…" vs "cannot edit a png…"), so the
     * older route keeps saying what it always said.
     */
    async function editImageAsset(
      reply: FastifyReply,
      ctx: ProjectContext,
      projectSlug: string,
      assetId: string,
      ops: { rotate?: 90 | 180 | 270; crop?: { left: number; top: number; width: number; height: number }; format?: 'webp' | 'jpeg' | 'png' },
      saveAs: { filename: string; folder?: string } | undefined,
      verb: 'rotate' | 'edit',
    ) {
      const asset = await contentRepo.getLiveMedia(ctx, assetId);
      if (asset.kind !== 'image') return reply.code(400).send({ error: 'not an image asset' });
      const image = asset as ImageAsset;
      // SVG is a vector — an edit belongs in its markup, and it never goes through sharp here.
      if (image.format === 'svg' || !image.original || isSvgFile(image.original)) {
        return reply.code(400).send({ error: `an SVG cannot be ${verb === 'rotate' ? 'rotated' : 'edited'} here` });
      }

      let edited;
      try {
        edited = await transformImage(storage.resolveStoredPath(projectSlug, asset.id, image.original), ops);
      } catch (err) {
        return reply.code(400).send({ error: err instanceof Error ? err.message : `could not ${verb} this image` });
      }

      if (saveAs) {
        // A new asset carries the EDITED bytes through the ordinary ingest path, so it gets the same
        // optimization, project upload cap, LQIP placeholder and metadata as any upload.
        const created = await createMediaAsset(ctx, projectSlug, edited.buffer, {
          filename: saveAs.filename,
          mimetype: `image/${edited.format}`,
          folder: saveAs.folder ?? image.folder,
          ...(image.alt ? { alt: image.alt } : {}),
        });
        return reply.code(201).send({ item: created });
      }

      // IN PLACE. A format change would change the file's EXTENSION, and the stored name is baked
      // into every URL that references it — refuse rather than break them. (Save-as has no such
      // constraint, which is why `format` is only really useful there.)
      if (edited.format !== image.format) {
        return reply.code(400).send({ error: `cannot ${verb} a ${image.format} without changing its format` });
      }
      await storage.storeFile(projectSlug, asset.id, image.original, edited.buffer);
      // Every cached variant came from the OLD pixels. Dropping them is what makes the edit visible
      // everywhere at once; they regenerate on the next request.
      await storage.pruneAssetThumbnails(projectSlug, asset.id, image.original);
      // Derived from the new pixels ONCE, here — a re-applied record write must not re-encode.
      const placeholder = await renderPlaceholder(edited.buffer);
      // The RECORD takes only what the edit determined, onto a FRESH read: an alt or rename made during
      // the transform survives (see writeMediaGuarded).
      const item = await writeMediaGuarded(ctx, asset.id, (fresh) => ({
        ...(fresh as ImageAsset),
        bytes: edited.buffer.length,
        width: edited.width,
        height: edited.height,
        placeholder,
      }));
      return reply.send({ item });
    }

    app.post<{ Params: { projectId: string; id: string } }>('/projects/:projectId/media/:id/transform', { config: rl(120) }, async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = TransformAssetBody.safeParse(req.body ?? {});
      if (!body.success) {
        return reply.code(400).send({ error: body.error.issues[0]?.message ?? 'invalid image edit' });
      }
      const { rotate, crop, format, saveAs } = body.data;
      return editImageAsset(
        reply,
        ctx,
        project.slug,
        req.params.id,
        {
          ...(rotate !== undefined ? { rotate } : {}),
          ...(crop ? { crop } : {}),
          ...(format ? { format } : {}),
        },
        saveAs,
        'edit',
      );
    });

    // Duplicate a single asset (optionally into another folder).
    const CopyAssetBody = z.object({ folder: MediaFolderSchema.optional() });
    app.post<{ Params: { projectId: string; id: string } }>('/projects/:projectId/media/:id/copy', { config: rl(30) }, async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const body = CopyAssetBody.safeParse(req.body ?? {});
      if (!body.success) return reply.code(400).send({ error: 'invalid folder' });
      // `getLiveMedia` rejects a soft-deleted (binned) asset — copying one would resurrect it outside restore.
      const asset = await contentRepo.getLiveMedia(ctx, req.params.id);
      const copy = await duplicateAsset(ctx, project.slug, asset, body.data.folder ?? asset.folder);
      return reply.code(201).send({ item: copy });
    });

    // On-demand thumbnail cache: the FIRST request for a named-size variant generates a WebP/AVIF from
    // the retained original, persists it in the asset dir, and serves it; later requests hit the cached
    // file. Concurrent misses for the same variant are COALESCED so a burst encodes exactly once. The
    // bounded named-size set (sm/md/lg/xl) is the anti-abuse boundary for this generate-on-request path.
    // A cached thumbnail is derived from the CURRENT original and is dropped whenever that original is
    // rewritten (`pruneAssetThumbnails`) — it is not immutable, and the delivery route says so.
    const inflightThumbs = new Map<string, Promise<Buffer>>();
    /**
     * An image of a page a member just previewed (see PreviewEncodeLane). It runs at once when the build
     * encode gate has free room (memory and its CPU ceiling, as a build's extra encodes are admitted);
     * else it takes the public gate as before; and where that is FULL it waits for either rather than
     * being refused. A cold image-heavy page used to load three at a time and have most of the rest
     * refused with a 503, which the browser only retried seconds later. There is no guaranteed encode
     * here (a build's one is what that is for), so this adds nothing past either gate's own limits. A
     * memory refusal still refuses, and so does a wait past PREVIEW_ENCODE_WAIT_MS or past
     * PREVIEW_ENCODE_MAX_WAITERS waiting at once.
     */
    let previewEncodeWaiters = 0;
    const encodeForPreview = async (projectId: string, estimate: number, encode: () => Promise<Buffer>): Promise<Buffer> => {
      const deadline = Date.now() + PREVIEW_ENCODE_WAIT_MS;
      let waiting = false;
      try {
        for (;;) {
          const early = await buildEncodeGate.runIfFree(estimate, encode);
          if (early) return early.value;
          try {
            return await withOptimizeSlot(projectId, encode);
          } catch (err) {
            if (!(err instanceof GateFullError || err instanceof TenantShareError) || Date.now() >= deadline) throw err;
            // Waiters are bounded instance-wide; past that a request is refused as busy, as before.
            if (!waiting) {
              if (previewEncodeWaiters >= PREVIEW_ENCODE_MAX_WAITERS) throw err;
              previewEncodeWaiters += 1;
              waiting = true;
            }
          }
          await buildEncodeGate.freed();
        }
      } finally {
        if (waiting) previewEncodeWaiters -= 1;
      }
    };
    const ensureThumb = async (
      slug: string,
      id: string,
      originalName: string,
      size: SizeToken,
      format: ThumbFormat,
    ): Promise<Buffer> => {
      const thumbName = thumbFileName(originalName, size, format);
      try {
        return await storage.readStored(slug, id, thumbName); // cache hit
      } catch {
        /* miss → generate (coalesced) below */
      }
      // ★ Resolve the slug to a REAL project BEFORE the gate, and key the gate on its id.
      //
      // `slug` is a raw path parameter on a public, unauthenticated route, and the storage layer only
      // validates its CHARSET — never that it names anything. Keying a per-tenant gate on it would let
      // a caller invent a tenant per request (a fresh identity is scheduled FIRST, since it has been
      // served least) or, worse, spend another project's share: a slug is not a secret, it is in every
      // `<img src>` on that project's own public site. Both are fixed by refusing to let an unknown
      // slug reach the gate at all. `getBySlug` is cached, so this costs no round trip per request.
      const projectId = await resolvePublicProjectId(slug);
      if (!projectId) throw new NotFoundError('media');
      const key = `${slug}/${id}/${thumbName}`;
      let pending = inflightThumbs.get(key);
      if (!pending) {
        pending = (async () => {
          // Allocate the (up to 50 MB) original buffer ONLY once an optimize slot is granted — reading
          // it while WAITING would let a request backlog pin unbounded memory. readStored validates
          // `originalName`; a missing/invalid original throws → the route 404s.
          const encode = async (): Promise<Buffer> => {
            // Hand sharp the PATH, not the bytes: `readStored` is `readFile(resolveStoredPath(…))`,
            // so resolving instead keeps the identical validation and confinement while leaving the
            // original (up to 50MB) out of the heap entirely. Only the ENCODED output is resident.
            const originalPath = storage.resolveStoredPath(slug, id, originalName);
            return (await generateThumbnail(originalPath, { width: THUMB_SIZES[size], format })).buffer;
          };
          const estimate = previewEncodeLane.estimate(slug, id, size, format);
          const buffer =
            estimate === undefined ? await withOptimizeSlot(projectId, encode) : await encodeForPreview(projectId, estimate, encode);
          await storage.storeFile(slug, id, thumbName, buffer);
          return buffer;
        })().finally(() => inflightThumbs.delete(key));
        inflightThumbs.set(key, pending);
      }
      return pending;
    };

    /**
     * Cache policy for stored asset bytes served under a STABLE URL.
     *
     * Media used to be write-once — "a new upload = a new asset id" — and that is what justified a
     * year of `immutable`. It stopped being true in three steps: the SVG Studio overwrites an SVG in
     * place, `transform_image` rewrites a photograph's pixels, and `PUT /media/:id/content` replaces
     * any asset's bytes outright. All three keep the asset id, and therefore the URL. An `immutable`
     * response to a URL whose bytes can change freezes the PRE-edit picture in every browser that
     * already holds it, for a year, with no way to reach it — the SVG branch hit exactly this and was
     * fixed alone, and the editor was papering over the raster case with a client-side nonce that only
     * ever fixed its own modal.
     *
     * So anything replaceable revalidates with a content ETag: a re-fetch is a cheap conditional
     * request — 304 while nothing changed, a fresh 200 the moment it does.
     *
     * A FONT keeps `immutable`: it is the one kind replace refuses (a family is many files, so
     * "replace the file" has no single meaning), so its bytes genuinely cannot change under its URL.
     *
     * The PUBLISHED site is unaffected either way and keeps its long cache — it serves from the flat
     * `_assets/` bundle behind a per-publish `?v=` token, not from these routes.
     */
    const IMMUTABLE_ASSET = 'public, max-age=31536000, immutable';
    const assetEtag = (bytes: Buffer): string => `"${createHash('sha256').update(bytes).digest('base64url').slice(0, 27)}"`;

    /** RFC 9110 §13.1.2 — `If-None-Match` may carry a comma-separated list of validators. */
    const etagSatisfied = (req: { headers: FastifyRequest['headers'] }, etag: string): boolean => {
      const raw = req.headers['if-none-match'];
      const inm = Array.isArray(raw) ? raw.join(',') : raw;
      return typeof inm === 'string' && inm.split(',').some((v) => v.trim() === etag);
    };

    /**
     * Send stored asset BYTES revalidating, answering 304 when the client already holds them.
     *
     * `decorate` stamps the per-kind headers (content type, CSP, CORS…) and is applied to the 304 as
     * well as the 200 — deliberately. A 304 that omitted them would let the global onSend hook stamp
     * the weaker default policy, which the browser then merges into its cached 200, silently
     * downgrading (for the SVG branch) a sandboxed `default-src 'none'`.
     */
    const sendAssetBytes = <R extends FastifyReply>(
      req: { headers: FastifyRequest['headers'] },
      reply: R,
      bytes: Buffer,
      decorate: (r: R) => R,
    ): R => {
      const etag = assetEtag(bytes);
      const headers = (r: R): R => decorate(r).header('etag', etag).header('cache-control', 'no-cache') as R;
      if (etagSatisfied(req, etag)) return headers(reply).code(304).send() as R;
      return headers(reply).send(bytes) as R;
    };

    // Public serving of IMAGE assets (published sites are public). The storage layer validates every
    // segment and confines the path to the asset dir, so traversal is impossible. `?size` (default xl)
    // selects an on-demand responsive thumbnail; `?size=original` serves the raw original inline;
    // `?format=avif` opts into AVIF. `nosniff` keeps the browser from re-interpreting the bytes.
    app.get<{
      Params: { projectSlug: string; assetId: string; file: string };
      Querystring: { size?: string; format?: string };
    }>(
      '/media/:projectSlug/:assetId/:file',
      { config: rl(MEDIA_ASSET_RL_MAX) },
      async (req, reply) => {
        const { projectSlug, assetId, file } = req.params;
        // A SHORT id is a FLAT asset — it must be served by the kind-dispatching flat route above, never
        // by this extension-dispatching legacy route (which would serve a raw upload inline by extension).
        if (isShortAssetId(assetId)) return reply.code(404).send({ error: 'not found' });
        const ext = (file.split('.').pop() ?? '').toLowerCase();
        // A `kind:'font'` face is served INLINE (font/* + nosniff + CORS) so a sandboxed (opaque-
        // origin) preview iframe can load it via `@font-face`; fonts are public, immutable binaries.
        if (FONT_FACE_FILE.test(file)) {
          let bytes: Buffer;
          try {
            bytes = await storage.readStored(projectSlug, assetId, file);
          } catch {
            return reply.code(404).send({ error: 'not found' });
          }
          return reply
            .header('cache-control', IMMUTABLE_ASSET)
            .header('x-content-type-options', 'nosniff')
            .header('access-control-allow-origin', '*')
            .header('cross-origin-resource-policy', 'cross-origin')
            .type(FONT_CONTENT_TYPES.get(ext) ?? 'font/woff2')
            .send(bytes);
        }
        // A `kind:'stylesheet'` (imported site CSS) is served INLINE as text/css (+ nosniff + CORS) so
        // a page can `<link>` it — incl. from the sandboxed, opaque-origin preview iframe. CSS is inert
        // (no script execution); it's stored via storeFile alongside fonts.
        if (/^[A-Za-z0-9_-]+\.css$/.test(file)) {
          let bytes: Buffer;
          try {
            bytes = await storage.readStored(projectSlug, assetId, file);
          } catch {
            return reply.code(404).send({ error: 'not found' });
          }
          return sendAssetBytes(req, reply, bytes, (r) =>
            r
              .header('x-content-type-options', 'nosniff')
              .header('access-control-allow-origin', '*')
              .header('cross-origin-resource-policy', 'cross-origin')
              .type('text/css; charset=utf-8'),
          );
        }
        // A `kind:'script'` (imported site JS) served INLINE as text/javascript (+ nosniff + CORS) so a
        // page can `<script src>`-link it. @security Owner-only import choice; the published site is the
        // owner's own origin and the preview iframe is sandboxed. Stored via storeFile alongside CSS/fonts.
        if (/^[A-Za-z0-9_-]+\.js$/.test(file)) {
          let bytes: Buffer;
          try {
            bytes = await storage.readStored(projectSlug, assetId, file);
          } catch {
            return reply.code(404).send({ error: 'not found' });
          }
          return sendAssetBytes(req, reply, bytes, (r) =>
            r
              .header('x-content-type-options', 'nosniff')
              .header('access-control-allow-origin', '*')
              .header('cross-origin-resource-policy', 'cross-origin')
              .type('text/javascript; charset=utf-8'),
          );
        }
        // An SVG (kind:'image', format:'svg') is served INLINE as image/svg+xml so a cloned <img src>
        // renders — but under a LOCKED-DOWN CSP (no scripts, no external fetches) that neutralizes any
        // residual direct-navigation vector (the bytes were already sanitized on store; `<img>` rendering
        // is secure-static anyway). `?size`/`?format` are ignored — a vector scales natively. + nosniff +
        // CORS so the sandboxed (opaque-origin) preview iframe can load it too.
        //
        // CACHE: see IMMUTABLE_ASSET/sendAssetBytes above — an SVG's URL is mutable (the Studio's "save
        // to the same file" and now `PUT …/content` both keep the asset id), so it revalidates.
        if (isSvgFile(file)) {
          let bytes: Buffer;
          try {
            bytes = await storage.readStored(projectSlug, assetId, file);
          } catch {
            return reply.code(404).send({ error: 'not found' });
          }
          return sendAssetBytes(req, reply, bytes, (r) =>
            r
              .header('x-content-type-options', 'nosniff')
              .header('content-security-policy', SVG_MEDIA_CSP)
              .header('access-control-allow-origin', '*')
              .header('cross-origin-resource-policy', 'cross-origin')
              .type('image/svg+xml; charset=utf-8'),
          );
        }
        // IMAGE delivery. `file` is the stored ORIGINAL name (any raster ext). `?size` (default xl)
        // selects a responsive thumbnail generated on demand + cached; `?size=original` serves the raw
        // original inline; `?format=avif` opts into AVIF (WebP is the default).
        if (isThumbnailable(file)) {
          const q = req.query;
          if (q.size === 'original') {
            let original: Buffer;
            try {
              original = await storage.readStored(projectSlug, assetId, file);
            } catch {
              return reply.code(404).send({ error: 'not found' });
            }
            return sendAssetBytes(req, reply, original, (r) =>
              r
                .header('x-content-type-options', 'nosniff')
                .type(MEDIA_CONTENT_TYPES.get(ext) ?? 'application/octet-stream'),
            );
          }
          const size: SizeToken = q.size && isSizeToken(q.size) ? q.size : DEFAULT_SIZE;
          const format: ThumbFormat = q.format && isThumbFormat(q.format) ? q.format : 'webp';
          let bytes: Buffer;
          try {
            bytes = await ensureThumb(projectSlug, assetId, file, size, format);
          } catch (err) {
            // A full optimize queue is a transient overload → retryable 503 (Retry-After); anything else
            // (missing/invalid original) is a genuine 404.
            if ((err as { statusCode?: number }).statusCode === 503) {
              return reply.code(503).header('retry-after', '2').send({ error: 'server busy' });
            }
            return reply.code(404).send({ error: 'not found' });
          }
          return sendAssetBytes(req, reply, bytes, (r) =>
            r.header('x-content-type-options', 'nosniff').type(format === 'avif' ? 'image/avif' : 'image/webp'),
          );
        }
        return reply.code(404).send({ error: 'not found' });
      },
    );

    // Public serving of RAW (non-image) file assets. ALWAYS download-only: octet-stream +
    // `Content-Disposition: attachment` + `nosniff`, so an uploaded HTML/SVG/script can never
    // render or execute on this (cookie-bearing) origin. Distinct `/file/` path segment.
    app.get<{ Params: { projectSlug: string; assetId: string; file: string } }>(
      '/media/:projectSlug/:assetId/file/:file',
      { config: rl(MEDIA_ASSET_RL_MAX) },
      async (req, reply) => {
        const { projectSlug, assetId, file } = req.params;
        // A SHORT id is a FLAT asset served by the flat route (kind-dispatched), never this legacy path.
        if (isShortAssetId(assetId)) return reply.code(404).send({ error: 'not found' });
        let bytes: Buffer;
        try {
          bytes = await storage.readStored(projectSlug, assetId, file);
        } catch {
          return reply.code(404).send({ error: 'not found' });
        }
        // `file` is the STORED_FILE-validated stored name (no quotes/CRLF/Unicode) — safe in the
        // header. Do NOT swap in the asset's original `filename`, which is unsanitized (255 chars,
        // arbitrary Unicode/quotes) and would enable header injection.
        //
        // PDF is served INLINE + same-origin-frameable (application/pdf + nosniff + PDF_MEDIA_CSP): a
        // browser renders it in its own sandboxed viewer (no DOM/cookie/origin access), and nosniff +
        // the explicit type stop any HTML-reinterpretation. This lets a cloned "company profile" modal
        // <iframe> show the doc instead of forcing a download. Everything else stays download-only
        // (octet-stream + attachment) so an uploaded HTML/SVG/script can never render on this origin.
        if (file.toLowerCase().endsWith('.pdf')) {
          return sendAssetBytes(req, reply, bytes, (r) =>
            r
              .header('x-content-type-options', 'nosniff')
              .header('content-security-policy', PDF_MEDIA_CSP)
              // frame-ancestors 'self' is the real guard; SAMEORIGIN mirrors it for legacy browsers that
              // don't implement frame-ancestors (defence-in-depth parity with the HTML page path).
              .header('x-frame-options', 'SAMEORIGIN')
              .type('application/pdf'),
          );
        }
        return sendAssetBytes(req, reply, bytes, (r) =>
          r
            .header('x-content-type-options', 'nosniff')
            .header('content-disposition', `attachment; filename="${file}"`)
            .type('application/octet-stream'),
        );
      },
    );

    // FLAT public serving: `/media/<slug>/<id>-<name>` (the new short-id, single-folder scheme). The
    // legacy `/media/<slug>/<id>/…` routes above still serve un-migrated (uuid) assets. This route
    // dispatches on the asset's AUTHORITATIVE `kind` (looked up + cached), NOT the file extension — so a
    // raw-uploaded `.js`/`.svg`/`.html` (kind:'file') can never be served inline/executable; only a
    // genuine imported `kind:'script'`/`'stylesheet'` or svg `kind:'image'` is. (Serving mirrors the
    // legacy routes; it is intentionally self-contained and is removed with them in the migration PR.)
    app.get<{
      Params: { projectSlug: string; file: string };
      Querystring: { size?: string; format?: string };
    }>('/media/:projectSlug/:file', { config: rl(MEDIA_ASSET_RL_MAX) }, async (req, reply) => serveFlatMedia(req, reply, req.params.projectSlug, req.params.file));

    // A SOCIAL FEED's downloads: the same guarded fetch and the same per-type storage as an import by URL, held to an
    // image's or a video's own type (anything else is refused: a feed stores no HTML, no SVG, no download-only files).
    // A video passes the large-import gate and memory admission like any large import.
    feedMediaOps = {
      importMedia: async (ctx, url, opts) => {
        if (!/^https:\/\//i.test(url) || targetsPrivateHost(url)) return null;
        const project = await projects.get(ctx.projectId);
        const fetchAndStore = async (allowedBytes: number) => {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), opts.kind === 'video' ? LARGE_IMPORT_DEADLINE_MS : IMPORT_TIMEOUT_MS * 3);
          let fetched: PinnedResult;
          try {
            fetched = await importUrlFetch(url, { timeoutMs: IMPORT_TIMEOUT_MS, maxBytes: allowedBytes, maxRedirects: MAX_IMPORT_REDIRECTS, signal: controller.signal });
          } catch {
            return null;
          } finally {
            clearTimeout(timer);
          }
          if (!fetched.ok) return null;
          const contentType = fetched.contentType;
          let path: string;
          try {
            path = new URL(url).pathname;
          } catch {
            return null;
          }
          let filename = (path.split('/').pop() || 'post').replace(/[^A-Za-z0-9._-]+/g, '-').slice(-80) || 'post';
          if (!/\.[A-Za-z0-9]{1,12}$/.test(filename)) filename = `${filename}.${EXT_FOR_CONTENT_TYPE.get(contentType) ?? (opts.kind === 'video' ? 'mp4' : 'jpg')}`;
          const meta = { filename, mimetype: contentType, folder: opts.folder, alt: opts.alt.slice(0, 500) };
          // A view of the downloaded bytes, not a copy: a video is up to 100 MB.
          const buffer = Buffer.from(fetched.bytes.buffer, fetched.bytes.byteOffset, fetched.bytes.byteLength);
          try {
            if (opts.kind === 'image') {
              if (!contentType.startsWith('image/') || contentType.includes('svg') || buffer.length > MAX_IMAGE_UPLOAD_BYTES) return null;
              const a = await createMediaAsset(ctx, project.slug, buffer, meta);
              return { id: a.id, url: a.url, width: a.width, height: a.height };
            }
            const playable = SINGLE_PLAYABLE_TYPE.test(contentType) && contentType.startsWith('video/');
            if (!playable && !(contentType === 'application/octet-stream' && isVideoExt(filename))) return null;
            const v = await createVideoAsset(ctx, project.slug, buffer, { ...meta, mimetype: playable ? contentType : 'video/mp4' });
            return { id: v.id, url: v.url, width: v.width ?? null, height: v.height ?? null };
          } catch (err) {
            app.log.warn({ err }, 'a social feed media file could not be stored');
            return null;
          }
        };
        if (opts.kind === 'image') return fetchAndStore(MAX_IMAGE_UPLOAD_BYTES);
        try {
          return await largeImportGate.run(project.id, async () => {
            let allowedBytes = SOCIAL_VIDEO_MAX_BYTES;
            if (memoryBudgetReady) {
              const snap = await memoryBudget.snapshot();
              allowedBytes = Math.min(SOCIAL_VIDEO_MAX_BYTES, Math.max(MIN_LARGE_IMPORT_BYTES, Math.floor(snap.availableBytes * LARGE_IMPORT_HEADROOM)));
            }
            const held = await admitMemory(allowedBytes, 'social feed video');
            try {
              return await fetchAndStore(allowedBytes);
            } finally {
              held.release();
            }
          });
        } catch {
          return null;
        }
      },
      // For good, not to the Recycle Bin: the feed can fetch them again. An asset something else on the site now uses
      // (an author placed a post's photo on a page) stays, and is the site's from then on.
      deleteMedia: async (ctx, ids) => {
        const project = await projects.get(ctx.projectId);
        const free = new Set((await findUnusedMedia(db, ctx.projectId)).unused.map((u) => u.id));
        for (const id of ids) {
          if (!free.has(id)) continue;
          try {
            await contentRepo.softDeleteMedia(ctx, id);
            await contentRepo.purgeMedia(ctx, id);
            await storage.remove(project.slug, id).catch(() => undefined);
          } catch (err) {
            if (!(err instanceof NotFoundError)) app.log.warn({ err }, 'a social feed media file could not be deleted');
          }
        }
        mediaRecordCache.clear();
      },
    };

    // A social feed's own images and videos, for the pages that refresh their posts from the feed's public JSON:
    // the same serving, for exactly the assets one of the feed's posts holds (and only images and videos).
    serveFeedMedia = async (req, reply, projectId, file) => {
      const dash = file.indexOf('-');
      const assetId = dash > 0 ? file.slice(0, dash) : '';
      if (!isShortAssetId(assetId)) return reply.code(404).send({ error: 'not found' });
      const project = await projects.get(projectId).catch(() => null);
      if (!project || project.deletedAt) return reply.code(404).send({ error: 'not found' });
      const asset = await resolvePublicMediaAsset(project.slug, assetId);
      if (!asset || (asset.kind !== 'image' && asset.kind !== 'video')) return reply.code(404).send({ error: 'not found' });
      // Read by pages on other origins (a site's own domain): every answer is cross-origin readable, the thumbnail's too.
      reply.header('access-control-allow-origin', '*').header('cross-origin-resource-policy', 'cross-origin');
      return serveFlatMedia(req, reply, project.slug, file);
    };

    async function serveFlatMedia(
      req: FastifyRequest<{ Querystring: { size?: string; format?: string } }>,
      reply: FastifyReply,
      projectSlug: string,
      file: string,
    ): Promise<FastifyReply> {
      // `<id>-<name>`: the id is a fixed short base62 token (no hyphen), so the FIRST hyphen splits it.
      const dash = file.indexOf('-');
      if (dash <= 0) return reply.code(404).send({ error: 'not found' });
      const assetId = file.slice(0, dash);
      const name = file.slice(dash + 1);
      if (!isShortAssetId(assetId) || !name || name.includes('/')) return reply.code(404).send({ error: 'not found' });
      const asset = await resolvePublicMediaAsset(projectSlug, assetId);
      if (!asset) return reply.code(404).send({ error: 'not found' });
      const ext = (name.split('.').pop() ?? '').toLowerCase();
      const read = (): Promise<Buffer | null> => storage.readStored(projectSlug, assetId, name).catch(() => null);
      // The cross-origin trio only — the CACHE header is per-kind and is added by the caller, because
      // only a font is genuinely immutable here (see IMMUTABLE_ASSET above); everything else this
      // route serves can be replaced in place under the same URL and must revalidate.
      const CORS = (r: typeof reply): typeof reply =>
        r
          .header('x-content-type-options', 'nosniff')
          .header('access-control-allow-origin', '*')
          .header('cross-origin-resource-policy', 'cross-origin');

      // A FONT FACE, by kind OR by being one. The kind alone is not enough: the site importer stores a
      // scraped webfont as `kind:'file'` with a `font/*` contentType, and the legacy nested route used to
      // serve those correctly because it dispatched on the EXTENSION. Under the flat scheme they fell
      // through to the download branch — `application/octet-stream`, `content-disposition: attachment`,
      // no CORS — so every `@font-face` pointing at `/media/…` failed in the SANDBOXED page-editor
      // preview (opaque origin ⇒ the fetch is cross-origin ⇒ no ACAO, no font) and the text silently
      // rendered in the fallback family. The published site and the whole-site preview were unaffected,
      // because the build copies the bytes into `_assets/` and serves them by extension — which is
      // exactly the "different fonts in the page preview" report.
      //
      // @security This is not the extension-dispatch the flat route rejects. That rule exists to stop a
      // raw `.js`/`.svg`/`.html` upload being served executable/renderable on this origin. A font is an
      // inert binary: it cannot execute, it is still `nosniff`, and the browser simply fails to parse
      // anything that is not really a font.
      // `name.toLowerCase()`: the extension table is already lowercased, and an imported `Font.WOFF2`
      // is still a font — matching case-sensitively would drop it into the download branch, which is
      // the very failure this whole branch exists to fix.
      if (asset.kind === 'font' || (asset.kind === 'file' && FONT_FACE_FILE.test(name.toLowerCase()))) {
        const bytes = await read();
        if (!bytes) return reply.code(404).send({ error: 'not found' });
        // ★ The EXTENSION only nominates a candidate; the BYTES decide. Serving on the filename alone
        // would let anyone with upload permission park arbitrary content at a public, CORS-open,
        // inline-served URL on the platform's own origin just by naming it `.woff2` — the upload path
        // already refuses to call such a file a font (`detectFontFormat` is a magic-byte check), and
        // the serve path has no business being more credulous than the store path. A genuine imported
        // webfont passes; anything else falls through to the download-only branch below.
        if (asset.kind === 'font' || detectFontFormat(bytes)) {
          // A font family is many files, so `PUT …/content` refuses it — its bytes really cannot
          // change under this URL, and it is the one kind that keeps the year-long cache.
          return CORS(reply).header('cache-control', IMMUTABLE_ASSET).type(FONT_CONTENT_TYPES.get(ext) ?? 'font/woff2').send(bytes);
        }
      }
      if (asset.kind === 'stylesheet') {
        const bytes = await read();
        if (!bytes) return reply.code(404).send({ error: 'not found' });
        return sendAssetBytes(req, reply, bytes, (r) => CORS(r).type('text/css; charset=utf-8'));
      }
      if (asset.kind === 'script') {
        // @security Inline foreign JS is served ONLY for a genuine imported `kind:'script'` (owner-only
        // import; the published site is the owner's own origin; preview is sandboxed). A raw `.js` upload
        // is `kind:'file'` and falls through to download-only below.
        const bytes = await read();
        if (!bytes) return reply.code(404).send({ error: 'not found' });
        return sendAssetBytes(req, reply, bytes, (r) => CORS(r).type('text/javascript; charset=utf-8'));
      }
      // An extension outside our table plays inline only under ONE clean video/audio type. The stored type
      // came from the upload or the remote server, and `video/x,text/html` renders as HTML; such an asset
      // falls through to download-only below.
      if (asset.kind === 'video' && (VIDEO_CONTENT_TYPES.has(ext) || SINGLE_PLAYABLE_TYPE.test(asset.contentType))) {
        // INLINE with its real type — a background video has to play, not download. nosniff still
        // applies, and the type comes from our own extension table where it can.
        const bytes = await read();
        if (!bytes) return reply.code(404).send({ error: 'not found' });
        const type = VIDEO_CONTENT_TYPES.get(ext) ?? asset.contentType;
        // RANGE REQUESTS, for real. Advertising `accept-ranges` while ignoring `Range:` is the exact
        // kind of untrue signal this codebase keeps getting bitten by: the browser believes it can
        // seek, asks for a byte window, gets the whole file with a 200, and SNAPS BACK TO 0. Measured
        // on the first cut of this route — `video.currentTime = 6` landed at 0. It also means a 16 MB
        // background video downloads in full before it can start.
        // The validator is over the WHOLE file, not the slice, so a client that cached a range and one
        // that cached the body agree on when the video has been replaced. A partial response never
        // short-circuits to 304 — the client asked for bytes it does not have.
        const videoEtag = assetEtag(bytes);
        const videoHeaders = (r: typeof reply): typeof reply =>
          CORS(r).header('etag', videoEtag).header('cache-control', 'no-cache');
        const ranged = partialContent(bytes, req.headers.range);
        if (ranged === 'unsatisfiable') {
          return videoHeaders(reply).code(416).header('content-range', `bytes */${bytes.length}`).send();
        }
        if (ranged) {
          return videoHeaders(reply)
            .code(206)
            .header('accept-ranges', 'bytes')
            .header('content-range', ranged.contentRange)
            .header('content-length', String(ranged.body.length))
            .type(type)
            .send(ranged.body);
        }
        return sendAssetBytes(req, reply, bytes, (r) => CORS(r).header('accept-ranges', 'bytes').type(type));
      }
      if (asset.kind === 'file' || asset.kind === 'video') {
        // A `video` here is one the inline branch above refused. ALWAYS download-only (octet-stream +
        // attachment + nosniff) so an uploaded HTML/SVG/script can
        // never render/execute on this origin — EXCEPT a PDF, served inline + same-origin-frameable so a
        // cloned modal <iframe> can show it (browser's sandboxed viewer; nosniff + explicit type).
        const bytes = await read();
        if (!bytes) return reply.code(404).send({ error: 'not found' });
        if (asset.kind === 'file' && ext === 'pdf') {
          return sendAssetBytes(req, reply, bytes, (r) =>
            r
              .header('x-content-type-options', 'nosniff')
              .header('content-security-policy', PDF_MEDIA_CSP)
              .header('x-frame-options', 'SAMEORIGIN')
              .type('application/pdf'),
          );
        }
        return sendAssetBytes(req, reply, bytes, (r) =>
          r
            .header('x-content-type-options', 'nosniff')
            // `name` is STORED_FILE-validated (no quotes/CRLF/Unicode) — safe in the header.
            .header('content-disposition', `attachment; filename="${name}"`)
            .type('application/octet-stream'),
        );
      }
      // kind:'image'. An SVG (format:'svg') is served inline under a locked-down CSP + a revalidating
      // ETag (it can be overwritten in place via the Studio or `PUT …/content`, so its URL is mutable).
      if (asset.format === 'svg' || isSvgFile(name)) {
        const bytes = await read();
        if (!bytes) return reply.code(404).send({ error: 'not found' });
        return sendAssetBytes(req, reply, bytes, (r) =>
          CORS(r).header('content-security-policy', SVG_MEDIA_CSP).type('image/svg+xml; charset=utf-8'),
        );
      }
      // Raster image: `?size` (default xl) picks an on-demand thumbnail; `?size=original` serves the raw
      // original inline; `?format=avif` opts into AVIF.
      if (isThumbnailable(name)) {
        const q = req.query;
        if (q.size === 'original') {
          const original = await read();
          if (!original) return reply.code(404).send({ error: 'not found' });
          return sendAssetBytes(req, reply, original, (r) =>
            r.header('x-content-type-options', 'nosniff').type(MEDIA_CONTENT_TYPES.get(ext) ?? 'application/octet-stream'),
          );
        }
        const size: SizeToken = q.size && isSizeToken(q.size) ? q.size : DEFAULT_SIZE;
        const format: ThumbFormat = q.format && isThumbFormat(q.format) ? q.format : 'webp';
        let bytes: Buffer;
        try {
          bytes = await ensureThumb(projectSlug, assetId, name, size, format);
        } catch (err) {
          if ((err as { statusCode?: number }).statusCode === 503) {
            return reply.code(503).header('retry-after', '2').send({ error: 'server busy' });
          }
          return reply.code(404).send({ error: 'not found' });
        }
        return sendAssetBytes(req, reply, bytes, (r) =>
          r.header('x-content-type-options', 'nosniff').type(format === 'avif' ? 'image/avif' : 'image/webp'),
        );
      }
      return reply.code(404).send({ error: 'not found' });
    }
  }

  /**
   * The format a project's {{sw-image}} renders in: its own `website.imageDelivery`, else the instance's
   * `defaultImageFormat` (WebP when neither is set). ONE rule for the build (folded into the bundle by
   * assembleBuildInputs) and the single-page preview, so the editor canvas shows the same AVIF
   * `<picture>` the site will ship — it used to render plain WebP whatever the setting.
   */
  async function effectiveImageDelivery(website: Settings['website'] | undefined): Promise<'webp' | 'avif' | undefined> {
    return website?.imageDelivery ?? (await instanceSettingsRepo.getStored()).defaultImageFormat;
  }

  // Assembles the inputs a static build needs from the project's current DB content — shared by
  // the published build (`POST /publish`) and the live-preview DRAFT build, so the two always
  // render from an identical bundle (no drift). The publish-time JSON snapshot is fetched by each
  // caller (different error policy: publish 409s on a bad URL; preview skips best-effort).
  async function assembleBuildInputs(
    ctx: ProjectContext,
    project: Awaited<ReturnType<ProjectRepository['get']>>,
  ): Promise<{
    bundle: ProjectBundle;
    media: MediaAsset[];
    captcha: CaptchaRenderConfig | undefined;
    snippets: Record<string, string>;
    globalTemplates: Template[];
  }> {
    const exp = await contentRepo.exportBundle(ctx, project);
    // Per-locale page overrides + form definitions are publish INPUTS (like media), not portable
    // project artifacts — loaded here rather than in the export bundle.
    const translations = (await contentRepo.list(ctx, 'translation')) as PageTranslation[];
    const forms = (await contentRepo.list(ctx, 'form')) as Form[];
    const imageMaps = (await contentRepo.list(ctx, 'imagemap')) as ImageMap[];
    const booking = ((await contentRepo.list(ctx, 'booking')) as BookingConfig[])[0];
    const bundle: ProjectBundle = {
      // ExportBundle.project omits formatVersion (a format concern, not a DB field); re-add it.
      project: { formatVersion: exp.formatVersion, ...exp.project },
      pages: exp.pages,
      templates: exp.templates,
      datasets: exp.datasets,
      entries: exp.entries,
      translations,
      forms,
      imageMaps,
      // The booking set-up renders {{sw-booking}}; absent when the project has none.
      ...(booking ? { booking } : {}),
    };
    // `media` includes `kind:'font'` assets — copyMedia bundles their faces (zero font-CDN refs).
    const media = mediaStorage ? ((await contentRepo.list(ctx, 'media')) as MediaAsset[]) : [];
    const captcha = captchaRenderConfig(await loadProjectCaptchaById(db, project.id));
    // Inherit the instance-wide default image delivery format when this project hasn't chosen one, so the
    // admin's `defaultImageFormat` actually governs {{sw-image}} (build.ts reads website.imageDelivery).
    // Covers BOTH publish and the live-preview build (they share this assembly) and the isolated worker
    // (the resolved value rides on the bundle).
    const imageDelivery = await effectiveImageDelivery(bundle.project.website);
    if (imageDelivery && !bundle.project.website?.imageDelivery) {
      bundle.project.website = { ...(bundle.project.website ?? {}), imageDelivery };
    }
    // Reusable `{{> compose}}` partials: built-in globals + the project's own (project wins).
    const snippets = {
      ...(await globalSnippetPartials(contentRepo)),
      ...Object.fromEntries(((await contentRepo.list(ctx, 'snippet')) as Snippet[]).map((s) => [s.name, s.source])),
    };
    // The runtime GLOBAL template library so a `global:<id>` ref resolves to the admin-edited source.
    const globalTemplates = await listGlobalTemplates(contentRepo);
    return { bundle, media, captcha, snippets, globalTemplates };
  }

  // The platform's ONE Google service account and ONE Bing Webmaster account, and the SITE REGISTRATION that uses
  // them (webmaster/sites.ts): staff switch each search engine on and verify from the Search engines tile, and every
  // build carries the tags of the switched-on ones. Declared before the builds that read them.
  const webmasterRepo = new WebmasterRepository(db, opts.encryptionKey);
  // One store of access tokens for the verification steps and the statistics reads alike (a Google token lasts an hour).
  const webmasterTokens = new AccessTokens();
  const webmasterIo = {
    fetch: opts.webmasterFetch ?? makeProviderFetch({ maxBytes: 1024 * 1024, timeoutMs: 20_000 }),
    timeoutMs: 20_000,
    tokens: webmasterTokens,
  };
  /** The platform's Google service account (System Settings), for booking's Google calendars too. Null: none. */
  const platformGoogleKey = async (): Promise<GoogleServiceAccountKey | null> => {
    const secret = await webmasterRepo.getSecret('google').catch(() => null);
    if (!secret?.clientEmail || !secret.privateKey) return null;
    return { clientEmail: secret.clientEmail, privateKey: secret.privateKey, privateKeyId: secret.privateKeyId ?? '', projectId: secret.projectId ?? '' };
  };
  const siteRegistrar = new SiteRegistrar({
    db,
    accounts: webmasterRepo,
    io: webmasterIo,
    dataIo: { fetch: opts.webmasterFetch ?? makeProviderFetch({ maxBytes: 8 * 1024 * 1024, timeoutMs: 30_000 }), timeoutMs: 30_000, tokens: webmasterTokens },
    log: { info: (o, m) => app.log.info(o, m), warn: (o, m) => app.log.warn(o, m) },
  });
  // Statistics → Search performance's answers, kept an hour per project (forgotten when the project is deleted).
  const searchPerformance = new SearchPerformance({ sources: (projectId, rawSiteUrl) => siteRegistrar.searchDataSources(projectId, rawSiteUrl) });

  // Renders the project's full static site to `outDir` — the shared build for BOTH local publish and
  // (now) deploy, so a deploy always ships the latest content (build-at-deploy-time). Throws
  // PublishError (bad route graph) or JsonDataError (bad json_data URL) — both author-correctable (409).
  async function buildToDir(
    ctx: ProjectContext,
    project: Awaited<ReturnType<ProjectRepository['get']>>,
    outDir: string,
    // `signal`: a build whose caller can go away (the page-speed audit) stops at its next step.
    // `stats: false`: a throwaway build nobody visits (the audit) ships no statistics tracker.
    // `unqueued`: skip the site-build queue. ONLY the audit: it already runs one at a time
    // (lighthouseGate) and holds a render slot and a memory reservation, which must not sit in a queue.
    // `demo`: a demo copy for a remote target, with no endpoint or receiver in it (see BuildSiteOptions.demo).
    // `audit`: that same throwaway audit build leaves out the incomplete-form submit dim (BuildSiteOptions.audit).
    buildOpts: { minify?: boolean; signal?: AbortSignal; stats?: boolean; unqueued?: boolean; demo?: boolean; liveFeeds?: boolean; refreshFeeds?: boolean; audit?: boolean } = {},
  ): Promise<ReleaseManifest> {
    // FETCH ON DEPLOY: the feeds that ask for it are fetched first, BEFORE the build queue (a provider takes a minute
    // or two, and must not hold a build slot meanwhile), so the build has their newest posts.
    if (buildOpts.refreshFeeds) await socialService.refreshForDeploy(project.id);
    if (buildOpts.unqueued) return buildToDirNow(ctx, project, outDir, buildOpts);
    return siteBuildGate.run('publish', project.id, () => withSiteBuildMemory(() => buildToDirNow(ctx, project, outDir, buildOpts)));
  }

  async function buildToDirNow(
    ctx: ProjectContext,
    project: Awaited<ReturnType<ProjectRepository['get']>>,
    outDir: string,
    buildOpts: { minify?: boolean; signal?: AbortSignal; stats?: boolean; demo?: boolean; liveFeeds?: boolean; audit?: boolean },
  ): Promise<ReleaseManifest> {
    const { bundle, media, captcha, snippets, globalTemplates } = await assembleBuildInputs(ctx, project);
    // The switched-on search engines' tags: on every build, since a search engine that finds its tag gone (the next
    // deploy) drops the verification. Read from the database only — never a request to Google or Bing here.
    const siteVerification = await siteRegistrar.tagsForBuild(project.id, bundle.project.website?.siteUrl);
    // Publish-time JSON snapshot: fetch + parse `website.jsonDataUrl` in THIS (networked) process —
    // SSRF-guarded — then pass the parsed value into the build. A bad URL throws JsonDataError (→ 409).
    let jsonData: unknown;
    const jsonFeed = await jsonFeedData(project.id);
    if (jsonFeed) jsonData = jsonFeed.data; // a JSON feed: its stored document (fetched before this build when it asks)
    else {
      const jsonDataUrl = bundle.project.website?.jsonDataUrl;
      if (jsonDataUrl) jsonData = await fetchJsonData(jsonDataUrl);
    }
    // The social feeds' ids, for {{#sw-feed}}. A demo copy refreshes from nowhere: it carries no platform address.
    const socialFeeds = await socialBuildFeeds(project.id, buildOpts.liveFeeds ?? !buildOpts.demo);
    const manifest = await buildRunner.run({
      outDir,
      bundle,
      publishedAt: new Date().toISOString(),
      media,
      ...(opts.publicUrl ? { publicBaseUrl: opts.publicUrl } : {}),
      ...(captcha ? { captcha } : {}),
      ...(socialFeeds.length > 0 ? { socialFeeds } : {}),
      ...(jsonData !== undefined ? { jsonData } : {}),
      ...(Object.keys(snippets).length ? { snippets } : {}),
      globalTemplates,
      // Minify is now a `local` deploy-target serve option (the caller passes it) — no longer a website field.
      ...(buildOpts.minify ? { minifyHtml: true } : {}),
      ...(siteVerification.google || siteVerification.bing ? { siteVerification } : {}),
      ...(buildOpts.signal ? { signal: buildOpts.signal } : {}),
      // The route-signing key for the statistics tracker; the build adds the tracker only when the site's
      // `website.statistics` is on. A demo copy counts nothing.
      ...(buildOpts.stats !== false && !buildOpts.demo ? { stats: { key: statsEngine.projectKey(project.id) } } : {}),
      ...(buildOpts.demo ? { demo: true } : {}),
      ...(buildOpts.audit ? { audit: true } : {}),
      // readStored accepts image variant / raw file / font face names (superset) — all copied in.
      readMedia: mediaStorage ? (assetId, file) => mediaStorage.readStored(project.slug, assetId, file) : undefined,
      // Generated thumbnails go back into the asset dir — the same cache `ensureThumb` fills — so a
      // rebuild copies them instead of re-encoding every referenced image from its original.
      storeMedia: mediaStorage
        ? (assetId, file, data) => mediaStorage.storeFile(project.slug, assetId, file, data)
        : undefined,
      // Copy by path (kernel copies) and encode through the instance's image gate. See BuildSiteOptions.
      mediaFilePath: mediaStorage ? (assetId, file) => mediaStorage.resolveStoredPath(project.slug, assetId, file) : undefined,
      // The same three, for a runner that builds on a worker thread and rebuilds them there.
      ...(mediaStorage && opts.mediaRoot ? { mediaSource: { root: opts.mediaRoot, projectSlug: project.slug } } : {}),
      runEncode: buildEncodeAdmission(),
      encodeConcurrency: MAX_BUILD_ENCODES,
    });
    warnCappedUtilities(project.id, manifest);
    return manifest;
  }

  // ONE warning per build when the utility sheet's candidate set hit a ceiling (see ReleaseManifest
  // `utilityClassesCapped`): classes past it are missing from styles.css, and nothing else would say so.
  function warnCappedUtilities(projectId: string, manifest: ReleaseManifest): void {
    if (manifest.utilityClassesCapped) {
      app.log.warn({ projectId, ...manifest.utilityClassesCapped }, 'site build: utility class candidates capped — some classes may be missing from styles.css');
    }
  }

  // The project's `local` deploy target (Local Hosting), or undefined when none is configured. Local
  // hosting is opt-in: a project is built + served at `/sites/<slug>/` only when this target exists.
  async function findLocalTarget(ctx: ProjectContext): Promise<DeployTarget | undefined> {
    const targets = (await contentRepo.list(ctx, 'deploy_target')) as DeployTarget[];
    return targets.find((t) => t.protocol === 'local');
  }

  /**
   * Where a built site can actually be REACHED — the shared answer behind both publish responses.
   *
   * ★ "A release exists" and "the site is live somewhere we can name" are DIFFERENT facts, and conflating
   * them cost a real false completion: `url` used to be returned UNCONDITIONALLY, so a freshly cloned
   * project with no deploy target reported `{ url: "https://<slug>.<sitesDomain>/", localHosting: false }`
   * — a URL that 404s, sitting right next to the field saying why. The editor was fine (it gates its "View"
   * button on `localHosting`), but MCP hands the object to an agent verbatim, and an agent reasonably reads
   * `url` as "where this is". One reported a clone as published at an address that had never served.
   * So: no deploy target at all → the project is UNPUBLISHED, whatever build artifacts exist on disk; and
   * `url` is non-null ONLY for local hosting, the one case where this app is the thing doing the serving
   * (a remote FTP/SFTP/Git target uploads to an origin we cannot know). `previewUrl` is always available
   * and is the honest answer to "let me see it" — signed, no login needed, and it serves the DRAFT.
   */
  /**
   * Whether one of the site's verified custom domains SERVES it, rather than 301ing to a platform address. The
   * same rule as the site route's canonical-host redirect: a verified PRIMARY always serves; with no sites domain
   * there is no platform host to redirect to, so any verified domain serves. (The first claim becomes primary
   * even while unverified, so "verified" alone is not the test.)
   */
  const servedOnCustomDomain = (slug: string): boolean =>
    primaryCustomHostBySlug.has(slug) || (!sitesDomain && verifiedCustomSlugs.has(slug));

  async function hostingState(
    ctx: ProjectContext,
    project: { id: string; slug: string },
  ): Promise<{ local?: DeployTarget; deployTargets: number; url: string | null; previewUrl: string | null; searchHidden: boolean }> {
    const targets = (await contentRepo.list(ctx, 'deploy_target')) as DeployTarget[];
    const local = targets.find((t) => t.protocol === 'local');
    return {
      local,
      deployTargets: targets.length,
      url: local ? servedSiteUrl(project.slug) : null,
      previewUrl: draftPreviewBase(project.id),
      // No custom domain of the site's own SERVES it, and the admin asks search engines to skip the platform's
      // addresses. Said here so the owner learns why the site is not found, not only the admin who flipped it.
      searchHidden: !!local && sitesDomainNoindex && !servedOnCustomDomain(project.slug),
    };
  }

  // Builds the site fresh into a throwaway temp directory and returns its path — used by deploy so the
  // upload ships the CURRENT content without first running (or disturbing) the local-publish artifact.
  // Takes the project ID (re-fetched here) so the deploy-target module needn't carry the project type.
  // The caller MUST remove the directory when done. Propagates PublishError/JsonDataError for a 409.
  async function buildForDeploy(
    ctx: ProjectContext,
    projectId: string,
    deployOpts: { minify?: boolean; protocol?: string; demo?: boolean } = {},
  ): Promise<{ dir: string; release: ReleaseManifest }> {
    const project = await projects.get(projectId);
    const dir = await mkdtemp(join(tmpdir(), 'sw-deploy-'));
    try {
      // `minify` mirrors the saved target's `minifyHtml` serve option — available for ALL deploy
      // targets (the caller passes it). The legacy ad-hoc `/publish/deploy` route has no saved target,
      // so it omits this and builds unminified by design.
      // No statistics tracker without a public URL: the collector address would be root-relative, i.e. on the
      // owner's own host, where nothing answers — the counter would ship dead and the tab would show zeros
      // with no reason given. The Statistics tab says why instead (`notice: 'no-public-url'`).
      const release = await buildToDir(ctx, project, dir, {
        minify: !!deployOpts.minify,
        refreshFeeds: !deployOpts.demo,
        stats: Boolean(opts.publicUrl) && !deployOpts.demo,
        // A social feed refreshes from the platform's public address; without one, the owner's host shows the posts
        // as of this build (a root-relative `/feeds/…` would ask the owner's own server).
        liveFeeds: (Boolean(opts.publicUrl) || deployOpts.protocol === 'local') && !deployOpts.demo,
        ...(deployOpts.demo ? { demo: true } : {}),
      });
      // ★ A DEMO COPY carries no endpoint and no receiver, so neither check below applies: its forms post to
      // nothing (no reachable endpoint to assert), and it must never carry `contact.php` SMTP credentials.
      if (deployOpts.demo) return { dir, release };
      // A remote deploy ships this build to the OWNER's host. Without a configured public URL, a
      // platform-routed (Email/SMTP) form's endpoint is baked root-relative (`/f/…`) and would resolve
      // to the deployed host (no such route → 404). Refuse rather than ship a form that silently fails
      // to submit. Local hosting builds via buildToDir directly (not this path), so relative endpoints
      // there — which DO work on the platform origin / via the subdomain carve-out — are unaffected.
      // Gated on `!opts.publicUrl`: when it IS set, buildToDir bakes ABSOLUTE endpoints, so the guard
      // would never match — skipping it is both correct and a small win, not a behavioural exception.
      if (!opts.publicUrl) await assertRemoteFormEndpointsReachable(dir);
      // `contact.php (SMTP)` forms need their credentials alongside the handler. This runs HERE —
      // main process, after the build, into the throwaway deploy dir — and never in the build
      // worker (no secrets by design) or the persisted publish store (the member-readable archive
      // zip would expose it). Refuses a git target outright. See writePhpSmtpConfig.
      await writePhpSmtpConfig({
        dir,
        forms: (await contentRepo.list(ctx, 'form')) as Form[],
        protocol: deployOpts.protocol ?? '',
        formModes: await instanceSettingsRepo.getFormModes(),
        smtp: await loadProjectSmtp(db, projectId),
        ...(opts.encryptionKey ? { encryptionKey: opts.encryptionKey } : {}),
      });
      return { dir, release };
    } catch (err) {
      await rm(dir, { recursive: true, force: true });
      throw err;
    }
  }

  /**
   * Builds the project into the locally served directory and records it: the release row, the live price lists,
   * and the Local Hosting target's `lastDeployedAt`. The publish route and the scheduler share it, so a scheduled
   * deploy leaves the project as a publish from the editor does. The caller holds the publish lock.
   */
  async function publishLocalSite(ctx: ProjectContext, project: Awaited<ReturnType<ProjectRepository['get']>>, store: PublishStore) {
    // Build the local artifact. Minify follows the `local` deploy target's serve option (if one is
    // configured); the site is only SERVED at /sites/<slug>/ when a local target exists (the gate
    // there enforces it) — so building without one just produces a downloadable/servable-later build.
    const hosting = await hostingState(ctx, project);
    const release = await buildToDir(ctx, project, store.dirFor(project.slug), {
      refreshFeeds: true,
      minify: !!hosting.local?.minifyHtml,
    });
    // The DURABLE record of this publish. Kept in the database rather than read back out of the
    // build, so reaping the build (see the retention rule below) cannot destroy the answer to
    // "is the published site out of date?".
    await releasesRepo.record(project.id, release);
    // ★ The LIVE price list, and the only build allowed to reconcile the stock ledger. The
    // snapshot never travels in release.json (it holds every price and the author's declared
    // stock levels, and release.json is published output), so it rides back on the manifest and
    // is persisted here, in the process that has the database.
    await persistShopCatalog(project.id, 'live', release);

    // ★ For a LOCAL Hosting target this route IS the deploy — there is no separate upload step,
    // so nothing else was ever going to stamp it. Only the remote deploy path recorded
    // `lastDeployedAt`, which left a local target null FOREVER; the editor reads null as "never
    // deployed anywhere → there is certainly something to send", so every locally-hosted project
    // showed "changes to deploy" permanently, seconds after a successful publish. Observed on the
    // live instance, where all four client sites are locally hosted.
    const localTarget = await findLocalTarget(ctx);
    if (localTarget) {
      await recordDeployed(contentRepo, ctx, localTarget);
      // As after a remote deploy: a search engine removal that waited for a build without its tag.
      void siteRegistrar.deployed(project.id);
    }
    return { release, hosting };
  }

  // ---- Scheduled publishing (see schedule/scheduler.ts) ----
  const scheduleRunsRepo = new ScheduleRunsRepository(db);

  /** Settles one item whose moment has passed: its status takes the new state, the passed moments go. A save that
   *  lands in between wins (the write is pinned to the version read); the item is settled on the next pass. */
  async function settleScheduled(item: ScheduledItem, now: number): Promise<void> {
    const ctx: ProjectContext = { userId: SCHEDULE_USER_ID, projectId: item.projectId, role: 'owner' };
    const read = await contentRepo.getWithVersion(ctx, item.kind, item.entityId, item.scope);
    const settled = settleSchedule(read.item as Schedulable, item.kind === 'page', now);
    if (!settled) return;
    await contentRepo.put(ctx, item.kind, item.entityId, settled, { expectedVersion: read.version, note: settleNote(item, now) });
  }

  /** One target of a scheduled deploy, under the same lock a deploy from the editor takes. */
  async function deployScheduledTarget(ctx: ProjectContext, project: Awaited<ReturnType<ProjectRepository['get']>>, target: DeployTarget): Promise<ScheduleRunTarget> {
    const base = { id: target.id, name: target.name, protocol: target.protocol };
    const answer = (error?: string): ScheduleRunTarget => ({ ...base, ok: error === undefined, ...(error === undefined ? {} : { error }), at: new Date().toISOString() });
    const local = target.protocol === 'local';
    const lock = local ? activePublishes : activeDeploys;
    if (local && !publishStore) return answer('this server does not host sites');
    if (!local && !opts.encryptionKey) return answer('this server cannot read deploy credentials');
    if (lock.has(project.id)) return answer('a publish or deploy started from the editor was running');
    lock.add(project.id);
    try {
      if (local) {
        await publishLocalSite(ctx, project, publishStore!);
        return answer();
      }
      const outcome = await deployRemoteTarget(
        { buildForDeploy, onDeployed: onRemoteDeployed, contentRepo, encryptionKey: opts.encryptionKey!, assertDeployHostAllowed },
        ctx,
        project.id,
        target,
        app.log,
      );
      return answer(outcome.ok ? undefined : outcome.error);
    } catch (err) {
      return answer(err instanceof Error ? err.message : String(err));
    } finally {
      lock.delete(project.id);
    }
  }

  /** Deploys a project to every target (Local Hosting first, as `deploy_project` does), skipping those in `skip`. */
  async function deployScheduled(projectId: string, skip: ReadonlySet<string>): Promise<ScheduleRunTarget[] | 'busy' | 'gone'> {
    const project = await projects.get(projectId).catch((err: unknown) => {
      if (err instanceof NotFoundError) return null;
      throw err;
    });
    if (!project || project.deletedAt) return 'gone';
    if (activePublishes.has(projectId) || activeDeploys.has(projectId)) return 'busy';
    const ctx: ProjectContext = { userId: SCHEDULE_USER_ID, projectId, role: 'owner' };
    const targets = ((await contentRepo.list(ctx, 'deploy_target')) as DeployTarget[])
      .filter((t) => !skip.has(t.id))
      .sort((a, b) => Number(b.protocol === 'local') - Number(a.protocol === 'local'));
    const results: ScheduleRunTarget[] = [];
    for (const target of targets) results.push(await deployScheduledTarget(ctx, project, target));
    return results;
  }

  /**
   * Why the daily rebuild must skip the project now, or null. A rebuild refreshes what the site shows; it must not
   * publish saved work someone has not deployed yet — the same question the editor's Deploy button asks, per target.
   */
  async function rebuildBlocker(projectId: string): Promise<string | null> {
    const ctx: ProjectContext = { userId: SCHEDULE_USER_ID, projectId, role: 'owner' };
    const targets = (await contentRepo.list(ctx, 'deploy_target')) as DeployTarget[];
    if (targets.length === 0) return 'Not rebuilt: the site has no deploy target.';
    const never = targets.find((t) => !t.lastDeployedAt);
    if (never) return `Not rebuilt: “${never.name}” has never been deployed. Deploy it once, and the daily rebuild carries on.`;
    const latest = await contentRepo.latestContentUpdate(ctx);
    const behind = latest === null ? undefined : targets.find((t) => Date.parse(t.lastDeployedAt!) < latest.getTime());
    return behind ? 'Not rebuilt: there are saved changes not deployed yet. Deploy them, and the daily rebuild carries on.' : null;
  }

  /** Forgets a project's draft preview build (set where the draft preview lives, below; a no-op without one). */
  let forgetPreviewBuild: (projectId: string) => void = () => {};
  const elementMomentsRepo = new ElementMomentsRepository(db);
  const elementIndexer = new ElementMomentIndexer(
    elementMomentsRepo,
    { warn: (o, m) => app.log.warn(o, m) },
    opts.scheduleIndexDebounceMs === undefined ? {} : { debounceMs: opts.scheduleIndexDebounceMs },
  );
  // The element-time index follows the saved content: a page, template, snippet or the site settings (its shared
  // parts, and its time zone) saved or deleted → that project is read again a moment later.
  const ELEMENT_KINDS = new Set(['page', 'template', 'snippet', 'settings']);
  events.subscribeAll((projectId, change) => {
    if (ELEMENT_KINDS.has(change.kind)) elementIndexer.request(projectId);
  });
  app.addHook('onClose', async () => elementIndexer.close());
  const dailyRebuilds = new DailyRebuildSource(db);

  const scheduler = new Scheduler({
    content: contentRepo,
    runs: scheduleRunsRepo,
    settle: settleScheduled,
    deploy: deployScheduled,
    elements: elementMomentsRepo,
    rebuilds: dailyRebuilds,
    rebuildBlocker,
    // An element's time changes what the build shows without changing the content: the draft preview's build is
    // keyed on the content, so it is forgotten here and rebuilt on the next look.
    onElementsDue: (projectId) => forgetPreviewBuild(projectId),
    log: { warn: (o, m) => app.log.warn(o, m), info: (o, m) => app.log.info(o, m) },
  });
  opts.onScheduler?.(scheduler);

  const scheduleFailureMails = new ScheduleFailureMailer({
    runs: scheduleRunsRepo,
    project: async (projectId) => {
      const project = await projects.get(projectId).catch(() => null);
      if (!project || project.deletedAt) return null;
      const ctx: ProjectContext = { userId: SCHEDULE_USER_ID, projectId, role: 'owner' };
      const settings = (await contentRepo.get(ctx, 'settings', 'settings').catch(() => null)) as { website?: { timeZone?: string; scheduleFailureMails?: boolean } } | null;
      return { name: project.name, zone: settings?.website?.timeZone || 'UTC', mailsOn: settings?.website?.scheduleFailureMails !== false };
    },
    recipients: async (projectId) => (await listProjectMembers(db, { userId: SCHEDULE_USER_ID, projectId, role: 'owner' })).map((m) => m.email),
    send: (mail) => mailer.send(mail),
    platformName: async () => (await instanceSettingsRepo.getStored()).platformName ?? DEFAULT_PLATFORM_NAME,
    ...(opts.publicUrl ? { editorUrl: opts.publicUrl } : {}),
    log: { warn: (o, m) => app.log.warn(o, m), info: (o, m) => app.log.info(o, m) },
  });
  opts.onScheduleParts?.({ indexer: elementIndexer, failureMails: scheduleFailureMails });

  // ---- Publishing (build a static site + serve it) ----
  if (publishStore) {
    const store = publishStore;
    // Build/rebuild the project's static site from the current DB content.
    app.post<{ Params: { projectId: string } }>(
      '/projects/:projectId/publish',
      { config: rl(20) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'publish');
        if (!WRITE_ROLES.has(ctx.role)) {
          return reply.code(403).send({ error: 'insufficient role for this operation' });
        }
        if (activePublishes.has(project.id)) {
          return reply.code(409).send({ error: 'a build is already in progress for this project' });
        }
        activePublishes.add(project.id);
        try {
          const { release, hosting } = await publishLocalSite(ctx, project, store);

          // ★ RETENTION IS THE SWEEP'S JOB, NOT THIS ROUTE'S. A build for a project with no Local
          // Hosting target serves nothing, but deleting it HERE would punish the ordinary sequence
          // "publish, then turn on hosting": the bytes would be gone seconds before they were wanted,
          // and the author would have to publish twice for no reason they could see. The hourly sweep
          // removes it instead, which bounds the disk just as well and leaves that window open.
          // Just published → nothing newer than this release, so the site is not dirty.
          return reply.send({
            status: hosting.deployTargets === 0 ? 'unpublished' : 'published',
            release,
            url: hosting.url,
            previewUrl: hosting.previewUrl,
            dirty: false,
            localHosting: !!hosting.local,
            ...(hosting.searchHidden ? { searchHidden: true } : {}),
            deployTargets: hosting.deployTargets,
            ...(hosting.deployTargets === 0
              ? { reason: 'built, but this project has no deploy target — nothing serves it yet. Add one (Local Hosting, FTP/SFTP or Git) to put it online; until then use previewUrl to view it.' }
              : {}),
          });
        } catch (err) {
          // Author-correctable: a bad route graph (PublishError) or a bad json_data URL (JsonDataError).
          if (err instanceof PublishError || err instanceof JsonDataError) {
            return reply.code(409).send({ error: err.message });
          }
          throw err;
        } finally {
          activePublishes.delete(project.id);
        }
      },
    );

    app.get<{ Params: { projectId: string } }>(
      '/projects/:projectId/publish',
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        const release = await releasesRepo.get(project.id, () => store.readRelease(project.slug));
        // Dirty = there is publishable content AND it changed since the last release (or there is
        // no release yet). Drives the editor's "changes to deploy" hint.
        const latest = await contentRepo.latestContentUpdate(ctx);
        const dirty =
          latest !== null && (release === null || latest.getTime() > Date.parse(release.publishedAt));
        // ★ `dirty` above answers "is the LOCAL build behind?" — which is not the question the Deploy
        // button asks. A project deployed only over SFTP has no local release at all, so it read as
        // dirty forever, seconds after a successful upload. Hand the client the raw timestamp so it can
        // ask the honest, per-DESTINATION question against each target's `lastDeployedAt`.
        const latestContentAt = latest === null ? null : latest.toISOString();
        // `localHosting` = a `local` deploy target exists, so the site is (or can be) served at /sites/.
        // `status` is the headline an agent should act on: with NO deploy target the project is UNPUBLISHED
        // no matter how many releases were built, because nothing serves them. See hostingState().
        const hosting = await hostingState(ctx, project);
        return reply.send({
          status: hosting.deployTargets === 0 || !release ? 'unpublished' : 'published',
          release,
          url: hosting.url,
          previewUrl: hosting.previewUrl,
          dirty,
          latestContentAt,
          localHosting: !!hosting.local,
          // Present only when true: search engines are asked not to index `url` (see hostingState).
          ...(hosting.searchHidden ? { searchHidden: true } : {}),
          deployTargets: hosting.deployTargets,
          ...(hosting.deployTargets === 0
            ? { reason: 'this project has no deploy target, so nothing serves it — there is no live URL. Add one (Local Hosting, FTP/SFTP or Git) to put it online; until then use previewUrl to view it.' }
            : {}),
          ...(hosting.local?.previewToken ? { previewToken: hosting.local.previewToken } : {}),
        });
      },
    );

    // Download the rendered site as a zip artifact (deploy it anywhere at a root).
    // Member-readable: the archive is the already-public published output (also
    // served unauthenticated at /sites/<id>/), so it needs no extra role gate.
    app.get<{ Params: { projectId: string } }>(
      '/projects/:projectId/publish/archive',
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        // ★ THIS ROUTE NEVER REFUSES. Downloading a zip IS the manual deployment path — it is what
        // you reach for precisely when there is no deploy target and nothing has been published, so
        // every precondition it could impose would remove the feature from the only people who need
        // it. It therefore depends on neither a deploy target, nor Local Hosting, nor a release.
        //
        // It used to answer 409 until a publish existed, on the reasoning that "export" means "the
        // site as published". That reasoning fails a project that has never published: there is no
        // published site to mean, and the author is left with a greyed menu item and no way out.
        // Rendering the current content is the useful answer and always exists.
        //
        // So: use the retained build when there is one — that is the published site, already on disk
        // and free — and otherwise render fresh into a temp dir and throw it away, exactly as a
        // remote deploy does. A project WITH unpublished changes still gets its published build; the
        // dirty indicator beside this menu is what says so.
        const retained = (await store.readRelease(project.slug)) !== null;
        const dir = retained ? store.dirFor(project.slug) : (await buildForDeploy(ctx, project.id)).dir;
        // ★ STREAMED, not buffered. The archive lands in a temp file and goes out as a read stream,
        // so a 1.25 GB site downloads on an instance with a fraction of that in RAM. Cleanup is tied
        // to the socket closing — the same contract the project export uses.
        let zip: Awaited<ReturnType<typeof archiveSite>>;
        try {
          zip = await archiveSite(dir);
        } catch (err) {
          if (err instanceof SiteArchiveSizeError) {
            return reply.code(413).send({ error: 'published site exceeds the archive size limit' });
          }
          if (err instanceof DiskSpaceError) {
            return reply.code(507).send({ error: 'not enough free disk space to build the archive' });
          }
          throw err;
        } finally {
          if (!retained) await rm(dir, { recursive: true, force: true }).catch(() => {});
        }
        if (reply.raw.destroyed) {
          await zip.cleanup();
          return reply;
        }
        reply.raw.on('close', () => {
          void zip.cleanup();
        });
        return reply
          .header('content-disposition', `attachment; filename="${project.slug}-site.zip"`)
          .header('content-length', String(zip.bytes))
          .header('content-type', 'application/zip')
          .send(createReadStream(zip.path));
      },
    );

    // Deploy the published site to an external target (FTP / FTPS / SFTP). The
    // credentials in the body are used transiently and never persisted or logged.
    app.post<{ Params: { projectId: string } }>(
      '/projects/:projectId/publish/deploy',
      { config: rl(20) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'deploy');
        if (!WRITE_ROLES.has(ctx.role)) {
          return reply.code(403).send({ error: 'insufficient role for this operation' });
        }
        const config = DeployConfigSchema.parse(req.body);
        assertDeployHostAllowed(config.host);
        if (activeDeploys.has(project.id)) {
          return reply.code(409).send({ error: 'a deploy is already in progress for this project' });
        }
        activeDeploys.add(project.id);
        // Build the site FRESH, then upload it (build-at-deploy-time — no prior publish needed). A
        // build failure (bad route graph / json_data URL) is author-correctable → 409.
        let built: { dir: string; release: ReleaseManifest };
        try {
          built = await buildForDeploy(ctx, project.id, { protocol: config.protocol });
        } catch (err) {
          activeDeploys.delete(project.id);
          if (err instanceof PublishError || err instanceof JsonDataError) {
            return reply.code(409).send({ error: err.message });
          }
          throw err;
        }
        // Answered only once the temp build is gone and the lock released (as the saved-target route),
        // so a deploy started the moment this one answers is not refused as "already in progress".
        let outcome: { code: number; body: unknown };
        try {
          const result = config.useRsync ? await deployRsync(built.dir, config) : await deploySite(built.dir, config);
          // This build is now the live site, so its price lists are what checkout charges.
          await persistShopCatalog(project.id, 'live', built.release);
          outcome = { code: 200, body: { deployed: result } };
        } catch (err) {
          // Connection/auth/transfer failure against the operator's target server.
          // Log the detail server-side; return a generic message so the response
          // does not leak the target's banner/timing (SSRF oracle reduction).
          app.log.error(
            { host: config.host, protocol: config.protocol, errMsg: err instanceof Error ? err.message : String(err) },
            'deploy failed',
          );
          outcome = { code: 502, body: { error: 'deploy failed: could not connect or transfer to the target' } };
        } finally {
          await rm(built.dir, { recursive: true, force: true });
          activeDeploys.delete(project.id);
        }
        return reply.code(outcome.code).send(outcome.body);
      },
    );

    // Public serving of the published static site (path-safe). HTML pages plus
    // the allowlisted text assets emitted by the builder (the compiled utility
    // sheet); binaries are served via /media.
    app.get<{ Params: { slug: string; '*': string } }>(
      '/sites/:slug/*',
      async (req, reply) => {
        const { slug } = req.params;
        const path = req.params['*'] ?? '';
        // Reached via one of this site's own HOSTS — a verified custom domain or `<slug>.<sitesDomain>`
        // (both rewritten into this route)? Then this host serves the site at its ROOT, so redirects +
        // the token cookie must be root-relative, not `/sites/<slug>/`.
        //
        // ★ It is also the predicate for whether the site's OWN JavaScript may execute, and the real
        // question there is "is this a separate origin from the editor/API, one the host-only session
        // cookie is never sent to?" — NOT "did the Host end in the sites domain". A custom domain
        // satisfies it exactly as a subdomain does, so both arms must answer the same way: narrower and
        // author JS silently dies on custom domains; wider and foreign JS runs on the cookie-bearing app
        // origin, where it could read a visitor's session. The `/sites/<slug>/` PATH form shares the app
        // origin, so it alone stays script-inert (download-only).
        const isolatedSiteHost = siteHostSlug(req.headers.host) === slug;
        // RETIRE the app-origin `/sites/<slug>/` PATH form, and funnel the site's extra hosts onto its
        // canonical one. A published page carries the OWNER's authored inline JS (permissive published
        // CSP), which must run ONLY on an ISOLATED host (the host-only session cookie is never sent
        // there) — never on the cookie-bearing app origin. So when the site has any isolated host at all,
        // 301 the whole path-form request to it. With none (edge case: self-host, no wildcard DNS and no
        // custom domain) the path form still serves but SCRIPT-INERT — the CSP below strips
        // `'unsafe-inline'` so author JS cannot run on the app origin.
        //
        // The canonical target is the project's PRIMARY verified custom domain when it has one, else
        // `<slug>.<sitesDomain>`. A request already on a non-primary verified domain is redirected too,
        // so one site has one address rather than N interchangeable ones (duplicate content otherwise).
        // Arriving on the canonical host itself → no redirect, hence no loop.
        //
        // ★ The subdomain form embeds `slug` in the target's AUTHORITY, and find-my-way percent-DECODES
        // the path param AFTER matching — so `/sites/evil.com%2Fx/…` would arrive as slug `evil.com/x` and
        // the `/` would terminate the authority → an OPEN REDIRECT off the trusted app origin. Only ever
        // build that form from a slug shaped like a real project slug; anything else falls through to the
        // normal 404 project lookup. (A custom-domain target is a stored, verified host — never
        // request-derived — so it carries no such risk.)
        const primaryCustomHost = primaryCustomHostBySlug.get(slug);
        const canonicalSiteHost =
          primaryCustomHost ?? (sitesDomain && /^[a-z0-9][a-z0-9-]{0,63}$/.test(slug) ? `${slug}.${sitesDomain}` : null);
        const arrivedHost = (req.headers.host?.split(':')[0] ?? '').toLowerCase();
        if (canonicalSiteHost && arrivedHost !== canonicalSiteHost) {
          const fwdProto = firstForwardedValue(req.headers['x-forwarded-proto']);
          const proto = fwdProto === 'http' || fwdProto === 'https' ? fwdProto : req.protocol;
          const q = req.url.indexOf('?');
          const query = q === -1 ? '' : req.url.slice(q);
          const safePath = path.replace(/[\r\n\0]/g, '');
          // Preserve a non-standard port from the current host (`dind.local:2003` → `:2003`) only for the
          // sites-domain form: that port belongs to the PLATFORM origin, whereas a client's own domain is
          // reached on whatever port their DNS/proxy publishes.
          const fwdHost = firstForwardedValue(req.headers['x-forwarded-host']) ?? req.headers.host ?? '';
          const port = primaryCustomHost ? '' : (/:(\d+)$/.exec(fwdHost)?.[0] ?? '');
          return reply.redirect(`${proto}://${canonicalSiteHost}${port}/${safePath}${query}`, 301);
        }
        // SEARCH ENGINES (admin setting `sitesDomainNoindex`): the platform's own addresses for a site —
        // `<slug>.<sitesDomain>` and this path form — ask not to be indexed. Set on the reply BEFORE any
        // response below, so the page, its files (a PDF is indexed too), robots.txt and the preview-token page
        // all carry it. A verified custom domain is the client's own address and stays indexable.
        // ★ robots.txt stays the site's own, allow-all: a crawler that may not fetch a page never sees its
        // noindex, and a blocked URL that is linked from elsewhere can still be listed. The platform's own
        // robots.txt keeps `/sites/` open for the same reason (platform-robots.ts).
        if (sitesDomainNoindex && customDomainRoutes.get(arrivedHost)?.slug !== slug) {
          reply.header('x-robots-tag', 'noindex');
        }
        const siteBase = isolatedSiteHost ? '/' : `/sites/${slug}/`;
        // Bundled binary assets under `_assets/` (images inline; a foreign `.js` runs ONLY on the
        // isolated subdomain origin — never on the app origin; everything else download-only).
        let binary = null;
        try {
          binary = await store.readBinary(slug, path, { executableScripts: isolatedSiteHost });
        } catch {
          /* invalid slug → fall through to 404 below */
        }
        if (binary !== null) {
          reply
            .header('cache-control', 'public, max-age=31536000, immutable')
            // A `.js` asset's content-type depends on the Host (executable via the subdomain origin,
            // download-only via the path form), and the response is `immutable`-cached — so vary on Host
            // to stop a non-host-keyed shared cache serving the subdomain's executable copy to an
            // app-origin path-form request (defense-in-depth; compliant caches key on host already).
            .header('vary', 'Host')
            .header('x-content-type-options', 'nosniff');
          if (binary.attachment) reply.header('content-disposition', 'attachment');
          if (binary.csp) reply.header('content-security-policy', binary.csp);
          // A frameable inline PDF (its own CSP frame-ancestors 'self') mirrors that with SAMEORIGIN for
          // legacy browsers lacking frame-ancestors (parity with the HTML page path's DENY defence-in-depth).
          if (binary.contentType === 'application/pdf') reply.header('x-frame-options', 'SAMEORIGIN');
          return reply.type(binary.contentType).send(binary.body);
        }
        // Mirror the `readBinary` call above: a malformed slug makes `dirFor` throw — swallow it and fall
        // through to the 404 below (a rejected-slug asset path returns 404, not an opaque 500).
        let asset = null;
        try {
          asset = await store.readAsset(slug, path);
        } catch {
          /* invalid slug → fall through to 404 */
        }
        if (asset !== null) {
          // Cache hard ONLY when the URL carries the per-publish `?v=` token (styles.css / consent.js / …,
          // referenced that way from the page) — a republish then changes the URL. Unversioned root files
          // (site.webmanifest / robots.txt / sitemap.xml / favicons, and bare direct hits) MUST revalidate
          // so a republish is reflected — they share a fixed URL with changing content.
          const versioned = Boolean((req.query as { v?: string } | undefined)?.v);
          return reply
            .header('cache-control', versioned ? 'public, max-age=31536000, immutable' : 'no-cache')
            .type(asset.contentType)
            .send(asset.body);
        }
        const html = await store.readHtml(slug, path);
        // Unknown / unpublished path → a bare HTTP 404 (empty body), not a styled error page.
        if (html === null) return reply.code(404).send();
        // Publish-option gates apply to PAGE (HTML) responses only — the static assets above and the
        // 404 above are ungated, so the per-request settings read happens ONLY for a real page (never
        // for assets or unknown paths). The protected resource is the page; a sub-resource URL is
        // useless without it.
        // Local hosting is served ONLY when the project has a `local` deploy target (it carries the
        // serve options). No project / no local target → behave as if nothing is published here (404).
        const gateProject = await projects.getBySlug(slug).catch(() => null);
        // No project, or a SOFT-DELETED one → behave as if nothing is published (the page goes offline
        // the moment the project is deleted; its retained assets are inert without the page).
        if (!gateProject || gateProject.deletedAt) return reply.code(404).send();
        const local = await findLocalTarget({ userId: 'system', projectId: gateProject.id, role: 'owner' as const });
        if (!local) return reply.code(404).send();
        // The target's preview-token gate (a soft "unlisted preview" control). Keep clean path URLs
        // for in-site NAVIGATION: a first visit with a valid `?token=` stashes the token in a
        // path-scoped, SameSite=Lax cookie and redirects to the token-free URL; every later page (a
        // same-site top-level navigation) carries the cookie. A bare `?token=` query would be DROPPED
        // by the page's relative links, so nav would break — hence the cookie. (Constant-time compare;
        // lengths are equal-or-reject so timingSafeEqual never throws.)
        if (local.previewToken) {
          // SOFT access only — NOT a security boundary. The gate is the SECRET token (constant-time
          // compared below), not the cookie's integrity: a sibling subdomain that runs imported JS (now
          // possible per this change) could toss a `Domain=<sitesDomain>` `sw_site_<slug>` cookie, but a
          // wrong value just 403s and a right value means the attacker already holds the token — so the
          // cookie is host-only and left unprefixed. The platform SESSION cookie (the real credential)
          // is `__Host-`-hardened against exactly this tossing; see `sessionCookie`.
          const SITE_COOKIE = `sw_site_${slug}`;
          const matches = (v: string | undefined): boolean => {
            if (!v) return false;
            const a = Buffer.from(v);
            const b = Buffer.from(local.previewToken!);
            return a.length === b.length && timingSafeEqual(a, b);
          };
          // eslint-disable-next-line security/detect-object-injection -- key is `sw_site_<validated-slug>`
          const cookieTok = (req.cookies as Record<string, string | undefined> | undefined)?.[SITE_COOKIE];
          if (!matches(cookieTok)) {
            const raw = (req.query as { token?: string | string[] } | undefined)?.token;
            const queryTok = typeof raw === 'string' ? raw : '';
            if (matches(queryTok)) {
              // Valid token in the URL → remember it in a cookie + redirect to the clean (token-free) URL.
              reply.setCookie(SITE_COOKIE, local.previewToken, {
                path: siteBase,
                httpOnly: true,
                sameSite: 'lax', // sent on same-site top-level navigations (in-site link clicks)
                secure: opts.secureCookies ?? false,
                maxAge: 60 * 60 * 24 * 30, // 30 days
              });
              const safePath = path.replace(/[\r\n\0]/g, '');
              return reply.redirect(`${siteBase}${safePath}`, 302);
            }
            // charset=utf-8 so the message renders correctly; kept informative — a bare 403 would leave
            // a visitor with no idea a preview token is needed.
            return reply
              .code(403)
              .type('text/html; charset=utf-8')
              .send('<h1>403 - a preview token is required to view this site</h1>');
          }
        }
        // Redirect an EXTENSIONLESS page request that lacks its trailing slash to the canonical
        // directory URL, so the page's RELATIVE asset/link paths (`../styles.css`, `_assets/…`)
        // resolve against the right base instead of one level too high. Explicit file URLs
        // (`…/index.html`) are served as-is.
        const lastSegment = path.slice(path.lastIndexOf('/') + 1);
        if (path !== '' && !path.endsWith('/') && !lastSegment.includes('.')) {
          const q = req.url.indexOf('?');
          const query = q === -1 ? '' : req.url.slice(q);
          // Defence-in-depth: strip CR/LF/NUL before they reach the Location header. The
          // wildcard param is percent-DECODED by the router, so `%0d%0a` arrives as raw CRLF;
          // it's already unreachable here (a CRLF path maps to no published file → 404 above,
          // never this branch), but the redirect target must never carry header-breaking bytes.
          const safePath = path.replace(/[\r\n\0]/g, '');
          return reply.redirect(`${siteBase}${safePath}/${query}`, 301);
        }
        // BUILT-IN STATISTICS: a crawler that fetches a page almost never runs its script, so on local hosting
        // the page is counted as it is served. Humans are left to the tracker (counting them here too would
        // count them twice), so only a known-bot user agent costs anything beyond one pattern test.
        // GET only: Fastify answers HEAD on this route too, and a HEAD is not a page view.
        const servedUa = req.headers['user-agent'];
        if (req.method === 'GET' && typeof servedUa === 'string' && statsEngine.isKnownBot(servedUa)) {
          const route = statsRouteOf(path);
          if (route) countServedBotPage(gateProject.id, route, servedUa, req);
        }
        // Per-site CSP (PAGE responses only). The CSP is enforced HERE, as a response header, and ONLY on
        // platform-hosted origins — this is where the platform has something to protect (many tenants on one
        // parent domain, adjacent to the editor origin). The build ships the policy in the document as an
        // INERT `<meta name="sw-csp">`, which browsers ignore, so an EXPORTED site and the sandboxed draft
        // preview carry no enforcement at all; this promotes it to the real header for hosted traffic.
        // Reading it from the served HTML costs only a string scan — no settings read, no extra disk read —
        // and is guaranteed consistent with the page actually being served. It RELAXES the strict
        // `default-src 'self'` floor to EXACTLY the site's registered origins for both the subdomain and the
        // path form (they share this handler); route-scoped, so the editor/app origin CSP is untouched.
        const metaCsp = siteCspHeaderFromHtml(html);
        if (isolatedSiteHost) {
          // Isolated subdomain origin: the OWNER's authored inline JS RUNS. An embed page carries the
          // permissive CSP in its meta; a plain page has none → apply the base permissive published CSP.
          reply
            .header(
              'content-security-policy',
              metaCsp ??
                "default-src 'self'; script-src 'self' 'unsafe-inline'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
            )
            .header('x-frame-options', 'DENY');
        } else if (metaCsp) {
          // Path-form fallback on the cookie-bearing app origin (only reached when no sites domain is
          // configured — else we 301'd to the subdomain above). The policy derives ONLY from the PLATFORM's
          // own `name="sw-csp"` meta (siteCspHeaderFromHtml ignores an author `<meta>` injected via
          // website.head, which lands after <title>), so we can safely KEEP the consented origins while
          // STRIPPING script `'unsafe-inline'` — author inline JS can never run on the app origin. The
          // platform meta's script-src is always the literal `script-src 'self' 'unsafe-inline'[ <origins>]`.
          reply
            .header('content-security-policy', metaCsp.replace("script-src 'self' 'unsafe-inline'", "script-src 'self'"))
            .header('x-frame-options', 'DENY');
        } else {
          // A plain page (no platform meta). A FIXED, server-controlled strict CSP: as a RESPONSE HEADER it
          // is the enforced FLOOR (browsers apply header ∩ meta), so an author-injected `<meta>` in the body
          // can never relax it — inline JS stays blocked and the page isn't framable.
          reply
            .header(
              'content-security-policy',
              "default-src 'self'; script-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'",
            )
            .header('x-frame-options', 'DENY'); // DENY: the onSend default is skipped once we set our own CSP
        }
        // The PAGE always revalidates (it references the `?v=`-versioned assets above + changes per
        // republish), so a redeploy/republish is picked up immediately while its assets stay hard-cached.
        return reply.header('cache-control', 'no-cache').type('text/html').send(html);
      },
    );
  }

  // ---- Live PREVIEW: the always-on, whole-site DRAFT browse surface ----
  // A members-only render of the project's CURRENT saved content, browsable like a real site (working
  // navigation) with NO publish required. It renders the pages a PUBLISH would: a draft PAGE is absent
  // here exactly as it is from the live site — no route, no menu entry, no search hit — so what an
  // author or a share-link client browses can never advertise a page that is not going to be there.
  // (Draft dataset ENTRIES still show; an entry has no route of its own to advertise.)
  //
  // The editor's same-origin SitePreview
  // shell embeds these pages in a sandboxed iframe and reloads/navigates on the SSE change stream, so
  // an author or agent sees edits land live. The build is ephemeral + lazy: rebuilt on the first
  // request after content changes (keyed by the latest-update stamp), then served from disk via the
  // same path-safe logic as a published site (a distinct root, never served publicly).
  if (previewSiteStore) {
    const preview = previewSiteStore;
    // Secret backing the preview SIGNATURE (a path segment that gates the draft so the sandboxed,
    // cookieless preview can navigate). Read the LIVE `currentCookieSecret` at sign/verify time (below),
    // so a security-motivated rotation invalidates outstanding preview share-links too — not just sessions.
    // After a failed build, skip rebuilding the SAME version for this long, so a project stuck in a
    // broken state (e.g. a bad Handlebars source) can't trigger a fresh build on every request.
    const PREVIEW_BUILD_COOLDOWN_MS = 3_000;
    /** How far from now a preview AS OF may look, either way. */
    const AS_OF_RANGE_MS = 10 * 366 * 24 * 60 * 60 * 1000;

    // Waits for one of the instance's site-build slots first (see `siteBuildGate`).
    function buildPreviewSite(
      ctx: ProjectContext,
      project: Awaited<ReturnType<ProjectRepository['get']>>,
      version: string,
    ): Promise<void> {
      return siteBuildGate.run('preview', project.id, () => withSiteBuildMemory(() => buildPreviewSiteNow(ctx, project, version)));
    }

    /**
     * One draft build of the project into `outDir`: the everyday preview, or — with `asOf` — the preview AS OF a
     * moment (its clock moved; entries filtered by their schedule as published), which nobody waits on with a
     * spinner and which leaves the shop catalogue and the page-failure report to the everyday one.
     */
    async function runPreviewBuild(
      ctx: ProjectContext,
      project: Awaited<ReturnType<ProjectRepository['get']>>,
      target: { outDir: string; asOf?: number },
    ): Promise<ReleaseManifest> {
      const inputs = await assembleBuildInputs(ctx, project);
      // Preview is best-effort about the JSON snapshot: a bad/unreachable source must never break the
      // live preview (publish, by contrast, 409s so the author fixes it before shipping). Read through
      // the shared cache rather than fetching here — ANY content change rebuilds this whole site, so a
      // fetch per rebuild meant hammering a tenant's JSON host at the author's typing speed. `resolve`
      // awaits a cold read (this build already blocks) and coalesces with a concurrent settings save.
      const jsonFeed = await jsonFeedData(project.id);
      const jsonData = jsonFeed ? jsonFeed.data : (await jsonDataCache.resolve(project.id, inputs.bundle.project.website?.jsonDataUrl))?.data;
      const previewSocialFeeds = await socialBuildFeeds(project.id, true);
      return buildRunner.run({
        outDir: target.outDir,
        bundle: inputs.bundle,
        publishedAt: new Date().toISOString(),
        media: inputs.media,
        // The preview-only switch: inject the parent-bridge runtime so the editor shell can track +
        // auto-navigate the iframe. (No minify — the draft stays readable.) It no longer asks for DRAFT
        // pages: this build renders exactly the pages the published site would, so what an author or a
        // share-link client browses here cannot advertise a page that will not be there. A draft is
        // previewed one page at a time instead (`POST /projects/:id/preview`).
        previewRuntime: PREVIEW_SITE_RUNTIME_JS,
        // Somebody is watching a spinner for this one. (Dropped by the isolated worker runner, which
        // serializes its job — that path simply reports the generic "building" state below.)
        onProgress: target.asOf === undefined ? (p) => void previewProgress.set(project.id, p) : undefined,
        ...(target.asOf === undefined ? {} : { now: target.asOf, previewAsOf: true }),
        ...(opts.publicUrl ? { publicBaseUrl: opts.publicUrl } : {}),
        ...(inputs.captcha ? { captcha: inputs.captcha } : {}),
        ...(previewSocialFeeds.length > 0 ? { socialFeeds: previewSocialFeeds } : {}),
        ...(jsonData !== undefined ? { jsonData } : {}),
        ...(Object.keys(inputs.snippets).length ? { snippets: inputs.snippets } : {}),
        globalTemplates: inputs.globalTemplates,
        readMedia: mediaStorage
          ? (assetId, file) => mediaStorage.readStored(project.slug, assetId, file)
          : undefined,
        storeMedia: mediaStorage
          ? (assetId, file, data) => mediaStorage.storeFile(project.slug, assetId, file, data)
          : undefined,
        mediaFilePath: mediaStorage
          ? (assetId, file) => mediaStorage.resolveStoredPath(project.slug, assetId, file)
          : undefined,
        // The same three, for a runner that builds on a worker thread and rebuilds them there.
        ...(mediaStorage && opts.mediaRoot ? { mediaSource: { root: opts.mediaRoot, projectSlug: project.slug } } : {}),
        runEncode: buildEncodeAdmission(),
        encodeConcurrency: MAX_BUILD_ENCODES,
      });
    }

    async function buildPreviewSiteNow(
      ctx: ProjectContext,
      project: Awaited<ReturnType<ProjectRepository['get']>>,
      requested: string,
    ): Promise<void> {
      // ★ Stamp the version this build READS, not the one its caller saw: it may have waited minutes for
      // its slot while an agent kept editing, and stamping the older one made the caller's loop run the
      // same whole-site build a second time. Read before the inputs, so a change landing during the build
      // still moves the version past this stamp and is rebuilt.
      const version = await contentRepo.previewContentVersion(ctx).catch(() => requested);
      const manifest = await runPreviewBuild(ctx, project, { outDir: preview.dirFor(project.slug) });
      await persistShopCatalog(project.id, 'draft', manifest);
      warnCappedUtilities(project.id, manifest);
      previewBuiltVersion.set(project.id, version);
      // A draft build no longer aborts on a page it cannot render — it serves an error document at
      // that page's own route and carries on. Remember which pages those were, so the failure is
      // reportable from anywhere in the editor and not only by browsing onto the broken page.
      const failures = manifest.pageFailures ?? [];
      if (failures.length > 0) {
        previewPageFailures.set(project.id, failures);
        app.log.warn(
          { projectId: project.id, pages: failures.map((f) => f.page), errMsg: failures[0]?.message },
          'preview build: pages served an error document',
        );
      } else {
        previewPageFailures.delete(project.id);
      }
    }

    // Bring the on-disk draft build up to date before serving a page. A burst of edits during a
    // build advances the version, so re-check a bounded number of times — eventually consistent
    // without an unbounded spin under constant editing (the client reloads on the next change anyway).
    // A build FAILURE stops the loop (and arms the cooldown above) so one bad save can't fan a single
    // page request into four failed builds; the stale prior build is served until content changes.
    async function ensurePreviewBuild(
      ctx: ProjectContext,
      project: Awaited<ReturnType<ProjectRepository['get']>>,
    ): Promise<void> {
      for (let i = 0; i < 4; i++) {
        // Timestamp AND row count: a DELETE removes a row outright, so a newest-updated_at alone
        // never moves and the deleted page keeps serving out of the last build (verified live).
        const version = await contentRepo.previewContentVersion(ctx);
        if (previewBuiltVersion.get(project.id) === version) return;
        const failed = previewBuildFail.get(project.id);
        if (failed && failed.version === version && Date.now() - failed.at < PREVIEW_BUILD_COOLDOWN_MS) return;
        let inflight = previewBuilds.get(project.id);
        if (!inflight) {
          inflight = buildPreviewSite(ctx, project, version)
            .then(() => void previewBuildFail.delete(project.id))
            .catch((err: unknown) => {
              previewBuildFail.set(project.id, {
                version,
                at: Date.now(),
                message: err instanceof Error ? err.message : String(err),
              });
              app.log.warn(
                { projectId: project.id, errMsg: err instanceof Error ? err.message : String(err) },
                'preview build failed',
              );
              throw err;
            })
            .finally(() => {
              previewBuilds.delete(project.id);
              // No entry ⇒ nothing is building. That absence is the signal the shell polls for, so it
              // has to be cleared on failure too, not just on success.
              previewProgress.delete(project.id);
            });
          previewBuilds.set(project.id, inflight);
        }
        try {
          await inflight;
        } catch {
          // Logged + cooldown armed above; stop retrying this request (serve the prior build / 404).
          return;
        }
      }
    }

    // PREVIEW AS OF A DATE (preview-asof.ts): its own store beside the draft, one slot per project, built on a
    // site-build slot like the draft. Whatever a previous process left there is gone: nothing remembers it.
    forgetPreviewBuild = (projectId) => void previewBuiltVersion.delete(projectId);
    const asOfRoot = join(opts.previewRoot!, '_asof');
    const asOfStore = new PublishStore(asOfRoot);
    const asOfReady = removeDir(asOfRoot).catch((err: unknown) => app.log.warn({ errMsg: err instanceof Error ? err.message : String(err) }, 'preview as of a date: old builds could not be removed'));
    const asOfPreviews = new AsOfPreviews({
      ready: asOfReady,
      remove: (slug) => removeDir(asOfStore.dirFor(slug)),
      build: async (p, asOf) => {
        const project = await projects.get(p.id);
        const ctx: ProjectContext = { userId: 'system', projectId: p.id, role: 'owner' };
        const manifest = await siteBuildGate.run('preview', p.id, () => withSiteBuildMemory(() => runPreviewBuild(ctx, project, { outDir: asOfStore.dirFor(p.slug), asOf })));
        return { pageFailures: manifest.pageFailures ?? [] };
      },
      version: (projectId) => contentRepo.previewContentVersion({ userId: 'system', projectId, role: 'owner' }),
      log: { warn: (o, m) => app.log.warn(o, m) },
    });
    app.addHook('onClose', async () => asOfPreviews.close());

    // Resolve a changed content entity (a page id off the SSE stream) to its preview ROUTE, so the
    // shell can auto-navigate the iframe to the page an agent just created/edited. Non-page entities
    // (settings, entries, translations) and routeless pages (link placeholders, collection parents,
    // DRAFTS) → `null`, and the shell simply reloads the current page instead.
    app.get<{ Params: { projectId: string }; Querystring: { entity?: string } }>(
      '/projects/:projectId/preview-locate',
      { config: rl(120) }, // a page-list read per call; the client debounces, so this is generous
      async (req, reply) => {
        const { ctx } = await resolveProject(req, 'content:read');
        const entity = req.query.entity;
        if (!entity) return reply.send({ path: null });
        const pages = (await contentRepo.list(ctx, 'page')) as Page[];
        const byId = pagesById(pages);
        const page = byId.get(entity);
        // A DRAFT page is routeless like a placeholder — the draft build does not render it — so the
        // shell must not navigate the iframe onto a 404 when an agent edits one. It reloads instead.
        if (!page || isLinkPage(page) || page.status === 'draft') return reply.send({ path: null });
        return reply.send({ path: pathToSlug(pagePath(page, byId)) ?? '' });
      },
    );

    // What the draft build is doing RIGHT NOW. The preview shell polls this while its iframe has not
    // painted yet: `GET /preview-url` blocks for the whole build, so without a second, non-blocking
    // endpoint there is nothing the shell could say beyond "loading". `building:false` means no build
    // is in flight — either it finished (the blocked call is about to return) or none was needed.
    // Read-only, derived from an in-memory map, so its budget can be generous enough to poll.
    app.get<{ Params: { projectId: string } }>(
      '/projects/:projectId/preview-progress',
      { config: rl(600) },
      async (req, reply) => {
        const { project } = await resolveProject(req, 'content:read');
        // `building` comes from the in-flight map, NOT from the presence of a phase: the isolated
        // worker runner cannot report phases at all, and deriving one from the other would tell the
        // shell "nothing is happening" through the entire wait it exists to explain.
        const building = previewBuilds.has(project.id);
        const p = previewProgress.get(project.id);
        // ★ Report the LAST FAILURE too. A failing build is invisible otherwise: `ensurePreviewBuild`
        // logs a warning, arms a cooldown and returns, and the route then serves the last SUCCESSFUL
        // build — so the preview silently shows stale content and the author reads it as "my changes
        // did not save" or "content is missing". The shell can now say what actually happened.
        const failed = previewBuildFail.get(project.id);
        return reply.send({
          building,
          ...(building && p ? p : {}),
          ...(failed ? { failed: { message: failed.message, at: new Date(failed.at).toISOString(), stale: true } } : {}),
        });
      },
    );

    // A members-only presence COUNT for the preview surface's agent pill (no connection details —
    // the /agent-connections endpoint carries those). Counts live OAuth/MCP sessions + active PATs +
    // member tokens that have acted here — the same three sources that endpoint lists, so the pill
    // and the modal cannot disagree. The transient "working" state is derived client-side from the
    // SSE actor tag.
    app.get<{ Params: { projectId: string } }>(
      '/projects/:projectId/agent-presence',
      { config: rl(60) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        const sessions = await oauthRepo.listActiveSessions(project.id);
        const pats = await apiKeysRepo.listAgentConnections(ctx);
        const memberConnections = await memberTokenConnections(project.id);
        return reply.send({ connected: sessions.length + pats.length + memberConnections.length });
      },
    );

    // The member-only endpoint that hands the editor (and a "copy link" affordance) the SIGNED,
    // share-able preview base — `/preview/<projectId>/<sig>/`. Resolving it requires content:read, so
    // only a member can MINT the link; the link itself then works without a login (the sig is the auth).
    app.get<{ Params: { projectId: string }; Querystring: { asOf?: string } }>(
      '/projects/:projectId/preview-url',
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        // ?asOf=<ISO time>: the preview AS OF that moment — its own signed base, built (or rebuilt) first.
        if (req.query.asOf !== undefined) {
          const asOf = Date.parse(req.query.asOf);
          if (!Number.isFinite(asOf) || Math.abs(asOf - Date.now()) > AS_OF_RANGE_MS) {
            return reply.code(400).send({ error: 'asOf must be a date and time (ISO 8601) within ten years of now' });
          }
          // Whole seconds: the same moment asked twice shares one build.
          const moment = Math.floor(asOf / 1000) * 1000;
          let pageFailures: ReadonlyArray<{ page: string; message: string }> = [];
          let failed: string | undefined;
          try {
            pageFailures = (await asOfPreviews.ensure(project, moment)).pageFailures;
          } catch (err) {
            if (err instanceof AsOfTooManyMomentsError) {
              return reply.code(429).header('retry-after', String(err.retryAfterSec)).send({ error: err.message });
            }
            failed = err instanceof Error ? err.message : String(err);
          }
          return reply.send({
            base: `/preview-site/${project.id}/${signPreviewAsOf(project.id, moment, currentCookieSecret)}/`,
            asOf: new Date(moment).toISOString(),
            pageFailures,
            ...(failed ? { failed } : {}),
          });
        }
        // Bring the draft up to date before answering, so `pageFailures` describes the CURRENT
        // content rather than whichever build happened to run last. The shell asks for this on every
        // reload, which is exactly when an author wants to know a page stopped rendering.
        await ensurePreviewBuild(ctx, project).catch(() => {}); // a build failure is reported below / logged
        return reply.send({
          base: `/preview-site/${project.id}/${signPreview(project.id, currentCookieSecret)}/`,
          // Pages that could not be rendered. Each still SERVES — an error document naming the
          // problem — so the preview as a whole is never stale; this is how the rest of the editor
          // gets to say so too.
          pageFailures: previewPageFailures.get(project.id) ?? [],
        });
      },
    );

    // ── Revocable SHARE links for the DRAFT preview ──────────────────────────────────────────────────
    // The DEFAULT preview URL (above) is member-minted + time-bucketed → it EXPIRES, so the default
    // preview is effectively logged-in-only. To hand a live draft to an UNAUTHENTICATED client, an
    // owner/member creates a STABLE share link here; DELETING it REVOKES the link. The token is
    // HMAC-derived (preview-token.ts) so nothing sensitive is stored — the row is just the revocation
    // handle + label. Share links are per-project and never expose any other project. The returned `url`
    // is app-origin-relative; the editor makes it absolute (the preview is served from the app origin,
    // sandboxed to an opaque origin, so a shared link can never touch the cookie-bearing session).
    app.get<{ Params: { projectId: string } }>('/projects/:projectId/preview-shares', { config: rl(120) }, async (req) => {
      const { ctx, project } = await resolveProject(req, 'content:read');
      // An unexpected store error propagates to the app's global handler (clean 500), rather than being
      // swallowed here into a misleading "no share links" — the same reason the count read below isn't
      // swallowed (that would fail the max-25 limit OPEN).
      const rows = (await contentRepo.list(ctx, 'preview_share')) as Array<{ id: string; label: string; createdAt: number; expiresAt?: number }>;
      return {
        // The instance default, so the editor can preselect it. Exposed HERE rather than read from
        // /admin/settings because this panel belongs to a project OWNER, who is not necessarily an
        // instance admin and cannot read that route at all.
        defaultExpiryDays: await instanceSettingsRepo.getShareExpiryDays(),
        items: rows
          .slice()
          .sort((a, b) => b.createdAt - a.createdAt)
          .map((r) => ({
            id: r.id,
            label: r.label,
            createdAt: r.createdAt,
            ...(r.expiresAt !== undefined ? { expiresAt: r.expiresAt } : {}),
            // Computed server-side: the client must not decide what "expired" means, since the serving
            // route is the thing that actually refuses it.
            expired: r.expiresAt !== undefined && r.expiresAt <= Date.now(),
            url: `/preview-site/${project.slug}/${signShare(project.id, r.id, currentCookieSecret)}/`,
          })),
      };
    });
    app.post<{ Params: { projectId: string }; Body: { label?: string; expiryDays?: number; expiresAt?: number } }>(
      '/projects/:projectId/preview-shares',
      { config: rl(30) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:write');
        let existing = (await contentRepo.list(ctx, 'preview_share')) as Array<{ id: string; expiresAt?: number }>;

        // ★★ RECLAIM long-dead rows before counting anything.
        //
        // Two individually-sensible rules combine into unbounded growth: an expired row is KEPT (so the
        // editor can say WHICH link lapsed, rather than a client's dead URL being unexplainable), and the
        // 25-link cap counts only links that still WORK (so dead ones cannot block a new one). Together
        // they let a project create 25, wait, create 25 more, for ever — and nothing else sweeps this
        // kind. So the grace window ends here: an expired row is dropped once it is well past any
        // conversation about it, and the cost is paid by whoever is adding a link rather than by a
        // background job that has to be remembered.
        const expiredBefore = Date.now() - SHARE_EXPIRY_GRACE_MS;
        const stale = existing.filter((e) => e.expiresAt !== undefined && e.expiresAt <= expiredBefore);
        if (stale.length > 0) {
          for (const row of stale) await contentRepo.remove(ctx, 'preview_share', row.id).catch(() => {});
          const staleIds = new Set(stale.map((r) => r.id));
          existing = existing.filter((e) => !staleIds.has(e.id));
          req.log.info({ projectId: project.id, reclaimed: stale.length }, 'pruned long-expired share links');
        }

        // ★ The cap counts only links that still WORK. An expired row inside the grace window is kept so
        // the editor can show which one lapsed, and counting those toward the limit would let dead links
        // block a new one.
        const live = existing.filter((e) => e.expiresAt === undefined || e.expiresAt > Date.now());
        if (live.length >= 25) return reply.code(400).send({ error: 'too many share links (max 25) — revoke some first' });
        // Backstop: even INSIDE the grace window a project cannot grow without limit. Hitting this means
        // dozens of links lapsed in the last month, which is worth stopping to look at rather than
        // absorbing silently.
        if (existing.length >= MAX_SHARE_ROWS) {
          return reply
            .code(400)
            .send({ error: `too many share links including recently expired ones (max ${MAX_SHARE_ROWS}) — revoke some first` });
        }
        const parsed = PreviewShareCreateBody.parse(req.body ?? {});
        // Expiry precedence: an explicit date, else a day count, else the instance default. `0` days is
        // the deliberate "never expires" choice and is NOT treated as "unset".
        const days = parsed.expiryDays ?? (await instanceSettingsRepo.getShareExpiryDays());
        const expiresAt = parsed.expiresAt ?? (days > 0 ? Date.now() + days * 86_400_000 : undefined);
        const id = newId();
        const row = {
          id,
          label: (parsed.label ?? '').slice(0, 120),
          createdAt: Date.now(),
          createdBy: ctx.userId,
          ...(expiresAt !== undefined ? { expiresAt } : {}),
        };
        await contentRepo.put(ctx, 'preview_share', id, row);
        return reply.send({
          id,
          label: row.label,
          createdAt: row.createdAt,
          ...(expiresAt !== undefined ? { expiresAt } : {}),
          url: `/preview-site/${project.slug}/${signShare(project.id, id, currentCookieSecret)}/`,
        });
      },
    );
    app.delete<{ Params: { projectId: string; shareId: string } }>('/projects/:projectId/preview-shares/:shareId', { config: rl(30) }, async (req, reply) => {
      const { ctx } = await resolveProject(req, 'content:write');
      await contentRepo.remove(ctx, 'preview_share', req.params.shareId).catch(() => {});
      return reply.send({ ok: true });
    });

    // compare-to-source: screenshot the page's BUILD (its loopback preview) AND its imported SOURCE at the
    // same viewports, so an agent gets both side-by-side and self-corrects against the real site. The SOURCE
    // prefers the reference cached at IMPORT time (stable snapshot, fast); on a miss it renders the live
    // original via the SSRF-pinned browser and backfills the cache. `?refresh=1` forces a fresh snapshot.
    // Owner/member (content:read); the page must carry an import source (`data.swImport.sourceUrl`).
    app.get<{ Params: { projectId: string; pageId: string } }>(
      '/projects/:projectId/compare/:pageId',
      { config: rl(10) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        // One list serves both needs: the target page AND the full page map to walk its parent chain.
        // The build URL needs the page's FULL nested route (`services/building-engineering`), not its own
        // leaf `path` segment — otherwise a child page's preview URL 404s and compare returns a blank BUILD.
        const allPages = (await contentRepo.list(ctx, 'page').catch(() => [])) as Page[];
        const byId = pagesById(allPages);
        const targetPage = byId.get(req.params.pageId) ?? null;
        const page = targetPage as ComparePageInput | null;
        // `pathToSlug('/')` → undefined for the HOME page (it has no slug) — that IS the correct signal:
        // compareTargets falls back to '' → the root preview URL. undefined here means home, not an error.
        const fullRoute = targetPage ? pathToSlug(pagePath(targetPage, byId)) : undefined;
        const port = req.socket.localPort ?? (Number(process.env.PORT) || 80);
        const target = compareTargets({
          page,
          route: fullRoute,
          projectId: project.id,
          sig: signPreview(project.id, currentCookieSecret),
          originHostPort: `127.0.0.1:${port}`,
          viewports: (req.query as { viewports?: string } | undefined)?.viewports,
        });
        if ('error' in target) {
          if (target.error === 'not-found') throw new NotFoundError('page not found');
          return reply.code(400).send({ error: 'this page has no imported source URL to compare against' });
        }
        const refreshQ = ((req.query as { refresh?: string } | undefined)?.refresh ?? '').toLowerCase();
        const wantRefresh = refreshQ === '1' || refreshQ === 'true';
        const wantNames = (target.viewports ?? DEFAULT_SCREENSHOT_VIEWPORTS) as ViewportName[];
        const abort = abortOnClose(reply);

        // The BUILD always renders live (it's the agent's current work). Kick it off concurrently.
        const buildP = captureUrlShots(target.buildUrl, { mode: 'loopback', viewports: target.viewports, signal: abort.signal }).catch(() => ({}) as Partial<Record<ViewportName, Shot>>);

        // The SOURCE prefers the reference cached at import time (stable + fast); falls back to a live
        // render. A live render that (re)builds the canonical reference captures the DEFAULT viewport set
        // and stores it — so the cache is never clobbered with a partial set.
        let source: Partial<Record<ViewportName, Shot>>;
        let sourceFrom: 'cache' | 'live' = 'cache';
        let capturedAt: number | undefined;
        const cached = wantRefresh ? null : await (sourceRefStore?.get(project.slug, req.params.pageId) ?? Promise.resolve(null));
        if (cached && wantNames.every((n) => cached.shots[n])) {
          source = Object.fromEntries(wantNames.map((n) => [n, cached.shots[n]!]));
          capturedAt = cached.capturedAt;
        } else {
          sourceFrom = 'live';
          capturedAt = Date.now();
          if (sourceRefStore && (wantRefresh || !cached)) {
            const full = await captureUrlShots(target.sourceUrl, { mode: 'pinned', viewports: [...DEFAULT_SCREENSHOT_VIEWPORTS], signal: abort.signal }).catch(() => ({}) as Partial<Record<ViewportName, Shot>>);
            if (Object.keys(full).length > 0) await sourceRefStore.put(project.slug, req.params.pageId, { sourceUrl: target.sourceUrl, capturedAt, shots: full }).catch(() => {});
            source = Object.fromEntries(wantNames.filter((n) => full[n]).map((n) => [n, full[n]!]));
          } else {
            // No store, or a partial miss against an existing cache — render the requested set, don't cache.
            source = await captureUrlShots(target.sourceUrl, { mode: 'pinned', viewports: target.viewports, signal: abort.signal }).catch(() => ({}));
          }
        }
        const build = await buildP;
        return reply.send({ sourceUrl: target.sourceUrl, route: target.route, sourceFrom, capturedAt, build, source });
      },
    );

    // fidelity_check: the OBJECTIVE clone-fidelity gate. Render the page's BUILD (loopback) and its imported
    // SOURCE (SSRF-pinned) at Full HD, extract computed styles per element + whole-bar chrome facts, and diff
    // them — returning measured PASS/FAIL numbers (body font/gradient/coverage; chrome pos/size/style/meta:
    // skew, weight, letter-spacing, radius, shadow, fixed-position, ripple, modals) instead of only images.
    // This is what lets ANY agent terminate the nativize loop on a number, not an eyeballed screenshot.
    // Owner/member (content:read); the page must carry an import source. Source is always rendered LIVE here
    // (element extraction needs a real render, unlike the screenshot cache).
    app.get<{ Params: { projectId: string; pageId: string } }>(
      '/projects/:projectId/fidelity/:pageId',
      { config: rl(6) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        const allPages = (await contentRepo.list(ctx, 'page').catch(() => [])) as Page[];
        const byId = pagesById(allPages);
        const targetPage = byId.get(req.params.pageId) ?? null;
        const fullRoute = targetPage ? pathToSlug(pagePath(targetPage, byId)) : undefined;
        const port = req.socket.localPort ?? (Number(process.env.PORT) || 80);
        const target = compareTargets({
          page: targetPage as ComparePageInput | null,
          route: fullRoute,
          projectId: project.id,
          sig: signPreview(project.id, currentCookieSecret),
          originHostPort: `127.0.0.1:${port}`,
        });
        if ('error' in target) {
          if (target.error === 'not-found') throw new NotFoundError('page not found');
          return reply.code(400).send({ error: 'this page has no imported source URL to compare against' });
        }
        const abort = abortOnClose(reply);
        // Render both sides concurrently (build = the agent's current work, source = the real site) and diff.
        const [build, source] = await Promise.all([
          captureUrlElements(target.buildUrl, { mode: 'loopback', signal: abort.signal }),
          captureUrlElements(target.sourceUrl, { mode: 'pinned', signal: abort.signal }),
        ]);
        // Say WHICH side could not be looked at, rather than presenting a failed capture as a 0% score —
        // an agent cannot act on "coverage: 0" when the truth is "the render did not come back".
        const capture = { build: captureIssue(build), source: captureIssue(source) };
        const captured = capture.build || capture.source ? { capture } : {};
        return reply.send({ sourceUrl: target.sourceUrl, route: target.route, ...captured, ...scoreFidelity(source, build) });
      },
    );

    // clone_audit: the COMPREHENSIVE acceptance gate — fidelity_check measures computed styles, but a clone can
    // pass that while its datasets are duplicated, its modals dropped, its slider dead, its fonts not actually
    // loaded, or its mobile menu missing. This runs all three legs — STRUCTURE (repo: datasets/folders/editable),
    // BEHAVIOUR (a live build render: sliders enhance / modals present / fonts load / mobile menu reachable), and
    // VISUAL (fidelity_check folded in) — and returns one PASS/FAIL the clone loop terminates on. content:read.
    app.get<{ Params: { projectId: string; pageId: string } }>(
      '/projects/:projectId/clone-audit/:pageId',
      { config: rl(3) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        // A failed list should 500, not silently pass the STRUCTURE checks against empty data (fail loud).
        const allPages = (await contentRepo.list(ctx, 'page')) as Page[];
        const byId = pagesById(allPages);
        const targetPage = byId.get(req.params.pageId) ?? null;
        if (!targetPage) throw new NotFoundError('page not found');
        const fullRoute = pathToSlug(pagePath(targetPage, byId));
        const port = req.socket.localPort ?? (Number(process.env.PORT) || 80);
        const target = compareTargets({
          page: targetPage as ComparePageInput,
          route: fullRoute,
          projectId: project.id,
          sig: signPreview(project.id, currentCookieSecret),
          originHostPort: `127.0.0.1:${port}`,
        });
        if ('error' in target) {
          // targetPage is non-null (thrown above), so the only reachable error is a missing import source.
          return reply.code(400).send({ error: 'this page has no imported source URL to compare against' });
        }
        const abort = abortOnClose(reply);
        // VISUAL leg first: render BUILD + SOURCE and diff (also tells us whether the ORIGINAL has modals).
        const [build, source] = await Promise.all([
          captureUrlElements(target.buildUrl, { mode: 'loopback', signal: abort.signal }),
          captureUrlElements(target.sourceUrl, { mode: 'pinned', signal: abort.signal }),
        ]);
        const fidelity = scoreFidelity(source, build);
        // BEHAVIOUR leg: probe the live BUILD (desktop + phone). Require modals only if the ORIGINAL has triggers.
        // Count DISTINCT header paths (nav membership is locale-independent) so a multilingual project doesn't
        // inflate navExpected past what a single-locale render can show.
        const navExpected = new Set(allPages.filter((p) => (p.nav?.slots ?? []).includes('header') && (p.path ?? '') !== '').map((p) => p.path)).size;
        const behaviour = await captureBehaviour(target.buildUrl, {
          mode: 'loopback',
          signal: abort.signal,
          navExpected,
          hasModalTrigger: (source.meta.modalTriggers ?? 0) > 0,
          // Probe the ORIGINAL for clipping too, so the clip check reports only what the SOURCE does not
          // already do. Without this the check cannot tell a broken layout from a deliberate bleed, which
          // is why it had to be demoted to advisory; with it, it gates again.
          sourceUrl: target.sourceUrl,
        });
        // STRUCTURE leg: pure over repo data.
        const [datasets, media] = await Promise.all([contentRepo.list(ctx, 'dataset'), contentRepo.list(ctx, 'media')]);
        // The editability check must see the page's EFFECTIVE source, not its raw stored one: a
        // template-driven page has an empty `source` and a snippet-composing page keeps its directives in
        // the partial, so counting `targetPage.source` failed every structure the import guide mandates.
        // Resolve the template ref the same way preview/publish do, and hand over the snippet bodies so
        // `{{> partial}}` directives are counted too.
        let auditDefaultLocale = 'en';
        let auditCriticalCss: string | null = null;
        try {
          const auditSettings = (await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID)) as Settings;
          auditDefaultLocale = auditSettings.settings?.defaultLocale ?? 'en';
          auditCriticalCss = auditSettings.website?.criticalCss ?? null;
        } catch (err) {
          if (!(err instanceof NotFoundError)) throw err;
        }
        const auditCodeRef = resolveCodeRef(targetPage, allPages, auditDefaultLocale);
        let effectiveSource = auditCodeRef.source ?? '';
        if (auditCodeRef.template) {
          const projectTemplates = isGlobalTemplate(auditCodeRef.template) ? [] : ((await contentRepo.list(ctx, 'template')) as Template[]);
          const globals = isGlobalTemplate(auditCodeRef.template) ? globalTemplateMap(await listGlobalTemplates(contentRepo)) : undefined;
          // An unknown template ref is the page author's problem, not the audit's — fall back to the raw
          // source so the audit still reports the other legs instead of 500ing.
          try {
            effectiveSource = resolveTemplateSource(auditCodeRef.template, new Map(projectTemplates.map((t) => [t.id, t])), globals);
          } catch {
            effectiveSource = targetPage.source ?? '';
          }
        }
        const auditSnippets = {
          ...(await globalSnippetPartials(contentRepo)),
          ...Object.fromEntries(((await contentRepo.list(ctx, 'snippet')) as Snippet[]).map((s) => [s.name, s.source])),
          ...WIDGET_PARTIALS,
        };
        const audit = assembleAudit([
          structuralChecks({ datasets: datasets as Array<{ id?: string; name?: string; slug?: string }>, media: media as Array<{ folder?: string; url?: string }>, pageSource: effectiveSource || null, snippets: auditSnippets, criticalCss: auditCriticalCss }),
          behaviouralChecks(behaviour),
          visualChecks(fidelity),
        ]);
        return reply.send({ sourceUrl: target.sourceUrl, route: target.route, ...audit, fidelity });
      },
    );

    // measure_header: the fixed header's real at-rest height at every Tailwind breakpoint against the
    // `--sw-header-h` token, plus the exact CSS that makes them agree — for ANY page; clone_audit's header
    // checks need an import source. Measures the DRAFT SITE (a draft page is not on it; the header is the
    // same on every page). content:read. See render/header-measure.ts.
    app.get<{ Params: { projectId: string; pageId: string } }>(
      '/projects/:projectId/header-measure/:pageId',
      { config: rl(3) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        const allPages = (await contentRepo.list(ctx, 'page')) as Page[];
        const byId = pagesById(allPages);
        const page = byId.get(req.params.pageId);
        if (!page) throw new NotFoundError('page not found');
        if (isLinkPage(page)) {
          return reply.code(400).send({ error: 'a menu placeholder has no page of its own — pass a real page id (the header is the same on every page)' });
        }
        if (publishedPages([page]).length === 0) {
          return reply.code(409).send({ error: `page "${page.id}" is a draft, and drafts are not on the draft site — measure any published page instead (the header is the same on every page)` });
        }
        // `pathToSlug` is undefined for the site root (the home page) — that is the empty route, not a segment.
        const route = (pathToSlug(pagePath(page, byId)) ?? '').replace(/^\/+/, '');
        const port = req.socket.localPort ?? (Number(process.env.PORT) || 80);
        const url = `http://127.0.0.1:${port}/preview-site/${project.id}/${signPreview(project.id, currentCookieSecret)}/${route}${route && !route.endsWith('/') ? '/' : ''}`;
        let samples: HeaderSample[];
        try {
          samples = await measureHeaderAt(url, HEADER_MEASURE_WIDTHS, abortOnClose(reply).signal);
        } catch (err) {
          if (err instanceof HeaderPageNotRendered) {
            return reply.code(409).send({
              error: `page "${page.id}" did not render on the draft site (is a parent page a draft?) — measure a page that is live there, e.g. "home"`,
            });
          }
          // The caller is gone; nothing is listening for a body.
          if (err instanceof HeaderMeasureAborted) return reply.code(499).send();
          // Logged in full; the reply never echoes it — a navigation error names the loopback origin.
          app.log.error({ err, project: project.id }, 'header measurement failed');
          return reply.code(503).send({ error: 'the header could not be measured right now (the renderer is busy or unavailable) — retry shortly' });
        }
        return reply.send({ page: page.id, route: pagePath(page, byId), widths: samples.map((s) => s.width), ...headerReport(samples) });
      },
    );

    // visual_audit: the VISION acceptance gate — DETERMINISTIC. Renders the CLONE (loopback build) + the
    // LIVE original (SSRF-pinned, fresh — not the degraded import cache) full-page at desktop + mobile and
    // returns the side-by-sides + a structured defect RUBRIC. The DRIVING agent (a CLI/MCP model with its
    // own vision) judges the pixels — the platform does NOT call an AI here, so a cheap-token CLI clone never
    // triggers a second, platform-billed vision call (the CLI and on-platform lanes stay separate). It still
    // beats the computed-style scorers: real side-by-side vs the LIVE original, full-page (not clipped), real
    // rendered fonts/images (getComputedStyle lies). content:read.
    app.get<{ Params: { projectId: string; pageId: string } }>(
      '/projects/:projectId/visual-audit/:pageId',
      { config: rl(3) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        const allPages = (await contentRepo.list(ctx, 'page')) as Page[];
        const byId = pagesById(allPages);
        const targetPage = byId.get(req.params.pageId) ?? null;
        if (!targetPage) throw new NotFoundError('page not found');
        const fullRoute = pathToSlug(pagePath(targetPage, byId));
        const port = req.socket.localPort ?? (Number(process.env.PORT) || 80);
        const target = compareTargets({
          page: targetPage as ComparePageInput,
          route: fullRoute,
          projectId: project.id,
          sig: signPreview(project.id, currentCookieSecret),
          originHostPort: `127.0.0.1:${port}`,
        });
        if ('error' in target) return reply.code(400).send({ error: 'this page has no imported source URL to compare against' });
        const abort = abortOnClose(reply);
        const vps = [...DEFAULT_SCREENSHOT_VIEWPORTS] as ViewportName[];
        // CLONE via the loopback build, ORIGINAL fresh via the SSRF-pinned path — full-page, desktop + mobile.
        const [build, liveSource] = await Promise.all([
          captureUrlShots(target.buildUrl, { mode: 'loopback', viewports: vps, signal: abort.signal }).catch(() => ({}) as Partial<Record<ViewportName, Shot>>),
          captureUrlShots(target.sourceUrl, { mode: 'pinned', viewports: vps, signal: abort.signal }).catch(() => ({}) as Partial<Record<ViewportName, Shot>>),
        ]);
        // A live re-fetch of the original can come back BLOCKED (empty) or BLANK — an embed-guarded/expired
        // source, or a near-uniform white capture. In that case fall back to the ground-truth screenshots
        // cached at import time so the agent still has a real original to judge against (goal: an offline
        // visual gate). A GOOD live capture refreshes that cache. A blank JPEG compresses tiny regardless of
        // page height, so a small byte size is a reliable near-uniform signal.
        let source = liveSource;
        let sourceFrom: 'live' | 'cache' = 'live';
        /* v8 ignore start */ // browser-capture cache fallback — exercised by the deploy-time e2e check.
        const isBlankShot = (s: Shot | undefined): boolean => !s || Buffer.from(s.base64, 'base64').length < 8000;
        if (sourceRefStore) {
          const liveOk = vps.some((n) => !isBlankShot(liveSource[n]));
          if (liveOk) {
            await sourceRefStore.put(project.slug, req.params.pageId, { sourceUrl: target.sourceUrl, capturedAt: Date.now(), shots: liveSource }).catch(() => {});
          } else {
            const cached = await sourceRefStore.get(project.slug, req.params.pageId).catch(() => null);
            if (cached && vps.some((n) => cached.shots[n])) {
              source = Object.fromEntries(vps.filter((n) => cached.shots[n]).map((n) => [n, cached.shots[n]!]));
              sourceFrom = 'cache';
            }
          }
        }
        /* v8 ignore stop */
        return reply.send({
          sourceUrl: target.sourceUrl,
          route: target.route,
          rubric: VISUAL_AUDIT_RUBRIC,
          categories: VISUAL_DEFECT_CATEGORIES,
          severities: VISUAL_DEFECT_SEVERITIES,
          sourceFrom,
          build,
          source,
        });
      },
    );

    // PAGE-SPEED + SEO audit (Lighthouse). Builds a DEPLOY-EQUIVALENT static output (minified exactly like
    // the project's real publish) into a temp dir and serves it on an ephemeral loopback origin with
    // deploy-equivalent cache headers, then runs Lighthouse against the target page. We deliberately do NOT
    // audit the always-on draft build (`/preview-site/…`): that serves `cache-control: no-store`, a `sandbox`
    // CSP, and injects the preview-runtime bridge JS — all of which would make the performance number
    // non-representative of what a visitor actually gets. Returns category scores (performance / accessibility
    // / best-practices / seo), core lab metrics, and a ranked list of actionable findings. Lab-only (no CrUX
    // field data): perf is directional; SEO / a11y / best-practices are deterministic. `?formFactor=` picks
    // ONE emulated device; omitted, BOTH run (keyed by device) — the editor's panel relies on that, while
    // the MCP tool asks for mobile unless told otherwise. content:read.
    app.get<{ Params: { projectId: string; pageId: string }; Querystring: { formFactor?: string } }>(
      '/projects/:projectId/pagespeed-audit/:pageId',
      { config: rl(3) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        const allPages = (await contentRepo.list(ctx, 'page')) as Page[];
        const byId = pagesById(allPages);
        const targetPage = byId.get(req.params.pageId) ?? null;
        if (!targetPage) throw new NotFoundError('page not found');
        if (isLinkPage(targetPage)) {
          return reply.code(400).send({ error: 'this page has no rendered route to audit' });
        }
        // BOTH form factors by default, in ONE build + serve.
        //
        // The expensive part of an audit is not Lighthouse — it is `buildToDir` + `serveBuiltSite`,
        // which the route used to do ONCE PER DEVICE because the panel re-ran the whole thing when the
        // author flipped the toggle. Two devices therefore cost two builds, two ephemeral servers and
        // two render slots, on an instance that sheds work at ~870MB of a 1GiB budget. Running both
        // passes against the same served output halves the setup and gives the author both numbers
        // without a second wait. `?formFactor=` still asks for one, for a caller that only wants one.
        const only: FormFactor | undefined =
          req.query.formFactor === 'desktop' ? 'desktop' : req.query.formFactor === 'mobile' ? 'mobile' : undefined;
        const wanted: FormFactor[] = only ? [only] : ['mobile', 'desktop'];
        const route = pathToSlug(pagePath(targetPage, byId)) ?? '';
        const publicPath = route ? `/${route}/` : '/';

        // Build the deploy-equivalent output once, serve it, audit the page, then tear both down. Minify
        // follows the project's local deploy target so the audited bytes match what Publish produces.
        const local = await findLocalTarget(ctx);
        const dir = await mkdtemp(join(tmpdir(), 'sw-pagespeed-'));
        let served: Awaited<ReturnType<typeof serveBuiltSite>> | undefined;
        // The client going away (panel closed, an agent's tool call timed out) ABORTS the work: the
        // queued slot wait, the build, and Lighthouse — whose Chrome is killed. It used to only skip the
        // reply, so an abandoned audit kept building and auditing inside its render slot; two of those
        // held BOTH slots and the caller's retry waited out the queue into a 500.
        const abort = abortOnClose(reply);
        const { signal } = abort;
        try {
          // Bound the ENTIRE cost (build + ephemeral server + Lighthouse) on the shared render semaphore so
          // concurrent audits can't exhaust CPU/disk/ports — not just the Chrome portion. One audit at a
          // time on top of that (lighthouseGate), taken first so a queued audit holds no render slot.
          const result = await lighthouseGate.run(() => withRenderSlot(() => withAuditMemory(signal, async () => {
            // `audit`: the platform's incomplete-form submit dim is left out, so the contrast check judges the
            // submit as the author styled it instead of failing the platform's deliberate cue on every form page.
            await buildToDir(ctx, project, dir, { minify: !!local?.minifyHtml, signal, stats: false, unqueued: true, audit: true });
            served = await serveBuiltSite(dir);
            const pageUrl = `${served.url}${route ? `${route}/` : ''}`;
            // Published asset sizes, read once from the build we just produced. Best-effort: a missing
            // or unreadable _assets dir simply leaves the image report without byte figures.
            const builtAssetBytes = new Map<string, number>();
            try {
              const assetsDir = join(dir, '_assets');
              for (const entry of await readdir(assetsDir, { withFileTypes: true })) {
                if (!entry.isFile()) continue;
                const st = await stat(join(assetsDir, entry.name));
                builtAssetBytes.set(entry.name, st.size);
              }
            } catch {
              /* no _assets (a page with no media) — byte figures are simply absent */
            }
            // Report the LOGICAL page path, never the internal ephemeral loopback URL/port.
            const origin = new URL(served.url).origin;
            // Heading-structure outline (SEO): best-effort — parse the served static HTML. Hoisted OUT
            // of the device loop: the heading structure is a property of the markup, identical on both
            // passes, so fetching it per device would just be a second request for the same answer.
            let outline: HeadingOutline | undefined;
            // Oversized images (the gap Lighthouse cannot cover — a CSS background has no element box,
            // so its image audits never see one). Same single fetch as the outline: both read the same
            // served markup, and both are properties of the BUILD, identical across device passes.
            let imageSizing: ImageSizingReport | undefined;
            try {
              const res = await fetch(pageUrl, { signal });
              if (res.ok) {
                const servedHtml = await res.text();
                outline = analyzeHeadingOutline(extractHeadings(servedHtml));
                // Real transfer sizes come straight from the directory we just built, so the report is
                // ordered by what the visitor actually downloads rather than by a rung label — the only
                // way to tell a 1.2MB photo from a 17KB logo that share the same `xl` suffix.
                imageSizing = analyzeImageSizing(extractImageRefs(servedHtml), (file) => builtAssetBytes.get(file));
              }
            } catch {
              /* best-effort — outline + imageSizing stay undefined */
            }

            // ONE device's audit, under its own deadline.
            const auditDevice = async (formFactor: FormFactor): Promise<unknown> => {
              const audit = await runWithDeadline(pagespeedRunTimeoutMs(), signal, (runSignal) =>
                runPagespeedAudit(pageUrl, { formFactor, signal: runSignal }),
              );
              // Scrub the loopback origin from every run-warning (a redirect warning interpolates the
              // navigated URL), per-resource finding URL and main-thread task before it leaves the server.
              const runWarnings = redactOrigin(audit.runWarnings, origin);
              const findings = rebaseFindingUrls(audit.findings, origin);
              const mainThread = rebaseMainThread(audit.mainThread, origin);
              return {
                ...audit,
                url: publicPath,
                findings,
                ...(mainThread ? { mainThread } : {}),
                ...(runWarnings ? { runWarnings } : {}),
                ...(outline ? { outline } : {}),
                ...(imageSizing && imageSizing.findings.length > 0 ? { imageSizing } : {}),
              };
            };

            const runs: Partial<Record<FormFactor, unknown>> = {};
            const failed: Array<{ formFactor: FormFactor; err: PagespeedRunError }> = [];
            for (const formFactor of wanted) {
              // SEQUENTIAL, not concurrent: two Chrome instances at once is the shape that pushed this
              // container into shedding in the first place. The build is shared; the browsers are not.
              signal.throwIfAborted();
              try {
                runs[formFactor] = await auditDevice(formFactor);
              } catch (err) {
                // One device asked for: its failure IS the answer (unchanged). Both: a device Lighthouse
                // could not audit must not throw away the one it could — "both" used to come back as
                // nothing at all whenever desktop failed, which on a small instance was every time.
                if (only || signal.aborted || !(err instanceof PagespeedRunError)) throw err;
                failed.push({ formFactor, err });
              }
            }
            // One device asked for ⇒ that result verbatim (unchanged shape for existing callers).
            if (only) return runs[only];
            // Neither device could be audited: answer as a single-device failure would.
            if (Object.keys(runs).length === 0) throw failed[0]!.err;
            // Otherwise the pair, keyed by device — plus WHY a missing device is missing.
            return failed.length ? { ...runs, errors: Object.fromEntries(failed.map((f) => [f.formFactor, deviceAuditFailure(f.err)])) } : runs;
          }), { signal }), { signal });
          if (signal.aborted) return reply; // client disconnected mid-run — the response is moot
          return reply.send(result);
        } catch (err) {
          // The client is gone: whatever was thrown — the abort itself, or Lighthouse failing because its
          // Chrome was killed — answers nobody.
          if (signal.aborted) return reply;
          // Author-correctable build failures (bad route graph / bad json_data URL) surface as 409, like publish.
          if (err instanceof PublishError || err instanceof JsonDataError) {
            return reply.code(409).send({ error: err.message });
          }
          // No launchable headless browser (e.g. a browserless environment) → 503, not an opaque 500. Log the
          // underlying detail server-side but don't leak internal paths in the client-facing message.
          if (err instanceof PagespeedUnavailableError) {
            req.log.warn({ err }, 'pagespeed audit: no headless browser available');
            return reply.code(503).send({ error: 'page-speed audit is unavailable: no headless browser could be launched' });
          }
          // Lighthouse could not audit the page (NO_FCP, PAGE_HUNG, a browser crash…) → 502 with a code and a
          // sentence, so the author learns WHAT failed. The message is already safe to send: only a
          // Lighthouse verdict's own sentence is passed on, scrubbed of the loopback origin, ports and paths
          // before it was capped; anything else is a fixed sentence. The original goes to the log.
          if (err instanceof PagespeedRunError) {
            req.log.warn({ code: err.code, err: err.cause ?? err }, 'pagespeed audit: Lighthouse could not audit the page');
            return reply.code(502).send({ code: err.code, retryable: err.retryable, error: `Lighthouse could not audit this page: ${err.message}` });
          }
          // The memory ledger refused the run. Said in the audit's own words (what it costs, what to do),
          // not the generic capacity sentence — an agent told only "out of capacity" retries the same
          // both-devices call into the same refusal.
          if (isMemoryRefusal(err)) {
            const transient = err.retryable !== false;
            if (err.retryAfterSeconds) reply.header('retry-after', String(Math.ceil(err.retryAfterSeconds)));
            return reply.code(503).send({ code: 'capacity', transient, reason: 'memory', error: pagespeedMemoryMessage(transient) });
          }
          // A busy render queue (RenderQueueBusyError) carries its own 503 + retry-after, which the global
          // handler sends; anything else is a genuine fault.
          throw err;
        } finally {
          await served?.close();
          await rm(dir, { recursive: true, force: true });
        }
      },
    );

    // compare_regions: HIGH-RESOLUTION region crops (default header + footer) of the BUILD (loopback) and the
    // imported SOURCE (SSRF-pinned), at 2× device scale as LOSSLESS WebP — so an agent can SEE fine chrome
    // detail (gradient stops, skew edges, thin shadows) that the 1× JPEG full-page compare_to_source smears.
    // Optional `?regions=header,footer` limits which default regions to capture. Owner/member (content:read).
    app.get<{ Params: { projectId: string; pageId: string }; Querystring: { regions?: string } }>(
      '/projects/:projectId/compare-regions/:pageId',
      { config: rl(6) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        const allPages = (await contentRepo.list(ctx, 'page').catch(() => [])) as Page[];
        const byId = pagesById(allPages);
        const targetPage = byId.get(req.params.pageId) ?? null;
        const fullRoute = targetPage ? pathToSlug(pagePath(targetPage, byId)) : undefined;
        const port = req.socket.localPort ?? (Number(process.env.PORT) || 80);
        const target = compareTargets({
          page: targetPage as ComparePageInput | null,
          route: fullRoute,
          projectId: project.id,
          sig: signPreview(project.id, currentCookieSecret),
          originHostPort: `127.0.0.1:${port}`,
        });
        if ('error' in target) {
          if (target.error === 'not-found') throw new NotFoundError('page not found');
          return reply.code(400).send({ error: 'this page has no imported source URL to compare against' });
        }
        // Which default regions to capture (unknown names dropped; empty/absent → all defaults).
        const wanted = (req.query.regions ?? '').split(',').map((s) => s.trim()).filter((s) => Object.hasOwn(DEFAULT_COMPARE_REGIONS, s));
        const regions = wanted.length ? Object.fromEntries(wanted.map((n) => [n, DEFAULT_COMPARE_REGIONS[n]!])) : DEFAULT_COMPARE_REGIONS;
        const abort = abortOnClose(reply);
        const [build, source] = await Promise.all([
          captureUrlRegions(target.buildUrl, { mode: 'loopback', regions, signal: abort.signal }),
          captureUrlRegions(target.sourceUrl, { mode: 'pinned', regions, signal: abort.signal }),
        ]);
        // Shape as { region: { build, source } } so the tool can lay each region out build-then-source.
        const out: Record<string, { build?: RegionShot; source?: RegionShot }> = {};
        for (const name of Object.keys(regions)) out[name] = { build: build[name], source: source[name] };
        return reply.send({ sourceUrl: target.sourceUrl, route: target.route, regions: out });
      },
    );

    // inspect_source: MEASURE a rendered page — settled markup + real computed styles + real rects for the
    // selectors asked about. The read-only counterpart to the image/score tools above: those all return a
    // picture or a number ABOUT A COMPARISON and each needs a built clone, so none of them can answer "what
    // IS the original's nav-link padding" — which the import guide keeps telling the agent to go and measure.
    // Also the only view of chrome a site builds in JAVASCRIPT: the importer stores the pre-JS body, so such
    // a site's stored source contains no header/footer markup at all. Owner/member (content:read).
    app.post<{
      Params: { projectId: string; pageId: string };
      Body: { selectors?: unknown; styles?: unknown; html?: unknown; viewport?: unknown; side?: unknown };
    }>(
      '/projects/:projectId/inspect-source/:pageId',
      { config: rl(10) },
      async (req, reply) => {
        const { ctx, project } = await resolveProject(req, 'content:read');
        const asStrings = (v: unknown): string[] =>
          Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.trim() !== '').map((s) => s.trim()) : [];
        const selectors = asStrings(req.body?.selectors).slice(0, INSPECT_LIMITS.maxSelectors);
        if (selectors.length === 0) {
          return reply.code(400).send({ error: 'selectors is required — a non-empty array of CSS selectors to measure' });
        }
        const side = req.body?.side === 'build' ? 'build' : 'source';
        const vpRaw = req.body?.viewport;
        // Either one of the five names, or an exact pixel width. The names leave a gap between 768 and
        // 1440 — where responsive frameworks actually switch — so a width is the only way to measure
        // "what applies at 992?" rather than infer it from the stylesheet text.
        const viewport =
          typeof vpRaw === 'string' && isScreenshotViewportName(vpRaw)
            ? vpRaw
            : typeof vpRaw === 'number' && Number.isFinite(vpRaw) && vpRaw > 0
              ? vpRaw
              : undefined;
        // A failed list must 500, not silently measure against an empty page set (same rule as clone_audit).
        const allPages = (await contentRepo.list(ctx, 'page')) as Page[];
        const byId = pagesById(allPages);
        const targetPage = byId.get(req.params.pageId) ?? null;
        const fullRoute = targetPage ? pathToSlug(pagePath(targetPage, byId)) : undefined;
        const port = req.socket.localPort ?? (Number(process.env.PORT) || 80);
        const target = compareTargets({
          page: targetPage as ComparePageInput | null,
          route: fullRoute,
          projectId: project.id,
          sig: signPreview(project.id, currentCookieSecret),
          originHostPort: `127.0.0.1:${port}`,
        });
        if ('error' in target) {
          if (target.error === 'not-found') throw new NotFoundError('page not found');
          return reply.code(400).send({ error: 'this page has no imported source URL to inspect' });
        }
        const abort = abortOnClose(reply);
        // Unlike the capture tools this does NOT swallow render failures: an empty result would read as
        // "the original has no such element", which is precisely the wrong thing to tell a measuring agent.
        const measured = await captureUrlInspect(side === 'build' ? target.buildUrl : target.sourceUrl, {
          mode: side === 'build' ? 'loopback' : 'pinned',
          selectors,
          // Capped server-side too, not just in the MCP tool schema — this route is reachable directly.
          styles: asStrings(req.body?.styles).slice(0, INSPECT_LIMITS.maxStyles),
          html: req.body?.html === true,
          ...(viewport ? { viewport } : {}),
          signal: abort.signal,
        });
        // `data-sw-*` markers are STRIPPED at publish (see resolveDirectives in build.ts), so selecting
        // on them against the BUILD matches nothing — and a bare `count: 0` reads as "my content is
        // missing". One agent logged a MAJOR defect and rewrote correct markup because of exactly this.
        // Say what actually happened instead of letting a false negative stand.
        const strippedSelectors = selectors.filter((s) => /\[\s*data-sw-/.test(s));
        const zeroMatch = new Set(
          ((measured as { results?: Array<{ selector: string; count: number }> }).results ?? [])
            .filter((r) => r.count === 0)
            .map((r) => r.selector),
        );
        const misleading = strippedSelectors.filter((s) => zeroMatch.has(s));
        const notes =
          misleading.length && side === 'build'
            ? [
                `${misleading.length} selector(s) matched nothing because data-sw-* attributes are REMOVED ` +
                  `from published output — they exist only in the authored source. This is not a missing ` +
                  `element: select it structurally instead (e.g. by tag/class/id). Affected: ${misleading.join(', ')}`,
              ]
            : undefined;
        return reply.send({
          side,
          url: side === 'build' ? target.buildUrl : target.sourceUrl,
          sourceUrl: target.sourceUrl,
          route: target.route,
          ...measured,
          ...(notes ? { notes } : {}),
        });
      },
    );

    // Serve the draft build at a SIGNED path. The `<sig>` segment IS the auth (verified here), so NO
    // membership/cookie is required — which is exactly what lets the sandboxed, opaque-origin preview
    // NAVIGATE: a SameSite=Strict cookie is dropped on in-frame navigation, but the signature lives in
    // the path and every relative link carries it. HTML pages are sandboxed (author JS can't reach the
    // editor session); assets get cross-origin headers (the opaque-origin frame fetches them with no
    // credentials) — both kinds sit behind the same signature.
    //
    // Own ISOLATED, generous per-client rate-limit bucket (not the shared global cap): a page view fans out
    // into many asset sub-requests, and on the shared bucket that fan-out exhausts it and 429s the HTML
    // document itself (a blank preview until reload). The only expensive work (a rebuild) stays bounded
    // independently by the version cache + coalescing + failure cooldown.
    app.get<{ Params: { projectId: string; sig: string; '*': string } }>(
      '/preview-site/:projectId/:sig/*',
      { config: rl(PREVIEW_SITE_RL_MAX) },
      async (req, reply) => {
        /**
         * The branded "this link does not work" page, 404.
         *
         * ★ ONE page for EVERY rejection — expired, revoked, forged MAC, unknown id, deleted project —
         * and the wording says "Expired Or Invalid" precisely because it must not distinguish them. A
         * page that said "expired" would confirm to anyone probing ids that a project exists there, and
         * a 404 with no body left a client staring at the browser's own error wondering if they had
         * mistyped. The owner learns which link lapsed from the editor, where they are entitled to know.
         */
        const expiredNotice = async () => {
          const chrome = await instanceSettingsRepo.getChrome().catch(() => DEFAULT_CONSENT_CHROME);
          return reply
            .code(404)
            .type('text/html; charset=utf-8')
            .header('cache-control', 'no-store')
            .send(
              htmlPage(
                'Preview link expired or invalid',
                `<div class="card"><h1>Preview link expired or invalid</h1>
                 <p class="muted">This preview link is no longer valid. It may have expired, or been withdrawn by whoever shared it.</p>
                 <p class="muted">Ask them for a fresh link.</p></div>`,
                chrome,
              ),
            );
        };
        const { projectId: handle, sig } = req.params;
        // Access: a valid (unexpired) DEFAULT signature — member-minted + time-bucketed, so the default
        // preview is effectively logged-in-only (a random visitor can't mint one and a leaked URL expires)
        // — OR a valid, NON-revoked SHARE token the owner created to hand the draft to an UNAUTHENTICATED
        // client.
        //
        // ★ The first segment is a HANDLE, not necessarily a project id. For a SHARE token the owning
        // project is resolved from the token's own `shareId`, which makes the handle decoration: the URL
        // can carry the project SLUG (what people want to send) and a later RENAME cannot break a link
        // already in someone's inbox. For the default signature there is no shareId to resolve from, so
        // the handle must identify the project — an id, else a slug. Those expire within 24h, so a
        // rename invalidating one is immaterial.
        const shareId = shareIdOf(sig);
        let projectId: string | null = null;
        // ★ Whether this request was actually AUTHENTICATED as a share — not merely whether the token is
        // SHAPED like one. A default signature is base64url and can easily start with alphanumerics
        // followed by a dash, so `shareIdOf` returns a plausible-looking prefix for it; treating that as
        // "this is a share" made every default preview URL redirect to the slug form.
        let viaShare = false;
        if (shareId) {
          const owner = await contentRepo.findPreviewShareOwner(shareId);
          // No row = never existed or REVOKED. Verify the MAC against the owner the row names, never
          // against the caller-supplied handle — that is what makes the handle untrusted decoration.
          // ★ EXPIRY is checked here, before the MAC, and fails exactly like a revocation: a lapsed link
          // is a 404, not a different error. Telling a visitor "this link expired" would confirm the
          // project exists to anyone guessing ids, and the owner learns it from the editor (which keeps
          // the row and labels it) rather than from the public URL.
          const lapsed = owner?.expiresAt !== undefined && owner.expiresAt <= Date.now();
          if (owner && !lapsed) {
            const shareIds = new Set([shareId]);
            if (verifyShare(owner.projectId, sig, currentCookieSecret, shareIds)) {
              projectId = owner.projectId;
              viaShare = true;
            }
          }
        }
        // The preview AS OF a moment (member-minted, expiring like the default; never a share).
        let asOf: number | null = null;
        if (!projectId) {
          // Default (time-bucketed) signature: resolve the handle to a project, id first then slug.
          const byHandle =
            (await projects.get(handle).catch(() => null)) ?? (await projects.getBySlug(handle).catch(() => null));
          if (byHandle && isAsOfSig(sig)) {
            asOf = verifyPreviewAsOf(byHandle.id, sig, currentCookieSecret);
            if (asOf !== null) projectId = byHandle.id;
          } else if (byHandle && verifyPreview(byHandle.id, sig, currentCookieSecret)) projectId = byHandle.id;
        }
        if (!projectId) return expiredNotice();
        const project = await projects.get(projectId).catch(() => null);
        // A soft-deleted project's draft preview goes offline too, even for a previously-minted signed
        // URL — otherwise a held link would keep serving the (now-deleted) draft site.
        if (!project || project.deletedAt) return expiredNotice();
        const path = req.params['*'] ?? '';
        const siteStore = asOf === null ? preview : asOfStore;
        // ★ Canonicalize the handle to the CURRENT slug. A share link minted before a rename (or one
        // carrying the legacy project-id form) still verifies — the token resolved its own owner — so
        // rather than serving it under a stale handle, send the visitor to the address the project
        // actually has. One redirect, and every relative link inside the preview then resolves against
        // the canonical base instead of propagating the old one.
        // Only a SHARE link is canonicalized: its handle is decoration, so pointing it at the current
        // slug is free. The DEFAULT preview URL legitimately carries the project id (it is built from an
        // id alone, in many places, and is member-only + expiring) — redirecting those would put a hop in
        // front of every editor preview load for no gain.
        if (viaShare && handle !== project.slug) {
          const q = req.url.indexOf('?');
          const query = q === -1 ? '' : req.url.slice(q);
          const safePath = path.replace(/[\r\n\0]/g, '');
          return reply.redirect(`/preview-site/${project.slug}/${sig}/${safePath}${query}`, 301);
        }
        // Built from the handle the request ARRIVED on, so relative links and the trailing-slash
        // canonicalization below stay on that form. A share request has already been redirected to the
        // canonical slug above, so `handle` IS the slug there; a default preview keeps its id form.
        const base = `/preview-site/${handle}/${sig}/`;
        /**
         * The sandbox and framing headers of a preview HTML DOCUMENT (the page, the draft-page notice).
         *
         * Same-origin framing (`X-Frame-Options: SAMEORIGIN`) unless this request AUTHENTICATED AS A SHARE
         * and an admin allowlisted sites for share links: then `frame-ancestors 'self' <origins>`, and no
         * X-Frame-Options, which cannot express a list and would contradict it. The member-only default
         * URL never gets the allowlist, and neither does the "link does not work" page: it is answered
         * above, before a share is known to be valid. The allowlist is the in-process copy that a settings
         * save refreshes, read here on every response, so a saved change applies to the next request.
         *
         * The sandbox: author content runs at an opaque origin — scripts run for true WYSIWYG, but can't
         * reach the editor's same-origin session. `allow-forms` lets the submit EVENT fire; the leads it
         * would fire are handled by pointing preview forms at the dry-run endpoint (build.ts), not by
         * breaking the button. Without it the browser refuses the submit outright, so the one thing the
         * review workflow could never exercise on the surface it runs on was a form.
         * `allow-popups allow-popups-to-escape-sandbox` so an outbound `target="_blank"` link actually
         * opens. Without them the browser silently drops the navigation — every external link on every
         * previewed site reads as DEAD (a clone review chased 31 IMDb links that were authored correctly
         * and simply could not fire). The escape token matters as much as the popup one: a popup that
         * inherits this sandbox lands on the target site at an OPAQUE origin and breaks there instead.
         * Neither token grants the framed document same-origin access to the editor.
         *
         * ★ The sandbox tokens are the same whichever framing applies. A framing site gets the draft at an
         * OPAQUE origin and nothing else: no `allow-same-origin`, so the page can never reach the session.
         */
        const documentHeaders = (r: FastifyReply): FastifyReply => {
          const shareFraming = viaShare ? shareFrameAncestors : null;
          if (shareFraming) {
            return r.header('content-security-policy', `${PREVIEW_SANDBOX_CSP}; frame-ancestors ${shareFraming}`);
          }
          return r.header('content-security-policy', PREVIEW_SANDBOX_CSP).header('x-frame-options', 'SAMEORIGIN');
        };

        // ── Static asset: cross-origin headers so the opaque-origin frame can load it (still signed) ──
        if (isPreviewAssetPath(path)) {
          // An as-of link's assets come only from the build for ITS moment (see the page branch below).
          if (asOf !== null && !asOfPreviews.holds(project.id, asOf)) return reply.code(404).header('cache-control', 'no-store').send();
          const crossOrigin = () =>
            reply
              .header('cache-control', 'no-store')
              .header('x-content-type-options', 'nosniff')
              .header('access-control-allow-origin', '*')
              .header('cross-origin-resource-policy', 'cross-origin');
          // Run a bundled (imported) `.js` ONLY for a genuinely isolated script load — a subresource
          // fetched BY the opaque-origin sandboxed preview frame, which reports `Sec-Fetch-Site:
          // cross-site` (an opaque origin is cross-site to everything) + `Sec-Fetch-Dest: script`.
          // A same-origin loader — e.g. a `/sites/<slug>/` page on THIS host embedding this signed
          // URL via its raw `website.scripts` slot (CSP there allows `script-src 'self'`) — reports
          // `same-origin`/`same-site`, so it falls through to download-only and foreign JS can never
          // execute on the cookie-bearing app origin. Absent headers (old/non-browser client) stay
          // download-only too. `Sec-Fetch-*` are browser-set forbidden headers, so a page can't forge
          // them; a non-browser client that could has no victim session to abuse.
          const fetchSite = String(req.headers['sec-fetch-site'] ?? '');
          const fetchDest = String(req.headers['sec-fetch-dest'] ?? '');
          const executableScripts = fetchDest === 'script' && fetchSite === 'cross-site';
          let binary = null;
          try {
            binary = await siteStore.readBinary(project.slug, path, { executableScripts });
          } catch {
            /* invalid slug → fall through to the 404 below */
          }
          if (binary !== null) {
            crossOrigin();
            if (binary.attachment) reply.header('content-disposition', 'attachment');
            if (binary.csp) reply.header('content-security-policy', binary.csp);
            if (binary.contentType === 'application/pdf') reply.header('x-frame-options', 'SAMEORIGIN');
            // Seekable media answers `Range:` with a 206. Without it a <video> cannot seek (measured:
            // `currentTime = 6` snapped back to 0) and must transfer the whole file before it starts.
            if (binary.ranged) {
              reply.header('accept-ranges', 'bytes');
              const ranged = partialContent(binary.body, req.headers.range);
              if (ranged === 'unsatisfiable') {
                return reply.code(416).header('content-range', `bytes */${binary.body.length}`).send();
              }
              if (ranged) {
                return reply
                  .code(206)
                  .header('content-range', ranged.contentRange)
                  .header('content-length', String(ranged.body.length))
                  .type(binary.contentType)
                  .send(ranged.body);
              }
            }
            return reply.type(binary.contentType).send(binary.body);
          }
          const asset = await siteStore.readAsset(project.slug, path);
          if (asset !== null) return crossOrigin().type(asset.contentType).send(asset.body);
          return reply.code(404).send();
        }

        // ── HTML page: rebuilt on demand (system ctx — the sig already authorized this), sandboxed ──
        const systemCtx = { userId: 'system', projectId: project.id, role: 'owner' as const };
        if (asOf === null) await ensurePreviewBuild(systemCtx, project);
        else {
          // Only the build FOR this link's moment is ever served under it — never another moment's, which a
          // failed or overtaken build would otherwise leave in the slot looking current.
          const problem = await asOfPreviews.ensure(project, asOf).then(
            () => null,
            (err: unknown) => (err instanceof Error ? err.message : String(err)),
          );
          if (problem !== null || !asOfPreviews.holds(project.id, asOf)) {
            return documentHeaders(reply.code(503).header('cache-control', 'no-store').header('retry-after', '5'))
              .type('text/html; charset=utf-8')
              .send(
                htmlPage(
                  'Preview not ready',
                  `<div class="card"><h1>This preview is not ready</h1><p class="muted">The site as of this moment is being built, or could not be built${problem ? `: ${escapeHtml(problem)}` : ''}.</p><p class="muted">Reload in a moment.</p></div>`,
                  await instanceSettingsRepo.getChrome().catch(() => DEFAULT_CONSENT_CHROME),
                ),
              );
          }
        }
        const html = await siteStore.readHtml(project.slug, path);
        if (html === null) {
          // Nothing built for this path. If a DRAFT page owns it, say so rather than serving the blank
          // 404 a missing file gets — that blank reads as a broken preview, not as "you marked this
          // draft". The page lookup runs ONLY on the miss, so a served page pays nothing for it.
          const draft = draftPageForPath((await contentRepo.list(systemCtx, 'page')) as Page[], path);
          if (draft) {
            // Framed like the served pages below. Setting our own CSP makes the global onSend hook skip
            // its default framing header, so without `documentHeaders` the notice — which names a draft
            // page — would be the one preview document ANY origin could frame.
            return documentHeaders(reply.code(404).header('cache-control', 'no-store').header('referrer-policy', 'no-referrer'))
              .type('text/html')
              .send(draftPageNotice(draft));
          }
          return reply.code(404).send();
        }
        // Canonicalize an extensionless, slash-less page URL so its page-relative asset/link paths
        // resolve against the right base (mirrors the /sites redirect).
        const lastSegment = path.slice(path.lastIndexOf('/') + 1);
        if (path !== '' && !path.endsWith('/') && !lastSegment.includes('.')) {
          const q = req.url.indexOf('?');
          const query = q === -1 ? '' : req.url.slice(q);
          const safePath = path.replace(/[\r\n\0]/g, '');
          return reply.redirect(`${base}${safePath}/${query}`, 301);
        }
        return documentHeaders(reply)
          .header('cache-control', 'no-store')
          // Don't leak the signed (bearer) URL to third parties via the Referer header on outbound links.
          .header('referrer-policy', 'no-referrer')
          // ★ The page's REAL policy too, report-only, so it is visible where the author is working.
          // Publish derives a per-page CSP and ships it as an INERT `<meta name="sw-csp">`; the hosted
          // routes promote that to a header, but preview did not — so the one policy directive the
          // preview carried was its own `sandbox`, and an author checking "is my video allowed?" saw
          // nothing at all in devtools. It CANNOT be enforcing here: this document also runs the
          // preview bridge and the shell's runtime, which the published policy has no reason to allow,
          // so enforcing it would break the surface it is meant to explain. Report-only shows the exact
          // policy and reports violations without blocking.
          .header(
            'content-security-policy-report-only',
            siteCspHeaderFromHtml(html) ?? "default-src 'self'; img-src 'self' data: https:; object-src 'none'",
          )
          .type('text/html')
          .send(html);
      },
    );
  }

  // Multilingual locale management (add/remove a translation target, propagate a page,
  // cascade-delete across languages) — pure content ops, so registered unconditionally
  // (no encryption key needed). See docs/i18n-content-model.md.
  registerLocaleRoutes(app, { resolveProject, contentRepo, rl });
  registerWebsiteDataRoutes(app, { resolveProject, contentRepo, rl });
  registerScheduleRoutes(app, {
    resolveProject,
    contentRepo,
    runs: scheduleRunsRepo,
    elements: elementMomentsRepo,
    isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
    kick: () => void scheduler.tick().catch((err: unknown) => app.log.warn(err, 'scheduled publishing pass failed')),
    rl,
  });

  registerRevisionRoutes(app, {
    resolveProject,
    contentRepo,
    revisionsRepo,
    isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
    guardWrite: guardContentWrite,
    db,
    rl,
  });

  /** A remote deploy just made its build the live site: checkout charges that build's price lists. And a switched-off
   *  search engine whose removal waited for a build without its tag is finished, in the background. */
  const onRemoteDeployed = (projectId: string, release: ReleaseManifest): Promise<void> => {
    void siteRegistrar.deployed(projectId);
    return persistShopCatalog(projectId, 'live', release);
  };

  // Saved deploy targets (encrypted credentials) — independent of publish serving.
  if (opts.encryptionKey) {
    registerDeployTargetRoutes(app, {
      resolveProject,
      contentRepo,
      encryptionKey: opts.encryptionKey,
      activeDeploys,
      assertDeployHostAllowed,
      isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
      // Build the site fresh into a temp dir at deploy time; the route uploads it then removes it.
      buildForDeploy,
      // A remote deploy just made its build the live site: checkout charges that build's price lists. And a
      // switched-off search engine whose removal waited for a build without its tag is finished, in the background.
      onDeployed: onRemoteDeployed,
      // Drop the locally-served build when its Local Hosting target is deleted (see that route).
      // No publish root configured → nothing was ever served locally, so there is nothing to remove.
      removeLocalSite: async (slug) => {
        await publishStore?.removeProject(slug);
      },
      // Build into the locally-served directory when Local Hosting is switched ON. The build is kept
      // only while such a target exists, so without this the site would 404 until the next publish.
      ensureLocalSite: async (ctx, project) => {
        if (!publishStore) return;
        // ★ ONLY when a release exists and its bytes do NOT. A project that has never been published
        // has nothing to reproduce, so building here would turn "add Local Hosting" into a publish
        // the author did not ask for — and on a freshly created project there is not even content to
        // build. This runs for exactly one case: the sweep reclaimed the build, and hosting is being
        // switched back on, where a 404 would otherwise be the only feedback.
        if ((await publishStore.readRelease(project.slug)) !== null) return;
        if ((await releasesRepo.get(project.id)) === null) return;
        const release = await buildToDir(ctx, project as never, publishStore.dirFor(project.slug), { minify: false });
        await releasesRepo.record(project.id, release);
      },
      // Shares the publish route's in-flight set so a delete can't `rm -rf` a directory mid-build.
      isPublishing: (projectId) => activePublishes.has(projectId),
      rl,
    });
    // Per-project SMTP config (for the userSmtp form mode) — encrypted, like deploy targets.
    registerProjectSmtpRoutes(app, {
      resolveProject,
      contentRepo,
      encryptionKey: opts.encryptionKey,
      isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
      assertHostAllowed: assertSmtpHostAllowed,
      resolveSmtpTestRecipient,
      rl,
    });
    // Per-project captcha provider + credentials — encrypted secret, like SMTP and deploy targets.
    registerProjectCaptchaRoutes(app, {
      resolveProject,
      contentRepo,
      encryptionKey: opts.encryptionKey,
      isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
      captcha: captchaVerifier,
      rl,
    });
    // The resources' outside calendars: their feed addresses are credentials, encrypted like the above.
    const calendarKey = opts.encryptionKey;
    registerBookingCalendarRoutes(app, {
      calendars: bookingCalendarRepo,
      reader: bookingCalendarReader,
      readConfig: readBookingConfig,
      encrypt: (plaintext) => encryptSecret(plaintext, calendarKey),
      discoverCalDav: (serverUrl, auth) => discoverCalendars(davFetch, serverUrl, auth),
      backfill: async (calendar) => {
        const now = Date.now();
        const upcoming = await bookingClaimsRepo.forFeed(calendar.projectId, now, now + FEED_LIMITS.aheadMs, now, CALENDAR_WRITE_LIMITS.backfill, calendar.resourceId);
        return calendarWriter.backfill(calendar, upcoming);
      },
      forgetWrites: (calendarId) => bookingCalendarWriteRepo.forget(calendarId),
      google: {
        serviceAccount: async () => (await platformGoogleKey())?.clientEmail ?? null,
        check: async (calendarId) => {
          const key = await platformGoogleKey();
          return key ? checkGoogleCalendar(key, webmasterIo, calendarId) : { ok: false, error: 'the platform has no Google account: ask its administrator' };
        },
        proofCode: (projectId) => googleProofCode(projectId, calendarKey),
      },
      resolveProject,
      isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
      rl,
    });
    // The business's bookings as a feed its own calendar subscribes to: the address's token is encrypted the same way.
    registerBookingFeedRoutes(app, {
      feeds: new BookingFeedRepository(db),
      claims: bookingClaimsRepo,
      readConfig: readBookingConfig,
      publicProject: async (projectId) => {
        if (projectId === GLOBAL_SCOPE_ID) return null;
        const project = await projects.get(projectId).catch((err: unknown) => {
          if (err instanceof NotFoundError) return null;
          throw err;
        });
        return project && !project.deletedAt ? { name: project.name } : null;
      },
      encrypt: (plaintext) => encryptSecret(plaintext, calendarKey),
      decrypt: (envelope) => decryptSecret(envelope, calendarKey),
      resolveProject,
      isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
      publicBase: () => opts.publicUrl ?? '',
      rl,
    });
    // Per-project "bring your own agent" AI config — encrypted key, like deploy targets.
    registerAiConfigRoutes(app, {
      resolveProject,
      contentRepo,
      encryptionKey: opts.encryptionKey,
      isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
      isStaff,
      rl,
    });
  }

  // Google Fonts: download a family's weights (upright and italic) server-side (the only Google contact) and self-host
  // them as a `kind:'font'` library asset; the editor adds a slot referencing it. The published
  // site then bundles the font like any media, so neither preview nor a published page loads Google.
  if (mediaStorage) {
    const SelectFontBody = z.object({
      family: FontFamilyNameSchema,
      weights: z.array(FontWeightSchema).min(1).max(FONT_WEIGHTS.length),
      folder: MediaFolderSchema.optional(),
    });
    app.post<{ Params: { projectId: string } }>('/projects/:projectId/fonts/select', { config: rl(20) }, async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:write');
      if (!WRITE_ROLES.has(ctx.role)) return reply.code(403).send({ error: 'insufficient role for this operation' });
      const parsed = SelectFontBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid request' });
      try {
        // Re-selecting a family already in the library merges the new faces into that asset (one
        // library entry per family) rather than creating a duplicate. Only the MISSING faces are
        // downloaded — for a font picked before italics were fetched, those are its italics; if every
        // one is already self-hosted, Google is never contacted.
        const fonts = ((await contentRepo.list(ctx, 'media')) as MediaAsset[]).filter(
          (m): m is Extract<MediaAsset, { kind: 'font' }> => m.kind === 'font',
        );
        const family = parsed.data.family;
        const existing = fonts.find((f) => f.source === 'google' && f.family.toLowerCase() === family.toLowerCase());
        const offered = googleFaces(existing?.family ?? family, parsed.data.weights);
        const need = offered.filter((o) => !existing?.files.some((f) => f.weight === o.weight && f.style === o.style));
        // Nothing offered at all is not "nothing missing": the download below says why.
        if (existing && offered.length > 0 && need.length === 0) return reply.send({ item: existing });

        const dl = await downloadGoogleFont(existing?.family ?? family, need);
        if (dl.missing.length > 0) req.log.warn({ family: dl.family, missing: dl.missing }, 'google font: some faces were not delivered');
        const faces = dl.faces.map((f) => ({ weight: f.weight, style: f.style, format: f.format, bytes: f.bytes }));
        const item = existing
          ? // Merge into the existing family asset, keeping its stored family/fallback (identical to the
            // freshly-downloaded dl.* for the same catalog family, so there's nothing to clobber).
            await mergeFontFaces(contentRepo, mediaStorage, ctx, project.slug, existing, faces)
          : await storeFontAsset(contentRepo, mediaStorage, ctx, project.slug, {
              family: dl.family,
              fallback: dl.fallback,
              source: 'google',
              folder: parsed.data.folder ?? '',
              faces,
            });
        return reply.send({ item });
      } catch (err) {
        if (err instanceof FontFetchError) return reply.code(400).send({ error: err.message });
        throw err;
      }
    });
  }

  // Web forms: the public submission endpoint (/f/:projectId/:formId) + the
  // authenticated submissions inbox. Always registered (no secret/key dependency).
  /**
   * One retry pass over form notifications that have not gone out yet.
   *
   * Exposed on the app rather than scheduled here: the INTERVAL belongs to `server.ts`, because
   * `createApp` is constructed by roughly two hundred test files and a background timer in each of
   * them is a flakiness generator. A test that wants to exercise retries calls this directly.
   */
  const resolveMail = makeDeliveryResolver({ db, mailer, projectMailer, sendForProject });
  app.decorate('runDueFormDeliveries', async (opts: { now?: () => number; limit?: number } = {}) =>
    runDueDeliveries({
      submissions: submissionsRepo,
      resolveMail,
      ...opts,
      log: (message, detail) => app.log.info(detail, message),
    }),
  );

  registerFormRoutes(app, {
    db,
    submissions: submissionsRepo,
    mailer,
    projectMailer,
    sendForProject,
    captcha: captchaVerifier,
    // Per PROJECT, decrypted here so the route never touches the encryption key. A config whose
    // secret will not decrypt THROWS, and the caller fails closed — the same posture the instance
    // secret had, kept deliberately: an unverifiable captcha must never wave a submission through.
    getProjectCaptcha: async (projectId: string) => {
      const stored = await loadProjectCaptchaById(db, projectId);
      if (!stored) return null;
      const secret = stored.secret && opts.encryptionKey ? decryptSecret(stored.secret, opts.encryptionKey) : null;
      return { provider: stored.provider, secret, ...(stored.minScore !== undefined ? { minScore: stored.minScore } : {}) };
    },
    // Same key the preview signatures use — one instance secret, not a second thing to configure.
    getPowSecret: () => currentCookieSecret,
    getFormModes: () => instanceSettingsRepo.getFormModes(),
    resolveProject,
    isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
    rl,
    // A stored submission is a GOAL for the built-in statistics (when the site counts visits).
    onSubmitted: (projectId, formId, visitor) => {
      void statsSiteConfig(projectId)
        .then((cfg) => {
          if (cfg?.enabled) statsEngine.recordGoal(projectId, `form:${formId}`, visitor);
        })
        .catch(() => {});
    },
  });

  /**
   * Where the platform hosts a project's site: `<slug>.<sitesDomain>` with subdomain routing, else `/sites/<slug>/`
   * on the public URL. Null without a public URL. A site deployed elsewhere has its own `siteUrl`, which callers
   * prefer when it is set.
   */
  async function hostedSiteUrl(projectId: string): Promise<string | null> {
    const project = await projects.get(projectId).catch(() => null);
    if (!project) return null;
    const base = (opts.publicUrl ?? '').replace(/\/+$/, '');
    if (!base) return null;
    return sitesDomain ? `${new URL(base).protocol}//${project.slug}.${sitesDomain}/` : `${base}/sites/${project.slug}/`;
  }

  /**
   * The site's OWN address, where a customer comes back to after paying (a booking, an order): its Production URL
   * when set, else where the platform hosts it, with no trailing slash. ★ White-label: a provider never sends a
   * customer to the platform. Null with neither, or when what is set is not an http(s) address.
   */
  async function siteAddress(projectId: string): Promise<string | null> {
    const ctx: ProjectContext = { userId: 'system', projectId, role: 'owner' };
    const settings = (await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID).catch(() => null)) as { website?: { siteUrl?: string } } | null;
    const raw = settings?.website?.siteUrl?.trim() || (await hostedSiteUrl(projectId)) || '';
    try {
      const u = new URL(raw);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
      return `${u.origin}${u.pathname}`.replace(/\/+$/, '');
    } catch {
      return null;
    }
  }

  // BOOKING MAILS: queued when a booking happens, sent at once by a single-flight pass, and retried by the
  // maintenance pass (see booking/outbox.ts).
  const bookingMailRepo = new BookingMailRepository(db);
  let bookingMailPass: Promise<void> | null = null;
  let bookingMailAgain = false;
  const sendBookingMail = (): void => {
    if (bookingMailPass) {
      bookingMailAgain = true;
      return;
    }
    bookingMailPass = runBookingMail({ mails: bookingMailRepo, sendForProject, log: { warn: (o, m) => app.log.warn(o, m) } })
      .then(({ more }) => {
        // A full batch went: there may be more waiting, so go again rather than leave it for the next tick.
        if (more) bookingMailAgain = true;
      })
      .catch((err: unknown) => app.log.warn(err, 'booking mail pass failed'))
      .finally(() => {
        bookingMailPass = null;
        if (bookingMailAgain) {
          bookingMailAgain = false;
          sendBookingMail();
        }
      });
  };
  // BOOKINGS INTO CALDAV CALENDARS that take them: queued per booking event, sent by a single-flight pass like the
  // mails, retried by the maintenance pass (see booking/calendar-writes.ts).
  const bookingCalendarWriteRepo = new BookingCalendarWriteRepository(db);
  let calendarWritePass: Promise<void> | null = null;
  let calendarWriteAgain = false;
  const writeBookingCalendars = (): void => {
    if (calendarWritePass) {
      calendarWriteAgain = true;
      return;
    }
    calendarWritePass = runCalendarWrites({
      calendars: bookingCalendarRepo,
      writes: bookingCalendarWriteRepo,
      transport: davFetch,
      claimOf: (projectId, claimId) => bookingClaimsRepo.get(projectId, claimId),
      readConfig: readBookingConfig,
      google: { key: platformGoogleKey, io: webmasterIo },
      decrypt: (envelope) => {
        if (!opts.encryptionKey) throw new Error('no encryption key');
        return decryptSecret(envelope, opts.encryptionKey);
      },
      log: { warn: (o, m) => app.log.warn(o, m) },
    })
      .then(({ more }) => {
        if (more) calendarWriteAgain = true;
      })
      .catch((err: unknown) => app.log.warn(err, 'booking calendar write pass failed'))
      .finally(() => {
        calendarWritePass = null;
        if (calendarWriteAgain) {
          calendarWriteAgain = false;
          writeBookingCalendars();
        }
      });
  };
  const calendarWriter = new CalendarWriter({ calendars: bookingCalendarRepo, writes: bookingCalendarWriteRepo, kick: writeBookingCalendars });
  onClaimChange = (projectId, claim) => {
    void calendarWriter.sync(projectId, claim).catch((err: unknown) => app.log.warn({ err, projectId }, 'booking calendar sync not queued'));
  };
  const bookingNotifier = new BookingNotifier({
    mails: bookingMailRepo,
    readSettings: async (projectId) => {
      const ctx: ProjectContext = { userId: 'system', projectId, role: 'owner' };
      return (await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID).catch(() => null)) as NotifierSettings | null;
    },
    // ★ White-label: only an address that is the site's own. The `/sites/<slug>/` form is the platform's
    // origin, so without subdomain routing (and without a production URL) a customer's mail carries no link.
    hostedSiteUrl: async (projectId) => (sitesDomain ? hostedSiteUrl(projectId) : null),
    kick: sendBookingMail,
    log: { warn: (o, m) => app.log.warn(o, m) },
  });

  // One cancellation of a booking at a time, whoever cancels it: its money is decided before it is cancelled.
  const bookingCancelLock = new BookingCancelLock();
  /** Whether a booking was paid for, and whether that payment was refunded since (one still holding money counts first). */
  const bookingPayment = async (projectId: string, claimId: string): Promise<'paid' | 'refunded' | undefined> => {
    const txn = await shopTransactionsRepo.paymentForBooking(projectId, claimId);
    return txn ? (txn.status === 'refunded' ? 'refunded' : 'paid') : undefined;
  };
  // Public booking: what a published site's booking widget calls (see booking-routes.ts).
  registerBookingRoutes(app, {
    bookings: bookingService,
    isPublicProject: async (projectId) => {
      if (projectId.length > 64 || projectId === GLOBAL_SCOPE_ID) return false;
      const project = await projects.get(projectId).catch((err: unknown) => {
        if (err instanceof NotFoundError) return null;
        throw err;
      });
      return project !== null && !project.deletedAt;
    },
    captcha: captchaVerifier,
    getProjectCaptcha: async (projectId: string) => {
      const stored = await loadProjectCaptchaById(db, projectId);
      if (!stored) return null;
      const secret = stored.secret && opts.encryptionKey ? decryptSecret(stored.secret, opts.encryptionKey) : null;
      return { provider: stored.provider, secret, ...(stored.minScore !== undefined ? { minScore: stored.minScore } : {}) };
    },
    getSecret: () => currentCookieSecret,
    claimPowChallenge: (challenge, expiresAt) => submissionsRepo.claimPowChallenge(challenge, expiresAt),
    rl,
    notify: (event) => bookingNotifier.notify(event),
    // Late-bound: the payment machinery is set up further down (it needs the gateways).
    payments: {
      start: (...args: Parameters<BookingPayments['start']>) =>
        bookingPayments ? bookingPayments.start(...args) : Promise.resolve({ ok: false as const, error: 'payment is not available here' }),
    },
    // The business's own booking page, as the booking mails link it: its site's production URL, else where the platform
    // hosts it. ★ White-label: the provider never sends a customer to the platform.
    returnUrls: async (projectId, reference, statusPath) => {
      const base = await siteAddress(projectId);
      if (!base) return null;
      const page = `${base}${statusPath ?? '/'}#t=${encodeURIComponent(reference)}`;
      return { return: page, cancel: page };
    },
    // A paid booking the customer cancels is refunded in full until its offering's deadline (late-bound, as above).
    payment: bookingPayment,
    cancelMoney: (projectId, claimId, inFull) => (bookingPayments ? bookingPayments.cancelMoney(projectId, claimId, inFull) : Promise.resolve(undefined)),
    cancelLock: bookingCancelLock,
    payState: (projectId, claimId, since) => shopTransactionsRepo.bookingPayState(projectId, claimId, since),
  });

  // The Bookings tab: the project's bookings and requests, and the business's answers (see booking-admin-routes.ts).
  registerBookingAdminRoutes(app, {
    bookings: bookingService,
    claims: bookingClaimsRepo,
    mails: bookingMailRepo,
    readConfig: readBookingConfig,
    notify: (event) => bookingNotifier.notify(event),
    reference: (projectId, claimId) => signBookingRef(projectId, claimId, currentCookieSecret),
    // Late-bound, as above: a paid booking the business cancels is refunded in full.
    refundCancelled: (projectId, claimId) => (bookingPayments ? bookingPayments.refundCancelled(projectId, claimId) : Promise.resolve(undefined)),
    cancelLock: bookingCancelLock,
    payment: bookingPayment,
    resolveProject,
    rl,
  });

  for (const note of statsBootNotes) app.log.warn(note.err ? { errMsg: note.err instanceof Error ? note.err.message : String(note.err) } : {}, note.message);
  if (statsEngine.createdSecret) {
    app.log.info('statistics: created a new route-signing secret — pages published before it on other hosts count again once republished (set SW_ENCRYPTION_KEY to make it survive the statistics file)');
  }
  registerStatsRoutes(app, {
    engine: statsEngine,
    siteConfig: statsSiteConfig,
    resolveProject,
    formNames: async (ctx) => {
      const forms = (await contentRepo.list(ctx, 'form')) as Array<{ id?: unknown; name?: unknown }>;
      return new Map(forms.flatMap((f) => (typeof f.id === 'string' ? [[f.id, typeof f.name === 'string' && f.name ? f.name : f.id] as const] : [])));
    },
    notice: async (ctx) => {
      if (opts.publicUrl) return undefined;
      const targets = (await contentRepo.list(ctx, 'deploy_target')) as DeployTarget[];
      return targets.some((t) => t.protocol !== 'local') ? 'no-public-url' : undefined;
    },
    trustProxy: Boolean(opts.trustProxy),
    warn: (message) => app.log.warn(message),
    rl,
  });

  // ---- Keyword rank tracking (platform-admin managed; see rank/routes.ts) ----
  // The payments transport's guards (public addresses only, no redirects, a size cap). Most answers are small; only
  // a country's location list runs to megabytes, and it is fetched one at a time (see dataforseo.ts). Each request
  // sets its own deadline (`timeoutMs`); the transport's is the longest one, a stored DataForSEO result re-read.
  const rankIo = {
    fetch: opts.rankFetch ?? makeProviderFetch({ maxBytes: 4 * 1024 * 1024, timeoutMs: 60_000 }),
    largeFetch: opts.rankFetch ?? makeProviderFetch({ maxBytes: 32 * 1024 * 1024, timeoutMs: 30_000 }),
    timeoutMs: 30_000,
  };
  const rankRepo = new RankRepository(db, opts.encryptionKey);
  const rankTracker = new RankTracker({
    repo: rankRepo,
    providers: RANK_PROVIDERS,
    io: rankIo,
    log: { info: (o, m) => app.log.info(o, m), warn: (o, m) => app.log.warn(o, m) },
  });
  registerRankRoutes(app, {
    repo: rankRepo,
    tracker: rankTracker,
    providers: RANK_PROVIDERS,
    io: rankIo,
    resolveProject,
    requireInstanceAdmin,
    requirePlatformStaff,
    sessionPlatformRole: async (req) => {
      if (bearerToken(req) !== undefined || sessionToken(req) === undefined) return null;
      const userId = await requireUserId(req);
      const role = await getPlatformRole(db, userId);
      return role === 'admin' || role === 'developer' ? role : null;
    },
    rl,
  });

  // ---- API providers (System Settings → Integrations; see providers/routes.ts) ----
  // Each paid data service once, with the purposes an admin allows it: keyword tracking and/or social feeds.
  const apiProviderStore = new ApiProviderStore(db, opts.encryptionKey);
  const socialIo = {
    fetch: opts.socialFetch ?? makeProviderFetch({ maxBytes: 4 * 1024 * 1024, timeoutMs: 60_000 }),
    largeFetch: opts.socialFetch ?? makeProviderFetch({ maxBytes: 32 * 1024 * 1024, timeoutMs: 60_000 }),
    timeoutMs: 45_000,
  };
  registerApiProviderRoutes(app, {
    store: apiProviderStore,
    catalog: apiProviderCatalog(RANK_PROVIDERS, SOCIAL_PROVIDERS),
    rankRepo,
    socialFeedsUsing: (provider) => socialRepo.countUsing(provider),
    rankIo,
    socialIo,
    requireInstanceAdmin,
    rl,
  });

  // ---- Social feeds (website settings; see social/routes.ts) ----
  const socialContent: SocialContentOps = {
    async ensureDataset(ctx, channel) {
      const slug = SOCIAL_CHANNEL_DATASETS[channel];
      const fields = SocialDatasetSchema.shape.fields.parse(SOCIAL_DATASET_FIELDS);
      const exists = await contentRepo.get(ctx, 'dataset', slug).then(
        () => true,
        (err: unknown) => {
          if (err instanceof NotFoundError) return false;
          throw err;
        },
      );
      const want = { id: slug, name: `${SOCIAL_CHANNEL_LABELS[channel]} posts`, slug, fields };
      if (!exists) {
        await contentRepo.put(ctx, 'dataset', slug, want, { system: true });
        return;
      }
      // The feed's dataset is the feed's to shape: bring an older one to today's fields, in today's order (the first
      // text field is what the editor lists a post by). Entries keep every value; a field it no longer has is unused.
      const stored = (await contentRepo.get(ctx, 'dataset', slug)) as { fields?: unknown };
      if (JSON.stringify(stored.fields) !== JSON.stringify(fields)) await contentRepo.put(ctx, 'dataset', slug, { ...(stored as object), fields }, { system: true });
    },
    async hasEntry(ctx, dataset, entryId) {
      return contentRepo.get(ctx, 'entry', entryId, dataset).then(
        () => true,
        (err: unknown) => {
          if (err instanceof NotFoundError) return false;
          throw err;
        },
      );
    },
    async createEntry(ctx, dataset, entryId, values, order) {
      await contentRepo.put(ctx, 'entry', entryId, { id: entryId, dataset, status: 'published', order, values });
    },
    async removeEntry(ctx, dataset, entryId) {
      await contentRepo.remove(ctx, 'entry', entryId, dataset);
    },
    async removeDataset(ctx, dataset) {
      await contentRepo.remove(ctx, 'dataset', dataset, '', { system: true });
    },
    async listEntries(ctx, dataset) {
      const rows = (await contentRepo.list(ctx, 'entry', { scope: dataset })) as Entry[];
      return rows.filter((e) => e.status === 'published').map((e) => e.values);
    },
  };
  const socialService = new SocialFeedService({
    repo: socialRepo,
    providerStore: apiProviderStore,
    providers: SOCIAL_PROVIDERS,
    io: socialIo,
    rssFetch: opts.socialRssFetch ?? pinnedFetchDetailed,
    content: socialContent,
    media: feedMediaOps,
    ctxFor: async (projectId) => {
      const project = await projects.get(projectId).catch(() => null);
      return project && !project.deletedAt ? { userId: 'system', projectId, role: 'owner' } : null;
    },
    log: { info: (o, m) => app.log.info(o, m), warn: (o, m) => app.log.warn(o, m) },
  });
  opts.onSocialService?.(socialService);
  registerSocialRoutes(app, {
    repo: socialRepo,
    service: socialService,
    providers: SOCIAL_PROVIDERS,
    providerStore: apiProviderStore,
    content: socialContent,
    resolveProject: (req, access) => resolveProject(req as FastifyRequest<{ Params: { projectId: string } }>, access),
    platformRoleOf: async (userId) => {
      const role = await getPlatformRole(db, userId);
      return role === 'admin' || role === 'developer' ? role : null;
    },
    legacyJsonDataUrl: async (ctx) => ((await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID).catch(() => null)) as Settings | null)?.website?.jsonDataUrl,
    // Read → patch → write, guarded by the version read (as the critical-CSS route): a settings save landing in between
    // makes this re-apply, never revert it. The editor's settings form sees the change as an outside edit and reloads.
    clearLegacyJsonDataUrl: async (ctx) => {
      const cleared = await retryOnVersionConflict(async () => {
        const { item, version } = await contentRepo.getWithVersion(ctx, 'settings', SETTINGS_ENTITY_ID).catch((err: unknown) => {
          if (err instanceof NotFoundError) return { item: null, version: '' };
          throw err;
        });
        const settings = item as Settings | null;
        if (!settings?.website?.jsonDataUrl) return false;
        const website = { ...settings.website };
        delete website.jsonDataUrl;
        await contentRepo.put(ctx, 'settings', SETTINGS_ENTITY_ID, { ...settings, website }, { expectedVersion: version });
        return true;
      });
      if (cleared) jsonDataCache.delete(ctx.projectId);
    },
    requireInstanceAdmin,
    publicBase: () => (opts.publicUrl ?? '').replace(/\/+$/, ''),
    serveFeedMedia: () => serveFeedMedia,
    rl,
  });

  // The platform's ONE Google service account and ONE Bing Webmaster account (instance admins), and each
  // project's registration with them (agency staff).
  registerWebmasterRoutes(app, {
    repo: webmasterRepo,
    io: webmasterIo,
    requireInstanceAdmin,
    heldBy: (service, next) => siteRegistrar.heldBy(service, next),
    bingAccountFor: (apiKey) => siteRegistrar.bingAccountFor(apiKey),
    rl,
  });
  const siteUrlOf = async (ctx: ProjectContext): Promise<string | undefined> =>
    ((await contentRepo.get(ctx, 'settings', 'settings').catch(() => null)) as Settings | null)?.website?.siteUrl;
  registerSiteRegistrationRoutes(app, { registrar: siteRegistrar, resolveProject, requirePlatformStaff, siteUrlOf, rl });
  // Statistics → Search performance: the numbers from the accounts the site is verified with, for anyone who reads it.
  registerSearchPerformanceRoutes(app, {
    performance: searchPerformance,
    resolveProject,
    siteUrlOf,
    rl,
    log: { warn: (o, m) => app.log.warn(o, m) },
  });

  // ---- PAYMENTS -------------------------------------------------------------------------------
  //
  // ★ Registered only when an encryption key is configured: a project's gateway credentials are
  // encrypted at rest, and an instance with no key cannot store one. The same gate `project_smtp`
  // uses — and it means an instance without the key has no payment surface at all rather than one
  // that silently stores secrets in the clear.
  const shopTransactionsRepo = new ShopTransactionRepository(db);
  const shopStockRepo = new ShopStockRepository(db);
  const gatewayRepo = opts.encryptionKey ? new GatewayRepository(contentRepo, opts.encryptionKey) : undefined;
  const paymentIo = { fetch: paymentFetch, now: () => Date.now(), log: { warn: (o: unknown, m: string) => app.log.warn(o, m), error: (o: unknown, m: string) => app.log.error(o, m) } };
  // A booking's PREPAYMENT: through the project's payment provider, confirmed by its webhook (booking/payments.ts).
  const bookingPayments = gatewayRepo
    ? new BookingPayments({
        bookings: bookingService,
        transactions: shopTransactionsRepo,
        gateways: gatewayRepo,
        readConfig: readBookingConfig,
        notify: (e) => bookingNotifier.notify(e),
        reference: (projectId, claimId) => signBookingRef(projectId, claimId, currentCookieSecret),
        io: paymentIo,
        apiBase: () => (opts.publicUrl ?? '').replace(/\/+$/, ''),
        log: { warn: (o, m) => app.log.warn(o, m), error: (o, m) => app.log.error(o, m) },
      })
    : undefined;
  // ★ What a payment's outcome does, in ONE place for all four paths that end one: stock for an order, the booking
  // for a prepayment (payments/settle.ts).
  const paymentSettlement = makeSettlement({ stock: shopStockRepo, ...(bookingPayments ? { booking: bookingPayments } : {}) });
  /** A project's shop settings, for the public payment routes and the admin ones alike. */
  const getProjectShop = async (projectId: string): Promise<ShopSettings | null> => {
    // ★ The same reserved-scope refusal `systemContext` makes. These deps build their own
    // context from the untrusted route param, so leaving the check to the sibling closure would
    // put the isolation back on "nothing project-shaped is ever stored under __global__" —
    // exactly the invariant the guard exists to stop depending on.
    if (projectId === GLOBAL_SCOPE_ID) return null;
    const ctx: ProjectContext = { userId: 'system', projectId, role: 'owner' };
    const settings = (await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID).catch(() => null)) as
      | { website?: { shop?: unknown } }
      | null;
    const shop = settings?.website?.shop;
    return (shop ?? null) as never;
  };
  if (gatewayRepo) {
    registerPaymentRoutes(app, {
      transactions: shopTransactionsRepo,
      stock: shopStockRepo,
      settle: paymentSettlement,
      gateways: gatewayRepo,
      captcha: captchaVerifier,
      getProjectCaptcha: async (projectId: string) => {
        const stored = await loadProjectCaptchaById(db, projectId);
        if (!stored) return null;
        const secret = stored.secret && opts.encryptionKey ? decryptSecret(stored.secret, opts.encryptionKey) : null;
        return { provider: stored.provider, secret, ...(stored.minScore !== undefined ? { minScore: stored.minScore } : {}) };
      },
      getPowSecret: () => currentCookieSecret,
      claimPowChallenge: (challenge, expiresAt) => submissionsRepo.claimPowChallenge(challenge, expiresAt),
      getShop: getProjectShop,
      getCatalog: async (projectId: string, mode: 'live' | 'draft', market = '') => {
        if (projectId === GLOBAL_SCOPE_ID) return null;
        const [row] = await db
          .select()
          .from(shopCatalogTable)
          .where(and(eq(shopCatalogTable.projectId, projectId), eq(shopCatalogTable.mode, mode), eq(shopCatalogTable.market, market)));
        return row ? { currency: row.currency, ...(market ? { market } : {}), items: row.items, digest: row.digest } : null;
      },
      // ★ The reserved GLOBAL scope is refused here too, mirroring `resolveProject`.
      //
      // These three routes are UNAUTHENTICATED and run as `owner`, so without this the isolation of
      // `__global__` would rest on "nothing sensitive is ever stored under it" rather than on a
      // check. That is precisely the fragile invariant `resolveProject`'s own 404 exists to avoid
      // relying on, and a later feature storing anything project-shaped there would silently open it.
      systemContext: (projectId: string) => {
        if (projectId === GLOBAL_SCOPE_ID) throw new NotFoundError('project not found');
        return { userId: 'system', projectId, role: 'owner' };
      },
      publicBaseUrl: () => (opts.publicUrl ?? '').replace(/\/+$/, ''),
      siteBaseUrl: siteAddress,
      paymentsEnabled: () => instanceSettingsRepo.getPaymentsEnabled(),
      io: { fetch: paymentFetch, now: () => Date.now(), log: { warn: (o, m) => app.log.warn(o, m), error: (o, m) => app.log.error(o, m) } },
      rl,
    });
  }

  /**
   * Persists a build's shop catalog snapshot, and reconciles the stock ledger from it.
   *
   * ★ Called AFTER the build, in the main process, because the build worker runs with no network and
   * no database. Best-effort by design: the site is already built and served, so a failure here must
   * not turn a successful publish into an error — it is logged and corrected on the next one.
   *
   * ★ Stock is reconciled only from a LIVE build. A draft preview must not be able to restock a
   * shop, and an author rebuilding a preview twenty times while editing must not touch the ledger at
   * all.
   */
  async function persistShopCatalog(
    projectId: string,
    mode: 'live' | 'draft',
    manifest: { shopCatalog?: ShopCatalog; shopCatalogs?: Record<string, ShopCatalog> },
  ): Promise<void> {
    // One list per MARKET for a shop with markets; else the one list, under market ''.
    const lists = manifest.shopCatalogs
      ? Object.entries(manifest.shopCatalogs).map(([market, catalog]) => ({ market, catalog }))
      : manifest.shopCatalog
        ? [{ market: '', catalog: manifest.shopCatalog }]
        : [];
    if (lists.length === 0) return;
    const modeRows = and(eq(shopCatalogTable.projectId, projectId), eq(shopCatalogTable.mode, mode));
    try {
      const publishedAt = new Date();
      await db.transaction(async (tx) => {
        // ★ REPLACED WHOLE, never merged: a market removed since the last build must not leave a price
        // list a checkout could still charge against, nor a shop that dropped markets its old ones.
        await tx.delete(shopCatalogTable).where(modeRows);
        for (const { market, catalog } of lists) {
          await tx
            .insert(shopCatalogTable)
            .values({ projectId, mode, market, currency: catalog.currency, items: catalog.items, digest: catalog.digest, publishedAt });
        }
      });
    } catch (err) {
      // ★ FAIL CLOSED. The site now shows the new prices; leaving the old lists in place would charge
      // the old ones without a word. With none, checkout answers "no published price list yet" until the
      // next publish writes them — a refused sale instead of a wrong charge.
      await db.delete(shopCatalogTable).where(modeRows).catch(() => undefined);
      app.log.error({ projectId, mode, errMsg: err instanceof Error ? err.message : String(err) }, 'could not persist the shop price lists — checkout is closed until the next publish');
      return;
    }
    try {
      if (mode === 'live') {
        // Stock is a fact about the SKU, not the market: reconciled once, from every market's buttons.
        const ledger = await shopStockRepo.all(projectId);
        await shopStockRepo.applyReconciliation(projectId, reconcileStock(mergeCatalogStock(lists.map((l) => l.catalog)), ledger));
      }
    } catch (err) {
      app.log.warn({ projectId, mode, errMsg: err instanceof Error ? err.message : String(err) }, 'could not reconcile stock from the shop price lists');
    }
  }

  if (gatewayRepo) {
    registerPaymentAdminRoutes(app, {
      gateways: gatewayRepo,
      getShop: getProjectShop,
      projectsHoldingKeys: (gatewayId) => projectsHoldingKeys(db, gatewayId),
      transactions: shopTransactionsRepo,
      stock: shopStockRepo,
      requireInstanceAdmin,
      // A bearer token carrying the one capability that authors GATEWAY DEFINITIONS. Exact-string
      // check, as for every other capability — no prefix matching.
      hasProviderWriteScope: async (req) => {
        if (bearerToken(req) === undefined) return false;
        // A member token carries the capability the same way and is held to the same rule below: its
        // OWNER must be an instance admin.
        const memberToken = await memberTokenOf(req).catch(() => null);
        if (memberToken) {
          return memberToken.capabilities.includes('payments:provider:write') && (await isInstanceAdmin(memberToken.userId));
        }
        const key = await apiKeyOf(req).catch(() => null);
        if (key?.capabilities.includes('payments:provider:write') !== true) return false;
        // ★★ The capability is NECESSARY BUT NOT SUFFICIENT. A gateway definition is instance-wide
        // infrastructure, while an API key is bound to ONE project and may be minted by that
        // project's owner at any role — so the capability alone would let a member of any single
        // tenant rewrite every other tenant's checkout. It is also pre-checked by the OAuth consent
        // screen for a client that requests no scope, which is how an invited client would obtain it
        // without ever asking. The requirement is "only admins author gateway code", so the KEY'S
        // OWNER must be an instance admin as well; the capability then does its intended job of
        // keeping a routine agent token from reaching this by accident.
        return await isInstanceAdmin(key.createdBy);
      },
      resolveProject,
      isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
      publicBaseUrl: () => (opts.publicUrl ?? '').replace(/\/+$/, ''),
      siteBaseUrl: siteAddress,
      io: { fetch: paymentFetch, now: () => Date.now(), log: { warn: (o, m) => app.log.warn(o, m), error: (o, m) => app.log.error(o, m) } },
      rl,
    });
  }

  // ---- AI (online generation — agency-funded, metered, quota-gated) ----
  // Resolves the org+user's month-to-date token usage against the configured caps.
  async function aiQuotaStatus(ctx: ProjectContext): Promise<{
    orgUsed: number;
    userUsed: number;
    orgOver: boolean;
    userOver: boolean;
  }> {
    const since = startOfMonthUTC(new Date());
    // `orgMonthlyTokens` is now the PLATFORM-wide cap (global usage); `userMonthlyTokens` the
    // per-user cap. The org dimension is gone — there is one platform budget.
    const orgUsed = aiQuota.orgMonthlyTokens ? await aiUsageRepo.tokensSince(since) : 0;
    const userUsed = aiQuota.userMonthlyTokens
      ? await aiUsageRepo.tokensSince(since, ctx.userId)
      : 0;
    return {
      orgUsed,
      userUsed,
      orgOver: Boolean(aiQuota.orgMonthlyTokens) && orgUsed >= (aiQuota.orgMonthlyTokens ?? 0),
      userOver: Boolean(aiQuota.userMonthlyTokens) && userUsed >= (aiQuota.userMonthlyTokens ?? 0),
    };
  }

  app.post<{ Params: { projectId: string } }>(
    '/projects/:projectId/ai/generate',
    { config: rl(30) },
    async (req, reply) => {
      const { ctx } = await resolveProject(req, 'session-only');
      if (!WRITE_ROLES.has(ctx.role)) {
        return reply.code(403).send({ error: 'insufficient role for this operation' });
      }
      if (!aiProvider) return reply.code(501).send({ error: 'AI is not configured' });
      const body = AiGenerateBody.parse(req.body);

      // Enforce monthly token caps BEFORE spending (agency-funded budget). This
      // is check-then-spend, not atomic: concurrent calls that both pass the
      // check can overshoot the cap by ~one completion each. Bounded by rl(30)
      // and a single self-hosted budget owner, so the worst case is a few cents
      // of overshoot per minute — acceptable here. Tighten with a serialized
      // per-org write if ever deployed under external per-tenant billing.
      const quota = await aiQuotaStatus(ctx);
      if (quota.orgOver) {
        return reply.code(429).send({ error: 'organization AI quota exhausted for this month' });
      }
      if (quota.userOver) {
        return reply.code(429).send({ error: 'your AI quota is exhausted for this month' });
      }

      // Copy generation: the agent writes plain-text content for a code-first page's editable
      // regions / page.data. (The legacy block-tree JSON target was retired with the block editor.)
      const system = 'You are a concise corporate-website copywriter. Output plain text only — no markdown.';
      const completion = await aiProvider.complete({ system, prompt: body.instruction });
      await aiUsageRepo.record(ctx.userId, ctx.projectId, completion.model, completion.usage);
      // A declined request still used tokens (recorded above), but its text is empty or cut short: not copy.
      if (completion.refused) {
        return reply.code(422).send({ error: 'the AI model declined this request — rephrase it and try again' });
      }
      return reply.send({ result: { text: completion.text }, usage: completion.usage, model: completion.model });
    },
  );

  // Month-to-date AI usage + limits (for a usage dashboard). Any signed-in user may read their own
  // usage + the platform total.
  app.get('/ai/usage', { config: rl(30) }, async (req, reply) => {
    const userId = await requireUserId(req);
    const since = startOfMonthUTC(new Date());
    // Both queries always run (unlike the generate path, which short-circuits
    // when no cap is set): the dashboard reports actual usage even with no cap.
    const orgUsed = await aiUsageRepo.tokensSince(since);
    const userUsed = await aiUsageRepo.tokensSince(since, userId);
    return reply.send({
      enabled: Boolean(aiProvider),
      period: 'month',
      org: { used: orgUsed, limit: aiQuota.orgMonthlyTokens ?? null },
      user: { used: userUsed, limit: aiQuota.userMonthlyTokens ?? null },
    });
  });

  // The on-page AI assistant: a streaming, tool-using agent that edits the project's DRAFT
  // content by driving the same MCP tools an external client would, scoped to capabilities
  // the user grants. Session-only (the browser never holds a token); metered like /ai/generate.
  // Resolve the EFFECTIVE on-page assistant for a project, per request: a project's own BYO key first
  // (dedicated ai_config kind), then the platform-wide instance config (admin-set), then the
  // env-configured fallback. Returns null when the assistant is not configured anywhere.
  /**
   * Is this user AGENCY STAFF — someone holding a platform role (admin or developer) — as opposed to
   * a client invited onto a single project? The platform-funded assistant can be restricted to staff,
   * and only staff may choose which configuration answers them.
   */
  async function isStaff(userId: string): Promise<boolean> {
    return (await getPlatformRole(db, userId)) !== null;
  }

  /** The project's stored AI config (its own agent and the staff's "Use Built-In Agent"), or null. */
  async function projectAiConfig(ctx: ProjectContext): Promise<AiConfig | null> {
    const [row] = await contentRepo.list(ctx, 'ai_config');
    const parsed = row ? AiConfigSchema.safeParse(row) : null;
    return parsed?.success ? parsed.data : null;
  }

  /** The project's OWN configured assistant (BYO key), or null. */
  async function projectAgent(ctx: ProjectContext, config?: AiConfig | null): Promise<ResolvedAgent | null> {
    if (!opts.encryptionKey) return null;
    const own = config === undefined ? await projectAiConfig(ctx) : config;
    if (!own?.enabled || !own.secret) return null;
    const apiKey = decryptSecret(own.secret, opts.encryptionKey);
    return {
      provider: buildAgentProvider({ provider: own.provider, apiKey, model: own.model, baseUrl: own.baseUrl }),
      source: 'project',
      projectMonthlyTokens: own.monthlyTokenLimit || undefined,
      maxOutputTokens: own.maxOutputTokens || undefined,
      adminsUnlimited: false, // a project's own budget applies to everyone on it
      platformFunded: false,
    };
  }

  /**
   * The platform-wide assistant, if configured AND offered to this user.
   *
   * ★ The audience gate lives HERE, on the resolver, not on the UI that hides the button. The chat
   * route resolves through this same function, so a client who calls the endpoint directly gets the
   * same 501 as a client who never sees the button — the setting is an access rule, not a hint.
   *
   * `builtIn` is the project's "Use Built-In Agent", which agency staff switch on per project: it OVERRIDES
   * both the audience gate and the instance's own on/off switch for that project — the agency has decided
   * this project gets the platform's assistant. It still needs a key: the instance's stored one, else the
   * deploy-time env provider.
   */
  async function platformFundedAgent(userId: string, builtIn = false): Promise<ResolvedAgent | null> {
    const inst = await instanceSettingsRepo.getAiConfig();

    // ★ THE AUDIENCE GATE IS EVALUATED ONCE, BEFORE EITHER SOURCE — deliberately, and this is the
    // whole reason the two are resolved in one function rather than chained.
    //
    // It used to sit inside the instance branch alone, with the env fallback tried after it. That
    // reads as "prefer the configured one", but it means a REFUSAL falls through to the next source:
    // an operator running with `SW_AI_API_KEY` set who then restricted the platform assistant to
    // staff still served every client an assistant, on the operator's key, with caps waived — the
    // exact spend the setting exists to prevent, and silently, because the UI reflected the setting.
    //
    // Both of these spend the OPERATOR's money, so "who may use the platform-funded assistant" is one
    // question with one answer. A project's own BYO key is never gated here: it is billed to that
    // project, and an agency that wants its clients to have an assistant configures one. A project the
    // agency switched onto the built-in agent is the agency's answer to that question for that project.
    if (!builtIn && inst?.audience === 'staff' && !(await isStaff(userId))) return null;

    if ((inst?.enabled || builtIn) && inst?.apiKey) {
      return {
        provider: buildAgentProvider({ provider: inst.provider, apiKey: inst.apiKey, model: inst.model, baseUrl: inst.baseUrl }),
        source: 'instance',
        projectMonthlyTokens: inst.defaultProjectMonthlyTokens || undefined,
        maxOutputTokens: inst.maxOutputTokens || undefined,
        adminsUnlimited: inst.adminsUnlimited,
        platformFunded: true,
      };
    }
    // The deploy-time env fallback. Subject to the gate above for the same reason.
    if (!agentProvider) return null;
    return {
      provider: agentProvider,
      source: 'env',
      projectMonthlyTokens: aiQuota.projectMonthlyTokens || undefined,
      adminsUnlimited: true,
      platformFunded: true,
    };
  }

  // Resolve the EFFECTIVE on-page assistant for a project, per request.
  //
  // The default order depends on WHO asks (user decision, 2026-10-20): a project member gets the project's
  // own agent (BYO key) first, then whatever platform agent they are allowed; agency staff get the platform
  // agent first, then the project's own. Either way the other is the fallback, and nothing is available →
  // null.
  //
  // `prefer` lets STAFF pick which one answers — an agency debugging a client's own key, or checking
  // how the house agent behaves on that project. It is honoured only for staff: for anyone else the
  // ordinary precedence stands, so a client cannot opt themselves onto the operator's budget.
  async function resolveAiProvider(ctx: ProjectContext, prefer?: AgentSource): Promise<ResolvedAgent | null> {
    const [staff, config] = await Promise.all([isStaff(ctx.userId), projectAiConfig(ctx)]);
    const house = (): Promise<ResolvedAgent | null> => platformFundedAgent(ctx.userId, config?.useBuiltIn === true);
    const own = (): Promise<ResolvedAgent | null> => projectAgent(ctx, config);
    if (staff && prefer === 'instance') return house();
    // Asked for the project's agent and it has none — say so rather than quietly billing the
    // operator, which is the opposite of what "use the project agent" meant.
    if (staff && prefer === 'project') return own();
    if (staff) return (await house()) ?? (await own());
    return (await own()) ?? (await house());
  }

  /** Which configurations exist for this project + whether this caller may switch between them. */
  async function agentSourcesFor(ctx: ProjectContext): Promise<{ project: boolean; instance: boolean; canChoose: boolean }> {
    // `house` is what THIS user can actually reach, so a client refused by the audience gate is told
    // there is no platform agent rather than being offered a switch to one that will not answer.
    const config = await projectAiConfig(ctx);
    const [own, house, staff] = await Promise.all([
      projectAgent(ctx, config),
      platformFundedAgent(ctx.userId, config?.useBuiltIn === true),
      isStaff(ctx.userId),
    ]);
    const instance = house !== null;
    // Only worth offering a switch when there are genuinely two to switch between.
    return { project: own !== null, instance, canChoose: staff && own !== null && instance };
  }

  registerAiAgentRoutes(app, {
    db,
    resolveAgent: resolveAiProvider,
    agentSources: agentSourcesFor,
    agentGrants: agentGrantsRepo,
    aiUsageRepo,
    aiQuota,
    resolveProject,
    isWriter: (ctx) => WRITE_ROLES.has(ctx.role),
    isAdmin: isInstanceAdmin,
    getAgentInstructions: () => instanceSettingsRepo.getEffectiveAgentInstructions(),
    getProjectNotes: async (ctx) => agentNotesText((await contentRepo.list(ctx, 'agent_notes'))[0]),
    rl,
    onShutdown: shutdown.onShutdown,
    cloneOrchestration: {
      // Imported pages that still need authoring (have an import source), home first, skipping link
      // placeholders. The gate — not this list — decides whether each is actually done.
      listPages: async (ctx) => {
        const allPages = (await contentRepo.list(ctx, 'page')) as Page[];
        const byId = pagesById(allPages);
        return allPages
          .filter((p) => Boolean((p.data as { swImport?: { sourceUrl?: string } } | undefined)?.swImport?.sourceUrl))
          .filter((p) => !isLinkPage(p))
          .sort((a, b) => (((a.path ?? '') === '' ? 0 : 1) - ((b.path ?? '') === '' ? 0 : 1)))
          .map((p) => ({ pageId: p.id, slug: pathToSlug(pagePath(p, byId)) ?? '', title: p.title }));
      },
      // AUTHORITATIVE gate — DETERMINISTIC, no server-side AI (so it never mixes a second, platform-billed
      // AI call into a cheap-token CLI clone). Re-runs the (already-tested) clone-audit route with the
      // agent's own scoped token — its non-advisory STRUCTURE / BEHAVIOUR checks only (the computed-style
      // visual legs are ADVISORY: coverage is blind to casing/dividers/icon-style/section-height, so it can't
      // terminate the loop) — and re-reads the STORED source for the anti-lie marker check. The agent's own
      // claim is ignored. The VISUAL fidelity (layout/images/sections vs the live original) is the agent's job:
      // it self-judges the deterministic visual_audit side-by-sides region-by-region while authoring.
      runGate: async (token, ctx, pageId) => {
        const inject = async (path: string): Promise<Record<string, unknown>> => {
          const res = await app.inject({ method: 'GET', url: path, headers: { authorization: `Bearer ${token}` } });
          if (res.statusCode < 200 || res.statusCode >= 300) throw new Error(`${path} → ${res.statusCode}`);
          return JSON.parse(res.payload) as Record<string, unknown>;
        };
        const pid = ctx.projectId;
        const ca = await inject(`/projects/${pid}/clone-audit/${encodeURIComponent(pageId)}`).catch((e: unknown) => ({ error: String(e) }));
        const source = ((await contentRepo.get(ctx, 'page', pageId).catch(() => null)) as Page | null)?.source ?? null;
        const markers = checkNativeMarkers(source);
        const checks = Array.isArray((ca as { checks?: AuditCheck[] }).checks) ? (ca as { checks: AuditCheck[] }).checks : null;
        const structuralFails = checks
          ? checks.filter((c) => !c.advisory && !c.pass).map((c) => `${c.label} — ${c.detail}`)
          : ['clone_audit could not run (fix the page so it renders)'];
        return { pass: structuralFails.length === 0 && markers.ok, structuralFails, markers };
      },
    },
  });

  // Liveness: the process is up and serving. A pure ping — no DB, no dependencies — so an orchestrator
  // never restarts a healthy pod just because the DB is briefly busy. FULLY rate-limit-exempt: it's a
  // zero-cost literal, and probes from the LB/orchestrator (often a shared source IP) must never be
  // throttled into a false "down".
  // `ok` is unchanged so existing probes keep working; `memory` is added because the ledger's headroom
  // was previously invisible from outside the container. An instance can refuse every image write
  // while `/health` cheerfully returns `{ok:true}` — `admissionFailingForMs` is the number that tells
  // an operator the difference between a spike and a stuck instance.
  app.get('/health', { config: { rateLimit: false } }, async () => {
    const mb = (n: number): number => Math.round(n / 1024 / 1024);
    // The preview stat is NOT gated on the memory budget: they are separate subsystems, and hiding it
    // until an unrelated flag flips made it absent in every embedding that never calls
    // initMemoryBudget() — including this project's own test harness.
    const previews = { count: previewStore.size, retainedMB: mb(previewStore.retainedBytes) };
    if (!memoryBudgetReady) return { ok: true, previews };
    const snap = await memoryBudget.snapshot();
    return {
      ok: true,
      memory: {
        limitMB: mb(snap.limitBytes),
        usedMB: mb(snap.usedBytes),
        reservedMB: mb(snap.reservedBytes),
        availableMB: mb(snap.availableBytes),
        derivedFromHost: snap.derivedFromHost,
        admissionFailingForMs: _admissionFailingForMs(),
      },
      // The preview store was the instance's largest single consumer before it grew a byte budget —
      // surfacing what it holds is what makes that verifiable from outside the process.
      previews,
    };
  });

  // Readiness: the instance can actually serve requests — the DB is reachable + migrated. A load balancer
  // / orchestrator holds traffic until this returns 200; a briefly-unreachable DB yields 503 (drain, not
  // restart). Unlike /health it does real per-request DB I/O, so it gets its OWN generous bucket (60/min —
  // far above any probe cadence) rather than full exemption, so it can't be an unauthenticated DB amplifier.
  app.get('/ready', { config: rl(60) }, async (req, reply) => {
    try {
      await db.run(sql`select 1`);
      return { ok: true };
    } catch (err) {
      req.log.error({ err }, 'readiness check failed: database unreachable');
      return reply.code(503).send({ ok: false });
    }
  });

  // The machine-readable authoring contracts of the first-party interactive components
  // (data-sw-component): markers, part roles, config attributes, and markup skeletons.
  // STATIC platform metadata (the same constant the renderer registry is pinned to — no
  // tenant data, no instance config), served so agents and tooling can discover the
  // component vocabulary structurally instead of relying on prose docs. Public like
  // /health + /version, but rate-limited since the payload is non-trivial.
  app.get('/authoring/components', { config: rl(60) }, async () => ({ components: COMPONENT_CATALOG }));

  // Icon search for {{sw-icon "name"}} (Phosphor). STATIC platform data. `q` accepts MULTIPLE terms,
  // comma- or whitespace-separated → one match group per term. Powers the editor icon library + the MCP
  // search_icons tool. `limit` caps each group (1–48, default 24).
  app.get('/authoring/icons/search', { config: rl(60) }, async (req) => {
    const q = req.query as { q?: unknown; limit?: unknown };
    // Cap the query length (the search is synchronous + per-term-linear; iconSearchTerms also caps the
    // term COUNT). Matches the MCP tool's 200-char bound — together these keep this PUBLIC route bounded.
    const query = (typeof q.q === 'string' ? q.q : '').slice(0, 200);
    const limit = Math.min(48, Math.max(1, Number.parseInt(typeof q.limit === 'string' ? q.limit : '', 10) || 24));
    return { query, results: searchIcons(query, limit) };
  });

  // The Phosphor name + weight lists — the editor icon library fetches these so it can search/paginate
  // client-side WITHOUT bundling the (multi-MB) icon-body data into the editor. STATIC platform data.
  app.get('/authoring/icons/names', { config: rl(60) }, async () => ({ names: PHOSPHOR_NAMES, weights: PHOSPHOR_WEIGHTS }));

  // Render a BATCH of icons to inline <svg> (the editor library previews a page at a time, per weight).
  // `names` is comma-separated, capped; `weight` is one of PHOSPHOR_WEIGHTS (default fill). Bodies come
  // only from the trusted maps; renderIconSvg attribute-escapes. STATIC; bounded (≤120 names/call).
  app.get('/authoring/icons/render', { config: rl(120) }, async (req) => {
    const q = req.query as { names?: unknown; weight?: unknown };
    const weight = typeof q.weight === 'string' && (PHOSPHOR_WEIGHTS as readonly string[]).includes(q.weight) ? q.weight : 'fill';
    const names = (typeof q.names === 'string' ? q.names : '')
      .slice(0, 3000) // cap the raw string too (defense-in-depth, mirrors the search route), then the count
      .split(',')
      .map((n) => n.trim())
      .filter(Boolean)
      .slice(0, 120);
    const svgs: Record<string, string> = {};
    for (const name of names) {
      const svg = name.startsWith('brand:') ? renderIconSvg(name, 'h-6 w-6') : renderIconSvg(`${name}:${weight}`, 'h-6 w-6');
      if (svg) svgs[name] = svg;
    }
    return { weight, svgs };
  });

  // Texture library — transparent, tileable PNG overlays (from transparenttextures.com). The colour
  // comes from the element's `background-color` (a CI token), so one asset works over any brand colour.
  // With `?q=` → per-term search groups (powers the MCP search_textures tool); without → the full name
  // list (the editor texture library fetches this once, then lazy-loads thumbnails). STATIC platform data.
  app.get('/authoring/textures', { config: rl(60) }, async (req) => {
    const q = req.query as { q?: unknown; limit?: unknown };
    const query = (typeof q.q === 'string' ? q.q : '').slice(0, 200);
    if (query.trim()) {
      const limit = Math.min(48, Math.max(1, Number.parseInt(typeof q.limit === 'string' ? q.limit : '', 10) || 24));
      return { query, results: searchTextures(query, limit) };
    }
    return { names: TEXTURE_NAMES };
  });

  // Serve one texture PNG. `:file` is `<name>.png`; the base name is ALLOWLIST-validated against the
  // catalog inside `readTexture` (no path traversal). Immutable + CORS so preview + exported sites on
  // any origin load it. (The published site itself uses the rewritten relative `_assets/` copy.)
  app.get<{ Params: { file: string } }>('/authoring/textures/:file', { config: rl(MEDIA_ASSET_RL_MAX) }, async (req, reply) => {
    const { file } = req.params;
    if (!file.endsWith('.png')) return reply.code(404).send({ error: 'not found' });
    const bytes = await readTexture(file.slice(0, -4));
    if (!bytes) return reply.code(404).send({ error: 'not found' });
    return reply
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff')
      .header('access-control-allow-origin', '*')
      .header('cross-origin-resource-policy', 'cross-origin')
      .type('image/png')
      .send(bytes);
  });

  // The bundled IMAGE MAP starter templates: metadata for the picker (STATIC platform data — the
  // ~940 KB of config stays on disk, see imagemap-assets.ts).
  app.get('/authoring/imagemaps', { config: rl(60) }, async () => ({ templates: IMAGE_MAP_TEMPLATES }));

  // One template's CONFIG, for previewing it before it is materialised into a project. `:id` is
  // ALLOWLIST-validated against the catalog inside readTemplateConfig (no path traversal).
  app.get<{ Params: { id: string } }>('/authoring/imagemaps/templates/:id', { config: rl(60) }, async (req, reply) => {
    const config = await readTemplateConfig(req.params.id);
    if (!config) return reply.code(404).send({ error: 'not found' });
    return reply.header('cache-control', 'public, max-age=3600').send({ config });
  });

  // Serve one template image. ALLOWLIST-validated in readTemplateImage. Immutable + CORS so the
  // editor preview loads it from any origin — a PROJECT's copy is imported into its media library,
  // so nothing published ever points here.
  app.get<{ Params: { file: string } }>('/authoring/imagemaps/:file', { config: rl(MEDIA_ASSET_RL_MAX) }, async (req, reply) => {
    const { file } = req.params;
    const bytes = await readTemplateImage(file);
    if (!bytes) return reply.code(404).send({ error: 'not found' });
    // Type from the extension rather than a hardcoded image/jpeg — today every template image is a
    // JPEG, but `nosniff` means a wrong type would simply fail to render rather than fall back.
    const ext = file.slice(file.lastIndexOf('.') + 1).toLowerCase();
    const type = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'svg' ? 'image/svg+xml' : 'image/jpeg';
    return reply
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff')
      .header('access-control-allow-origin', '*')
      .header('cross-origin-resource-policy', 'cross-origin')
      .type(type)
      .send(bytes);
  });

  // "Fork existing effect" snippets for the Website-settings custom-code editors — each built-in
  // nav/button/preloader effect as a self-contained, ready-to-run HTML snippet (derived from the same
  // source as the built-ins, so it can't drift). STATIC platform data; computed once + cached.
  app.get('/authoring/effect-forks', { config: rl(60) }, async () => buildEffectForks());

  // The compiled button-preview stylesheet for the Website-settings "Button effects" modal — the .btn
  // baseline + every effect/shape/accent utility. STATIC platform CSS (brand-agnostic; the editor
  // injects the project's --sw-color-* into the preview iframe); computed once + cached.
  app.get('/authoring/button-preview-css', { config: rl(60) }, async () => ({ css: await buttonPreviewCss() }));

  // The Tailwind CSS reference for the Library's "TailwindCSS Reference" modal: every utility class
  // the bundled Tailwind can generate, the CSS each produces, and the authored per-topic prose.
  // STATIC platform data (no tenant input), serialized + hashed once — see tailwind-reference.ts.
  // Served revalidating with a content ETag: the payload is ~1.8 MB but only changes when Tailwind is
  // upgraded or the prose is edited, so a returning editor gets a 304 with no body.
  app.get('/authoring/tailwind/reference', { config: rl(60) }, async (req, reply) => {
    const { body, etag } = tailwindReferencePayload();
    // If-None-Match may carry a comma list (RFC 9110 §13.1.2) — match against any listed validator.
    const inmRaw = req.headers['if-none-match'];
    const inm = Array.isArray(inmRaw) ? inmRaw.join(',') : inmRaw;
    if (typeof inm === 'string' && inm.split(',').some((v) => v.trim() === etag)) {
      return reply.header('etag', etag).header('cache-control', 'no-cache').code(304).send();
    }
    return reply
      .header('etag', etag)
      .header('cache-control', 'no-cache')
      .header('x-content-type-options', 'nosniff')
      .type('application/json; charset=utf-8')
      .send(body);
  });
  // The Library "Parallax" builder's live preview DOCUMENT (the chosen element beside a static twin,
  // driven by the REAL runtime). Served as text/html under `Content-Security-Policy: sandbox
  // allow-scripts` so the inline runtime RUNS in an opaque, isolated origin — the editor's own CSP
  // (`script-src 'self'`) would block an inline script in a `srcdoc` iframe, so the editor points the
  // iframe `src` HERE instead. Only clamped numeric/enum channel params reach the markup (no tenant
  // strings, no brand vars) → no injection surface. STATIC apart from the query knobs; rate-limited.
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/authoring/parallax-preview',
    { config: rl(60) },
    async (req, reply) => {
      const q = req.query;
      const numPair = (v: string | undefined): [number, number] | null => {
        if (typeof v !== 'string') return null;
        const parts = v.split(',').map(Number);
        return parts.length === 2 && Number.isFinite(parts[0]) && Number.isFinite(parts[1]) ? [parts[0]!, parts[1]!] : null;
      };
      // Each channel: its from,to plus an optional per-channel window + OUT phase (query keys mirror the
      // data attributes minus the prefix, e.g. `opacity`, `opacity-range`, `opacity-out`, `opacity-out-range`).
      const chan = (name: string) => {
        const main = numPair(q[name]);
        return main
          ? { from: main[0], to: main[1], range: numPair(q[`${name}-range`]), out: numPair(q[`${name}-out`]), outRange: numPair(q[`${name}-out-range`]) }
          : null;
      };
      const html = parallaxPreviewDoc({
        axis: q.axis === 'x' ? 'x' : 'y',
        range: numPair(q.range),
        translate: chan('translate'),
        opacity: chan('opacity'),
        scale: chan('scale'),
        blur: chan('blur'),
      });
      return reply
        .header('content-security-policy', 'sandbox allow-scripts')
        .header('x-frame-options', 'SAMEORIGIN')
        .type('text/html')
        .send(html);
    },
  );

  // The Library "SVG animation" builder's live preview DOCUMENT (the chosen effect + timing looping on a
  // sample line-art SVG, driven by the REAL runtime). Served under `Content-Security-Policy: sandbox
  // allow-scripts` like the parallax preview above, for the same reason. Only the allowlisted effect
  // keyword + clamped numeric timing reach the markup (svgAnimAttrs validates) → no injection surface.
  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/authoring/svg-preview',
    { config: rl(60) },
    async (req, reply) => {
      const q = req.query;
      const int = (v: string | undefined): number | undefined => {
        const n = Number.parseInt(v ?? '', 10);
        return Number.isFinite(n) ? n : undefined;
      };
      const html = svgAnimPreviewDoc({
        effect: q.effect,
        duration: int(q.duration),
        delay: int(q.delay),
        easing: q.easing,
        drawDir: q['draw-dir'] === 'reverse' ? 'reverse' : undefined,
        fill: q.fill === 'true',
        origin: q.origin,
      });
      return reply
        .header('content-security-policy', 'sandbox allow-scripts')
        .header('x-frame-options', 'SAMEORIGIN')
        .type('text/html')
        .send(html);
    },
  );

  // The SVG Animation Studio's live CANVAS document (renders the user's SVG + plays the real runtimes +
  // reports clicks/highlights). STATIC — all content arrives via postMessage from the editor; served
  // under the same sandbox CSP as the previews above (opaque origin, no session).
  app.get('/authoring/svg-studio-preview', { config: rl(60) }, async (_req, reply) =>
    reply
      .header('content-security-policy', 'sandbox allow-scripts')
      .header('x-frame-options', 'SAMEORIGIN')
      .type('text/html')
      .send(svgStudioPreviewDoc()),
  );

  // The system WIDGET catalog — managed, data-backed drop-ins (hero-slider, …) the editor's Widgets
  // rail browses and inserts as {{> name}}. STATIC platform metadata (no tenant data): name/label/
  // description, the component it's built on, and the config dataset(s) it provisions on save. The
  // body + manifest stay server-side; the editor only needs this slim descriptor.
  app.get('/authoring/widgets', { config: rl(60) }, async () => ({
    widgets: GLOBAL_WIDGETS.map((w) => ({
      name: w.name,
      label: w.label,
      description: w.description,
      component: w.component,
      datasets: w.provides.datasets.map((d) => ({ slug: d.slug, name: d.name })),
    })),
  }));

  // The DEPLOYED editor SPA's build id — the content hash of its main bundle, read ONCE from the served
  // index.html (it only changes on a redeploy = a new container). The editor compares this to its own
  // running bundle hash to detect "a newer version is deployed; reload your stale tab". Cached after first read.
  let editorBuildId: string | null | undefined;
  const getEditorBuildId = async (): Promise<string | null> => {
    if (editorBuildId !== undefined) return editorBuildId;
    editorBuildId = null;
    if (opts.editorDist) {
      try {
        const indexHtml = await readFile(join(opts.editorDist, 'index.html'), 'utf8');
        const m = indexHtml.match(/assets\/index-([A-Za-z0-9_-]+)\.js/);
        if (m) editorBuildId = m[1]!;
      } catch {
        /* editorDist missing / unreadable → leave null (no stale-tab check) */
      }
    }
    return editorBuildId;
  };

  // Pull-based update check for the in-app banner. Public + informational. `build` = the running editor
  // SPA's content hash (for stale-tab reload); `current`/`latest` = the self-hosted release-upgrade check.
  // This INSTANCE's RFC 9116 security.txt (not the per-project one the publisher emits into a client
  // site). Generated per request so `Expires` is always ~90 days out and can never go stale; served
  // as text/plain per RFC 9116 §3, and `no-cache` so a changed SW_SECURITY_CONTACT takes effect at
  // once. Registered as an explicit route because the SPA fallback would otherwise answer this path
  // with index.html — a 200 and a page of HTML where a scanner expects the file.
  app.get('/.well-known/security.txt', async (_req, reply) => {
    return reply
      .type('text/plain; charset=utf-8')
      .header('cache-control', 'no-cache')
      .send(
        renderPlatformSecurityTxt({
          now: new Date(),
          contacts: opts.securityContacts,
          // Canonical ONLY from the CONFIGURED origins — never derived from the request Host, which is
          // caller-supplied and would reflect an arbitrary origin into a published file. RFC 9116 allows
          // `Canonical` to repeat, so an instance answering on several hostnames names them all.
          canonicals: allPlatformOrigins(platformOrigins()),
        }),
      );
  });

  // The PLATFORM's robots.txt: nothing here is for search engines except the `/sites/` path form, which stays
  // open so a crawler can follow it and see whatever the site answers (see platform-robots.ts). Only the
  // platform's own hosts reach this route: `rewriteUrl` sends a site host's `/robots.txt` to that site's own
  // file. Explicit, like security.txt above, so the SPA fallback never answers it with HTML.
  app.get('/robots.txt', async (_req, reply) =>
    reply.type('text/plain; charset=utf-8').header('cache-control', 'no-cache').send(PLATFORM_ROBOTS_TXT),
  );

  app.get('/version', async () => {
    const current = opts.version ?? '0.0.0';
    const latest = opts.latestVersion ? await opts.latestVersion() : null;
    return {
      current,
      latest,
      updateAvailable: latest ? isNewer(latest, current) : false,
      releaseUrl: opts.releaseUrl ?? null,
      build: await getEditorBuildId(),
    };
  });

  // Single-container mode: serve the editor SPA at `/`, with a fallback to
  // index.html for non-API GET routes (client-side navigation / refresh).
  if (opts.editorDist) {
    // CSP for the editor SPA document ONLY (not published /sites pages, which keep the strict
    // default + never reference Google): the Google-Fonts picker BROWSES by loading webfonts from
    // Google in the admin's browser (selected fonts are then self-hosted), so allow the Google
    // style + font hosts here. `setHeaders` overriding the response CSP makes the onSend default-
    // CSP hook skip it (it only sets the default when no CSP is present).
    // The `sha256-…` allows the single inline FOUC script in editor/index.html (applies the persisted
    // color theme before first paint, so dark-mode users see no light flash). It is the ONLY inline
    // script permitted (no `unsafe-inline`); its hash covers the script's exact bytes — if that script
    // in apps/editor/index.html ever changes, recompute this hash (sha256, base64, of the script body).
    // If the hash ever mismatches, the script is simply blocked and main.tsx applies the theme instead
    // (a brief flash, never broken).
    // Computed PER RESPONSE, not once at registration: `frameAncestors` is live-updated when an admin
    // saves the embedding setting, and this is the document an embedder actually frames — baking the
    // policy in at boot would mean the setting only took effect after a restart.
    // ★ `img-src … blob:` is what lets the Image Editor open a DROPPED file: it has no URL, so it is
    // shown via `URL.createObjectURL`, and without this the browser blocks the load, the editor says
    // "That image could not be read", and drag-and-drop import is simply dead. It grants nothing new
    // — a blob URL only addresses bytes this page just created, strictly narrower than the `data:`
    // already allowed. NOTE there are TWO editor-surface policies: this SPA shell one and the API
    // response one above; the shell is what the app actually runs under, so fixing only the other one
    // changes nothing (verified by driving a real browser — jsdom enforces no CSP at all).
    const editorCsp = (): string =>
      "default-src 'self'; script-src 'self' 'sha256-tlhaSBLKS1jokEVelo26MbNXtbB3d+qnWj1D95nCkH4='; img-src 'self' data: blob: https:; " +
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; " +
      `object-src 'none'; base-uri 'self'; frame-ancestors ${frameAncestors ?? "'none'"}`;
    /** Stamps the SPA shell's framing headers: XFO is omitted once an allowlist is active (it cannot
     *  express one), leaving `frame-ancestors` as the guard. */
    /** A request for Vite's content-hashed build output (`/assets/…`), ignoring any query string. */
    const isBuildAssetPath = (url: string): boolean => (url.split('?', 1)[0] ?? '').startsWith('/assets/');
    const applyShellFraming = (reply: { header(k: string, v: string): unknown }): void => {
      reply.header('content-security-policy', editorCsp());
      if (frameAncestors === null) reply.header('x-frame-options', 'DENY');
    };
    // `dotfiles: 'deny'` makes the posture explicit (don't rely on @fastify/send's 'ignore'
    // default): a dotfile under editorDist (e.g. a stray .env) is never served.
    await app.register(fastifyStatic, {
      root: opts.editorDist,
      prefix: '/',
      wildcard: false,
      dotfiles: 'deny',
      // @fastify/static v10 passes a FastifyReply here (v9 passed the raw ServerResponse), so use
      // reply.header(...) rather than res.setHeader(...).
      setHeaders: (reply, path) => {
        if (path.endsWith('index.html')) {
          applyShellFraming(reply);
          // The SPA entry must always revalidate so a new deploy's content-hashed asset URLs are picked up.
          reply.header('cache-control', 'no-cache');
        } else if (/[/\\]assets[/\\]/.test(path)) {
          // Vite content-hashes asset filenames (the build's `?v`), so cache them forever.
          reply.header('cache-control', 'public, max-age=31536000, immutable');
        }
      },
    });
    // Rate-limit the catch-all so unknown-path probing/enumeration is throttled too.
    app.setNotFoundHandler({ preHandler: app.rateLimit() }, (req, reply) => {
      // ★ NEVER answer a missing BUILD ASSET with the SPA shell. `/assets/*` is Vite's content-hashed
      // output: a name that isn't on disk is not a client-side route, it is a STALE one — a tab opened
      // before a redeploy asking for the previous build's chunk. Handing it index.html returns 200 with
      // `text/html` where the browser expects a JS module, so `import()` rejects on a MIME/parse error
      // instead of a clean 404, and every lazily-loaded surface (the icon library's brand + flag tabs,
      // the DaisyUI variants, the Google-fonts catalog) silently fails in a still-working editor. Same
      // reasoning as the `/.well-known/security.txt` carve-out above: a 200 page of HTML where a file
      // was expected is worse than the honest 404.
      if (isBuildAssetPath(req.url)) return reply.code(404).send({ error: 'not found' });
      if (req.method === 'GET' && !isApiPath(req.url)) {
        applyShellFraming(reply);
        return reply
          .header('cache-control', 'no-cache') // SPA shell: revalidate so a new deploy is picked up on refresh
          .sendFile('index.html');
      }
      return reply.code(404).send({ error: 'not found' });
    });
  }

  // ---- Isolated template render (Handlebars in a child-process worker pool) ----
  // The live-preview backend for the code-first template editor: renders a supplied
  // template against the project's Corporate Identity + datasets, inside a memory-capped
  // worker. Owner/admin only — template authoring is a developer action.
  const RenderTemplateBody = z
    .object({
      // Ad-hoc source (the live editing loop) OR a stored source-page by id.
      template: z.string().max(256 * 1024).optional(),
      pageId: z.string().max(200).optional(),
      page: z.object({ title: z.string().max(300), path: z.string().max(2048) }).partial().optional(),
      // When true, wrap the rendered body in a full styled <!doctype> document (the doc
      // shell + the source's compiled Tailwind utilities inlined) so the editor preview is
      // STYLED. Default false → the bare rendered body (used by API consumers/tests).
      document: z.boolean().optional(),
    })
    .refine(
      (b) => (b.template !== undefined) !== (b.pageId !== undefined),
      'provide exactly one of template or pageId',
    );
  app.post<{ Params: { projectId: string } }>(
    '/projects/:projectId/render-template',
    // 30/min — aligned with the small worker pool's throughput (avoids a deep parent queue).
    { bodyLimit: 512 * 1024, config: rl(30) },
    async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:read');
      if (!WRITE_ROLES.has(ctx.role)) {
        throw new ForbiddenError('template authoring requires an owner/admin role');
      }
      if (!renderPool) return reply.code(503).send({ error: 'rendering is not available' });
      const body = RenderTemplateBody.parse(req.body);

      // Resolve the template source + page context: a stored source-page (by id) or ad-hoc.
      let templateSource: string;
      let pageCtx: Record<string, unknown> = body.page ?? { title: project.name, path: '/' };
      let storedPage: Page | undefined;
      if (body.pageId !== undefined) {
        // Re-parse the stored page (not a bare cast) so a dirty/legacy DB row can't reach
        // the render path unvalidated; NotFound → 404.
        const page = PageSchema.parse(await contentRepo.get(ctx, 'page', body.pageId));
        if (!page.source) return reply.code(400).send({ error: 'this page has no template source' });
        templateSource = page.source;
        storedPage = page;
        // `{{ page.path }}` is the full route computed from the parent chain; `page.slug` is the
        // page's OWN segment (its `path` field) — mirrors the member-preview/publish page context.
        const allForPath = pagesById((await contentRepo.list(ctx, 'page')) as Page[]);
        // page.data carries the page's editable text/url overrides (the data-sw-* directives).
        pageCtx = { title: page.title, slug: page.path, path: pagePath(page, allForPath), data: page.data };
      } else {
        templateSource = body.template as string; // refine guarantees one of template/pageId
      }

      // Binding context: company (identity), website (public fields only), page, datasets→dataset.
      let company: Record<string, unknown> = { name: project.name };
      let website: Record<string, unknown> | undefined;
      let themeBodyClass = '';
      let themeStickyHeader: StickyHeaderSetting | undefined;
      let themeCustomScripts: string | undefined;
      let themePreloader: string | undefined;
      let themeEmitContentTokens = false;
      let themeCriticalCss: string | undefined;
      let brand: CorporateIdentity = { name: project.name, colors: {} };
      let projectDefaultLocale = 'en';
      // The READER's locale: a stored page's own, else (an ad-hoc body) the project default — the rule
      // /preview and publish apply. A function, because the default is only known once settings are read.
      const readerLocale = (): string => (storedPage ? localeOf(storedPage, projectDefaultLocale) : projectDefaultLocale);
      try {
        const settings = (await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID)) as Settings;
        company = settings.identity as unknown as Record<string, unknown>;
        brand = settings.identity;
        projectDefaultLocale = settings.settings?.defaultLocale ?? 'en';
        // `{{sw-translate}}` in the reader's locale, like its datasets and page links below — this used to
        // serve the default locale "to match" datasets that were not locale-resolved here; they are now.
        website = settings.website
          ? { siteUrl: settings.website.siteUrl, data: settings.website.data, consent: settings.website.consent, t: resolveTranslations(settings.website.translations, readerLocale(), projectDefaultLocale), enableThemes: settings.website.enableThemes }
          : undefined;
        themeBodyClass = websiteEffectsClasses(settings.website?.effects);
        themeStickyHeader = settings.website?.effects?.stickyHeader;
        themeCriticalCss = settings.website?.criticalCss;
        const fx = websiteEffectsCustomCode(settings.website?.effects);
        themeCustomScripts = fx.bodyEnd || undefined;
        // NO preloader on this canvas either — same reasoning as the page-preview route above, which
        // this one had been left out of step with. It passed the author's custom code RAW (not even
        // inside the platform wrapper), and no preloader runtime ships in this shell, so a custom
        // overlay rendered here had nothing to clear it and simply covered the canvas. A preloader is
        // whole-site chrome; the whole-site draft preview is where it means anything.
        themePreloader = undefined;
        themeEmitContentTokens = !!(fx.bodyEnd || fx.preloader);
      } catch (err) {
        if (!(err instanceof NotFoundError)) throw err;
      }
      const renderLocale = readerLocale();
      if (storedPage) {
        // Locale context (resolved + default) for a stored page — member-preview/publish parity, so
        // locale-aware helpers ({{sw-active}}'s locale-home rule) behave the same in this authoring
        // render. Ad-hoc bodies stay locale-less (the helper then falls back to the "/"-only rule).
        pageCtx = { ...pageCtx, locale: renderLocale, defaultLocale: projectDefaultLocale };
      }
      // Pages the live site ships (drafts excluded) — what a page link here may resolve to, as in
      // /preview and publish: a reference to a draft page renders empty rather than as a live link.
      const renderPages = publishedPages((await contentRepo.list(ctx, 'page')) as Page[]);
      const byDataset = new Map<string, Entry[]>();
      for (const entry of (await contentRepo.list(ctx, 'entry')) as Entry[]) {
        // Appended in place: copying the list per entry was quadratic (5,000 rows: 16 ms a keystroke).
        const list = byDataset.get(entry.dataset);
        if (list) list.push(entry);
        else byDataset.set(entry.dataset, [entry]);
      }
      for (const list of byDataset.values()) list.sort(compareEntryOrder);
      // The same projection /preview and publish make: `dataset.<name>` reads the reader's locale variant,
      // and a `page` field's stored id becomes the page's attributes ({{target.path}}, {{target.title}}) —
      // without it this render fed the raw id, and a loop checked here rendered blank links. Draft entries
      // still show (work in progress), as in /preview.
      const data = resolveDatasetPageRefs(
        resolveLocaleEntries(Object.fromEntries(byDataset), storedPage?.locale),
        (await contentRepo.list(ctx, 'dataset')) as Dataset[],
        renderPages,
        projectDefaultLocale,
        renderLocale,
      );
      // Reusable Handlebars partials the template can {{> name}} (validated at render): built-in
      // globals + the project's own (project wins on a name collision), then the MANAGED Widget
      // bodies LAST so a widget name can't be shadowed.
      const partials = {
        ...(await globalSnippetPartials(contentRepo)),
        ...Object.fromEntries(((await contentRepo.list(ctx, 'snippet')) as Snippet[]).map((s) => [s.name, s.source])),
        ...WIDGET_PARTIALS,
      };
      // The template plus every snippet it composes (transitively) — what the referenced-only gates below
      // read, as in /preview and publish, so a binding named only inside a `{{> snippet}}` still resolves.
      const templateScan = [templateSource, ...Object.values(reachablePartials([templateSource], partials))].join('\n');
      // Keyed entry access for this template (only the datasets it addresses by key) — over the same
      // locale-resolved entries as the loops, as in /preview and publish.
      const item = keyedDatasets(templateScan, data);
      // `{{sw-page-url "<id>"}}` resolves here too (the stored page's locale; an ad-hoc body is the
      // default locale), so a link checked in the code editor matches the preview and the live site.
      const renderPageUrls = templateScan.includes('sw-page-url')
        ? pageUrlsContext(renderPages, renderLocale, projectDefaultLocale, templateScan)
        : undefined;
      // Public form definitions + same-origin endpoints so the code editor's live render shows
      // {{sw-form}} / data-sw-form embeds (parity with the member /preview path).
      const renderForms = resolveFormEndpoints(
        Object.fromEntries(((await contentRepo.list(ctx, 'form')) as Form[]).map((f) => [f.id, toPublicForm(f)])),
        (fid) => `/f/${project.id}/${fid}/preview`, // dry run — a render preview never mails a lead
      );
      const renderBookingConfig = ((await contentRepo.list(ctx, 'booking')) as BookingConfig[])[0];
      // Read only when a captcha-flagged form or booking set-up exists (mirrors the /preview gate).
      const renderCaptcha =
        Object.values(renderForms).some((f) => f.captcha) || renderBookingConfig?.captcha
          ? captchaRenderConfig(await loadProjectCaptchaById(db, project.id))
          : undefined;
      const renderBooking = bookingRenderContext(renderBookingConfig, renderCaptcha);
      // Bound the IPC payload serialized in THIS (parent) process — a large dataset must
      // not spike the API's heap (only the worker carries a --max-old-space ceiling).
      if (JSON.stringify(data).length + JSON.stringify(item).length + JSON.stringify(partials).length + JSON.stringify(renderForms).length > 4 * 1024 * 1024) {
        return reply.code(413).send({ error: 'project data is too large to render' });
      }

      try {
        const rendered = await renderPool.render(templateSource, {
          company,
          website,
          page: pageCtx,
          ...(renderPageUrls ? { pageUrls: renderPageUrls } : {}),
          dataset: data,
          item,
          partials,
          forms: renderForms,
          ...(renderCaptcha ? { captcha: renderCaptcha } : {}),
          ...(renderBooking ? { booking: renderBooking } : {}),
        });
        if (!body.document) return reply.send({ html: rendered });
        // Styled-document preview: wrap the rendered body in the publish doc shell + inline
        // the source's own Tailwind utilities (shared with the member `/preview` path).
        const previewPage: Page = {
          id: 'preview',
          path: String(pageCtx.path ?? '/'),
          title: String(pageCtx.title ?? project.name),
        };
        const projectMedia = (await contentRepo.list(ctx, 'media')) as MediaAsset[];
        const html = await styledSourceDocument(previewPage, brand, rendered, {
          // Self-hosted @font-face so the code-editor preview doesn't fall back to system fonts.
          ...fontMediaShell(projectMedia, project.slug),
          formApi: { base: '', project: project.id, preview: true },
          criticalCss: themeCriticalCss, // site-wide critical CSS (gradient/chrome classes)
          bodyClass: themeBodyClass,
          stickyHeader: themeStickyHeader,
          customScripts: themeCustomScripts,
          preloader: themePreloader,
          emitBrandContentTokens: themeEmitContentTokens,
        });
        // Mint a previewStore token so the editor loads the doc via an iframe `src` (served under an
        // opaque-origin `sandbox` CSP) instead of `srcDoc` (which inherits the editor's own CSP).
        // `html` is still returned for API consumers/tests.
        previewEncodeLane.allow(project.slug, collectThumbRefs(html, project.slug), projectMedia);
        const token = await previewStore.put(html, { projectId: project.id, userId: ctx.userId });
        return reply.send({ html, token });
      } catch (err) {
        // Infra (worker/timeout) → 503; a template validation/compile/render error → 400.
        if (err instanceof RenderUnavailableError) return reply.code(503).send({ error: err.message });
        return reply.code(400).send({ error: err instanceof Error ? err.message : 'render failed' });
      }
    },
  );

  // Renders ONE stored snippet (project or `?scope=global`) to a styled, self-contained HTML
  // document for the editor's hover preview. Unlike render-template (owner-only, ad-hoc source),
  // this renders a STORED snippet BY ID, so it's safe at `content:read` — the same gate as the
  // member `/preview`. Served DIRECTLY (no token) as `text/html` under the opaque `sandbox
  // allow-scripts` CSP, loaded via an iframe `src`; errors render as a small HTML notice so the
  // iframe never shows a raw JSON error.
  app.get<{ Params: { projectId: string; id: string }; Querystring: { scope?: string } }>(
    '/projects/:projectId/snippets/:id/preview',
    // 30/min — this hits the SAME small render-worker pool as render-template, so it shares that
    // route's throughput-aligned cap (the client's hover debounce keeps real usage well under it).
    { config: rl(30) },
    async (req, reply) => {
      const { ctx, project } = await resolveProject(req, 'content:read');
      // `msg` is a fixed set of static in-code strings (never user input) — typed as a union so a
      // future caller can't interpolate dynamic content into the served (sandboxed) document.
      const notice = (
        msg:
          | 'Preview is unavailable.'
          | 'This snippet no longer exists.'
          | 'The snippet library is too large to preview.'
          | 'This snippet has an error and can’t be previewed.',
        code = 200,
      ) =>
        reply
          .code(code)
          .header('content-security-policy', 'sandbox')
          .header('x-frame-options', 'SAMEORIGIN')
          .type('text/html')
          .send(
            `<!doctype html><meta charset="utf-8"><body style="margin:0;font:13px/1.5 system-ui,sans-serif;color:#64748b;display:grid;place-items:center;height:100vh;padding:1rem;text-align:center">${msg}</body>`,
          );
      if (!renderPool) return notice('Preview is unavailable.', 503);

      // Built-in + admin globals and the project's own snippets — both the resolvable partial set a
      // snippet may `{{> include}}` AND the source to preview. A Map keyed by own entries makes the
      // by-id lookup prototype-safe (snippet names can't be `__proto__` — SnippetSchema requires a
      // leading letter — but a Map is robust regardless).
      const globalPartials = await globalSnippetPartials(contentRepo);
      const projectMap = Object.fromEntries(((await contentRepo.list(ctx, 'snippet')) as Snippet[]).map((s) => [s.name, s.source]));
      // Widget bodies are resolvable as `{{> include}}` targets but are NOT a previewable scope —
      // they stay out of globalPartials/projectMap (the source-to-preview lookup below) and are
      // spread LAST so a managed widget name can't be shadowed by a snippet of the same name.
      const partials = { ...globalPartials, ...projectMap, ...WIDGET_PARTIALS };
      const scope = req.query.scope === 'global' ? 'global' : 'project';
      const source = new Map(Object.entries(scope === 'global' ? globalPartials : projectMap)).get(req.params.id);
      if (typeof source !== 'string') return notice('This snippet no longer exists.', 404);
      // Bound the IPC payload to the worker (source + the partial set; data/item are empty here).
      if (source.length + JSON.stringify(partials).length > 4 * 1024 * 1024) return notice('The snippet library is too large to preview.', 413);

      let brand: CorporateIdentity = { name: project.name, colors: {} };
      let website: Record<string, unknown> | undefined;
      let themeBodyClass = '';
      let themeStickyHeader: StickyHeaderSetting | undefined;
      let themeFxBodyEnd: string | undefined;
      let containerWidth: string | undefined;
      let themeCriticalCss: string | undefined;
      try {
        const settings = (await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID)) as Settings;
        brand = settings.identity;
        // Snippet HOVER preview is intentionally lean (empty data/item); `website.t` is omitted too, so
        // {{sw-translate}} in a hovered snippet renders its `default=`/'' fallback (no locale context here).
        website = settings.website ? { siteUrl: settings.website.siteUrl, data: settings.website.data, consent: settings.website.consent } : undefined;
        containerWidth = settings.website?.containerWidth;
        themeCriticalCss = settings.website?.criticalCss;
        themeBodyClass = websiteEffectsClasses(settings.website?.effects);
        themeStickyHeader = settings.website?.effects?.stickyHeader;
        // Custom nav/button effect code applies here too (a hovered nav snippet should show it); a
        // custom PRELOADER is deliberately omitted — a snippet hover doesn't want a loading overlay.
        themeFxBodyEnd = websiteEffectsCustomCode(settings.website?.effects).bodyEnd || undefined;
      } catch (err) {
        if (!(err instanceof NotFoundError)) throw err;
      }

      try {
        // No datasets/entries: a hover preview shows the snippet's STRUCTURE with brand styling +
        // resolved {{> partials}}; dataset loops / page.data bindings render empty (kept lean — no
        // per-hover entry load). Partials let a snippet that composes others preview correctly.
        const rendered = await renderPool.render(source, {
          company: brand as unknown as Record<string, unknown>,
          website,
          page: { title: project.name, path: '/' },
          dataset: {},
          item: {},
          partials,
        });
        const previewPage: Page = { id: 'snippet-preview', path: '/', title: project.name };
        const html = await styledSourceDocument(previewPage, brand, rendered, {
          // Self-hosted @font-face so this preview doesn't fall back to system fonts.
          ...fontMediaShell((await contentRepo.list(ctx, 'media')) as MediaAsset[], project.slug),
          formApi: { base: '', project: project.id, preview: true },
          criticalCss: themeCriticalCss, // site-wide critical CSS (gradient/chrome classes)
          bodyClass: themeBodyClass,
          stickyHeader: themeStickyHeader,
          customScripts: themeFxBodyEnd,
          emitBrandContentTokens: !!themeFxBodyEnd,
          containerWidth,
        });
        // `allow-forms` so an embedded form's submit fires here too; this render's forms point at the
        // dry-run endpoint (renderForms above), so a live render never mails anyone.
        reply.header('content-security-policy', PREVIEW_SANDBOX_CSP);
        reply.header('x-frame-options', 'SAMEORIGIN');
        return reply.type('text/html').send(html);
      } catch (err) {
        if (err instanceof RenderUnavailableError) return notice('Preview is unavailable.', 503);
        return notice('This snippet has an error and can’t be previewed.', 200);
      }
    },
  );

  // Graceful shutdown for k8s: drain + terminate render workers when Fastify closes.
  if (renderPool) {
    app.addHook('onClose', async () => {
      await renderPool.shutdown();
    });
  }
  // Close the shared screenshot browser too (no-op if it was never launched).
  app.addHook('onClose', async () => closeScreenshotBrowser());
  app.addHook('onClose', async () => buildRunner.close?.());
  // Stop the preview store's sweep timer with the app. The timer is unref'd so it never held the
  // process open, but the class documents a shutdown contract and every other long-lived resource
  // here honours one.
  app.addHook('onClose', async () => previewStore.close());
  // Write the last minute of statistics and remember today's visitors for the next start.
  app.addHook('onClose', async () => statsEngine.close());

  // Periodic housekeeping: prune expired sessions / MFA tickets / WebAuthn challenges so abandoned
  // flows don't accumulate. The timer is unref'd (never holds the process open) and cleared on close
  // (so tests don't leak timers); the interval is long enough not to fire inside a test run.
  /**
   * How long a derived artefact survives without being touched. Preview builds and source references
   * only; a build with no Local Hosting target is removed regardless of age, because age is not what
   * makes it useless.
   */
  const derivedRetentionMs = opts.derivedRetentionMs ?? 30 * 24 * 60 * 60 * 1000;

  /**
   * Sweep the three derived stores. The rules live in `storage-reaper.ts`; what matters HERE is the
   * `onPreviewReaped` wiring — `previewBuiltVersion` is an in-memory map whose check returns early
   * without testing that the directory still exists, so a build reaped behind this process's back
   * would serve 404s. Dropping the marker is what makes the next request rebuild instead, and it is
   * why this sweep cannot be a cron job.
   */
  async function reapDerivedStorage(): Promise<void> {
    const report = await sweepDerivedStorage(db, {
      ...(opts.publishRoot ? { publishRoot: opts.publishRoot } : {}),
      ...(opts.previewRoot ? { previewRoot: opts.previewRoot } : {}),
      ...(opts.sourceRefRoot ? { sourceRefRoot: opts.sourceRefRoot } : {}),
      retentionMs: derivedRetentionMs,
      busyProjectIds: activePublishes,
      onPreviewReaped: (projectId) => {
        previewBuiltVersion.delete(projectId);
        previewBuilds.delete(projectId);
      },
    });
    for (const [what, r] of [['unserved site builds', report.builds], ['stale preview builds', report.previews], ['stale source references', report.sourceRefs]] as const) {
      if (r.removed.length) app.log.info({ removed: r.removed.length, bytes: r.bytesFreed }, `reaped ${what}`);
    }
  }

  const sweepMs = opts.maintenanceSweepMs ?? 60 * 60 * 1000;
  /**
   * ★ Runs ONCE SHORTLY AFTER BOOT as well as on the interval, and that is not a nicety.
   *
   * With `setInterval` alone, an instance restarted more often than the interval NEVER sweeps — the
   * timer is always cancelled before it fires. That is not a hypothetical: a development instance,
   * anything redeployed a few times a day, and every container that crash-loops all fall into it, and
   * the symptom is silence rather than an error. Housekeeping that only runs on quiet machines is
   * housekeeping that does not run on the machines with the most to clean.
   *
   * The delay keeps it off the boot path, so a restart is not slowed by a filesystem walk and a
   * health check never waits behind one.
   */
  const runMaintenanceSweeps = (): void => {
    // Chained, not concurrent: the client reap only drops registrations nothing points at, so it has
    // to see the token sweep's deletions or a dead client survives on the strength of expired rows.
    void sweepExpiredAuthRows(db)
      .then(() => reapUnusedOAuthClients(db))
      .then(() => reapDeadPats(db))
      .catch((err) => app.log.warn(err, 'auth-row maintenance sweep failed'))
      // Sites the platform could not remove from its Google or Bing account when their project was deleted: tried again
      // with the account that registered them, until they go or 14 days pass (never throws; logs what it gives up).
      .then(() => siteRegistrar.retryRemovals());
    void revisionsRepo.sweepOld().catch((err) => app.log.warn(err, 'revision retention sweep failed'));
    // Spent proof-of-work challenges past their signed TTL. Dropping them cannot reopen a replay:
    // an expired challenge fails verification before the spent-check is ever consulted.
    void submissionsRepo.sweepSpentPow().catch((err) => app.log.warn(err, 'proof-of-work sweep failed'));
    // Booking claims end: lapsed holds and requests, and ledger bookings past retention, customers' details with them.
    void bookingClaimsRepo
      .sweep(Date.now())
      .then(async ({ lapsed, ended, lapsedRequests, lapsedHolds }) => {
        if (lapsed || ended) app.log.info({ lapsed, ended }, 'swept ended booking claims');
        // A request that ran out unanswered: its customer is told, and so is the business; and it comes out of the
        // calendars that took it.
        for (const claim of lapsedRequests) onClaimChange(claim.projectId, claim);
        // …and an accepted paid request its customer did not pay in time (notifyLapsed tells only those of the holds).
        if (lapsedRequests.length || lapsedHolds.length) {
          await notifyLapsed([...lapsedRequests, ...lapsedHolds], {
            readConfig: readBookingConfig,
            notify: (e) => bookingNotifier.notify(e),
            log: { warn: (o, m) => app.log.warn(o, m) },
          });
        }
      })
      .catch((err) => app.log.warn(err, 'booking claims sweep failed'));
    // Bookings into CalDAV calendars: retry what is due, and forget what was given up on a week ago.
    writeBookingCalendars();
    void bookingCalendarWriteRepo.sweep(Date.now()).catch((err) => app.log.warn(err, 'booking calendar write sweep failed'));
    // Booking mails: retry what is due, and forget what failed for good a week ago.
    sendBookingMail();
    void bookingMailRepo
      .sweep(Date.now())
      .then((n) => {
        if (n) app.log.info({ swept: n }, 'swept undeliverable booking mails');
      })
      .catch((err) => app.log.warn(err, 'booking mail sweep failed'));
    // Scheduled deploys finished more than 90 days ago.
    void scheduleRunsRepo.sweep(Date.now()).catch((err) => app.log.warn(err, 'scheduled deploy history sweep failed'));
    if (mediaStorage) void reapDeletedMedia(db, mediaStorage).catch((err) => app.log.warn(err, 'media recycle-bin reap failed'));
    // Statistics of projects that no longer exist (a reap whose own cleanup failed, a beacon that landed after it).
    void statsEngine
      .reapOrphans((ids) => projects.existingIds(ids))
      .then((gone) => {
        if (gone.length) app.log.info({ projects: gone.length }, 'reaped the statistics of deleted projects');
      })
      .catch((err) => app.log.warn(err, 'statistics orphan reap failed'));
    // ★ THE DERIVED-STORE REAPERS. `sites`, `preview` and `source-refs` had ONE removal path
    // between them (permanent project deletion), so anything ever published, previewed or imported
    // grew forever — 1.35 GB on a real instance, almost none of it reachable.
    void reapDerivedStorage().catch((err) => app.log.warn(err, 'derived-storage reap failed'));
    // ★★ THE PAYMENTS SAFETY NET. Every one of these exists because the module's other invariants
    // assume it runs — they were written, tested, and then not connected to anything, which is worse
    // than not having them: the code reads as though an abandoned checkout self-heals.
    //
    // Chained, in this order, on purpose: expiring a stale transaction is what releases the stock it
    // was holding, so the reservation sweep must see those releases or it would zero reservations a
    // moment before the transaction reaper could account for them.
    void runPaymentSweeps().catch((err) => app.log.warn(err, 'payments maintenance sweep failed'));
  };

  /**
   * Housekeeping that keeps the payment invariants true.
   *
   * - **Reconciliation** is the safeguard that makes "the webhook is the only truth" survivable: a
   *   webhook lost to a firewall, an outage or a misconfigured endpoint would otherwise leave a
   *   genuinely PAID order permanently invisible to the merchant.
   * - **Expiry** moves an abandoned session (a buyer who simply closed the tab — the most common
   *   outcome of any checkout page) to `expired` and gives its stock back.
   * - **The reservation sweep** is the backstop for a hold whose release never happened because the
   *   process died mid-checkout. Zeroing can only ever FREE stock, so the failure mode is a brief
   *   oversell window rather than inventory nobody can ever sell.
   * - **Event reaping** bounds `shop_payment_events`; an expired event cannot be replayed anyway,
   *   because the transaction's own state machine refuses the transition.
   */
  async function runPaymentSweeps(): Promise<void> {
    if (!gatewayRepo) return; // no encryption key ⇒ no payment surface ⇒ nothing to sweep
    const now = new Date();
    const expired = await shopTransactionsRepo.expireStale(now);
    // Stock given back for an order (a preview rehearsal held none), the hold released for a booking.
    for (const txn of expired) {
      await paymentSettlement.unpaid(txn).catch((err: unknown) => app.log.warn({ err, txnId: txn.id }, 'could not settle an expired checkout'));
    }
    await shopStockRepo.sweepExpiredReservations(now);
    // Keep spent event ids for a week: long enough to cover any provider's retry schedule, short
    // enough that the table stays small.
    await shopTransactionsRepo.reapEvents(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000));
    await reconcileDuePayments(now);
    // Booking payments a crash or a busy moment left unsettled: confirmed now, or refunded.
    if (bookingPayments) await bookingPayments.recover(now).catch((err: unknown) => app.log.warn({ err }, 'booking payments could not be recovered this pass'));
    // ★ The two order mails. Last in the chain on purpose: reconciliation can turn an unresolved
    // order into a paid one, and a payment recovered this pass should be notified in the same pass
    // rather than waiting for the next.
    await runOrderMail(
      {
        transactions: shopTransactionsRepo,
        sendForProject,
        resolveChannel: makeOrderChannelResolver(async (projectId) => {
          const ctx: ProjectContext = { userId: 'system', projectId, role: 'owner' };
          return (await contentRepo.get(ctx, 'settings', SETTINGS_ENTITY_ID).catch(() => null)) as OrderChannelSettings;
        }),
        log: { warn: (o, m) => app.log.warn(o, m), info: (o, m) => app.log.info(o, m) },
      },
      now,
    );
  }

  /**
   * Asks the provider about transactions whose webhook never arrived.
   *
   * Bounded per pass, and each one is independent: a single gateway being down must not stop the
   * others from being reconciled.
   */
  async function reconcileDuePayments(now: Date): Promise<void> {
    if (!gatewayRepo) return;
    const due = await shopTransactionsRepo.dueForReconciliation(now, PAYMENT_RECONCILE_AFTER_MS, 25);
    for (const txn of due) {
      try {
        // The order's OWN gateway — a project may hold several providers.
        const resolved = await gatewayRepo.resolveCredentials({ userId: 'system', projectId: txn.projectId, role: 'owner' }, txn.gatewayId);
        if (!resolved.ok || resolved.gateway.id !== txn.gatewayId || !resolved.gateway.status) continue;
        // ★ In the mode the ORDER was taken in — the refund's rule. Asking about a live order with test
        // keys (the provider was switched back to test meanwhile) reaches an account that never saw it.
        if (resolved.mode !== txn.mode) continue;
        const status = await fetchProviderStatus(resolved.gateway, txn.mode, {
          cred: resolved.cred,
          amount: { minor: txn.amounts.totalMinor, decimal: fromMinorUnits(txn.amounts.totalMinor, txn.currency), currency: txn.currency },
          txn: { id: txn.id, publicToken: txn.publicToken, reference: txn.providerRef ?? txn.id },
          url: { return: '', cancel: '', webhook: '' },
          field: {},
          text: {},
        }, { fetch: paymentFetch, now: () => Date.now() });
        // `recheck` means the provider still has no answer — leave it for the next pass.
        if (status.kind === 'recheck') continue;
        if (status.kind === 'paid') {
          const advanced = await shopTransactionsRepo.advance(txn.id, 'paid', {
            owesNotification: owesOrderMail(txn),
            ...(txn.customerEmail ? { customerEmail: txn.customerEmail } : {}),
          });
          if (advanced.outcome === 'advanced') {
            await paymentSettlement.paid(txn);
            app.log.warn({ projectId: txn.projectId, txnId: txn.id }, 'a paid order was recovered by reconciliation — its webhook never arrived');
          }
          continue;
        }
        // ★ `refunded` here means the provider says the money went back on an order this platform
        // never recorded as paid. Record the BALANCE alongside the status, or the row reads as fully
        // refunded while `refundedMinor` still says zero — and every total built from that column
        // then disagrees with the status beside it. (The ternary this replaces was a no-op.)
        const advanced = await shopTransactionsRepo.advance(
          txn.id,
          status.kind,
          status.kind === 'refunded' ? { refundedMinor: txn.amounts.totalMinor } : {},
        );
        if (advanced.outcome === 'advanced') await paymentSettlement.unpaid(txn);
      } catch (err) {
        app.log.warn({ txnId: txn.id, errMsg: err instanceof Error ? err.message : String(err) }, 'could not reconcile a payment');
      }
    }
  }

  // Social feeds: collect finished reads, start due ones. Same wiring as the rank tracker's timer.
  const socialTickMs = opts.socialTickMs ?? 60 * 1000;
  if (socialTickMs > 0) {
    const tick = (): void => {
      void socialService.tick().catch((err) => app.log.warn(err, 'social feeds pass failed'));
    };
    const firstSocialRun = setTimeout(tick, Math.min(30_000, Math.floor(socialTickMs / 2)));
    const socialTimer = setInterval(tick, socialTickMs);
    firstSocialRun.unref();
    socialTimer.unref();
    app.addHook('onClose', async () => {
      clearTimeout(firstSocialRun);
      clearInterval(socialTimer);
    });
  }

  const rankTickMs = opts.rankTickMs ?? 10 * 60 * 1000;
  if (rankTickMs > 0) {
    const tick = (): void => {
      void rankTracker.tick().catch((err) => app.log.warn(err, 'rank tracking pass failed'));
    };
    // A first pass shortly after boot collects what was queued before a restart.
    const firstRankRun = setTimeout(tick, Math.min(60_000, Math.floor(rankTickMs / 2)));
    const rankTimer = setInterval(tick, rankTickMs);
    firstRankRun.unref();
    rankTimer.unref();
    app.addHook('onClose', async () => {
      clearTimeout(firstRankRun);
      clearInterval(rankTimer);
    });
  }
  app.addHook('onClose', async () => rankTracker.close());

  // BOOKING REMINDERS: a customer's email before their booking (booking/reminders.ts), on a short tick of its own (the
  // maintenance pass is hourly; a reminder an hour late is no reminder). Single-flight.
  const bookingReminderMs = opts.bookingReminderMs ?? 5 * 60 * 1000;
  if (bookingReminderMs > 0) {
    let reminding = false;
    const remind = (): void => {
      if (reminding) return;
      reminding = true;
      void runReminders(
        {
          claims: bookingClaimsRepo,
          readConfig: readBookingConfig,
          notify: (e) => bookingNotifier.notify(e),
          reference: (projectId, claimId) => signBookingRef(projectId, claimId, currentCookieSecret),
          log: { warn: (o, m) => app.log.warn(o, m) },
        },
        Date.now(),
      )
        .catch((err: unknown) => app.log.warn(err, 'booking reminder pass failed'))
        .finally(() => {
          reminding = false;
        });
    };
    const reminderTimer = setInterval(remind, bookingReminderMs);
    reminderTimer.unref();
    app.addHook('onClose', async () => clearInterval(reminderTimer));
  }

  // SCHEDULED PUBLISHING (schedule/scheduler.ts): pages and entries go live and come down at their moments, and the
  // project is deployed to every target when they do. A short tick of its own: a launch a minute late is late.
  const scheduleTickMs = opts.scheduleTickMs ?? 30 * 1000;
  if (scheduleTickMs > 0) {
    // A run left RUNNING was cut off by the restart that started this process: due again now, not in 30 minutes.
    // Before the first pass, which waits for it.
    const recovered = scheduleRunsRepo.recoverInterrupted(new Date()).then(
      (n) => {
        if (n > 0) app.log.info({ runs: n }, 'scheduled deploys interrupted by a restart are due again');
      },
      (err: unknown) => app.log.warn(err, 'interrupted scheduled deploys could not be recovered'),
    );
    // Element times still to come are read again from every project's saved content: a change made while this
    // process was not running (a restore, a migration) is in the index before the first pass.
    // It runs beside the passes, not before them: on a large instance it reads every page, and the pages' own
    // go-lives must not wait for that. A time coming due meanwhile is indexed (it is still ahead of the scan's
    // clock) and taken on the next pass; one that came due while the server was down was indexed before it stopped.
    void elementIndexer.scanAll().then(
      (n) => {
        if (n > 0) app.log.info({ projects: n }, 'scheduled element times read');
      },
      (err: unknown) => app.log.warn(err, 'scheduled element times could not be read'),
    );
    const pass = (): void => {
      void recovered
        .then(() => scheduler.tick())
        .then(() => scheduleFailureMails.pass())
        .catch((err: unknown) => app.log.warn(err, 'scheduled publishing pass failed'));
    };
    const firstPass = setTimeout(pass, Math.min(10_000, Math.floor(scheduleTickMs / 2)));
    const scheduleTimer = setInterval(pass, scheduleTickMs);
    firstPass.unref();
    scheduleTimer.unref();
    app.addHook('onClose', async () => {
      clearTimeout(firstPass);
      clearInterval(scheduleTimer);
    });
  }

  if (sweepMs > 0) {
    // Well inside the shortest interval any caller sets, so the two never overlap on the first pass.
    const firstRun = setTimeout(runMaintenanceSweeps, Math.min(30_000, Math.floor(sweepMs / 2)));
    const sweepTimer = setInterval(runMaintenanceSweeps, sweepMs);
    firstRun.unref();
    sweepTimer.unref();
    app.addHook('onClose', async () => {
      clearTimeout(firstRun);
      clearInterval(sweepTimer);
    });
  }

  return app;
}
