import { parseDocument } from 'htmlparser2';
import { Text, isTag, type Element } from 'domhandler';
import { appendChild, findAll, removeElement } from 'domutils';
import render from 'dom-serializer';
import { datasetDateTimeIso } from '@sitewright/schema';

/**
 * THE SOCIAL FEED COMPONENT — `{{#sw-feed "facebook"}} item markup {{else}} loading markup {{/sw-feed}}`.
 *
 * At publish the helper renders the channel's posts (its dataset, as edited on the site) through the author's ITEM
 * markup, so the posts are in the page: indexed, and shown without JavaScript. On the published page the runtime then
 * asks the feed's public JSON for newer ones (once the feed scrolls near the viewport) and adds them through the SAME
 * markup, kept in a `<template>` — while it asks, the author's LOADING markup shows (`data-sw-feed-state="loading"`),
 * and each post it adds carries `data-sw-feed-new` with its place in `--sw-i`, for an entrance animation.
 *
 * ★ ONE binding vocabulary, applied by the server here and by the runtime in the browser (keep the two in step):
 *
 *   data-sw-field="…"   text · title · date · url · image · media · link-url · link-title · link-description ·
 *                       link-image · shared-author · shared-text · shared-url · source-name · source-url
 *                       An <a> takes a url as its href, an <img> an image as its src, a <time> a date as its
 *                       datetime; every other element takes the value as TEXT. `media` fills the element with the
 *                       post's images and videos. A field with no value removes its element.
 *   data-sw-if="…"      keeps the element only when the post has one of the listed: text · title · image · media ·
 *                       video · link · shared
 *   data-sw-if-type="…" keeps it only for those post types: text · image · video · link · share
 *
 * The item's first element gets `data-sw-post-id` and `data-sw-type`. Values only ever go in as text or as an
 * attribute (never as markup), and a link or an image must be http(s) or site-relative — a post's text is the
 * network's, and an entry can be edited by anyone who edits content.
 */

/** A post as the component renders it (the dataset entry's values, or the public JSON's post). */
export interface FeedPost {
  id: string;
  type: string;
  url: string;
  postedAt: string;
  title: string;
  text: string;
  image: string;
  media: Array<{ type: 'image' | 'video'; src: string; poster: string; width: number; height: number; alt: string }>;
  link: { url: string; title: string; description: string; image: string } | null;
  shared: { author: string; url: string; text: string } | null;
}

/** What the build knows about a channel's feed. ABSENT → the project has no feed for that channel. */
export interface RenderSocialFeed {
  id: string;
  channel: string;
  /**
   * Where the runtime finds the platform: its public address (no trailing slash), '' for the page's own origin (a
   * site the platform hosts, the preview), null when the page cannot reach it and shows only what was published.
   * ★ An id plus a base, never a finished URL: the publish build rebases every root-relative address it finds in the
   * markup to the page (`../feeds/…`), which would point a site in a sub-folder at its own folder.
   */
  base: string | null;
  source: { url: string; name: string | null };
}

// http(s), site-relative (`/x`, `./x`, `../x`) or a fragment. Never protocol-relative (`//host`, `/\\host`).
const SAFE_HREF = /^(?:https?:\/\/|\/(?![/\\])|\.{1,2}\/|#)/i;
// eslint-disable-next-line no-control-regex -- deliberately refusing control characters in a URL
const safeHref = (v: string): string => (v && SAFE_HREF.test(v.trim()) && !/[\u0000-\u001f]/.test(v) ? v.trim() : '');

const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);

