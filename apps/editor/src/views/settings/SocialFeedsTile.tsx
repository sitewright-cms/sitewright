import { useCallback, useEffect, useMemo, useState } from 'react';
import { Rss } from 'lucide-react';
import {
  DATA_FEED_CHANNELS,
  channelNeedsProvider,
  DATA_FEED_LABELS,
  SOCIAL_DEFAULTS,
  SOCIAL_MAX_POSTS_MAX,
  SOCIAL_POSTS_PER_FETCH_MAX,
  SOCIAL_POST_TYPES,
  SOCIAL_POST_TYPE_LABELS,
  type DataFeedChannel,
  type ProjectSocialFeeds,
  type SocialFeedInput,
  type SocialFeedView,
  type SocialPostType,
  type SocialProviderId,
  type SocialScheduleDays,
} from '@sitewright/schema';
import { api } from '../../api';
import { ghostButton, glassInput, primaryButton, toggleInput } from '../../theme';
import { SearchableSelect, type SelectOption } from '../ui/SearchableSelect';
import { Modal } from '../ui/Modal';
import { Tabs } from '../ui/Tabs';
import { useDialogs } from '../ui/Dialogs';
import { PartRow, Row, RowBlock, Tile } from './board/Tile';
import type { TileStatus } from './board/summaries';

/**
 * DATA FEEDS — what a site shows from elsewhere, fetched on a schedule and before deploys: a project's latest posts from
 * a Facebook page, an Instagram account, a LinkedIn company or profile and an RSS feed (each into its own dataset,
 * `social_<channel>`, shown with {{#sw-feed}}), and a JSON feed (a JSON document, rendered as {{ website.json_data }}).
 * Agency staff set them up here; clients see each feed's state, read only.
 */

const HELP =
  'Fetches content from elsewhere on a schedule, and before deploys when asked: the latest posts of a Facebook page, an Instagram account, a LinkedIn company or profile, or an RSS feed into the dataset social_<channel>, with their text, link, date, images and videos (show them with {{#sw-feed "facebook"}} — see the social-feed snippet; pages add newer posts without publishing again), and a JSON document as {{ website.json_data }}. Agency staff set feeds up; posts can be edited like any dataset entry.';

