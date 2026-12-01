import { eq } from 'drizzle-orm';
import { API_PROVIDER_PURPOSES, ApiProviderIdSchema, type ApiProviderId, type ApiProviderPurpose } from '@sitewright/schema';
import type { Database } from '../db/client.js';
import { rankProviderCredentials } from '../db/schema.js';
import { decryptSecret, encryptSecret } from '../crypto/secret.js';
import { EncryptionUnavailableError } from '../repo/instance-settings.js';

/**
 * The API providers' credentials and purposes (System Settings → API providers). ★ Every read for USE goes through
 * {@link credentialsFor}, which answers null for a purpose the admin has not allowed: a provider kept for keyword
 * tracking is never called for social feeds, and the other way round.
 */
export class ApiProviderStore {
  constructor(
    private readonly db: Database,
    private readonly encryptionKey?: Buffer,
  ) {}

  /** The stored fields and purposes, or null when nothing is stored. Throws when the encryption key is missing. */
  async get(id: ApiProviderId): Promise<{ fields: Record<string, string>; purposes: ApiProviderPurpose[] } | null> {
    const [row] = await this.db.select().from(rankProviderCredentials).where(eq(rankProviderCredentials.provider, id));
    if (!row) return null;
    if (!this.encryptionKey) throw new EncryptionUnavailableError();
    const parsed = JSON.parse(decryptSecret(row.secret, this.encryptionKey)) as unknown;
    const fields =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? Object.fromEntries(Object.entries(parsed).filter((e): e is [string, string] => typeof e[1] === 'string'))
        : {};
    return { fields, purposes: purposesOf(row.purposes) };
  }

  /** The fields, when the provider is stored AND allowed for `purpose`; otherwise null. */
  async credentialsFor(id: ApiProviderId, purpose: ApiProviderPurpose): Promise<Record<string, string> | null> {
    const [row] = await this.db
      .select({ purposes: rankProviderCredentials.purposes })
      .from(rankProviderCredentials)
      .where(eq(rankProviderCredentials.provider, id));
    if (!row || !purposesOf(row.purposes).includes(purpose)) return null;
    return (await this.get(id))?.fields ?? null;
  }

  /** Every stored provider with its purposes (nothing is decrypted). */
  async list(): Promise<Map<ApiProviderId, ApiProviderPurpose[]>> {
    const rows = await this.db.select({ provider: rankProviderCredentials.provider, purposes: rankProviderCredentials.purposes }).from(rankProviderCredentials);
    const out = new Map<ApiProviderId, ApiProviderPurpose[]>();
    for (const r of rows) {
      const id = ApiProviderIdSchema.safeParse(r.provider);
      if (id.success) out.set(id.data, purposesOf(r.purposes));
    }
    return out;
  }

  /** Stores the fields (encrypted) and the purposes. */
  async put(id: ApiProviderId, fields: Record<string, string>, purposes: readonly ApiProviderPurpose[]): Promise<void> {
    if (!this.encryptionKey) throw new EncryptionUnavailableError();
    const secret = encryptSecret(JSON.stringify(fields), this.encryptionKey);
    const now = new Date();
    const stored = [...new Set(purposes)];
    await this.db
      .insert(rankProviderCredentials)
      .values({ provider: id, secret, purposes: stored, updatedAt: now })
      .onConflictDoUpdate({ target: rankProviderCredentials.provider, set: { secret, purposes: stored, updatedAt: now } });
  }

  async remove(id: ApiProviderId): Promise<void> {
    await this.db.delete(rankProviderCredentials).where(eq(rankProviderCredentials.provider, id));
  }
}

/** The known purposes in a stored value; anything else (a hand-edited row) is dropped. */
function purposesOf(raw: unknown): ApiProviderPurpose[] {
  if (!Array.isArray(raw)) return [];
  return API_PROVIDER_PURPOSES.filter((p) => raw.includes(p));
}