/** A dataset entry (or its values) as a {@link FeedPost}; null when it is not one. */
export function feedPostOf(raw: unknown): FeedPost | null {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw as Record<string, unknown>;
  const v = (e.values && typeof e.values === 'object' ? e.values : e) as Record<string, unknown>;
  const id = str(v.post_id ?? v.id);
  // A dataset datetime has no zone (the post's UTC wall time); the public JSON's is a full ISO instant.
  const postedAt = datasetDateTimeIso(v.posted_at ?? v.postedAt);
  if (!id || !postedAt) return null;
  const media = (Array.isArray(v.media) ? v.media : [])
    .map((m) => {
      const r = (m && typeof m === 'object' ? m : {}) as Record<string, unknown>;
      const src = str(r.src);
      return src ? { type: r.type === 'video' ? ('video' as const) : ('image' as const), src, poster: str(r.poster), width: num(r.width), height: num(r.height), alt: str(r.alt) } : null;
    })
    .filter((m): m is FeedPost['media'][number] => m !== null);
  const link = v.link && typeof v.link === 'object' ? (v.link as Record<string, unknown>) : null;
  const shared = v.shared && typeof v.shared === 'object' ? (v.shared as Record<string, unknown>) : null;
  const linkImage = link ? (typeof link.image === 'object' && link.image ? str((link.image as Record<string, unknown>).src) : str(link.image)) : '';
  const cover = typeof v.image === 'object' && v.image ? str((v.image as Record<string, unknown>).src) : str(v.image);
  return {
    id,
    type: str(v.type) || 'text',
    url: str(v.url),
    postedAt,
    title: str(v.title),
    text: str(v.text),
    image: cover,
    media,
    link: link && str(link.url) ? { url: str(link.url), title: str(link.title), description: str(link.description), image: linkImage } : null,
    shared: shared && (str(shared.text) || str(shared.url)) ? { author: str(shared.author), url: str(shared.url), text: str(shared.text) } : null,
  };
}

/** Whether a post has what a `data-sw-if` token asks for. */
function has(post: FeedPost, token: string): boolean {
  switch (token) {
    case 'text':
      return post.text.trim() !== '';
    case 'title':
      return post.title.trim() !== '';
    case 'image':
      return post.image !== '';
    case 'media':
      return post.media.length > 0;
    case 'video':
      return post.media.some((m) => m.type === 'video');
    case 'link':
      return post.link !== null;
    case 'shared':
    case 'share':
      return post.shared !== null;
    default:
      return false;
  }
}

const tokens = (v: string | undefined): string[] => (v ?? '').split(/[\s,]+/).filter(Boolean);

/** A post's date as the page's language writes it (the runtime formats the same way, so nothing jumps). */
export function feedDate(iso: string, locale: string | undefined): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  try {
    // In UTC on both sides: the build's clock and each visitor's would otherwise give a late post two different days.
    return new Intl.DateTimeFormat(locale || 'en', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d);
  } catch {
    return d.toISOString().slice(0, 10);
  }
}

function valueOf(post: FeedPost, field: string, source: RenderSocialFeed['source'] | null, locale: string | undefined): string {
  switch (field) {
    case 'text':
      return post.text;
    case 'title':
      return post.title;
    case 'date':
      return feedDate(post.postedAt, locale);
    case 'url':
      return post.url;
    case 'image':
      return post.image;
    case 'link-url':
      return post.link?.url ?? '';
    case 'link-title':
      return post.link?.title ?? '';
    case 'link-description':
      return post.link?.description ?? '';
    case 'link-image':
      return post.link?.image ?? '';
    case 'shared-author':
      return post.shared?.author ?? '';
    case 'shared-text':
      return post.shared?.text ?? '';
    case 'shared-url':
      return post.shared?.url ?? '';
    case 'source-name':
      return source?.name ?? '';
    case 'source-url':
      return source?.url ?? '';
    default:
      return '';
  }
}

const URL_FIELDS = new Set(['url', 'link-url', 'shared-url', 'source-url']);
const IMAGE_FIELDS = new Set(['image', 'link-image']);

function setText(el: Element, text: string): void {
  // A Text node: dom-serializer escapes it, so a post's words can never become markup.
  el.children = [];
  appendChild(el, new Text(text));
}

function mediaNodes(post: FeedPost): string {
  return post.media
    .map((m) => {
      const src = safeHref(m.src);
      if (!src) return '';
      const size = `${m.width ? ` width="${m.width}"` : ''}${m.height ? ` height="${m.height}"` : ''}`;
      if (m.type === 'video') {
        const poster = safeHref(m.poster);
        return `<video class="sw-feed-video" controls playsinline preload="none"${poster ? ` poster="${attr(poster)}"` : ''}${size} src="${attr(src)}"></video>`;
      }
      return `<img class="sw-feed-image" loading="lazy" decoding="async" alt="${attr(m.alt)}"${size} src="${attr(src)}">`;
    })
    .join('');
}

