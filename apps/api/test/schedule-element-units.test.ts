import { describe, it, expect, vi, afterEach } from 'vitest';
import { scanElementMoments, ElementMomentIndexer, type ElementMomentsRepository } from '../src/schedule/element-moments.js';
import { lastDailyAt, nextDailyAt } from '../src/schedule/daily-rebuild.js';
import { renderFailureMail } from '../src/schedule/failure-mail.js';
import type { ScheduleRun } from '../src/schedule/runs.js';

const NOW = Date.parse('2026-12-20T12:00:00Z');
const BERLIN = 'Europe/Berlin';
const row = (kind: string, entityId: string, data: unknown) => ({ kind, scope: '', entityId, data });

describe('scanElementMoments — the element times in saved content', () => {
  it('reads times on the site clock, names the element and where it is, and counts a time once per row', () => {
    const source = '<div data-sw-component="banner" data-sw-show-from="2026-12-24T18:00">a</div><p data-sw-show-from="2026-12-24T18:00">b</p>';
    const { moments, problems } = scanElementMoments([row('page', 'home', { title: 'Home', source })], BERLIN, NOW);
    expect(problems).toEqual([]);
    expect(moments).toEqual([{ sourceKind: 'page', sourceScope: '', sourceId: 'home', at: Date.parse('2026-12-24T17:00:00Z'), action: 'show', label: 'banner on page “Home”' }]);
  });

  it('finds markup anywhere in the row (a page’s data, a template, a snippet, the menu), not only in `source`', () => {
    const rows = [
      row('template', 't1', { name: 'Article', source: '<section id="promo" data-sw-show-until="2026-12-31">x</section>' }),
      row('snippet', 's1', { name: 'CTA', source: "<a class='btn big' data-sw-show-from='2027-01-01'>x</a>" }),
      row('settings', 'settings', { website: { mainNav: '<nav><a data-sw-show-until="2026-12-26" href="/sale">Sale</a></nav>' } }),
      row('page', 'p', { title: 'P', data: { hero: { html: '<span data-sw-show-from="2026-12-21">x</span>' } } }),
      row('entry', 'e', { body: '<span data-sw-show-from="2026-12-21">entries are not scanned</span>' }),
    ];
    const labels = scanElementMoments(rows, 'UTC', NOW).moments.map((m) => `${m.action} ${m.label}`);
    expect(labels).toEqual(['show <span> on page “P”', 'hide <a> in the menu', 'hide #promo in template “Article”', 'show <a.btn> in snippet “CTA”']);
  });

  it('a page that is not live at the time: no deploy for its element (it goes live with its own deploy)', () => {
    const source = '<p data-sw-show-from="2026-12-21">x</p><p data-sw-show-from="2026-12-23">y</p>';
    const page = { title: 'Later', status: 'draft', publishAt: '2026-12-22T00:00:00Z', source };
    expect(scanElementMoments([row('page', 'later', page)], 'UTC', NOW).moments.map((m) => new Date(m.at).toISOString())).toEqual(['2026-12-23T00:00:00.000Z']);
    expect(scanElementMoments([row('page', 'draft', { title: 'D', status: 'draft', source })], 'UTC', NOW).moments).toEqual([]);
  });

  it('times already past, template-filled times and empty values are not indexed; an unreadable one is a problem', () => {
    const source = '<i data-sw-show-from="2026-01-01">past</i><i data-sw-show-from="{{item.at}}">t</i><i data-sw-show-from="">e</i><i data-sw-show-until="soon">u</i>';
    const { moments, problems } = scanElementMoments([row('page', 'home', { title: 'Home', source })], 'UTC', NOW);
    expect(moments).toEqual([]);
    expect(problems).toEqual([{ sourceKind: 'page', sourceScope: '', sourceId: 'home', label: '<i> on page “Home”', message: expect.stringContaining('soon') }]);
  });

  it('reads a row at any depth, and a time repeated across thousands of strings once', () => {
    let deep: unknown = '<b data-sw-show-from="2026-12-21">deep</b>';
    for (let i = 0; i < 50; i++) deep = { x: deep };
    const many = Array.from({ length: 20_000 }, () => '<b data-sw-show-from="2026-12-21">x</b>');
    const { moments } = scanElementMoments([row('page', 'a', { title: 'A', deep }), row('page', 'b', { title: 'B', many })], 'UTC', NOW);
    expect(moments.filter((m) => m.sourceId === 'a')).toHaveLength(1);
    expect(moments.filter((m) => m.sourceId === 'b')).toHaveLength(1);
  });
});

