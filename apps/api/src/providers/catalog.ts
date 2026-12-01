import {
  API_PROVIDER_IDS,
  API_PROVIDER_SUPPORTED_PURPOSES,
  type ApiProviderField,
  type ApiProviderId,
  type ApiProviderPurpose,
  type RankProviderId,
  type SocialProviderId,
} from '@sitewright/schema';
import { RankProviderError, type RankProvider } from '../rank/providers/types.js';
import { SocialProviderError, type SocialProvider } from '../social/providers/types.js';

/** One API provider as System Settings shows it: its fields for every purpose it serves, and the code for each. */
export interface ApiProviderDefinition {
  id: ApiProviderId;
  label: string;
  signupUrl: string;
  supportedPurposes: readonly ApiProviderPurpose[];
  fields: ApiProviderField[];
  rank?: RankProvider;
  social?: SocialProvider;
}

/**
 * The providers with their fields merged across purposes. A key both sides use (the account's API token) is ONE
 * field, needed for every purpose; a key only one side uses is marked with that purpose, and is required only
 * while it is allowed.
 */
export function apiProviderCatalog(
  rank: Readonly<Record<RankProviderId, RankProvider>>,
  social: Readonly<Partial<Record<SocialProviderId, SocialProvider>>>,
): Record<ApiProviderId, ApiProviderDefinition> {
  const out = {} as Record<ApiProviderId, ApiProviderDefinition>;
  for (const id of API_PROVIDER_IDS) {
    const r = rank[id];
    const s = (social as Partial<Record<ApiProviderId, SocialProvider>>)[id];
    const socialKeys = new Map((s?.fields ?? []).map((f) => [f.key, f]));
    const fields: ApiProviderField[] = [];
    for (const f of r.fields) {
      const shared = socialKeys.get(f.key);
      fields.push(shared ? { ...f, required: f.required || shared.required } : { ...f, purposes: ['rank'] });
      socialKeys.delete(f.key);
    }
    for (const f of socialKeys.values()) fields.push({ ...f, purposes: f.purposes ?? ['social'] });
    out[id] = { id, label: s?.label ?? r.label, signupUrl: r.signupUrl, supportedPurposes: API_PROVIDER_SUPPORTED_PURPOSES[id], fields, rank: r, ...(s ? { social: s } : {}) };
  }
  return out;
}

/**
 * Checks and normalises the fields an admin saves for the purposes they allow: each allowed purpose validates the
 * fields it needs, with its own message. Returns the fields to store, or what is wrong.
 */
export function parseProviderFields(
  def: ApiProviderDefinition,
  merged: Readonly<Record<string, string>>,
  purposes: readonly ApiProviderPurpose[],
): { fields: Record<string, string> } | { error: string } {
  if (purposes.length === 0) return { error: `allow ${def.label} at least one use` };
  const unsupported = purposes.find((p) => !def.supportedPurposes.includes(p));
  if (unsupported) return { error: `${def.label} cannot be used for ${unsupported === 'rank' ? 'keyword tracking' : 'social feeds'}` };
  const known = new Set(def.fields.map((f) => f.key));
  const unknown = Object.keys(merged).find((k) => !known.has(k));
  if (unknown) return { error: `${def.label} has no field "${unknown}"` };
  const fields: Record<string, string> = {};
  for (const [k, v] of Object.entries(merged)) if (v !== '') fields[k] = v;
  try {
    if (purposes.includes('rank') && def.rank) Object.assign(fields, def.rank.parseCredentials(merged));
    if (purposes.includes('social') && def.social) Object.assign(fields, def.social.parseCredentials(merged));
  } catch (err) {
    if (err instanceof RankProviderError || err instanceof SocialProviderError) return { error: err.message };
    throw err;
  }
  return { fields };
}
