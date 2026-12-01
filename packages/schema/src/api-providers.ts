import { z } from 'zod';
import { RANK_PROVIDER_IDS, type RankProviderField } from './rank-tracking.js';

/**
 * API PROVIDERS (System Settings → Integrations, instance admins): the paid data services the platform calls —
 * DataForSEO, Apify, Bright Data. Each is set up ONCE (its credentials, encrypted at rest) and limited to the purposes
 * an admin allows: keyword rank tracking and/or social feeds. A purpose that is off never reaches the account, so a
 * provider kept for keyword tracking cannot be billed for social feeds by mistake, and the other way round.
 */

export const API_PROVIDER_IDS = RANK_PROVIDER_IDS;
export const ApiProviderIdSchema = z.enum(API_PROVIDER_IDS);
export type ApiProviderId = z.infer<typeof ApiProviderIdSchema>;

/** What a provider may be used for: `rank` = keyword rank tracking, `social` = social feeds. */
export const API_PROVIDER_PURPOSES = ['rank', 'social'] as const;
export const ApiProviderPurposeSchema = z.enum(API_PROVIDER_PURPOSES);
export type ApiProviderPurpose = z.infer<typeof ApiProviderPurposeSchema>;

export const API_PROVIDER_PURPOSE_LABELS: Readonly<Record<ApiProviderPurpose, string>> = {
  rank: 'Keyword tracking',
  social: 'Social feeds',
};

/** The purposes each provider can serve at all. */
export const API_PROVIDER_SUPPORTED_PURPOSES: Readonly<Record<ApiProviderId, readonly ApiProviderPurpose[]>> = {
  dataforseo: ['rank'],
  apify: ['rank', 'social'],
  brightdata: ['rank', 'social'],
};

/** A credential field. `purposes`, when present, names the only purposes that need it (it is required only then). */
export interface ApiProviderField extends RankProviderField {
  purposes?: readonly ApiProviderPurpose[];
}

/** `GET /admin/api-providers` — one provider. */
export interface ApiProviderView {
  id: ApiProviderId;
  label: string;
  /** Where an admin signs up and finds the credentials. */
  signupUrl: string;
  fields: ApiProviderField[];
  supportedPurposes: ApiProviderPurpose[];
  /** The purposes the admin allows; empty when nothing is stored. */
  purposes: ApiProviderPurpose[];
  configured: boolean;
  /** The non-secret fields as stored, and for each secret field whether it is set. */
  values: Record<string, string>;
  secretsSet: Record<string, boolean>;
  /** What uses it now: keyword tracking (the active provider), and how many social feeds. */
  usedBy: { rank: boolean; socialFeeds: number };
}

/** `GET /admin/api-providers` */
export interface ApiProvidersAdminView {
  providers: ApiProviderView[];
}

/**
 * `PUT /admin/api-providers/:provider` — the fields to store and/or the purposes to allow; an absent part is left
 * unchanged. A secret field left out (or sent empty) keeps its stored value, so the form need not ask for it again.
 * Purposes default to every purpose the provider supports when credentials are first stored.
 */
export const ApiProviderInputSchema = z.object({
  credentials: z.record(z.string().regex(/^[a-zA-Z][a-zA-Z0-9]{0,39}$/), z.string().max(500)).optional(),
  purposes: z.array(ApiProviderPurposeSchema).max(API_PROVIDER_PURPOSES.length).optional(),
});
export type ApiProviderInput = z.input<typeof ApiProviderInputSchema>;

/** `POST /admin/api-providers/:provider/test` — one line per allowed purpose. */
export interface ApiProviderTestResult {
  ok: boolean;
  /** The balance, when the provider reports one. */
  balanceUsd?: number | null;
  error?: string;
  /** Each allowed purpose's own check (a provider can work for one purpose and not the other). */
  checks: Array<{ purpose: ApiProviderPurpose; ok: boolean; error?: string }>;
}
