import { parse as secureJsonParse } from 'secure-json-parse';
import { SocialProviderError, type FetchLike, type FetchedMedia, type SocialProviderIo } from './types.js';

export type Json = Record<string, unknown>;

export const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
export const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);
export const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);
export const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A provider's message, made safe to show: control characters out, at most 200 characters. */
export function cleanMessage(raw: unknown): string {
  // eslint-disable-next-line no-control-regex -- deliberately stripping the C0 range
  const text = typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';
  return text.slice(0, 200);
}

/** A date from an ISO string or a Unix time in seconds or milliseconds; null when it is none. */
export function toDate(v: unknown): Date | null {
  if (typeof v === 'number' && Number.isFinite(v)) {
    // Out of a Date's range (a provider's garbage) is no date: an Invalid Date would throw where it is formatted.
    const d = new Date(v < 1e12 ? v * 1000 : v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  if (typeof v === 'string' && v.trim()) {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

/** An http(s) address, or undefined. */
export function webUrl(v: unknown): string | undefined {
  const s = str(v);
  if (!s || !/^https?:\/\//i.test(s) || s.length > 4000) return undefined;
  try {
    new URL(s);
    return s;
  } catch {
    return undefined;
  }
}

/** Post text, with the C0 controls (other than line breaks) taken out and the length bounded. */
export function postText(v: unknown): string {
  // eslint-disable-next-line no-control-regex -- deliberately stripping control characters
  return typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 20_000) : '';
}

/** Media de-duplicated by address, empty addresses dropped. */
export function uniqueMedia(list: ReadonlyArray<FetchedMedia | null | undefined>): FetchedMedia[] {
  const seen = new Set<string>();
  const out: FetchedMedia[] = [];
  for (const m of list) {
    if (!m || !m.url || seen.has(m.url)) continue;
    seen.add(m.url);
    out.push(m);
  }
  return out;
}

export function media(type: 'image' | 'video', url: unknown, extra: { posterUrl?: unknown; width?: unknown; height?: unknown; alt?: unknown } = {}): FetchedMedia | null {
  const u = webUrl(url);
  if (!u) return null;
  return {
    type,
    url: u,
    posterUrl: webUrl(extra.posterUrl) ?? null,
    width: num(extra.width) ?? null,
    height: num(extra.height) ?? null,
    alt: postText(extra.alt).slice(0, 500),
  };
}

/** An ISO time for a provider's "after" filter. */
export const iso = (d: Date): string => d.toISOString();

/**
 * One request to a provider's API. ★ The credential rides in the Authorization header, never in the URL (a URL ends up
 * in logs), and no message carries the body. `errorFor` turns a refusal into the provider's own wording.
 */
export async function callJson(
  label: string,
  fetchFn: FetchLike,
  url: string,
  token: string,
  init: { method: 'GET' | 'POST'; body?: unknown; timeoutMs?: number },
  errorFor: (status: number, body: unknown) => SocialProviderError,
): Promise<{ status: number; body: unknown }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? 30_000);
  let res: Awaited<ReturnType<FetchLike>>;
  let text: string;
  try {
    res = await fetchFn(url, {
      method: init.method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(init.body !== undefined ? { 'content-type': 'application/json' } : {}) },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      signal: controller.signal,
    });
    text = await res.text();
  } catch {
    throw new SocialProviderError(`${label} could not be reached`, 'unavailable');
  } finally {
    clearTimeout(timer);
  }
  let parsed: unknown;
  try {
    parsed = text ? secureJsonParse(text, undefined, { protoAction: 'remove', constructorAction: 'remove' }) : undefined;
  } catch {
    if (res.status >= 400) throw errorFor(res.status, undefined);
    // Bright Data answers a snapshot that is not ready with plain text and 202.
    if (res.status === 202) return { status: 202, body: undefined };
    throw new SocialProviderError(`${label} sent a reply the platform could not read (HTTP ${res.status})`, 'unavailable');
  }
  if (res.status >= 400) throw errorFor(res.status, parsed);
  return { status: res.status, body: parsed };
}

export const fetchOf = (io: SocialProviderIo, large = false): FetchLike => (large ? (io.largeFetch ?? io.fetch) : io.fetch);

/** LinkedIn's activity id in a post address (`…-activity-7531614907872649217-LgZg`): the same whichever provider read it. */
export function linkedinActivityId(url: string | undefined): string | undefined {
  return url ? /[-_:]activity[-:](\d{10,25})/.exec(url)?.[1] : undefined;
}

/** The profile or company name in a LinkedIn address (`/in/<name>`, `/company/<name>`), lowercased. */
export function linkedinHandle(url: unknown): string | undefined {
  const s = str(url);
  const m = s ? /linkedin\.com\/(?:in|company)\/([^/?#]+)/i.exec(s) : null;
  if (!m) return undefined;
  // A malformed escape (`%E0%A4%A`) must not throw out of a whole read: the raw name compares as well.
  try {
    return decodeURIComponent(m[1] ?? '').toLowerCase();
  } catch {
    return (m[1] ?? '').toLowerCase();
  }
}