const attr = (v: string): string => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** One post through the item markup (the server half of the binding vocabulary above). */
export function fillFeedItem(itemHtml: string, post: FeedPost, source: RenderSocialFeed['source'] | null, locale: string | undefined): string {
  const doc = parseDocument(itemHtml);
  for (const el of findAll((e) => e.attribs['data-sw-if'] !== undefined, doc.children)) {
    if (!tokens(el.attribs['data-sw-if']).some((t) => has(post, t))) removeElement(el);
  }
  for (const el of findAll((e) => e.attribs['data-sw-if-type'] !== undefined, doc.children)) {
    if (!tokens(el.attribs['data-sw-if-type']).includes(post.type)) removeElement(el);
  }
  for (const el of findAll((e) => e.attribs['data-sw-field'] !== undefined, doc.children)) {
    const field = el.attribs['data-sw-field'] ?? '';
    if (field === 'media') {
      el.children = [];
      // A copy: appending a node takes it out of the list being walked, which would skip every second one.
      for (const n of [...parseDocument(mediaNodes(post)).children]) appendChild(el, n);
      if (post.media.length === 0) removeElement(el);
      continue;
    }
    const value = valueOf(post, field, source, locale);
    if (!value) {
      removeElement(el);
      continue;
    }
    if (URL_FIELDS.has(field) && el.name === 'a') {
      const href = safeHref(value);
      if (href) el.attribs.href = href;
      else removeElement(el);
    } else if (IMAGE_FIELDS.has(field) && el.name === 'img') {
      const src = safeHref(value);
      if (!src) {
        removeElement(el);
        continue;
      }
      el.attribs.src = src;
      if (el.attribs.alt === undefined) el.attribs.alt = post.media[0]?.alt ?? '';
      el.attribs.loading ??= 'lazy';
      el.attribs.decoding ??= 'async';
    } else if (field === 'date' && el.name === 'time') {
      el.attribs.datetime = post.postedAt;
      setText(el, value);
    } else {
      setText(el, value);
    }
  }
  const first = doc.children.find(isTag);
  if (first) {
    first.attribs['data-sw-post-id'] = post.id;
    first.attribs['data-sw-type'] = post.type;
  }
  return render(doc.children, { encodeEntities: 'utf8' });
}

/** The item markup when an author gives none: a card with the photo or video, the text, a link preview, the date. */
export const DEFAULT_FEED_ITEM = [
  '<article class="sw-feed-card">',
  '<div class="sw-feed-media" data-sw-field="media"></div>',
  '<h3 class="sw-feed-title" data-sw-if="title" data-sw-field="title"></h3>',
  '<p class="sw-feed-text" data-sw-field="text"></p>',
  '<blockquote class="sw-feed-shared" data-sw-if="shared"><p data-sw-field="shared-text"></p><cite data-sw-field="shared-author"></cite></blockquote>',
  '<a class="sw-feed-link" data-sw-if="link" data-sw-field="link-url" target="_blank" rel="noopener"><img data-sw-field="link-image" alt=""><span><strong data-sw-field="link-title"></strong><small data-sw-field="link-description"></small></span></a>',
  '<footer class="sw-feed-meta"><time data-sw-field="date"></time><a data-sw-field="url" target="_blank" rel="noopener">View post</a></footer>',
  '</article>',
].join('');

/** The loading markup when an author gives none: three shimmering placeholder cards. */
export const DEFAULT_FEED_LOADING =
  '<div class="sw-feed-skeleton" aria-hidden="true"><span></span><span></span><span></span></div><span class="sw-feed-sr">Loading the latest posts…</span>';

export interface SocialFeedMarkupOptions {
  channel: string;
  feed: RenderSocialFeed | null;
  posts: readonly FeedPost[];
  itemHtml: string;
  loadingHtml: string;
  limit: number;
  types: readonly string[];
  /** Ask the platform for newer posts on the page (default true). */
  live: boolean;
  /**
   * Put the posts in the page at publish (default true). Off — for a feed that can refresh — the page carries none:
   * every visit shows the loading markup, then each post comes in (fresher, but nothing for search engines or for a
   * visitor without JavaScript).
   */
  prerender?: boolean;
  /** Ask again every so many seconds while the page is open (0 = once). */
  refresh: number;
  cls?: string;
  listClass?: string;
  /** The entrance animation: fade, rise (default), zoom or none. */
  animation?: string;
  locale?: string;
}