const when = (iso: string | null): string => (iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

export function dataFeedsStatus(view: ProjectSocialFeeds | null): TileStatus {
  const feeds = view?.feeds ?? [];
  if (feeds.length === 0) return { kind: 'default', label: 'Off' };
  if (feeds.some((f) => f.state.lastError)) return { kind: 'attention', label: 'Needs attention' };
  return { kind: 'set', label: `${feeds.length} feed${feeds.length === 1 ? '' : 's'}` };
}

type Preset = 'daily' | 'twice' | 'every6' | 'every3' | 'hourly' | 'every2days' | 'weekly' | 'custom';
const PRESETS: ReadonlyArray<{ id: Preset; label: string }> = [
  { id: 'hourly', label: 'Every hour' },
  { id: 'every3', label: 'Every 3 hours' },
  { id: 'every6', label: 'Every 6 hours' },
  { id: 'twice', label: 'Twice a day' },
  { id: 'daily', label: 'Once a day' },
  { id: 'every2days', label: 'Every other day' },
  { id: 'weekly', label: 'Once a week' },
  { id: 'custom', label: 'At chosen hours' },
];
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** The hours of a fetch day, and how many days apart the fetch days are, for a preset. */
function scheduleFor(preset: Preset, start: number, custom: number[]): { hours: number[]; days: SocialScheduleDays } {
  const every = (n: number): number[] => Array.from({ length: 24 / n }, (_, i) => (start % n) + i * n);
  switch (preset) {
    case 'daily':
      return { hours: [start], days: 1 };
    case 'every2days':
      return { hours: [start], days: 2 };
    case 'weekly':
      return { hours: [start], days: 7 };
    case 'twice':
      return { hours: [start % 12, (start % 12) + 12], days: 1 };
    case 'every6':
      return { hours: every(6), days: 1 };
    case 'every3':
      return { hours: every(3), days: 1 };
    case 'hourly':
      return { hours: every(1), days: 1 };
    case 'custom':
      return { hours: custom.length > 0 ? [...custom].sort((a, b) => a - b) : [start], days: 1 };
  }
}

function presetOf(hours: readonly number[], days: number): { preset: Preset; start: number } {
  const h = [...hours].sort((a, b) => a - b);
  const start = h[0] ?? 6;
  if (days === 2) return { preset: 'every2days', start };
  if (days === 7) return { preset: 'weekly', start };
  const same = (p: Preset): boolean => JSON.stringify(scheduleFor(p, start, []).hours) === JSON.stringify(h);
  for (const p of ['daily', 'twice', 'every6', 'every3', 'hourly'] as const) if (same(p)) return { preset: p, start };
  return { preset: 'custom', start };
}

/** Every time zone the browser knows, labelled with its offset now, for the searchable picker. */
function timeZoneOptions(current: string): SelectOption[] {
  let zones: string[];
  try {
    zones = (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    zones = [];
  }
  if (!zones.includes('UTC')) zones = ['UTC', ...zones];
  if (current && !zones.includes(current)) zones = [current, ...zones];
  const offset = (tz: string): string => {
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(new Date()).find((p) => p.type === 'timeZoneName')?.value.replace('GMT', 'UTC') || 'UTC';
    } catch {
      return '';
    }
  };
  return zones.map((tz) => {
    const off = offset(tz);
    return { value: tz, label: `${tz.replace(/_/g, ' ')}${off ? ` (${off === 'UTC' ? 'UTC±00:00' : off})` : ''}`, keywords: `${tz} ${tz.split('/').pop()?.replace(/_/g, ' ') ?? ''} ${off}` };
  });
}

const browserZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

const PLACEHOLDER: Record<DataFeedChannel, string> = {
  json: 'https://api.example.com/data.json',
  facebook: 'https://www.facebook.com/YourPage/',
  instagram: 'https://www.instagram.com/youraccount/',
  linkedin: 'https://www.linkedin.com/company/your-company/ or /in/your-name/',
  rss: 'https://www.example.com/feed/',
};

function FeedState({ feed }: { feed: SocialFeedView }) {
  const s = feed.state;
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
      <dt className="text-slate-500 dark:text-slate-400">Last fetched</dt>
      <dd>{s.running ? 'Fetching now…' : when(s.lastSuccessAt)}</dd>
      <dt className="text-slate-500 dark:text-slate-400">Next fetch</dt>
      <dd>{feed.enabled ? when(s.nextFetchAt) : feed.fetchOnDeploy ? 'At the next publish or deploy' : 'Paused'}</dd>
      {feed.channel === 'json' ? (
        <>
          <dt className="text-slate-500 dark:text-slate-400">Document</dt>
          <dd>{s.snapshotBytes != null ? `${(s.snapshotBytes / 1024).toFixed(1)} KB` : 'not fetched yet'}</dd>
        </>
      ) : (
        <>
          <dt className="text-slate-500 dark:text-slate-400">Posts kept</dt>
          <dd>
            {s.posts} of at most {feed.maxPosts}
            {s.newestPostAt ? ` · newest ${when(s.newestPostAt)}` : ''}
          </dd>
          <dt className="text-slate-500 dark:text-slate-400">Dataset</dt>
          <dd className="font-mono">{feed.dataset}</dd>
        </>
      )}
      {feed.spentThisMonthUsd !== undefined && channelNeedsProvider(feed.channel) && (
        <>
          <dt className="text-slate-500 dark:text-slate-400">This month</dt>
          <dd>${feed.spentThisMonthUsd.toFixed(3)}</dd>
        </>
      )}
      {feed.endpointUrl && (
        <>
          <dt className="text-slate-500 dark:text-slate-400">Public JSON</dt>
          <dd className="truncate font-mono" title={feed.endpointUrl}>
            {feed.endpointUrl}
          </dd>
        </>
      )}
      {s.lastError && (
        <>
          <dt className="text-rose-700 dark:text-rose-300">Last error</dt>
          <dd className="text-rose-700 dark:text-rose-300">
            {s.lastError.message} ({when(s.lastError.at)})
          </dd>
        </>
      )}
    </dl>
  );
}

