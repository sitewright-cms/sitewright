import { isShortAssetId } from '../id.js';
import type { PinnedResult } from '../import/pinned-fetch.js';
import { normalizePlatformOrigin } from './platform-origins.js';

/**
 * An import by URL of a file THIS instance already serves: `<one of its origins>/media/<slug>/…`.
 *
 * Such a URL is read in-process, from the instance's own public media route, instead of over the network. The
 * network path cannot work for it in general: the instance's own hostname often resolves to a private address
 * (a LAN host behind a reverse proxy), which the SSRF guard refuses, and an agent copying another project's
 * photos was told "a non-public URL was blocked". Reading the public route grants nothing new: it is the answer
 * any visitor gets from that URL, asked without credentials.
 */
export interface OwnMediaRequest {
  /** The path + query to GET from the instance itself. */
  readonly path: string;
  /** The stored name for the copy: the flat scheme's `<id>-` prefix is dropped, so copies do not pile ids up. */
  readonly filename: string;
  /**
   * The stored file the route reads WHOLE for this request (an original), so its size can be checked before it
   * is read: the network fetcher refuses an oversized file as its bytes arrive, and the in-process read must not
   * buffer one the import will refuse anyway. Absent when the request asks for a thumbnail, which is smaller.
   */
  readonly stored?: { readonly slug: string; readonly assetId: string; readonly file: string };
}

/**
 * The in-process request for `rawUrl` when it names one of `origins`' public media routes, otherwise null.
 *
 * A raster image whose URL asks for no `size` is read as its ORIGINAL: unasked, the route answers the `xl`
 * thumbnail (a re-encoded WebP), and the import encodes its own sizes from whatever it is given. A `size` the
 * URL does ask for is kept.
 */
export function ownMediaRequest(rawUrl: string, origins: readonly string[]): OwnMediaRequest | null {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  const origin = normalizePlatformOrigin(url.origin);
  if (!origin || !origins.includes(origin)) return null;
  // The URL parser has already resolved any `.` / `..` segment, so the prefix test cannot be walked out of.
  const raw = url.pathname.split('/').slice(1);
  if (raw[0] !== 'media' || raw.length < 3 || raw.some((s) => s === '')) return null;
  let segments: string[];
  try {
    segments = raw.map((s) => decodeURIComponent(s));
  } catch {
    return null;
  }
  const query = new URLSearchParams(url.search);
  if (!query.has('size')) query.set('size', 'original');
  const [, slug, ...rest] = segments as [string, string, ...string[]];
  const last = rest[rest.length - 1]!;
  // Only the flat scheme (`/media/<slug>/<id>-<name>`) prefixes the id; a legacy nested name is the stored name.
  const dash = last.indexOf('-');
  const flatId = rest.length === 1 && dash > 0 && isShortAssetId(last.slice(0, dash)) ? last.slice(0, dash) : '';
  const flatName = flatId ? last.slice(dash + 1) : '';
  // Which stored file the route reads: flat `<id>-<name>`, legacy `<id>/<file>` and `<id>/file/<file>`.
  const located = flatId
    ? { assetId: flatId, file: flatName }
    : rest.length === 2
      ? { assetId: rest[0]!, file: rest[1]! }
      : rest.length === 3 && rest[1] === 'file'
        ? { assetId: rest[0]!, file: rest[2]! }
        : null;
  const sizes = query.getAll('size');
  const readsOriginal = sizes.length === 1 && sizes[0] === 'original';
  return {
    path: `${url.pathname}?${query.toString()}`,
    filename: flatName || last || 'download',
    ...(located && readsOriginal ? { stored: { slug, ...located } } : {}),
  };
}

/** The answer of an in-process media GET, as much of it as {@link ownMediaResult} reads. */
export interface InjectedMedia {
  readonly statusCode: number;
  readonly headers: Record<string, string | string[] | number | undefined>;
  readonly rawPayload: Buffer;
}

/** An in-process media answer in the network fetcher's own terms, so the import treats both alike. */
export function ownMediaResult(res: InjectedMedia, maxBytes: number): PinnedResult {
  if (res.statusCode !== 200) return { ok: false, reason: 'status', status: res.statusCode };
  const body = res.rawPayload;
  if (body.length > maxBytes) return { ok: false, reason: 'oversize' };
  const type = res.headers['content-type'];
  const contentType = (typeof type === 'string' ? type : '').split(';')[0]!.trim().toLowerCase() || 'application/octet-stream';
  // A VIEW of the answer, not a copy: a video may be 200MB, and the route already holds it once.
  return { ok: true, status: 200, contentType, bytes: new Uint8Array(body.buffer, body.byteOffset, body.byteLength) };
}