/** The component's whole markup (see the module comment). */
export function renderSocialFeedMarkup(o: SocialFeedMarkupOptions): string {
  const canRefresh = o.live && o.feed !== null && o.feed.base !== null;
  const wanted = o.types.length > 0 ? o.posts.filter((p) => o.types.includes(p.type)) : o.posts;
  // Not prerendered only where the page can ask for them: otherwise it would never show any.
  const shown = o.prerender === false && canRefresh ? [] : [...wanted].sort((a, b) => b.postedAt.localeCompare(a.postedAt)).slice(0, o.limit);
  const source = o.feed?.source ?? null;
  const items = shown.map((p) => fillFeedItem(o.itemHtml, p, source, o.locale)).join('');
  const live = canRefresh && o.feed ? ` data-sw-feed-id="${attr(o.feed.id)}" data-sw-feed-base="${attr(o.feed.base ?? '')}"` : '';
  const anim = ['fade', 'rise', 'zoom', 'none'].includes(o.animation ?? '') ? o.animation! : 'rise';
  return (
    `<div class="sw-feed${o.cls ? ` ${attr(o.cls)}` : ''}" data-sw-component="social-feed" data-sw-feed-channel="${attr(o.channel)}"${live}` +
    ` data-sw-feed-limit="${o.limit}" data-sw-feed-types="${attr(o.types.join(','))}" data-sw-feed-anim="${anim}"` +
    `${o.refresh > 0 ? ` data-sw-feed-refresh="${o.refresh}"` : ''}${source?.name ? ` data-sw-feed-source="${attr(source.name)}"` : ''}` +
    ` data-sw-feed-state="${shown.length > 0 ? 'ready' : 'empty'}" aria-busy="false">` +
    `<template data-sw-part="item">${o.itemHtml}</template>` +
    `<div data-sw-part="loading" class="sw-feed-loading" role="status">${o.loadingHtml}</div>` +
    // An author's list classes REPLACE the default grid: a list laid out by hand must not stay a card grid underneath.
    `<div data-sw-part="list" class="${o.listClass ? attr(o.listClass) : 'sw-feed-list'}">${items}</div>` +
    '</div>'
  );
}