describe('the daily rebuild time on the site clock', () => {
  it('the latest and the next 03:00 in Berlin, across the spring and autumn clock changes', () => {
    // 28 Mar 2027 Berlin goes 02:00 → 03:00 (03:00 CEST = 01:00Z); 31 Oct 2027 back (03:00 CET = 02:00Z).
    expect(new Date(nextDailyAt('03:00', BERLIN, Date.parse('2027-03-27T12:00:00Z'))).toISOString()).toBe('2027-03-28T01:00:00.000Z');
    expect(new Date(lastDailyAt('03:00', BERLIN, Date.parse('2027-03-28T01:00:00Z'))).toISOString()).toBe('2027-03-28T01:00:00.000Z');
    expect(new Date(lastDailyAt('03:00', BERLIN, Date.parse('2027-03-28T00:59:59Z'))).toISOString()).toBe('2027-03-27T02:00:00.000Z');
    expect(new Date(nextDailyAt('03:00', BERLIN, Date.parse('2027-10-30T12:00:00Z'))).toISOString()).toBe('2027-10-31T02:00:00.000Z');
  });

  it('a time that does not exist that day (02:30 on the spring change) is read an hour on, as calendars do (03:30)', () => {
    expect(new Date(nextDailyAt('02:30', BERLIN, Date.parse('2027-03-27T12:00:00Z'))).toISOString()).toBe('2027-03-28T01:30:00.000Z');
  });
});

describe('ElementMomentIndexer', () => {
  afterEach(() => vi.useRealTimers());

  it('a project’s scans run one after another: a slow older scan never writes over a newer one', async () => {
    const order: string[] = [];
    let call = 0;
    const repo = {
      rowsOf: vi.fn(async () => {
        const n = ++call;
        order.push(`read ${n}`);
        if (n === 1) await new Promise((r) => setTimeout(r, 20));
        return [];
      }),
      zoneOf: vi.fn(async () => 'UTC'),
      replaceUpcoming: vi.fn(async () => void order.push(`write ${call}`)),
    } as unknown as ElementMomentsRepository;
    const indexer = new ElementMomentIndexer(repo, { warn: vi.fn() });
    await Promise.all([indexer.scan('p1'), indexer.scan('p1')]);
    expect(order).toEqual(['read 1', 'write 1', 'read 2', 'write 2']);
  });

  it('several saves in a row are one scan, a moment after the last; closing cancels it', async () => {
    vi.useFakeTimers();
    const repo = { rowsOf: vi.fn(async () => []), zoneOf: vi.fn(async () => 'UTC'), replaceUpcoming: vi.fn(async () => {}) } as unknown as ElementMomentsRepository;
    const indexer = new ElementMomentIndexer(repo, { warn: vi.fn() }, { debounceMs: 1000 });
    indexer.request('p1');
    await vi.advanceTimersByTimeAsync(600);
    indexer.request('p1');
    indexer.request('p2');
    await vi.advanceTimersByTimeAsync(999);
    expect(repo.rowsOf).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(vi.mocked(repo.rowsOf).mock.calls).toEqual([['p1'], ['p2']]);
    indexer.request('p1');
    indexer.close();
    await vi.advanceTimersByTimeAsync(5000);
    expect(repo.rowsOf).toHaveBeenCalledTimes(2);
  });

  it('a scan that fails is logged, not thrown', async () => {
    vi.useFakeTimers();
    const warn = vi.fn();
    const repo = { rowsOf: vi.fn(async () => Promise.reject(new Error('db gone'))), zoneOf: vi.fn(async () => 'UTC'), replaceUpcoming: vi.fn() } as unknown as ElementMomentsRepository;
    new ElementMomentIndexer(repo, { warn }, { debounceMs: 10 }).request('p1');
    await vi.advanceTimersByTimeAsync(10);
    expect(warn).toHaveBeenCalledWith({ projectId: 'p1', errMsg: 'db gone' }, 'element times could not be read');
  });
});