function FeedForm({
  projectId,
  channel,
  feed,
  view,
  onChange,
}: {
  projectId: string;
  channel: DataFeedChannel;
  feed: SocialFeedView | undefined;
  view: ProjectSocialFeeds;
  onChange: () => void;
}) {
  const initial = presetOf(feed?.hours ?? [...SOCIAL_DEFAULTS.hours], feed?.days ?? SOCIAL_DEFAULTS.days);
  const legacy = channel === 'json' && !feed ? view.legacyJsonDataUrl : undefined;
  const [sourceUrl, setSourceUrl] = useState(feed?.sourceUrl ?? legacy ?? '');
  const firstUsable = view.providers?.find((p) => p.usable)?.id ?? null;
  const [provider, setProvider] = useState<SocialProviderId | null>(channel === 'rss' || channel === 'json' ? null : (feed?.provider ?? firstUsable));
  const [enabled, setEnabled] = useState(feed?.enabled ?? true);
  const [fetchOnDeploy, setFetchOnDeploy] = useState(feed?.fetchOnDeploy ?? false);
  const [weekday, setWeekday] = useState(feed?.weekday ?? SOCIAL_DEFAULTS.weekday);
  const [preset, setPreset] = useState<Preset>(initial.preset);
  const [start, setStart] = useState(initial.start);
  const [custom, setCustom] = useState<number[]>(feed?.hours ?? [...SOCIAL_DEFAULTS.hours]);
  const [timeZone, setTimeZone] = useState(feed?.timeZone ?? browserZone());
  const zones = useMemo(() => timeZoneOptions(timeZone), [timeZone]);
  const [postsPerFetch, setPostsPerFetch] = useState(String(feed?.postsPerFetch ?? SOCIAL_DEFAULTS.postsPerFetch));
  const [maxPosts, setMaxPosts] = useState(String(feed?.maxPosts ?? SOCIAL_DEFAULTS.maxPosts));
  const [types, setTypes] = useState<SocialPostType[]>(feed?.postTypes ?? [...SOCIAL_POST_TYPES]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const { confirm, dialog } = useDialogs();

  async function run(work: () => Promise<unknown>, done: string): Promise<void> {
    setBusy(true);
    setMessage(null);
    try {
      await work();
      setMessage({ ok: true, text: done });
      onChange();
    } catch (err) {
      setMessage({ ok: false, text: err instanceof Error ? err.message : 'That did not work' });
    } finally {
      setBusy(false);
    }
  }

  const save = (): Promise<void> => {
    const schedule = scheduleFor(preset, start, custom);
    const body: SocialFeedInput = {
      sourceUrl: sourceUrl.trim(),
      provider,
      enabled,
      fetchOnDeploy,
      hours: schedule.hours,
      days: schedule.days,
      weekday,
      timeZone,
      postsPerFetch: Number(postsPerFetch),
      maxPosts: Number(maxPosts),
      postTypes: types,
    };
    const setUp = channel === 'json' ? 'Feed set up: the document arrives in a few seconds' : 'Feed set up: the first fetch starts within a minute';
    return run(() => api.putSocialFeed(projectId, channel, body), feed ? 'Saved' : setUp);
  };

  const remove = async (): Promise<void> => {
    const ok = await confirm({
      title: `Remove the ${DATA_FEED_LABELS[channel]} feed`,
      message:
        channel === 'json'
          ? 'Stop fetching, and forget the document? {{ website.json_data }} is empty from the next publish.'
          : `Stop fetching, and delete the dataset ${feed?.dataset ?? ''} with every post in it and the images and videos the feed downloaded? Pages using {{#sw-feed "${channel}"}} show nothing afterwards.`,
      confirmLabel: 'Remove feed',
    });
    if (ok) await run(() => api.deleteSocialFeed(projectId, channel), 'Feed removed');
  };

  const label = 'flex flex-col gap-1 text-xs text-slate-500 dark:text-slate-400';
  return (
    <div className="flex flex-col gap-4">
      {dialog}
      <label className={label}>
        {channel === 'rss' ? 'Feed address' : channel === 'json' ? 'JSON document address' : `${DATA_FEED_LABELS[channel]} address`}
        <input className={glassInput} aria-label={`${DATA_FEED_LABELS[channel]} address`} value={sourceUrl} placeholder={PLACEHOLDER[channel]} onChange={(e) => setSourceUrl(e.target.value)} />
      </label>
      {legacy && (
        <p className="text-xs text-amber-700 dark:text-amber-300">
          This address comes from the website settings’ JSON data URL. Setting up the feed moves it here: it is cleared from the website settings, the document is fetched at once, and then on the schedule below (and before deploys if you ask).
        </p>
      )}
      {channel !== 'rss' && channel !== 'json' && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className={label}>
            Provider
            <select className={glassInput} aria-label="Provider" value={provider ?? ''} onChange={(e) => setProvider((e.target.value || null) as SocialProviderId | null)}>
              <option value="">Choose…</option>
              {(view.providers ?? []).map((p) => (
                <option key={p.id} value={p.id} disabled={!p.usable && p.id !== feed?.provider}>
                  {p.label}
                  {p.usable ? '' : ` (${p.reason ?? 'not available'})`}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      <div className="flex flex-wrap gap-x-8 gap-y-3">
        <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
          <input type="checkbox" role="switch" className={toggleInput} checked={enabled} onChange={(e) => setEnabled(e.target.checked)} aria-label="Fetch on schedule" />
          <span>
            Fetch on schedule
            {!enabled && (
              <span className="block text-xs text-slate-500 dark:text-slate-400">
                {fetchOnDeploy ? 'Off: read only before a publish or deploy' : channel === 'json' ? 'Paused: the site keeps its document' : 'Paused: the site keeps its posts'}
              </span>
            )}
          </span>
        </label>
        <label className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
          <input type="checkbox" role="switch" className={toggleInput} checked={fetchOnDeploy} onChange={(e) => setFetchOnDeploy(e.target.checked)} aria-label="Fetch on deploy" />
          <span>
            Fetch on deploy
            <span className="block text-xs text-slate-500 dark:text-slate-400">Before each publish and deploy (adds up to 3 minutes)</span>
          </span>
        </label>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={label}>
          How often
          <select className={glassInput} aria-label="How often" value={preset} onChange={(e) => setPreset(e.target.value as Preset)} disabled={!enabled}>
            {PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        {preset === 'weekly' && (
          <label className={label}>
            On
            <select className={glassInput} aria-label="Weekday" value={weekday} onChange={(e) => setWeekday(Number(e.target.value))} disabled={!enabled}>
              {WEEKDAYS.map((d, i) => (
                <option key={d} value={i}>
                  {d}
                </option>
              ))}
            </select>
          </label>
        )}
        {preset !== 'custom' && preset !== 'hourly' && (
          <label className={label}>
            {preset === 'daily' || preset === 'every2days' || preset === 'weekly' ? 'At' : 'Starting at'}
            <select className={glassInput} aria-label="Starting hour" value={start} onChange={(e) => setStart(Number(e.target.value))} disabled={!enabled}>
              {Array.from({ length: 24 }, (_, h) => (
                <option key={h} value={h}>
                  {String(h).padStart(2, '0')}:00
                </option>
              ))}
            </select>
          </label>
        )}
        <div className={label}>
          Time zone
          <SearchableSelect value={timeZone} onChange={setTimeZone} options={zones} ariaLabel="Time zone" searchPlaceholder="Search a city or region…" />
        </div>
      </div>
      {preset === 'custom' && enabled && (
        <fieldset className="flex flex-wrap gap-1" aria-label="Hours of the day">
          {Array.from({ length: 24 }, (_, h) => {
            const on = custom.includes(h);
            return (
              <button
                key={h}
                type="button"
                aria-pressed={on}
                className={`w-12 rounded-md border px-1 py-0.5 text-xs ${on ? 'border-indigo-500 bg-indigo-500 text-white' : 'border-slate-300 dark:border-slate-600'}`}
                onClick={() => setCustom((c) => (on ? c.filter((x) => x !== h) : [...c, h]))}
              >
                {String(h).padStart(2, '0')}
              </button>
            );
          })}
        </fieldset>
      )}
      {channel !== 'json' && (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={label}>
          Posts per fetch
          <input className={glassInput} aria-label="Posts per fetch" type="number" min={1} max={SOCIAL_POSTS_PER_FETCH_MAX} value={postsPerFetch} onChange={(e) => setPostsPerFetch(e.target.value)} />
          <span>The most posts one fetch reads (and pays for). A fetch with fewer new posts spends the rest filling in older ones, up to the posts kept.</span>
        </label>
        <label className={label}>
          Posts kept
          <input className={glassInput} aria-label="Posts kept" type="number" min={1} max={SOCIAL_MAX_POSTS_MAX} value={maxPosts} onChange={(e) => setMaxPosts(e.target.value)} />
          <span>Older posts are deleted, with their images and videos.</span>
        </label>
      </div>
      )}
      {channel !== 'rss' && channel !== 'json' && (
        <fieldset className="flex flex-wrap gap-x-6 gap-y-2">
          <legend className="mb-2 text-xs text-slate-500 dark:text-slate-400">Kinds of post to keep</legend>
          {SOCIAL_POST_TYPES.map((t) => (
            <label key={t} className="inline-flex items-center gap-2 text-sm text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                role="switch"
                className={toggleInput}
                aria-label={`Keep ${SOCIAL_POST_TYPE_LABELS[t].toLowerCase()}`}
                checked={types.includes(t)}
                onChange={(e) => setTypes((prev) => (e.target.checked ? [...prev, t] : prev.filter((x) => x !== t)))}
              />
              {SOCIAL_POST_TYPE_LABELS[t]}
            </label>
          ))}
        </fieldset>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={`${primaryButton} px-3 py-1 text-xs`} disabled={busy || !sourceUrl.trim() || (channel !== 'json' && types.length === 0)} onClick={() => void save()}>
          {busy ? 'Working…' : feed ? 'Save' : 'Set up feed'}
        </button>
        {feed && (
          <button type="button" className={`${ghostButton} px-2 py-1 text-xs`} disabled={busy || feed.state.running} onClick={() => void run(() => api.fetchSocialFeed(projectId, channel), channel === 'json' ? 'Fetching: the document arrives in a few seconds' : 'Fetching: the posts arrive in a minute or two')}>
            Fetch now
          </button>
        )}
        {feed && (
          <button type="button" className={`${ghostButton} px-2 py-1 text-xs text-rose-700 dark:text-rose-300`} disabled={busy} onClick={() => void remove()}>
            Remove feed
          </button>
        )}
        {message && (
          <span role={message.ok ? 'status' : 'alert'} className={`text-xs ${message.ok ? 'text-green-600 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}>
            {message.ok ? '✓' : '✗'} {message.text}
          </span>
        )}
      </div>
      {feed && <FeedState feed={feed} />}
      {feed && (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          {channel === 'json' ? (
            <>
              In a template: <code className="font-mono">{'{{ website.json_data }}'}</code> — the document as last fetched.
            </>
          ) : (
            <>
              On a page: <code className="font-mono">{`{{#sw-feed "${channel}"}} … {{/sw-feed}}`}</code> — the social-feed snippet shows the whole markup.
            </>
          )}
        </p>
      )}
    </div>
  );
}

function SocialFeedsModal({ projectId, view, onChange, onClose }: { projectId: string; view: ProjectSocialFeeds; onChange: () => void; onClose: () => void }) {
  const [channel, setChannel] = useState<DataFeedChannel>(view.feeds[0]?.channel ?? 'facebook');
  const feed = view.feeds.find((f) => f.channel === channel);
  return (
    <Modal title="Data feeds" onClose={onClose} size="lg">
      <div className="flex flex-col gap-4 p-5">
        <Tabs
          ariaLabel="Data feed"
          active={channel}
          onSelect={setChannel}
          tabs={DATA_FEED_CHANNELS.map((c) => ({ id: c, label: `${DATA_FEED_LABELS[c]}${view.feeds.some((f) => f.channel === c) ? ' •' : ''}` }))}
        />
        {view.canManage ? (
          <FeedForm key={`${channel}:${feed?.id ?? 'new'}`} projectId={projectId} channel={channel} feed={feed} view={view} onChange={onChange} />
        ) : feed ? (
          <div className="flex flex-col gap-3">
            <p className="text-sm">
              Posts from <span className="font-mono text-xs">{feed.sourceUrl}</span>, kept up to date by your agency.
            </p>
            <FeedState feed={feed} />
          </div>
        ) : (
          <p className="text-sm text-slate-500 dark:text-slate-400">No {DATA_FEED_LABELS[channel]} is set up here. Your agency sets feeds up.</p>
        )}
      </div>
    </Modal>
  );
}

export function SocialFeedsTile({ projectId }: { projectId: string }) {
  const [view, setView] = useState<ProjectSocialFeeds | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await api.getSocialFeeds(projectId));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Social feeds are not available');
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load]);

  // While a fetch runs, look again now and then: its result arrives a minute or two later.
  useEffect(() => {
    if (!view?.feeds.some((f) => f.state.running)) return;
    const t = setTimeout(() => void load(), 15_000);
    return () => clearTimeout(t);
  }, [view, load]);

  // A client sees the tile only when there is something to see.
  if (view && !view.canManage && view.feeds.length === 0) return null;

  return (
    <>
      <Tile title="Data feeds" icon={<Rss className="h-4 w-4" />} status={dataFeedsStatus(view)} span="c6" md={6} help={HELP}>
        <RowBlock n={4}>
          {error ? (
            <Row label="Unavailable" value={error} />
          ) : !view ? null : (
            <>
              {view.feeds.length === 0 ? (
                <Row label="No feeds yet" value="Facebook, Instagram, LinkedIn, RSS, JSON" />
              ) : (
                view.feeds.slice(0, 3).map((f) => (
                  <Row
                    key={f.id}
                    label={DATA_FEED_LABELS[f.channel]}
                    tip={f.state.lastError?.message}
                    value={
                      <span className={f.state.lastError ? 'text-rose-700 dark:text-rose-300' : ''}>
                        {f.state.running ? 'fetching…' : f.state.lastError ? 'error' : f.channel === 'json' ? `fetched ${when(f.state.lastSuccessAt)}` : `${f.state.posts} posts · ${when(f.state.lastSuccessAt)}`}
                      </span>
                    }
                  />
                ))
              )}
              <PartRow label={view.canManage ? 'Manage feeds' : 'View feeds'} ariaLabel={view.canManage ? 'Manage the data feeds' : 'View the data feeds'} onClick={() => setOpen(true)} />
            </>
          )}
        </RowBlock>
      </Tile>
      {open && view && (
        <SocialFeedsModal
          projectId={projectId}
          view={view}
          onChange={() => void load()}
          onClose={() => {
            setOpen(false);
            void load();
          }}
        />
      )}
    </>
  );
}