export const SOCIAL_FEED_CSS = [
  '[data-sw-component="social-feed"]{position:relative}',
  '.sw-feed-list{display:grid;gap:1.25rem;grid-template-columns:repeat(auto-fill,minmax(min(100%,18rem),1fr))}',
  // LOADING: the author's markup shows only while the runtime asks; with posts already on the page it is a slim bar.
  '[data-sw-part="loading"]{display:none}',
  '[data-sw-feed-state="loading"]>[data-sw-part="loading"]{display:block}',
  // :where() — every visual default here stays beatable by one author class.
  ':where([data-sw-feed-state="loading"]:not([data-sw-feed-empty])>[data-sw-part="loading"]){position:absolute;inset:-.75rem 0 auto;height:3px;overflow:hidden;border-radius:3px}',
  ':where([data-sw-feed-state="loading"]:not([data-sw-feed-empty])>[data-sw-part="loading"])>*{display:none}',
  ':where([data-sw-feed-state="loading"]:not([data-sw-feed-empty])>[data-sw-part="loading"])::after{content:"";position:absolute;inset:0;width:40%;background:currentColor;opacity:.45;animation:sw-feed-bar 1.1s ease-in-out infinite}',
  '@keyframes sw-feed-bar{from{transform:translateX(-100%)}to{transform:translateX(250%)}}',
  '.sw-feed-skeleton{display:grid;gap:1.25rem;grid-template-columns:repeat(auto-fill,minmax(min(100%,18rem),1fr))}',
  '.sw-feed-skeleton>span{display:block;height:18rem;border-radius:1rem;background:linear-gradient(100deg,rgba(127,127,127,.12) 30%,rgba(127,127,127,.24) 50%,rgba(127,127,127,.12) 70%);background-size:300% 100%;animation:sw-feed-shimmer 1.4s linear infinite}',
  '@keyframes sw-feed-shimmer{from{background-position:100% 0}to{background-position:0 0}}',
  '.sw-feed-sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}',
  // ENTRANCE: posts the runtime adds come in one after another (`--sw-i` is their place).
  '[data-sw-feed-new]{animation:sw-feed-rise .6s cubic-bezier(.2,.7,.2,1) both;animation-delay:calc(var(--sw-i,0) * 90ms)}',
  '[data-sw-feed-anim="fade"] [data-sw-feed-new]{animation-name:sw-feed-fade}',
  '[data-sw-feed-anim="zoom"] [data-sw-feed-new]{animation-name:sw-feed-zoom}',
  '[data-sw-feed-anim="none"] [data-sw-feed-new]{animation:none}',
  '@keyframes sw-feed-rise{from{opacity:0;transform:translateY(14px)}to{opacity:1;transform:none}}',
  '@keyframes sw-feed-fade{from{opacity:0}to{opacity:1}}',
  '@keyframes sw-feed-zoom{from{opacity:0;transform:scale(.94)}to{opacity:1;transform:none}}',
  // The default card.
  '.sw-feed-card{display:flex;flex-direction:column;gap:.75rem;padding:1rem;border-radius:1rem;border:1px solid rgba(127,127,127,.2);background:rgba(127,127,127,.04);overflow:hidden}',
  '.sw-feed-media{display:grid;gap:.5rem;margin:-1rem -1rem 0}',
  ':where(.sw-feed-media)>img,:where(.sw-feed-media)>video{display:block;width:100%;height:auto;max-height:28rem;object-fit:cover;background:rgba(127,127,127,.1)}',
  '.sw-feed-title{margin:0;font-size:1.1rem;line-height:1.3}',
  '.sw-feed-text{margin:0;white-space:pre-line;overflow-wrap:anywhere;display:-webkit-box;-webkit-line-clamp:8;-webkit-box-orient:vertical;overflow:hidden}',
  '.sw-feed-shared{margin:0;padding:.75rem 1rem;border-left:3px solid rgba(127,127,127,.4);white-space:pre-line}',
  '.sw-feed-shared>p{margin:0 0 .4rem;display:-webkit-box;-webkit-line-clamp:5;-webkit-box-orient:vertical;overflow:hidden}',
  '.sw-feed-link{display:flex;gap:.75rem;align-items:center;padding:.5rem;border-radius:.75rem;border:1px solid rgba(127,127,127,.25);text-decoration:none;color:inherit}',
  '.sw-feed-link>img{width:5rem;height:5rem;object-fit:cover;border-radius:.5rem;flex:none}',
  '.sw-feed-link>span{display:flex;flex-direction:column;gap:.2rem;min-width:0}',
  '.sw-feed-link small{opacity:.75;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}',
  '.sw-feed-meta{display:flex;justify-content:space-between;gap:1rem;margin-top:auto;font-size:.85rem;opacity:.8}',
  '@media (prefers-reduced-motion:reduce){[data-sw-component="social-feed"] *,[data-sw-component="social-feed"] *::after{animation:none!important}}',
].join('');

/**
 * The browser half: refreshes a feed from its public JSON. Mirrors {@link fillFeedItem} — same fields, same
 * conditions, values only as text or attributes. Posts already on the page stay as they are (no image loads twice);
 * new ones are cloned from the item template, marked `data-sw-feed-new`, and put in their place by date.
 */