describe('renderFailureMail', () => {
  const run = (over: Partial<ScheduleRun> = {}): ScheduleRun => ({
    id: 'r1',
    projectId: 'p1',
    state: 'failed',
    items: [
      { kind: 'page', scope: '', entityId: 'sale', label: 'Sale <b>', action: 'publish', at: '2026-12-24T17:00:00.000Z' },
      { kind: 'element', scope: 'page', entityId: 'home', label: 'banner on page “Home”', action: 'show', at: '2026-12-24T17:00:00.000Z' },
      { kind: 'rebuild', scope: '', entityId: 'daily', label: 'Daily rebuild', action: 'rebuild', at: '2026-12-25T02:00:00.000Z' },
    ],
    targets: [{ id: 't', name: 'Webspace', protocol: 'sftp', ok: false, error: 'auth <failed>', at: '' }],
    attempts: 4,
    nextAt: new Date(),
    lastError: 'Webspace: auth failed',
    createdAt: new Date(),
    finishedAt: new Date(),
    notifyState: 'pending',
    notifyAttempts: 1,
    notifyNextAt: new Date(),
    ...over,
  });

  it('says what it was for (on the site clock), what went wrong and where to try again; the HTML is escaped', () => {
    const { subject, body } = renderFailureMail(run(), { name: 'Shop & Co', zone: BERLIN, mailsOn: true }, 'Acme Sites', 'https://editor.example.com');
    expect(subject).toBe('Scheduled deploy failed: Shop & Co');
    expect(body.text).toContain('page “Sale <b>” — to go live at 2026-12-24 18:00');
    expect(body.text).toContain('banner on page “Home” — to show at 2026-12-24 18:00');
    expect(body.text).toContain('the daily rebuild (2026-12-25 03:00)');
    expect(body.text).toContain('Webspace did not take the site');
    expect(body.text).toContain('In Acme Sites, open “Shop & Co” and choose Publish → Scheduled');
    expect(body.html).toContain('Sale &#60;b&#62;');
    expect(body.html).not.toContain('<b>”');
  });

  it('★ names the target that failed, never its error (hosts, paths): the mail goes to members who may not deploy', () => {
    const { body } = renderFailureMail(run(), { name: 'S', zone: 'UTC', mailsOn: true }, 'X', undefined);
    expect(body.text).toContain('Webspace did not take the site');
    expect(body.text + body.html).not.toContain('auth');
    // A build failure (every target answered, or none was tried) is the content's problem: it is said.
    const built = renderFailureMail(run({ targets: [], lastError: 'template “nav” could not be rendered' }), { name: 'S', zone: 'UTC', mailsOn: true }, 'X', undefined);
    expect(built.body.text).toContain('template “nav” could not be rendered');
  });

  it('a long list is cut at 20, and says how many more', () => {
    const items = Array.from({ length: 25 }, (_, i) => ({ kind: 'page' as const, scope: '', entityId: `p${i}`, label: `P${i}`, action: 'publish' as const, at: '2026-12-24T17:00:00.000Z' }));
    expect(renderFailureMail(run({ items }), { name: 'S', zone: 'UTC', mailsOn: true }, 'X', undefined).body.text).toContain('…and 5 more');
  });
});