export const SOCIAL_FEED_JS = `(function(){
  'use strict';
  var hosts = document.querySelectorAll('[data-sw-component="social-feed"][data-sw-feed-id]');
  if (!hosts.length || !window.fetch) return;
  var SAFE = /^(?:https?:\\/\\/|\\/(?![\\/\\\\])|\\.{1,2}\\/|#)/i;
  function safe(v){ v = String(v || '').trim(); return v && SAFE.test(v) && !/[\\u0000-\\u001f]/.test(v) ? v : ''; }
  function toks(v){ return String(v || '').split(/[\\s,]+/).filter(Boolean); }
  var lang = document.documentElement.lang || 'en';
  function date(iso){ var d = new Date(iso); if (isNaN(d.getTime())) return ''; try { return new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(d); } catch (e) { return d.toISOString().slice(0, 10); } }
  function has(p, t){
    if (t === 'text') return !!(p.text && p.text.trim());
    if (t === 'title') return !!(p.title && p.title.trim());
    if (t === 'image') return !!p.image;
    if (t === 'media') return !!(p.media && p.media.length);
    if (t === 'video') return !!(p.media || []).some(function(m){ return m.type === 'video'; });
    if (t === 'link') return !!p.link;
    if (t === 'shared' || t === 'share') return !!p.shared;
    return false;
  }
  function val(p, f, src){
    var l = p.link || {}, s = p.shared || {};
    switch (f) {
      case 'text': return p.text || '';
      case 'title': return p.title || '';
      case 'date': return date(p.postedAt);
      case 'url': return p.url || '';
      case 'image': return p.image || '';
      case 'link-url': return l.url || '';
      case 'link-title': return l.title || '';
      case 'link-description': return l.description || '';
      case 'link-image': return l.image || '';
      case 'shared-author': return s.author || '';
      case 'shared-text': return s.text || '';
      case 'shared-url': return s.url || '';
      case 'source-name': return src.name || '';
      case 'source-url': return src.url || '';
    }
    return '';
  }
  // The JSON's shape (image and link.image are objects there) folded into the dataset's.
  function norm(p){
    return {
      id: String(p.id || ''), type: p.type || 'text', url: p.url || '', postedAt: p.postedAt || '', title: p.title || '', text: p.text || '',
      image: p.image && p.image.src ? p.image.src : '',
      media: (p.media || []).map(function(m){ return { type: m.type === 'video' ? 'video' : 'image', src: m.src || '', poster: m.poster || '', width: m.width || 0, height: m.height || 0, alt: m.alt || '' }; }),
      link: p.link && p.link.url ? { url: p.link.url, title: p.link.title || '', description: p.link.description || '', image: p.link.image && p.link.image.src ? p.link.image.src : '' } : null,
      shared: p.shared ? { author: p.shared.author || '', url: p.shared.url || '', text: p.shared.text || '' } : null
    };
  }
  function drop(el){ if (el.parentNode) el.parentNode.removeChild(el); }
  function mediaInto(el, p){
    while (el.firstChild) el.removeChild(el.firstChild);
    (p.media || []).forEach(function(m){
      var src = safe(m.src); if (!src) return;
      var n;
      if (m.type === 'video') {
        n = document.createElement('video'); n.className = 'sw-feed-video';
        n.controls = true; n.setAttribute('playsinline', ''); n.preload = 'none';
        var poster = safe(m.poster); if (poster) n.setAttribute('poster', poster);
      } else {
        n = document.createElement('img'); n.className = 'sw-feed-image';
        n.loading = 'lazy'; n.decoding = 'async'; n.alt = m.alt || '';
      }
      if (m.width) n.setAttribute('width', String(m.width));
      if (m.height) n.setAttribute('height', String(m.height));
      n.setAttribute('src', src);
      el.appendChild(n);
    });
    if (!el.firstChild) drop(el);
  }
  function fill(tpl, p, src){
    var frag = tpl.content.cloneNode(true);
    Array.prototype.forEach.call(frag.querySelectorAll('[data-sw-if]'), function(el){ if (!toks(el.getAttribute('data-sw-if')).some(function(t){ return has(p, t); })) drop(el); });
    Array.prototype.forEach.call(frag.querySelectorAll('[data-sw-if-type]'), function(el){ if (toks(el.getAttribute('data-sw-if-type')).indexOf(p.type) < 0) drop(el); });
    Array.prototype.forEach.call(frag.querySelectorAll('[data-sw-field]'), function(el){
      if (!el.parentNode) return;
      var f = el.getAttribute('data-sw-field');
      if (f === 'media') { mediaInto(el, p); return; }
      var v = val(p, f, src);
      if (!v) { drop(el); return; }
      var tag = el.tagName.toLowerCase();
      if ((f === 'url' || f === 'link-url' || f === 'shared-url' || f === 'source-url') && tag === 'a') { var h = safe(v); if (h) el.setAttribute('href', h); else drop(el); }
      else if ((f === 'image' || f === 'link-image') && tag === 'img') { var s = safe(v); if (!s) { drop(el); return; } if (!el.hasAttribute('alt')) el.alt = (p.media && p.media[0] && p.media[0].alt) || ''; if (!el.hasAttribute('loading')) el.loading = 'lazy'; if (!el.hasAttribute('decoding')) el.decoding = 'async'; el.setAttribute('src', s); }
      else if (f === 'date' && tag === 'time') { el.setAttribute('datetime', p.postedAt); el.textContent = v; }
      else el.textContent = v;
    });
    var first = frag.firstElementChild;
    if (first) { first.setAttribute('data-sw-post-id', p.id); first.setAttribute('data-sw-type', p.type); }
    return frag;
  }
  function setState(host, state){
    host.setAttribute('data-sw-feed-state', state);
    host.setAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
  }
  function load(host){
    var tpl = host.querySelector('template[data-sw-part="item"]');
    var list = host.querySelector('[data-sw-part="list"]');
    if (!tpl || !list || !tpl.content) return;
    var limit = parseInt(host.getAttribute('data-sw-feed-limit'), 10) || 12;
    var types = toks(host.getAttribute('data-sw-feed-types'));
    var id = host.getAttribute('data-sw-feed-id') || '';
    if (!/^[A-Za-z0-9]{24}$/.test(id)) return;
    if (!list.querySelector('[data-sw-post-id]')) host.setAttribute('data-sw-feed-empty', '');
    setState(host, 'loading');
    var base = (host.getAttribute('data-sw-feed-base') || '').replace(/\\/+$/, '');
    fetch(base + '/feeds/' + id + '.json', { credentials: 'omit' })
      .then(function(r){ if (!r.ok) throw new Error('feed ' + r.status); return r.json(); })
      .then(function(data){
        var src = data && data.source ? data.source : {};
        var posts = (data && data.posts || []).map(norm).filter(function(p){ return p.id && (!types.length || types.indexOf(p.type) >= 0); });
        posts.sort(function(a, b){ return a.postedAt < b.postedAt ? 1 : a.postedAt > b.postedAt ? -1 : 0; });
        posts = posts.slice(0, limit);
        // No prototype: a post id such as "constructor" or "__proto__" (an RSS guid can be anything) is just a key.
        var keep = Object.create(null); posts.forEach(function(p){ keep[p.id] = true; });
        var have = Object.create(null);
        Array.prototype.forEach.call(list.querySelectorAll('[data-sw-post-id]'), function(el){
          var id = el.getAttribute('data-sw-post-id');
          if (keep[id] && el.parentNode === list) have[id] = el; else if (el.parentNode === list) drop(el);
        });
        var added = 0, before = null;
        for (var i = posts.length - 1; i >= 0; i--) {
          var p = posts[i], node = have[p.id];
          if (!node) {
            var frag = fill(tpl, p, src);
            node = frag.firstElementChild;
            if (!node) continue;
            node.setAttribute('data-sw-feed-new', '');
            node.style.setProperty('--sw-i', String(added++));
            list.insertBefore(frag, before);
          } else if (node.nextSibling !== before) {
            list.insertBefore(node, before);
          }
          before = node;
        }
        host.removeAttribute('data-sw-feed-empty');
        setState(host, posts.length ? 'ready' : 'empty');
        host.dispatchEvent(new CustomEvent('sw:feed-updated', { bubbles: true, detail: { added: added, posts: posts.length } }));
      })
      .catch(function(){ host.removeAttribute('data-sw-feed-empty'); setState(host, list.querySelector('[data-sw-post-id]') ? 'ready' : 'error'); });
  }
  Array.prototype.forEach.call(hosts, function(host){
    var every = parseInt(host.getAttribute('data-sw-feed-refresh'), 10) || 0;
    var started = false;
    function go(){ if (started) return; started = true; load(host); if (every >= 30) setInterval(function(){ if (!document.hidden) load(host); }, every * 1000); }
    if ('IntersectionObserver' in window) {
      var io = new IntersectionObserver(function(es){ if (es.some(function(e){ return e.isIntersecting; })) { io.disconnect(); go(); } }, { rootMargin: '400px 0px' });
      io.observe(host);
    } else go();
  });
})();`;
